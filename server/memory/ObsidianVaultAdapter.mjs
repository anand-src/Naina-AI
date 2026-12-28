import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { formatLocalDayKey, formatLocalIsoWithOffset } from './MemoryRetriever.mjs';
import { detectSensitiveOrForbiddenMemory, MAX_DAILY_SUMMARY_LEN } from './MemorySafety.mjs';

export const MANAGED_ROOT_NAME = 'Naina Brain';
export const MANAGED_START_MARKER = '<!-- naina:managed:start -->';
export const MANAGED_END_MARKER = '<!-- naina:managed:end -->';

export const CATEGORY_TO_FOLDER = Object.freeze({
  profile: 'Personal',
  preferences: 'Preferences',
  routines: 'Preferences',
  study: 'Studies',
  projects: 'Projects',
  daily: 'Daily',
  weekly: 'Weekly',
  tasks: 'Tasks',
  conversations: 'Conversations',
  goals: 'Goals',
  knowledge: 'Knowledge',
  dates: 'Important Dates',
  decisions: 'Decisions',
  archive: 'Archive',
});

export const APPROVED_FOLDERS = Object.freeze([
  'Personal',
  'Profile',
  'Preferences',
  'Studies',
  'Projects',
  'Conversations',
  'Daily',
  'Weekly',
  'Tasks',
  'Goals',
  'Knowledge',
  'Important Dates',
  'Decisions',
  'Archive',
]);

const RESERVED_WIN_NAMES = new Set([
  'con', 'prn', 'aux', 'nul',
  'com1', 'com2', 'com3', 'com4', 'com5', 'com6', 'com7', 'com8', 'com9',
  'lpt1', 'lpt2', 'lpt3', 'lpt4', 'lpt5', 'lpt6', 'lpt7', 'lpt8', 'lpt9',
]);

// Common OneDrive / Windows conflict-copy naming patterns
const CONFLICT_COPY_RE =
  /(?:\s*\(\d+\)|-copy\b|-conflict\b|-[A-Z0-9]{4,}-(?:PC|DESKTOP|LAPTOP)[A-Z0-9-]*)\.md$/i;

// Win32 FILE_ATTRIBUTE flags for OneDrive cloud-only / recalled placeholders
const ATTR_OFFLINE = 0x1000;
const ATTR_RECALL_ON_OPEN = 0x40000;
const ATTR_RECALL_ON_DATA_ACCESS = 0x400000;
const ATTR_REPARSE_POINT = 0x400;

function sha256(text) {
  return crypto.createHash('sha256').update(String(text ?? ''), 'utf8').digest('hex');
}

function isSubpath(childPath, parentPath) {
  const rel = path.relative(path.resolve(parentPath), path.resolve(childPath));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function hasAdsOrControlChars(segment) {
  return /[:\0-\x1f<>|"?*]/.test(String(segment ?? ''));
}

function safeSlug(raw, fallback = 'note') {
  const ascii = String(raw ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  const candidate = ascii || fallback;
  return RESERVED_WIN_NAMES.has(candidate) ? `naina-${candidate}` : candidate;
}

function escapeYaml(val) {
  return JSON.stringify(String(val ?? ''));
}

export function buildManagedFilename({ category, normalizedKey, nainaId, dayKey }) {
  if ((category === 'daily' || category === 'weekly') && dayKey) {
    return `${String(dayKey).replace(/[^A-Za-z0-9_-]/g, '')}.md`;
  }
  const shortId = String(nainaId || '').replace(/[^a-z0-9]/gi, '').slice(0, 8) || 'item';
  const slug = safeSlug(normalizedKey, category || 'note');
  // Never place private user values inside filenames; use sanitized topic slug + stable short ID.
  return `${slug}-${shortId}.md`;
}

export function buildHeading(category, normalizedKey, dayKey) {
  if (category === 'daily' && dayKey) return `Daily Summary — ${dayKey}`;
  if (category === 'weekly' && dayKey) return `Weekly Summary — ${dayKey}`;
  const nice = String(normalizedKey || category || 'Memory')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
  return nice;
}

export function parseFrontmatterAndBody(rawContent) {
  const content = String(rawContent ?? '').replace(/\r\n/g, '\n');
  if (!content.startsWith('---\n')) {
    return { frontmatter: {}, body: content, hasFrontmatter: false };
  }
  const endIdx = content.indexOf('\n---\n', 4);
  if (endIdx === -1) {
    return { frontmatter: {}, body: content, hasFrontmatter: false };
  }
  const fmBlock = content.slice(4, endIdx);
  const body = content.slice(endIdx + 5);
  const frontmatter = {};
  for (const line of fmBlock.split('\n')) {
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim();
    const rawVal = line.slice(colon + 1).trim();
    if (!key) continue;
    if (rawVal === 'true') {
      frontmatter[key] = true;
    } else if (rawVal === 'false') {
      frontmatter[key] = false;
    } else if (/^-?\d+$/.test(rawVal)) {
      frontmatter[key] = Number(rawVal);
    } else if (rawVal.startsWith('"') && rawVal.endsWith('"')) {
      try {
        frontmatter[key] = JSON.parse(rawVal);
      } catch {
        frontmatter[key] = rawVal.slice(1, -1);
      }
    } else {
      frontmatter[key] = rawVal;
    }
  }
  return { frontmatter, body, hasFrontmatter: true };
}

export function extractManagedBlock(body) {
  const s = body.indexOf(MANAGED_START_MARKER);
  const e = body.indexOf(MANAGED_END_MARKER);
  if (s === -1 || e === -1 || e < s) {
    return {
      found: false,
      before: '',
      managed: body.trim(),
      after: '',
    };
  }
  return {
    found: true,
    before: body.slice(0, s),
    managed: body.slice(s + MANAGED_START_MARKER.length, e).trim(),
    after: body.slice(e + MANAGED_END_MARKER.length),
  };
}

export function hasCustomUserTextOutsideMarkers(rawContent) {
  const parsed = parseFrontmatterAndBody(rawContent);
  const block = extractManagedBlock(parsed.body);
  if (!block.found) return false;
  // Ignore the auto-generated single `# Heading` line right above the marker
  const beforeStripped = block.before
    .split('\n')
    .filter((line) => {
      const t = line.trim();
      return t.length > 0 && !t.startsWith('# ');
    })
    .join('\n')
    .trim();
  const afterStripped = block.after.trim();
  return beforeStripped.length > 0 || afterStripped.length > 0;
}

export function renderManagedMarkdown({
  nainaId,
  category,
  layer = 'semantic',
  normalizedKey,
  displayValue,
  source = 'voice',
  revision = 1,
  status = 'active',
  confidence = 1.0,
  verificationState = 'verified',
  tags = [],
  related = [],
  revisions = [],
  createdAt,
  updatedAt,
  dueDate = null,
  completed = null,
  dayKey = null,
  existingContent = null,
}) {
  const cleanTags = Array.isArray(tags) ? tags.filter(Boolean).slice(0, 10) : [];
  const cleanRelated = Array.isArray(related) ? related.filter(Boolean).slice(0, 8) : [];
  const fmLines = [
    '---',
    `naina_id: ${escapeYaml(nainaId)}`,
    `type: ${escapeYaml(category)}`,
    `layer: ${escapeYaml(layer || 'semantic')}`,
    `topic: ${escapeYaml(normalizedKey)}`,
    `source: ${escapeYaml(source)}`,
    `confidence: ${Number(confidence || 1.0).toFixed(2)}`,
    `verification_state: ${escapeYaml(verificationState || 'verified')}`,
    `revision: ${Number(revision) || 1}`,
    `status: ${escapeYaml(status)}`,
    `tags: [${cleanTags.map((t) => escapeYaml(t)).join(', ')}]`,
    `related: [${cleanRelated.map((r) => escapeYaml(r)).join(', ')}]`,
    `created_at: ${escapeYaml(formatLocalIsoWithOffset(createdAt))}`,
    `updated_at: ${escapeYaml(formatLocalIsoWithOffset(updatedAt))}`,
  ];
  if (category === 'tasks') {
    fmLines.push(`due_date: ${dueDate ? escapeYaml(dueDate) : '""'}`);
    fmLines.push(`completed: ${completed === true ? 'true' : 'false'}`);
  }
  if ((category === 'daily' || category === 'weekly') && dayKey) {
    fmLines.push(`day_key: ${escapeYaml(dayKey)}`);
  }
  fmLines.push('managed_by: "naina-brain"');
  fmLines.push('---');

  const heading = buildHeading(category, normalizedKey, dayKey);
  const managedLines = [String(displayValue ?? '').trim()];
  if (cleanRelated.length > 0) {
    managedLines.push('', `Related: ${cleanRelated.map((r) => `[[${String(r).replace(/[[\]]/g, '')}]]`).join(' · ')}`);
  }
  if (Array.isArray(revisions) && revisions.length > 0) {
    managedLines.push('', '### Revision History');
    for (const rev of revisions.slice(0, 3)) {
      managedLines.push(`- r${rev.revision} (${rev.reason || 'updated'}): ${String(rev.prevValue || '').slice(0, 100)}`);
    }
  }
  const managedSection = `${MANAGED_START_MARKER}\n${managedLines.join('\n')}\n${MANAGED_END_MARKER}`;

  if (existingContent) {
    const parsed = parseFrontmatterAndBody(existingContent);
    const block = extractManagedBlock(parsed.body);
    if (block.found) {
      // Preserve ALL user additions outside the managed markers intact!
      const nextBody = `${block.before}${managedSection}${block.after}`;
      return `${fmLines.join('\n')}\n\n${nextBody.replace(/^\n+/, '')}${nextBody.endsWith('\n') ? '' : '\n'}`;
    }
  }

  return `${fmLines.join('\n')}\n\n# ${heading}\n\n${managedSection}\n`;
}

export function stripManagedBlockForForget({ existingContent, nainaId, category, normalizedKey, updatedAt }) {
  const parsed = parseFrontmatterAndBody(existingContent);
  const block = extractManagedBlock(parsed.body);
  const fmLines = [
    '---',
    `naina_id: ${escapeYaml(nainaId)}`,
    `type: ${escapeYaml(category)}`,
    `topic: ${escapeYaml(normalizedKey)}`,
    `status: "forgotten"`,
    `updated_at: ${escapeYaml(formatLocalIsoWithOffset(updatedAt))}`,
    'managed_by: "naina-brain"',
    '---',
  ];
  const keptBefore = block.before.trimEnd();
  const keptAfter = block.after.trimStart();
  const keptParts = [keptBefore, keptAfter].filter((p) => p.length > 0);
  return `${fmLines.join('\n')}\n\n${keptParts.join('\n\n')}\n`;
}

export function defaultIsCloudPlaceholder(filePath) {
  if (process.platform !== 'win32') return false;
  try {
    const out = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `[int][System.IO.File]::GetAttributes($env:NAINA_CHECK_PATH)`,
      ],
      {
        env: { ...process.env, NAINA_CHECK_PATH: filePath },
        encoding: 'utf8',
        timeout: 1500,
        windowsHide: true,
      }
    ).trim();
    const attrs = Number(out);
    if (!Number.isFinite(attrs)) return false;
    return Boolean(
      attrs & (ATTR_OFFLINE | ATTR_RECALL_ON_OPEN | ATTR_RECALL_ON_DATA_ACCESS)
    );
  } catch {
    return false;
  }
}

export class ObsidianVaultAdapter {
  constructor(options = {}) {
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.isCloudPlaceholderFn = options.isCloudPlaceholderFn ?? defaultIsCloudPlaceholder;
    this.faultInjector = options.faultInjector ?? null; // Test-only hook for simulated crash/lock
    this._writeChain = Promise.resolve();
    this._watcher = null;
    this._watchedDir = null;
    this._watchTimer = null;
  }

  _serialize(fn) {
    const next = this._writeChain.then(fn, fn);
    this._writeChain = next.catch(() => {});
    return next;
  }

  _assertNotSymlinkOrReparse(targetPath, label = 'path') {
    const st = fs.lstatSync(targetPath);
    if (st.isSymbolicLink()) {
      throw new Error(`Security block: ${label} is a symlink or junction.`);
    }
    return st;
  }

  /**
   * Validates that vaultPath is a real directory containing a direct `.obsidian` child directory.
   * Never creates `.obsidian`, never reads private user notes, and detects parent-folder selection clearly.
   */
  validateVaultRoot(rawVaultPath) {
    if (!rawVaultPath || typeof rawVaultPath !== 'string' || !rawVaultPath.trim()) {
      return { ok: false, code: 'invalid_path', error: 'Choose an Obsidian vault folder first.' };
    }
    const trimmed = rawVaultPath.trim();
    if (trimmed.includes('\0') || trimmed.includes('..')) {
      return { ok: false, code: 'path_traversal', error: 'Invalid vault path.' };
    }
    const resolved = path.resolve(trimmed);
    // Reject ADS colons beyond Windows drive prefix like "C:\"
    const afterDrive = resolved.replace(/^[A-Za-z]:\\/, '');
    if (afterDrive.includes(':')) {
      return { ok: false, code: 'ads_rejected', error: 'Alternate data streams are not allowed.' };
    }
    if (!fs.existsSync(resolved)) {
      return { ok: false, code: 'vault_missing', error: 'Vault folder is missing or temporarily unavailable.' };
    }
    let st;
    try {
      st = this._assertNotSymlinkOrReparse(resolved, 'vault root');
    } catch (err) {
      return { ok: false, code: 'reparse_escape', error: err.message };
    }
    if (!st.isDirectory()) {
      return { ok: false, code: 'not_a_directory', error: 'Selected path is not a folder.' };
    }

    // Never treat the internal `.obsidian` settings folder itself as a vault root.
    if (path.basename(resolved).toLowerCase() === '.obsidian') {
      return {
        ok: false,
        code: 'obsidian_internal_dir',
        error: 'Do not select the .obsidian folder itself — choose its parent Obsidian vault folder instead.',
      };
    }

    const obsidianDir = path.join(resolved, '.obsidian');
    let hasObsidian = false;
    try {
      if (fs.existsSync(obsidianDir)) {
        const obsStat = fs.lstatSync(obsidianDir);
        hasObsidian = obsStat.isDirectory() && !obsStat.isSymbolicLink();
      }
    } catch {
      hasObsidian = false;
    }

    if (!hasObsidian) {
      // Helpfully check 1-level child directories ONLY for `.obsidian` folder presence (never read notes!).
      const suggestedChildren = [];
      try {
        const entries = fs.readdirSync(resolved, { withFileTypes: true });
        for (const ent of entries) {
          if (!ent.isDirectory() || ent.isSymbolicLink() || ent.name.startsWith('.')) continue;
          const childPath = path.join(resolved, ent.name);
          const childObs = path.join(childPath, '.obsidian');
          if (fs.existsSync(childObs)) {
            try {
              const obsSt = fs.lstatSync(childObs);
              if (obsSt.isDirectory() && !obsSt.isSymbolicLink()) {
                suggestedChildren.push({
                  vaultPath: fs.realpathSync(childPath),
                  label: ent.name,
                });
              }
            } catch {
              // ignore unreadable child
            }
          }
          if (suggestedChildren.length >= 10) break;
        }
      } catch {
        // ignore
      }
      const suggestedChildName = suggestedChildren.length === 1 ? suggestedChildren[0].label : null;
      return {
        ok: false,
        code: 'missing_obsidian_dir',
        suggestedChildName,
        suggestedChildren,
        hasSingleChildCandidate: suggestedChildren.length === 1,
        error:
          suggestedChildren.length === 1
            ? `This parent folder does not contain .obsidian. Connect the child vault folder "${suggestedChildren[0].label}" instead.`
            : suggestedChildren.length > 1
              ? `Found ${suggestedChildren.length} Obsidian vaults inside this folder. Choose which one to connect.`
              : 'Selected folder does not contain a .obsidian directory. Choose your actual Obsidian vault folder.',
      };
    }

    let realVault;
    try {
      realVault = fs.realpathSync(resolved);
    } catch {
      return { ok: false, code: 'vault_unreadable', error: 'Could not resolve vault path.' };
    }
    return {
      ok: true,
      vaultPath: realVault,
      vaultLabel: path.basename(realVault) || realVault,
      disclosure:
        'Notes saved in "Naina Brain/" are readable plaintext Markdown and may sync through OneDrive if this folder is inside OneDrive. Connecting does NOT export existing encrypted memories or share vault notes with Gemini.',
    };
  }

  resolveSafeManagedPath(vaultPath, relPathFromBrain) {
    const check = this.validateVaultRoot(vaultPath);
    if (!check.ok) {
      throw new Error(check.error);
    }
    const relRaw = String(relPathFromBrain ?? '').replace(/\\/g, '/').trim();
    if (!relRaw || relRaw.startsWith('/') || /^[A-Za-z]:/.test(relRaw)) {
      throw new Error('Absolute paths are not allowed inside Naina Brain.');
    }
    const parts = relRaw.split('/').filter(Boolean);
    const allowResearchDepth =
      parts.length === 3 &&
      (parts[0] === 'Knowledge' || parts[0] === 'Studies' || parts[0] === 'Projects') &&
      parts[1] === 'Research';
    if (parts.length === 0 || (parts.length > 2 && !allowResearchDepth)) {
      throw new Error('Invalid managed note path depth.');
    }
    for (const part of parts) {
      if (part === '.' || part === '..' || part.startsWith('.') || hasAdsOrControlChars(part)) {
        throw new Error('Unsafe path segment rejected.');
      }
      const baseNoExt = part.replace(/\.md$/i, '').toLowerCase();
      if (RESERVED_WIN_NAMES.has(baseNoExt)) {
        throw new Error('Reserved Windows filename rejected.');
      }
      if (/[. ]$/.test(part)) {
        throw new Error('Trailing dot or space in filename rejected.');
      }
    }
    if (parts.length >= 2 && !APPROVED_FOLDERS.includes(parts[0])) {
      throw new Error(`Unapproved Naina Brain subfolder: ${parts[0]}`);
    }
    if (!parts[parts.length - 1].toLowerCase().endsWith('.md')) {
      throw new Error('Only Markdown (.md) notes are permitted inside Naina Brain.');
    }

    const brainRoot = path.join(check.vaultPath, MANAGED_ROOT_NAME);
    const fullTarget = path.resolve(brainRoot, ...parts);
    if (!isSubpath(fullTarget, brainRoot)) {
      throw new Error('Path traversal outside Naina Brain rejected.');
    }

    // Check existing segments for symlinks/junctions & nested .obsidian vaults
    let cursor = brainRoot;
    if (fs.existsSync(brainRoot)) {
      this._assertNotSymlinkOrReparse(brainRoot, MANAGED_ROOT_NAME);
      if (fs.existsSync(path.join(brainRoot, '.obsidian'))) {
        throw new Error('Nested .obsidian vault detected inside Naina Brain.');
      }
      const realBrain = fs.realpathSync(brainRoot);
      if (!isSubpath(realBrain, check.vaultPath)) {
        throw new Error('Naina Brain escapes vault root.');
      }
    }
    for (let i = 0; i < parts.length; i++) {
      cursor = path.join(cursor, parts[i]);
      if (fs.existsSync(cursor)) {
        this._assertNotSymlinkOrReparse(cursor, parts[i]);
        if (i === 0 && fs.existsSync(path.join(cursor, '.obsidian'))) {
          throw new Error('Nested .obsidian vault detected inside managed subfolder.');
        }
        const realCursor = fs.realpathSync(cursor);
        if (!isSubpath(realCursor, brainRoot)) {
          throw new Error('Managed path escapes Naina Brain via link.');
        }
      }
    }
    return {
      vaultPath: check.vaultPath,
      brainRoot,
      fullPath: fullTarget,
      relPath: parts.join('/'),
    };
  }

  _atomicWriteWithReadback(fullPath, content, expectedHash = null, metaCheck = {}) {
    const dir = path.dirname(fullPath);
    fs.mkdirSync(dir, { recursive: true });
    this._assertNotSymlinkOrReparse(dir, path.basename(dir));

    if (fs.existsSync(fullPath)) {
      this._assertNotSymlinkOrReparse(fullPath, path.basename(fullPath));
      if (this.isCloudPlaceholderFn(fullPath)) {
        return {
          ok: false,
          code: 'cloud_placeholder',
          error: 'Note is an OneDrive cloud-only placeholder; skipped to avoid silent download.',
        };
      }
      const existing = fs.readFileSync(fullPath, 'utf8');
      const existingHash = sha256(existing.replace(/\r\n/g, '\n'));
      if (expectedHash && existingHash !== expectedHash) {
        return {
          ok: false,
          code: 'conflict',
          existingContent: existing,
          existingHash,
          error: 'Note was modified externally in Obsidian before this write.',
        };
      }
    }

    if (typeof this.faultInjector === 'function') {
      this.faultInjector({ stage: 'before_write', fullPath, ...metaCheck });
    }

    const tmpName = `.naina-tmp-${crypto.randomUUID()}`;
    const tmpPath = path.join(dir, tmpName);
    const fd = fs.openSync(tmpPath, 'w', 0o600);
    try {
      const buf = Buffer.from(content, 'utf8');
      fs.writeSync(fd, buf, 0, buf.length);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }

    if (typeof this.faultInjector === 'function') {
      this.faultInjector({ stage: 'before_rename', fullPath, tmpPath, ...metaCheck });
    }

    try {
      fs.renameSync(tmpPath, fullPath);
    } catch (err) {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // Ignore cleanup failure
      }
      throw err;
    }

    // Verified readback after atomic rename
    const readback = fs.readFileSync(fullPath, 'utf8');
    const normalizedExpected = content.replace(/\r\n/g, '\n');
    const normalizedActual = readback.replace(/\r\n/g, '\n');
    if (normalizedActual !== normalizedExpected) {
      return {
        ok: false,
        code: 'readback_mismatch',
        error: 'Verified readback did not match written Markdown content.',
      };
    }

    return {
      ok: true,
      diskConfirmed: true,
      cloudSyncStatus: 'local_disk_only',
      contentHash: sha256(normalizedActual),
    };
  }

  /**
   * Writes or updates ONE managed note inside `Naina Brain/<Folder>/`.
   * Re-runs `beforeWriteGuard()` immediately before touching disk to obey epoch/private/tombstone checks.
   */
  async writeManagedNote({
    vaultPath,
    nainaId,
    category,
    layer = 'semantic',
    normalizedKey,
    displayValue,
    source = 'voice',
    revision = 1,
    status = 'active',
    confidence = 1.0,
    verificationState = 'verified',
    tags = [],
    related = [],
    revisions = [],
    createdAt,
    updatedAt,
    dueDate = null,
    completed = null,
    dayKey = null,
    existingRelPath = null,
    expectedHash = null,
    beforeWriteGuard = null,
  }) {
    return this._serialize(async () => {
      if (typeof beforeWriteGuard === 'function') {
        const guard = beforeWriteGuard();
        if (guard && guard.allowed === false) {
          return { ok: false, code: guard.code || 'aborted', error: guard.error || 'Write aborted.' };
        }
      }

      const structuredCategories = new Set(['daily', 'weekly', 'projects', 'decisions', 'conversations']);
      const isStructured = structuredCategories.has(category) && String(displayValue || '').length > 240;
      if (isStructured) {
        if (String(displayValue || '').length > MAX_DAILY_SUMMARY_LEN) {
          return { ok: false, code: 'summary_too_long', error: 'Note body exceeds max length.' };
        }
        for (const line of String(displayValue || '').split('\n')) {
          const t = line.trim();
          if (!t) continue;
          const sg = detectSensitiveOrForbiddenMemory(t.slice(0, 240));
          if (sg.blocked && sg.reason !== 'value_too_long') {
            return { ok: false, code: sg.reason, error: sg.message };
          }
        }
      } else {
        const secretGuard = detectSensitiveOrForbiddenMemory(displayValue);
        if (secretGuard.blocked) {
          return { ok: false, code: secretGuard.reason, error: secretGuard.message };
        }
      }

      const folder = status === 'archived' ? 'Archive' : CATEGORY_TO_FOLDER[category] || 'Preferences';
      const filename = buildManagedFilename({ category, normalizedKey, nainaId, dayKey });
      const relPath =
        status === 'archived' && !String(existingRelPath || '').startsWith('Archive/')
          ? `Archive/${filename}`
          : existingRelPath || `${folder}/${filename}`;

      let resolved;
      try {
        resolved = this.resolveSafeManagedPath(vaultPath, relPath);
      } catch (err) {
        const isMissing = /missing|unavailable/i.test(err.message);
        return {
          ok: false,
          code: isMissing ? 'vault_missing' : 'security_block',
          pendingSync: isMissing,
          error: err.message,
        };
      }

      let existingContent = null;
      if (fs.existsSync(resolved.fullPath)) {
        try {
          if (this.isCloudPlaceholderFn(resolved.fullPath)) {
            return {
              ok: false,
              code: 'cloud_placeholder',
              pendingSync: true,
              error: 'Existing note is cloud-only in OneDrive; skipped silently.',
            };
          }
          existingContent = fs.readFileSync(resolved.fullPath, 'utf8');
        } catch (err) {
          return {
            ok: false,
            code: 'file_locked',
            pendingSync: true,
            error: `Could not read existing note: ${err.message}`,
          };
        }
      }

      const rendered = renderManagedMarkdown({
        nainaId,
        category,
        layer,
        normalizedKey,
        displayValue,
        source,
        revision,
        status,
        confidence,
        verificationState,
        tags,
        related,
        revisions,
        createdAt: createdAt || this.nowFn(),
        updatedAt: updatedAt || this.nowFn(),
        dueDate,
        completed,
        dayKey: dayKey || (category === 'daily' ? formatLocalDayKey(updatedAt || this.nowFn()) : null),
        existingContent,
      });

      // Second race check immediately before creating folders & writing disk bytes
      if (typeof beforeWriteGuard === 'function') {
        const guard = beforeWriteGuard();
        if (guard && guard.allowed === false) {
          return { ok: false, code: guard.code || 'aborted', error: guard.error || 'Write aborted.' };
        }
      }

      try {
        const res = this._atomicWriteWithReadback(resolved.fullPath, rendered, expectedHash, {
          nainaId,
          relPath: resolved.relPath,
        });
        if (!res.ok) return { ...res, relPath: resolved.relPath, folder };
        return {
          ...res,
          relPath: resolved.relPath,
          folder,
          fullPath: resolved.fullPath,
          rendered,
        };
      } catch (err) {
        const code = err?.code === 'EBUSY' || err?.code === 'EPERM' || err?.code === 'EACCES'
          ? 'file_locked'
          : err?.code === 'ENOENT'
            ? 'vault_missing'
            : 'write_failed';
        return {
          ok: false,
          code,
          pendingSync: true,
          relPath: resolved.relPath,
          folder,
          error: err.message,
        };
      }
    });
  }

  /**
   * Safely forgets a note:
   * - If the file has NO user additions outside managed markers, delete the file.
   * - If the user wrote extra notes outside the markers, strip ONLY the managed block and mark forgotten.
   */
  async forgetManagedNote({ vaultPath, relPath, nainaId, category, normalizedKey }) {
    return this._serialize(async () => {
      if (!relPath) return { ok: true, action: 'no_file' };
      let resolved;
      try {
        resolved = this.resolveSafeManagedPath(vaultPath, relPath);
      } catch (err) {
        return { ok: false, code: 'vault_unavailable', error: err.message };
      }
      if (!fs.existsSync(resolved.fullPath)) {
        return { ok: true, action: 'already_absent', relPath: resolved.relPath };
      }
      if (this.isCloudPlaceholderFn(resolved.fullPath)) {
        return {
          ok: false,
          code: 'cloud_placeholder',
          error: 'Cloud-only placeholder was not downloaded or deleted silently.',
        };
      }
      const existing = fs.readFileSync(resolved.fullPath, 'utf8');
      if (hasCustomUserTextOutsideMarkers(existing)) {
        const stripped = stripManagedBlockForForget({
          existingContent: existing,
          nainaId,
          category,
          normalizedKey,
          updatedAt: this.nowFn(),
        });
        const wr = this._atomicWriteWithReadback(resolved.fullPath, stripped, null, {
          nainaId,
          action: 'strip_for_forget',
        });
        if (!wr.ok) return wr;
        return {
          ok: true,
          action: 'stripped_preserved_user_notes',
          relPath: resolved.relPath,
        };
      }

      fs.unlinkSync(resolved.fullPath);
      return {
        ok: true,
        action: 'deleted_file',
        relPath: resolved.relPath,
        existsAfter: fs.existsSync(resolved.fullPath),
      };
    });
  }

  async updateHomeIndex({ vaultPath, activeEntries }) {
    return this._serialize(async () => {
      const check = this.validateVaultRoot(vaultPath);
      if (!check.ok) return { ok: false, code: check.code, error: check.error };
      const brainRoot = path.join(check.vaultPath, MANAGED_ROOT_NAME);
      if (!fs.existsSync(brainRoot)) {
        return { ok: true, skipped: true }; // Never create Naina Brain on connect or empty list
      }
      const resolved = this.resolveSafeManagedPath(vaultPath, 'Home.md');
      const existingHome = fs.existsSync(resolved.fullPath) ? fs.readFileSync(resolved.fullPath, 'utf8') : null;
      const visibleEntries = activeEntries
        .filter((e) => e && e.relPath && e.syncState !== 'missing_external' && !e.archived)
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

      const formatLink = (item) => {
        const linkTarget = String(item.relPath).replace(/\.md$/i, '');
        const label = String(item.normalizedKey || item.category).replace(/[_-]+/g, ' ');
        return `- [[${linkTarget}|${label}]] — ${String(item.displayValue || '').replace(/\n+/g, ' ').slice(0, 90)}`;
      };

      const projects = visibleEntries.filter((e) => e.category === 'projects');
      const tasks = visibleEntries.filter((e) => e.category === 'tasks' && e.completed !== true);
      const decisions = visibleEntries.filter((e) => e.category === 'decisions');
      const studies = visibleEntries.filter((e) => e.category === 'study');
      const dates = visibleEntries.filter((e) => e.category === 'dates');
      const knowledge = visibleEntries.filter((e) => e.category === 'knowledge' || e.category === 'goals');
      const recent = visibleEntries.slice(0, 6);

      const managedLines = [];
      const addSection = (title, list) => {
        if (list.length === 0) return;
        managedLines.push(`## ${title}`);
        for (const item of list.slice(0, 8)) managedLines.push(formatLink(item));
        managedLines.push('');
      };
      addSection('Recent Memories', recent);
      addSection('Active Projects', projects);
      addSection('Pending Tasks', tasks);
      addSection('Study Progress', studies);
      addSection('Recent Decisions', decisions);
      addSection('Important Dates', dates);
      addSection('Recently Updated Knowledge & Goals', knowledge);
      if (managedLines.length === 0) {
        managedLines.push('No active Second Brain notes synced yet.');
      }

      const managedInner = managedLines.join('\n').trim();
      const managedBlock = `${MANAGED_START_MARKER}\n${managedInner}\n${MANAGED_END_MARKER}`;
      const fm = [
        '---',
        'managed_by: "naina-brain"',
        `updated_at: ${escapeYaml(formatLocalIsoWithOffset(this.nowFn()))}`,
        '---',
      ].join('\n');

      let content;
      if (existingHome) {
        const parsed = parseFrontmatterAndBody(existingHome);
        const block = extractManagedBlock(parsed.body);
        if (block.found) {
          if (block.managed === managedInner) {
            return { ok: true, skippedUnchanged: true };
          }
          content = `${fm}\n\n${block.before}${managedBlock}${block.after}`;
        } else {
          content = `${fm}\n\n# Naina Brain\n\n> Managed by Naina AI. You may add personal notes outside \`naina:managed\` blocks.\n\n${managedBlock}\n`;
        }
      } else {
        content = `${fm}\n\n# Naina Brain\n\n> Managed by Naina AI. You may add personal notes outside \`naina:managed\` blocks.\n\n${managedBlock}\n`;
      }
      return this._atomicWriteWithReadback(resolved.fullPath, content, null, { action: 'home_index' });
    });
  }

  /**
   * Scans ONLY approved subfolders inside `Naina Brain/` — NEVER touches parent vault notes or `.obsidian`.
   */
  scanManagedFolder(vaultPath) {
    const check = this.validateVaultRoot(vaultPath);
    if (!check.ok) {
      return { ok: false, vaultAvailable: false, code: check.code, error: check.error, notes: [], skippedPlaceholders: [], securitySkipped: [] };
    }
    const brainRoot = path.join(check.vaultPath, MANAGED_ROOT_NAME);
    if (!fs.existsSync(brainRoot)) {
      return {
        ok: true,
        vaultAvailable: true,
        brainExists: false,
        notes: [],
        skippedPlaceholders: [],
        securitySkipped: [],
      };
    }
    try {
      this._assertNotSymlinkOrReparse(brainRoot, MANAGED_ROOT_NAME);
      if (fs.existsSync(path.join(brainRoot, '.obsidian'))) {
        return {
          ok: false,
          vaultAvailable: false,
          code: 'nested_vault',
          error: 'Nested .obsidian vault detected inside Naina Brain; sync halted for safety.',
          notes: [],
          skippedPlaceholders: [],
          securitySkipped: [],
        };
      }
    } catch (err) {
      return {
        ok: false,
        vaultAvailable: false,
        code: 'reparse_escape',
        error: err.message,
        notes: [],
        skippedPlaceholders: [],
        securitySkipped: [],
      };
    }

    const notes = [];
    const skippedPlaceholders = [];
    const securitySkipped = [];

    for (const folder of APPROVED_FOLDERS) {
      const folderPath = path.join(brainRoot, folder);
      if (!fs.existsSync(folderPath)) continue;
      let folderStat;
      try {
        folderStat = this._assertNotSymlinkOrReparse(folderPath, folder);
      } catch (err) {
        securitySkipped.push({ relPath: folder, reason: err.message });
        continue;
      }
      if (!folderStat.isDirectory()) continue;
      if (fs.existsSync(path.join(folderPath, '.obsidian'))) {
        securitySkipped.push({ relPath: folder, reason: 'nested_vault' });
        continue;
      }

      let entries = [];
      try {
        entries = fs.readdirSync(folderPath, { withFileTypes: true });
      } catch {
        continue;
      }

      for (const ent of entries) {
        // Ignore hidden files, temp files, attachments, and non-markdown entries
        if (!ent.isFile() || ent.name.startsWith('.') || !ent.name.toLowerCase().endsWith('.md')) continue;
        if (hasAdsOrControlChars(ent.name)) {
          securitySkipped.push({ relPath: `${folder}/${ent.name}`, reason: 'unsafe_name' });
          continue;
        }
        const relPath = `${folder}/${ent.name}`;
        const fullPath = path.join(folderPath, ent.name);
        try {
          this._assertNotSymlinkOrReparse(fullPath, relPath);
          const realFile = fs.realpathSync(fullPath);
          if (!isSubpath(realFile, brainRoot)) {
            securitySkipped.push({ relPath, reason: 'symlink_escape' });
            continue;
          }
        } catch (err) {
          securitySkipped.push({ relPath, reason: err.message });
          continue;
        }

        if (this.isCloudPlaceholderFn(fullPath)) {
          skippedPlaceholders.push(relPath);
          continue;
        }

        let raw = '';
        try {
          raw = fs.readFileSync(fullPath, 'utf8');
        } catch {
          continue;
        }
        const normalized = raw.replace(/\r\n/g, '\n');
        const parsed = parseFrontmatterAndBody(normalized);
        const block = extractManagedBlock(parsed.body);
        if (!parsed.frontmatter.naina_id) continue; // Ignore unknown files without Naina ID

        notes.push({
          nainaId: String(parsed.frontmatter.naina_id),
          relPath,
          folder,
          fullPath,
          frontmatter: parsed.frontmatter,
          managedText: block.managed,
          isConflictCopy: CONFLICT_COPY_RE.test(ent.name),
          contentHash: sha256(normalized),
          mtimeMs: fs.statSync(fullPath).mtimeMs,
        });
      }
    }

    return {
      ok: true,
      vaultAvailable: true,
      brainExists: true,
      notes,
      skippedPlaceholders,
      securitySkipped,
    };
  }

  startWatching(vaultPath, onChange) {
    this.stopWatching();
    const check = this.validateVaultRoot(vaultPath);
    if (!check.ok) return false;
    const brainRoot = path.join(check.vaultPath, MANAGED_ROOT_NAME);
    if (!fs.existsSync(brainRoot)) return false;
    try {
      this._assertNotSymlinkOrReparse(brainRoot, MANAGED_ROOT_NAME);
      this._watcher = fs.watch(brainRoot, { recursive: true }, (_eventType, filename) => {
        if (!filename) return;
        const nameStr = String(filename);
        const base = path.basename(nameStr);
        if (base.startsWith('.') || base.toLowerCase() === 'home.md' || !nameStr.toLowerCase().endsWith('.md')) return;
        if (this._watchTimer) clearTimeout(this._watchTimer);
        this._watchTimer = setTimeout(() => {
          this._watchTimer = null;
          onChange?.(nameStr);
        }, 400);
      });
      this._watchedDir = brainRoot;
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Scans the OS Desktop directory up to 2 levels deep purely for `.obsidian` folders
   * (never reads note bodies, never hardcodes usernames or specific vault paths).
   */
  listDesktopVaultCandidates(desktopDir) {
    if (!desktopDir || typeof desktopDir !== 'string' || !fs.existsSync(desktopDir)) return [];
    const seen = new Set();
    const results = [];
    const pushIfValid = (dirPath, isNested = false, parentLabel = null) => {
      if (results.length >= 10) return;
      const check = this.validateVaultRoot(dirPath);
      if (check.ok && !seen.has(check.vaultPath)) {
        seen.add(check.vaultPath);
        results.push({
          vaultPath: check.vaultPath,
          vaultLabel: check.vaultLabel,
          relHint: isNested && parentLabel ? `Desktop\\${parentLabel}\\${check.vaultLabel}` : `Desktop\\${check.vaultLabel}`,
          isNested: Boolean(isNested),
          disclosure: check.disclosure,
        });
      }
    };
    try {
      const topEntries = fs.readdirSync(desktopDir, { withFileTypes: true });
      for (const ent of topEntries) {
        if (!ent.isDirectory() || ent.isSymbolicLink() || ent.name.startsWith('.')) continue;
        const level1 = path.join(desktopDir, ent.name);
        pushIfValid(level1, false, null);
        // Check 1 more level inside folders (e.g. Desktop/<Parent>/<Child>/.obsidian)
        try {
          const childEntries = fs.readdirSync(level1, { withFileTypes: true });
          for (const child of childEntries) {
            if (!child.isDirectory() || child.isSymbolicLink() || child.name.startsWith('.')) continue;
            pushIfValid(path.join(level1, child.name), true, ent.name);
          }
        } catch {
          // ignore inaccessible child dir
        }
      }
    } catch {
      // ignore inaccessible desktop dir
    }
    return results;
  }

  getBrainRootPath(vaultPath) {
    const check = this.validateVaultRoot(vaultPath);
    if (!check.ok) return check;
    const brainRoot = path.join(check.vaultPath, MANAGED_ROOT_NAME);
    if (!fs.existsSync(brainRoot)) {
      return { ok: false, code: 'no_notes_yet', error: 'Connected, no notes yet inside Naina Brain/.' };
    }
    try {
      this._assertNotSymlinkOrReparse(brainRoot, MANAGED_ROOT_NAME);
      const realBrain = fs.realpathSync(brainRoot);
      if (!isSubpath(realBrain, check.vaultPath)) {
        return { ok: false, code: 'security_block', error: 'Naina Brain path escapes vault root.' };
      }
      return { ok: true, brainRoot: realBrain, vaultLabel: check.vaultLabel };
    } catch (err) {
      return { ok: false, code: 'security_block', error: err.message };
    }
  }

  /**
   * Finds valid owner-created Markdown notes inside `Naina Brain/` folders that are
   * not yet registered in `vault_links`. Never reads outside `Naina Brain/` and never
   * auto-imports without explicit owner selection.
   */
  listUnlinkedImportableNotes(vaultPath, knownRelPaths = new Set(), knownNainaIds = new Set()) {
    const check = this.validateVaultRoot(vaultPath);
    if (!check.ok) return { ok: false, notes: [], error: check.error };
    const brainRoot = path.join(check.vaultPath, MANAGED_ROOT_NAME);
    if (!fs.existsSync(brainRoot)) return { ok: true, notes: [] };

    const folderToCategory = {
      Personal: 'profile',
      Profile: 'profile',
      Preferences: 'preferences',
      Studies: 'study',
      Projects: 'projects',
      Conversations: 'conversations',
      Daily: 'daily',
      Weekly: 'weekly',
      Tasks: 'tasks',
      Goals: 'goals',
      Knowledge: 'knowledge',
      'Important Dates': 'dates',
      Decisions: 'decisions',
      Archive: 'archive',
    };

    const candidates = [];
    for (const folder of APPROVED_FOLDERS) {
      const folderPath = path.join(brainRoot, folder);
      if (!fs.existsSync(folderPath)) continue;
      let entries = [];
      try {
        entries = fs.readdirSync(folderPath, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const ent of entries) {
        if (!ent.isFile() || ent.name.startsWith('.') || !ent.name.toLowerCase().endsWith('.md')) continue;
        if (hasAdsOrControlChars(ent.name) || CONFLICT_COPY_RE.test(ent.name)) continue;
        const relPath = `${folder}/${ent.name}`;
        if (knownRelPaths.has(relPath)) continue;
        const fullPath = path.join(folderPath, ent.name);
        try {
          this._assertNotSymlinkOrReparse(fullPath, relPath);
          if (this.isCloudPlaceholderFn(fullPath)) continue;
          const raw = fs.readFileSync(fullPath, 'utf8').replace(/\r\n/g, '\n');
          const parsed = parseFrontmatterAndBody(raw);
          const fmId = parsed.frontmatter.naina_id ? String(parsed.frontmatter.naina_id) : null;
          if (fmId && knownNainaIds.has(fmId)) continue;
          const block = extractManagedBlock(parsed.body);
          const bodyText = (block.found ? block.managed : parsed.body.trim())
            .replace(/^#+\s+.*$/gm, '')
            .trim()
            .slice(0, 240);
          if (!bodyText) continue;
          const sec = detectSensitiveOrForbiddenMemory(bodyText);
          if (sec.blocked) continue;
          candidates.push({
            relPath,
            folder,
            nainaId: fmId,
            category: folderToCategory[folder] || 'knowledge',
            normalizedKey: ent.name.replace(/\.md$/i, '').replace(/[^a-z0-9_]+/gi, '_').slice(0, 48) || 'imported_note',
            bodyText,
          });
        } catch {
          // Skip unsafe/unreadable note
        }
      }
    }
    return { ok: true, notes: candidates };
  }

  /**
   * Dedicated lossless full-conversation Markdown exporter to `Naina Brain/Conversations/`.
   * Never truncates content; splits large threads cleanly into linked parts, preserves manual
   * user text outside markers, detects external conflicts, and verifies readback message count
   * plus first/middle/final message integrity before returning `ok: true`.
   */
  async writeConversationArchive({
    vaultPath,
    conversation,
    messages = [],
    summary = null,
    prevMeta = null,
    maxBytesPerPart = 96 * 1024,
    maxMessagesPerPart = 400,
    yieldBetweenParts = true,
  } = {}) {
    if (!conversation || !conversation.conversationId) {
      return { ok: false, code: 'invalid_conversation', error: 'Conversation record is required.' };
    }
    if (conversation.isPrivate) {
      return { ok: false, code: 'private_session', error: 'Private conversations cannot be exported to Obsidian.' };
    }
    if (!Array.isArray(messages) || messages.length === 0) {
      return { ok: false, code: 'empty_conversation', error: 'Conversation has no finalized messages to export.' };
    }

    const totalMessages = messages.length;
    const formattedEntries = messages.map((m, idx) => {
      const who = m.role === 'assistant' ? 'Naina' : m.role === 'user' ? 'You' : 'System';
      const ts = formatLocalIsoWithOffset(m.createdAt || conversation.updatedAt || this.nowFn());
      const stateTag = m.completionState && m.completionState !== 'finalized' ? ` · _${m.completionState}_` : '';
      const bodyText = String(m.content ?? '');
      const seqNum = m.seq ?? idx + 1;
      return `### ${who} · ${ts}${stateTag}\n<!-- naina:msg:${seqNum} -->\n\n${bodyText}\n`;
    });

    // Partition cleanly into bounded parts without ever truncating a single message
    const partGroups = [];
    let currentIndices = [];
    let currentBytes = 0;
    const safeMaxBytes = Math.max(4096, Number(maxBytesPerPart) || 96 * 1024);
    const safeMaxMsgs = Math.max(10, Number(maxMessagesPerPart) || 400);

    for (let i = 0; i < formattedEntries.length; i++) {
      const entry = formattedEntries[i];
      const entryBytes = Buffer.byteLength(entry, 'utf8');
      if (
        currentIndices.length > 0 &&
        (currentIndices.length >= safeMaxMsgs || currentBytes + entryBytes > safeMaxBytes)
      ) {
        partGroups.push(currentIndices);
        currentIndices = [];
        currentBytes = 0;
      }
      currentIndices.push(i);
      currentBytes += entryBytes;
    }
    if (currentIndices.length > 0) {
      partGroups.push(currentIndices);
    }

    const totalParts = partGroups.length;
    const shortId =
      String(conversation.conversationId).replace(/[^a-z0-9]/gi, '').slice(0, 8) || 'conv';
    const baseRelNoExt =
      prevMeta?.baseRelNoExt && String(prevMeta.baseRelNoExt).startsWith('Conversations/')
        ? String(prevMeta.baseRelNoExt)
        : `Conversations/${safeSlug(conversation.title, 'conversation')}-${shortId}`;

    const partRelPaths = partGroups.map((_, pIdx) =>
      pIdx === 0 ? `${baseRelNoExt}.md` : `${baseRelNoExt}-part-${pIdx + 1}.md`
    );

    const writtenFiles = [];
    const partHashes = {};

    const result = await this._serialize(async () => {
      const check = this.validateVaultRoot(vaultPath);
      if (!check.ok) return { ok: false, code: check.code, error: check.error };

      for (let pIdx = 0; pIdx < partGroups.length; pIdx++) {
        const relPath = partRelPaths[pIdx];
        let resolved;
        try {
          resolved = this.resolveSafeManagedPath(vaultPath, relPath);
        } catch (err) {
          return { ok: false, code: 'security_block', error: err.message };
        }

        const expectedHash = prevMeta?.partHashes?.[relPath] || null;
        let existingContent = null;
        if (fs.existsSync(resolved.fullPath)) {
          try {
            this._assertNotSymlinkOrReparse(resolved.fullPath, resolved.relPath);
            if (this.isCloudPlaceholderFn(resolved.fullPath)) {
              return {
                ok: false,
                code: 'cloud_placeholder',
                error: 'Conversation note is an OneDrive cloud-only placeholder.',
              };
            }
            existingContent = fs.readFileSync(resolved.fullPath, 'utf8');
            const existingHash = sha256(existingContent.replace(/\r\n/g, '\n'));
            if (expectedHash && existingHash !== expectedHash) {
              return {
                ok: false,
                code: 'conflict',
                conflictedRelPath: resolved.relPath,
                error: `External edit conflict detected in ${resolved.relPath}. Preserve manual changes before overwriting.`,
              };
            }
          } catch (err) {
            return {
              ok: false,
              code: 'file_locked',
              error: `Could not read existing conversation archive: ${err.message}`,
            };
          }
        }

        const idxList = partGroups[pIdx];
        const firstSeq = messages[idxList[0]]?.seq ?? idxList[0] + 1;
        const lastSeq = messages[idxList[idxList.length - 1]]?.seq ?? idxList[idxList.length - 1] + 1;
        const partNumber = pIdx + 1;

        const fmLines = [
          '---',
          `naina_conv_id: ${escapeYaml(conversation.conversationId)}`,
          `type: "conversation_export"`,
          `title: ${escapeYaml(conversation.title || 'Conversation')}`,
          `language: ${escapeYaml(conversation.language || 'auto')}`,
          `project: ${escapeYaml(conversation.projectSlug || '')}`,
          `part: ${partNumber}`,
          `total_parts: ${totalParts}`,
          `message_count: ${totalMessages}`,
          `part_message_count: ${idxList.length}`,
          `seq_range: ${escapeYaml(`${firstSeq}-${lastSeq}`)}`,
          `created_at: ${escapeYaml(formatLocalIsoWithOffset(conversation.createdAt || this.nowFn()))}`,
          `updated_at: ${escapeYaml(formatLocalIsoWithOffset(conversation.updatedAt || this.nowFn()))}`,
          'managed_by: "naina-brain"',
          '---',
        ];

        const managedInnerLines = [];
        if (totalParts > 1) {
          const nav = partRelPaths
            .map((rp, i) => `[[${rp.replace(/\.md$/i, '')}|Part ${i + 1}]]`)
            .join(' · ');
          managedInnerLines.push(`> Archive Parts (${partNumber}/${totalParts}): ${nav}`, '');
        }
        if (pIdx === 0 && summary) {
          managedInnerLines.push(`> Summary: ${String(summary).replace(/\n+/g, ' ').trim()}`, '');
        }
        for (const msgIdx of idxList) {
          managedInnerLines.push(formattedEntries[msgIdx]);
        }
        const managedSection = `${MANAGED_START_MARKER}\n${managedInnerLines.join('\n').trim()}\n${MANAGED_END_MARKER}`;

        let rendered;
        const headingTitle = totalParts > 1 ? `${conversation.title || 'Conversation'} (Part ${partNumber}/${totalParts})` : (conversation.title || 'Conversation');
        if (existingContent) {
          const parsed = parseFrontmatterAndBody(existingContent);
          const block = extractManagedBlock(parsed.body);
          if (block.found) {
            const nextBody = `${block.before}${managedSection}${block.after}`;
            rendered = `${fmLines.join('\n')}\n\n${nextBody.replace(/^\n+/, '')}${nextBody.endsWith('\n') ? '' : '\n'}`;
          } else if (hasCustomUserTextOutsideMarkers(existingContent)) {
            rendered = `${fmLines.join('\n')}\n\n${parsed.body.trimEnd()}\n\n${managedSection}\n`;
          } else {
            rendered = `${fmLines.join('\n')}\n\n# ${headingTitle}\n\n${managedSection}\n`;
          }
        } else {
          rendered = `${fmLines.join('\n')}\n\n# ${headingTitle}\n\n${managedSection}\n`;
        }

        const wr = this._atomicWriteWithReadback(resolved.fullPath, rendered, expectedHash, {
          conversationId: conversation.conversationId,
          relPath: resolved.relPath,
          part: partNumber,
        });
        if (!wr.ok) {
          return { ...wr, relPath: resolved.relPath, part: partNumber };
        }
        partHashes[resolved.relPath] = wr.contentHash;
        writtenFiles.push({
          relPath: resolved.relPath,
          fullPath: resolved.fullPath,
          contentHash: wr.contentHash,
          messageCount: idxList.length,
          bytes: Buffer.byteLength(rendered, 'utf8'),
        });

        if (yieldBetweenParts && pIdx + 1 < partGroups.length) {
          await new Promise((r) => setImmediate(r));
        }
      }

      // Clean up stale trailing part files ONLY if shrunk & unedited externally
      if (Array.isArray(prevMeta?.partRelPaths)) {
        for (const oldRel of prevMeta.partRelPaths) {
          if (partRelPaths.includes(oldRel)) continue;
          try {
            const resolvedOld = this.resolveSafeManagedPath(vaultPath, oldRel);
            if (fs.existsSync(resolvedOld.fullPath) && !this.isCloudPlaceholderFn(resolvedOld.fullPath)) {
              const oldRaw = fs.readFileSync(resolvedOld.fullPath, 'utf8');
              const oldHash = sha256(oldRaw.replace(/\r\n/g, '\n'));
              if (
                (!prevMeta?.partHashes?.[oldRel] || oldHash === prevMeta.partHashes[oldRel]) &&
                !hasCustomUserTextOutsideMarkers(oldRaw)
              ) {
                fs.unlinkSync(resolvedOld.fullPath);
              }
            }
          } catch {
            // Non-fatal
          }
        }
      }

      // End-to-end readback completeness check: count markers and verify first, middle, last messages verbatim
      let verifiedCount = 0;
      const diskContents = [];
      for (const wf of writtenFiles) {
        const readBack = fs.readFileSync(wf.fullPath, 'utf8');
        const markerMatches = readBack.match(/<!-- naina:msg:\d+ -->/g) || [];
        verifiedCount += markerMatches.length;
        diskContents.push(readBack);
      }
      const combinedReadback = diskContents.join('\n');
      const midIdx = Math.floor((totalMessages - 1) / 2);
      const firstBody = String(messages[0]?.content ?? '').trim();
      const midBody = String(messages[midIdx]?.content ?? '').trim();
      const lastBody = String(messages[totalMessages - 1]?.content ?? '').trim();
      const hasFirst = !firstBody || combinedReadback.includes(firstBody);
      const hasMid = !midBody || combinedReadback.includes(midBody);
      const hasLast = !lastBody || combinedReadback.includes(lastBody);

      if (verifiedCount !== totalMessages || !hasFirst || !hasMid || !hasLast) {
        return {
          ok: false,
          code: 'verification_incomplete',
          verifiedCount,
          expectedCount: totalMessages,
          error: `Obsidian conversation export verification failed (verified ${verifiedCount}/${totalMessages}).`,
        };
      }

      return {
        ok: true,
        relPath: writtenFiles[0].relPath,
        partRelPaths,
        baseRelNoExt,
        partHashes,
        totalParts,
        verifiedMessageCount: verifiedCount,
        writtenFiles,
        lastExportedSeq: Number(messages[totalMessages - 1]?.seq ?? totalMessages),
      };
    });

    return result;
  }

  stopWatching() {
    if (this._watchTimer) {
      clearTimeout(this._watchTimer);
      this._watchTimer = null;
    }
    if (this._watcher) {
      try {
        this._watcher.close();
      } catch {
        // ignore
      }
      this._watcher = null;
    }
    this._watchedDir = null;
  }
}
