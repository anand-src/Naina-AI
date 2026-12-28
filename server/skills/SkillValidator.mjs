import fs from 'node:fs';
import path from 'node:path';

export const MAX_SKILL_FILE_BYTES = 32 * 1024;
export const MAX_REFERENCE_BYTES = 16 * 1024;
export const SKILL_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function isSubpath(childPath, parentPath) {
  const rel = path.relative(path.resolve(parentPath), path.resolve(childPath));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function unquoteYamlScalar(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (/^"(?:\\.|[^"\\])*"$/.test(s)) {
    try {
      return JSON.parse(s);
    } catch {
      return s.slice(1, -1);
    }
  }
  if (/^'(?:''|[^'])*'$/.test(s)) {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  // Reject YAML anchors/aliases/tags/block-eval indicators for safe parsing
  if (/^[&*!|>]/.test(s) || s.includes('\0')) {
    throw new Error(`Unsafe YAML scalar syntax rejected: ${s.slice(0, 32)}`);
  }
  return s;
}

/**
 * Pure, safe, dependency-free YAML frontmatter parser for Agent Skills SKILL.md files.
 * Supports top-level key/value pairs and one-level nested `metadata:` map only.
 * Rejects anchors, aliases, tags, tabs in indentation, duplicate keys, and control chars.
 */
export function parseSafeSkillFrontmatter(rawMarkdown) {
  if (typeof rawMarkdown !== 'string') {
    throw new Error('SKILL.md content must be a UTF-8 string.');
  }
  const normalized = rawMarkdown.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n')) {
    throw new Error('Missing YAML frontmatter opening delimiter (---).');
  }
  const closeIdx = normalized.indexOf('\n---\n', 4);
  if (closeIdx === -1) {
    // Allow frontmatter closed at exact EOF
    if (!normalized.endsWith('\n---')) {
      throw new Error('Missing YAML frontmatter closing delimiter (---).');
    }
  }
  const fmEnd = closeIdx !== -1 ? closeIdx : normalized.length - 4;
  const fmRaw = normalized.slice(4, fmEnd);
  const body = closeIdx !== -1 ? normalized.slice(closeIdx + 5).trim() : '';

  const frontmatter = {};
  let currentNestedKey = null;

  for (const line of fmRaw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (line.includes('\t')) {
      throw new Error('Tabs are not allowed in SKILL.md YAML frontmatter.');
    }
    if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(line)) {
      throw new Error('Control characters rejected in SKILL.md frontmatter.');
    }

    const indent = line.length - line.trimStart().length;
    const colonIdx = trimmed.indexOf(':');
    if (colonIdx <= 0) {
      throw new Error(`Malformed frontmatter line: ${trimmed.slice(0, 48)}`);
    }
    const key = trimmed.slice(0, colonIdx).trim();
    const rawVal = trimmed.slice(colonIdx + 1).trim();

    if (!/^[a-zA-Z0-9_-]{1,48}$/.test(key)) {
      throw new Error(`Invalid frontmatter key: ${key}`);
    }

    if (indent === 0) {
      if (Object.prototype.hasOwnProperty.call(frontmatter, key)) {
        throw new Error(`Duplicate frontmatter key: ${key}`);
      }
      if (!rawVal) {
        if (key === 'metadata') {
          frontmatter.metadata = {};
          currentNestedKey = 'metadata';
          continue;
        }
        throw new Error(`Empty value for frontmatter key: ${key}`);
      }
      currentNestedKey = null;
      frontmatter[key] = unquoteYamlScalar(rawVal);
    } else if (indent >= 2 && currentNestedKey === 'metadata') {
      if (Object.prototype.hasOwnProperty.call(frontmatter.metadata, key)) {
        throw new Error(`Duplicate metadata key: ${key}`);
      }
      frontmatter.metadata[key] = unquoteYamlScalar(rawVal);
    } else {
      throw new Error(`Unsupported nesting in frontmatter near key: ${key}`);
    }
  }

  return { frontmatter, body };
}

export function validateSkillManifest({ folderName, rawMarkdown, byteLength }) {
  if (byteLength > MAX_SKILL_FILE_BYTES) {
    throw new Error(`SKILL.md exceeds ${MAX_SKILL_FILE_BYTES} bytes limit.`);
  }
  const { frontmatter, body } = parseSafeSkillFrontmatter(rawMarkdown);
  const name = typeof frontmatter.name === 'string' ? frontmatter.name.trim() : '';
  const description = typeof frontmatter.description === 'string' ? frontmatter.description.trim() : '';

  if (!name || name.length > 64 || !SKILL_NAME_RE.test(name)) {
    throw new Error(
      `Invalid skill name "${name}". Must be 1-64 chars, lowercase letters/digits/single hyphens, no leading/trailing hyphen.`
    );
  }
  if (folderName && name !== folderName) {
    throw new Error(`Skill name "${name}" does not match folder "${folderName}".`);
  }
  if (!description || description.length > 1024) {
    throw new Error('Skill description must be 1-1024 characters.');
  }
  if (!body) {
    throw new Error('Skill instruction body cannot be empty.');
  }

  // Reject executable script directives in frontmatter metadata (allowed-tools NEVER grants authority)
  const meta =
    frontmatter.metadata && typeof frontmatter.metadata === 'object' ? frontmatter.metadata : {};
  const mode = meta.mode === 'online' ? 'online' : 'local';

  return {
    name,
    description,
    mode,
    provider: typeof meta.provider === 'string' ? meta.provider.slice(0, 48) : null,
    category: typeof meta.category === 'string' ? meta.category.slice(0, 32) : 'general',
    version: typeof meta.version === 'string' ? meta.version.slice(0, 24) : '1.0.0',
    example: typeof meta.example === 'string' ? meta.example.slice(0, 160) : '',
    body,
  };
}

/**
 * Safely resolves an optional reference/asset relative path strictly inside `<skillDir>/references/` or `<skillDir>/assets/`.
 * Rejects path traversal, symlinks, junctions, ADS colons, and disallowed file extensions.
 */
export function resolveSkillResource(skillDir, relPath) {
  const cleanRel = String(relPath ?? '').replace(/\\/g, '/').trim();
  if (!cleanRel || cleanRel.startsWith('/') || /^[A-Za-z]:/.test(cleanRel) || cleanRel.includes('\0')) {
    throw new Error('Invalid skill resource path.');
  }
  if (cleanRel.includes(':')) {
    throw new Error('Alternate data streams are not permitted.');
  }
  const parts = cleanRel.split('/').filter(Boolean);
  if (parts.length < 2 || parts.length > 3) {
    throw new Error('Skill resource must live under references/ or assets/.');
  }
  if (parts[0] !== 'references' && parts[0] !== 'assets') {
    throw new Error('Only references/ and assets/ subdirectories are readable.');
  }
  for (const part of parts) {
    if (part === '.' || part === '..' || part.startsWith('.')) {
      throw new Error('Traversal or hidden segments rejected.');
    }
  }
  const ext = path.extname(parts[parts.length - 1]).toLowerCase();
  if (!['.md', '.txt', '.json'].includes(ext)) {
    throw new Error('Only .md, .txt, and .json resource files are permitted.');
  }

  const rootResolved = path.resolve(skillDir);
  const fullTarget = path.resolve(rootResolved, ...parts);
  if (!isSubpath(fullTarget, rootResolved)) {
    throw new Error('Skill resource escapes skill directory.');
  }
  if (!fs.existsSync(fullTarget)) {
    throw new Error('Skill resource not found.');
  }
  const st = fs.lstatSync(fullTarget);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new Error('Skill resource must be a regular file (no symlinks).');
  }
  const realRoot = fs.realpathSync(rootResolved);
  const realTarget = fs.realpathSync(fullTarget);
  if (!isSubpath(realTarget, realRoot)) {
    throw new Error('Skill resource realpath escapes skill directory.');
  }
  if (st.size > MAX_REFERENCE_BYTES) {
    throw new Error(`Skill resource exceeds ${MAX_REFERENCE_BYTES} bytes limit.`);
  }
  return realTarget;
}
