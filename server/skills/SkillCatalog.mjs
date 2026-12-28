import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MAX_SKILL_FILE_BYTES,
  resolveSkillResource,
  validateSkillManifest,
} from './SkillValidator.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_SKILLS_DIR = path.resolve(__dirname, '..', '..', 'skills');

export const EXPECTED_BUILTIN_SKILLS = Object.freeze([
  'study-recall',
  'routine-preview',
  'weather-forecast',
  'currency-convert',
  'book-search',
  'paper-search',
  'public-repo-search',
  'topic-lookup',
  'coding-qa',
  'study-quiz',
  'dictionary-lookup',
  'text-translate',
  'timezone-convert',
  'public-holidays',
  'news-headlines',
  'obsidian-second-brain',
  'obsidian-agent-memory',
  'personal-memory-workflow',
]);

/**
 * Discovers built-in Agent Skills metadata ONLY at startup.
 * Full SKILL.md instruction bodies and references/ files are loaded lazily when a skill is selected.
 * Never scans the Obsidian vault or downloads remote skills.
 */
export class SkillCatalog {
  constructor(options = {}) {
    this.skillsDir = options.skillsDir ? path.resolve(options.skillsDir) : DEFAULT_SKILLS_DIR;
    this.prefsPath = options.prefsPath || null;
    this.entries = new Map(); // name -> metadata (no body loaded in RAM unless requested)
    this.skillDirs = new Map(); // name -> resolved dir path
    this.loadedInstructionsCache = new Map(); // name -> lazy body string
    this.rejectedSkills = [];
    this.disabledSet = new Set();
    this.publicLookupsEnabled = false;
    this.lastVerifiedMap = new Map(); // name -> { at, status }
    this._loadPrefs();
    this.discover();
  }

  _loadPrefs() {
    if (!this.prefsPath || !fs.existsSync(this.prefsPath)) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.prefsPath, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        if (typeof parsed.publicLookupsEnabled === 'boolean') {
          this.publicLookupsEnabled = parsed.publicLookupsEnabled;
        }
        if (Array.isArray(parsed.disabledSkills)) {
          this.disabledSet = new Set(
            parsed.disabledSkills.filter((s) => typeof s === 'string' && s.length <= 64)
          );
        }
      }
    } catch {
      // Preserve safe defaults if prefs file is unreadable
    }
  }

  _savePrefs() {
    if (!this.prefsPath) return;
    try {
      fs.mkdirSync(path.dirname(this.prefsPath), { recursive: true });
      const tmp = `${this.prefsPath}.tmp`;
      const data = JSON.stringify(
        {
          publicLookupsEnabled: Boolean(this.publicLookupsEnabled),
          disabledSkills: Array.from(this.disabledSet).sort(),
        },
        null,
        2
      );
      fs.writeFileSync(tmp, data, 'utf8');
      fs.renameSync(tmp, this.prefsPath);
    } catch {
      // Keep in-memory state responsive if disk write fails
    }
  }

  discover() {
    this.entries.clear();
    this.skillDirs.clear();
    this.loadedInstructionsCache.clear();
    this.rejectedSkills = [];

    if (!fs.existsSync(this.skillsDir)) {
      this.rejectedSkills.push({ folder: this.skillsDir, error: 'Skills directory not found.' });
      return;
    }

    const rootReal = fs.realpathSync(this.skillsDir);
    let dirents = [];
    try {
      dirents = fs.readdirSync(rootReal, { withFileTypes: true });
    } catch (err) {
      this.rejectedSkills.push({ folder: this.skillsDir, error: err.message });
      return;
    }

    for (const ent of dirents.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
      if (ent.isSymbolicLink()) {
        this.rejectedSkills.push({ folder: ent.name, error: 'Symlink skill folder rejected.' });
        continue;
      }

      const folderPath = path.join(rootReal, ent.name);
      const skillFile = path.join(folderPath, 'SKILL.md');
      if (!fs.existsSync(skillFile)) {
        this.rejectedSkills.push({ folder: ent.name, error: 'Missing SKILL.md.' });
        continue;
      }

      try {
        const st = fs.lstatSync(skillFile);
        if (st.isSymbolicLink() || !st.isFile()) {
          throw new Error('SKILL.md must be a regular file.');
        }
        if (st.size > MAX_SKILL_FILE_BYTES) {
          throw new Error(`SKILL.md exceeds ${MAX_SKILL_FILE_BYTES} bytes limit.`);
        }
        const raw = fs.readFileSync(skillFile, 'utf8');
        const validated = validateSkillManifest({
          folderName: ent.name,
          rawMarkdown: raw,
          byteLength: st.size,
        });
        if (this.entries.has(validated.name)) {
          throw new Error(`Duplicate skill name "${validated.name}".`);
        }

        // Store metadata ONLY — do NOT cache instruction body at startup (lazy load on selection!)
        this.entries.set(validated.name, {
          name: validated.name,
          description: validated.description,
          mode: validated.mode,
          provider: validated.provider,
          category: validated.category,
          version: validated.version,
          example: validated.example,
          instructionsLoaded: false,
        });
        this.skillDirs.set(validated.name, folderPath);
      } catch (err) {
        this.rejectedSkills.push({ folder: ent.name, error: err instanceof Error ? err.message : String(err) });
      }
    }
  }

  has(skillName) {
    return this.entries.has(skillName);
  }

  getMetadata(skillName) {
    const entry = this.entries.get(skillName);
    if (!entry) return null;
    const lv = this.lastVerifiedMap.get(skillName) || null;
    return {
      ...entry,
      enabled: !this.disabledSet.has(skillName),
      instructionsLoaded: this.loadedInstructionsCache.has(skillName),
      lastVerifiedAt: lv?.at ?? null,
      lastStatus: lv?.status ?? null,
    };
  }

  listCatalog() {
    return Array.from(this.entries.keys()).map((name) => this.getMetadata(name));
  }

  isEnabled(skillName) {
    return this.entries.has(skillName) && !this.disabledSet.has(skillName);
  }

  setSkillEnabled(skillName, enabled) {
    if (!this.entries.has(skillName)) {
      return { ok: false, error: `Unknown skill: ${skillName}` };
    }
    if (enabled) {
      this.disabledSet.delete(skillName);
    } else {
      this.disabledSet.add(skillName);
    }
    this._savePrefs();
    return { ok: true, skill: this.getMetadata(skillName) };
  }

  isPublicLookupsEnabled() {
    return Boolean(this.publicLookupsEnabled);
  }

  setPublicLookupsEnabled(enabled) {
    this.publicLookupsEnabled = Boolean(enabled);
    this._savePrefs();
    return { ok: true, publicLookupsEnabled: this.publicLookupsEnabled };
  }

  recordStatus(skillName, status, at = Date.now()) {
    if (!this.entries.has(skillName)) return;
    this.lastVerifiedMap.set(skillName, { at, status: String(status || 'unknown') });
  }

  /**
   * Lazily reads SKILL.md instruction body ONLY when the skill is selected.
   */
  loadInstructions(skillName) {
    if (!this.entries.has(skillName)) return null;
    if (this.loadedInstructionsCache.has(skillName)) {
      return this.loadedInstructionsCache.get(skillName);
    }
    const dir = this.skillDirs.get(skillName);
    const skillFile = path.join(dir, 'SKILL.md');
    const st = fs.lstatSync(skillFile);
    if (st.isSymbolicLink() || st.size > MAX_SKILL_FILE_BYTES) {
      throw new Error('Unsafe SKILL.md file during lazy load.');
    }
    const raw = fs.readFileSync(skillFile, 'utf8');
    const validated = validateSkillManifest({
      folderName: skillName,
      rawMarkdown: raw,
      byteLength: st.size,
    });
    this.loadedInstructionsCache.set(skillName, validated.body);
    return validated.body;
  }

  /**
   * Lazily reads a bounded reference/asset file strictly inside the skill package.
   */
  loadReference(skillName, relPath) {
    const dir = this.skillDirs.get(skillName);
    if (!dir) {
      throw new Error(`Unknown skill: ${skillName}`);
    }
    const full = resolveSkillResource(dir, relPath);
    return fs.readFileSync(full, 'utf8');
  }
}
