import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildStandaloneAgent } from './build-agent.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const STAGING_DIR = path.join(ROOT_DIR, 'build-staging');
const STAGING_APP_DIR = path.join(STAGING_DIR, 'app');
const STAGING_RESOURCES_DIR = path.join(STAGING_DIR, 'resources');
const ELECTRON_BUILDER_CONFIG_PATH = path.join(STAGING_DIR, 'electron-builder.json');

const PERSONAL_ALLOWED_AVATAR_FILES = [
  'assets/naina-v2/character/naina_master_idle.webp',
  'assets/naina-v2/expressions/expr_concerned.webp',
  'assets/naina-v2/expressions/expr_happy.webp',
  'assets/naina-v2/expressions/expr_listening.webp',
  'assets/naina-v2/expressions/expr_surprised.webp',
  'assets/naina-v2/expressions/expr_thinking.webp',
  'assets/naina-v2/gestures/gesture_explaining.webp',
  'assets/naina-v2/gestures/gesture_greeting.webp',
  'assets/naina-v2/face/blink_38.webp',
  'assets/naina-v2/face/blink_72.webp',
  'assets/naina-v2/face/blink_100.webp',
  'assets/naina-v2/face/mouth_rest.webp',
  'assets/naina-v2/face/mouth_A_mid.webp',
  'assets/naina-v2/face/mouth_A_wide.webp',
  'assets/naina-v2/face/mouth_E.webp',
  'assets/naina-v2/face/mouth_I.webp',
  'assets/naina-v2/face/mouth_O.webp',
  'assets/naina-v2/face/mouth_U.webp',
  'assets/naina-v2/face/mouth_MBP.webp',
  'assets/naina-v2/face/mouth_FV.webp',
  'assets/naina-v2/floating/naina_floating_224x310.png',
  'assets/naina-v2/floating/naina_floating_288x396.png',
  'assets/naina-v2/floating/naina_floating_368x500.png',
  'assets/naina-v2/floating/naina_floating_hd.webp',
  'assets/naina-v2/fullbody/naina_fullbody_overlay.webp',
  'assets/naina-v2/backgrounds/bedroom_morning.webp',
  'assets/naina-v2/backgrounds/bedroom_night.webp',
  'assets/naina-v2/icons/naina_avatar_96.webp',
];

const LEGACY_EXCLUDED_AVATAR_FILES = [
  'naina.png',
  'naina-hands.png',
  'naina-room.png',
  'naina-anime-scene.png',
  'naina-anime-cutout.png',
  'naina-anime-avatar.png',
  'twilight.png',
];

const FORBIDDEN_ALWAYS_SUBSTRINGS = [
  '.blend',
  '.env',
  '.venv',
  '.backups',
  '.db',
  '.sqlite',
  '.pfx',
  '.p12',
  'node_modules/three',
  'node_modules/playwright',
  'node_modules/vitest',
  'node_modules/typescript',
  'node_modules/vite',
  'node_modules/electron',
];

const FORBIDDEN_PUBLIC_ONLY_SUBSTRINGS = [
  '.glb',
  '.gltf',
  'naina-hands.png',
  'naina-room.png',
  'avatars/',
  'assets/naina-v2/',
];

function formatTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const buffer = Buffer.allocUnsafe(4 * 1024 * 1024);
  const fd = fs.openSync(filePath, 'r');
  try {
    let length;
    while ((length = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      hash.update(buffer.subarray(0, length));
    }
    return hash.digest('hex');
  } finally {
    fs.closeSync(fd);
  }
}

const MODEL_FILE = 'Qwen3-1.7B-Q8_0.gguf';
const MODEL_SHA = '061b54daade076b5d3362dac252678d17da8c68f07560be70818cace6590cb1a';
const LLAMA_SHA = '6ddc1b22f4d41c191097cb1474e6ccc64d76f006c2b178cb04c61e64cddc103f';

function stageLocalAi(assetsDir, destination) {
  const archive = path.join(assetsDir, 'llama.zip');
  const model = path.join(assetsDir, MODEL_FILE);
  assert.equal(sha256File(archive), LLAMA_SHA, 'llama.cpp b13368 archive SHA-256 mismatch');
  assert.equal(fs.statSync(model).size, 1834426016, 'Incorrect local model file length');
  assert.equal(sha256File(model), MODEL_SHA, 'Qwen GGUF SHA-256 mismatch');
  const runtime = fs.mkdtempSync(path.join(path.dirname(destination), 'llama-runtime-'));
  try {
    runCmd('tar.exe', ['-xf', archive, '-C', runtime]);
    fs.rmSync(destination, { recursive: true, force: true });
    fs.mkdirSync(destination);
    for (const name of fs.readdirSync(runtime)) {
      if (/^(?:ggml(?:-base|-cpu[\w-]*)?\.dll|libomp\.dll|LICENSE-LLVM-OpenMP|llama(?:-common|-server-impl)?\.dll|llama-server\.exe|mtmd\.dll)$/i.test(name)) {
        fs.copyFileSync(path.join(runtime, name), path.join(destination, name));
      }
    }
    assert.ok(fs.existsSync(path.join(destination, 'llama-server.exe')));
    for (const name of [MODEL_FILE, 'QWEN-LICENSE.txt', 'LLAMA-LICENSE.txt']) {
      fs.copyFileSync(path.join(assetsDir, name), path.join(destination, name));
    }
  } finally {
    fs.rmSync(runtime, { recursive: true, force: true });
  }
}

function walkFiles(dirPath, prefix = '') {
  const results = [];
  if (!fs.existsSync(dirPath)) return results;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, rel));
    } else {
      results.push({ rel, full, size: fs.statSync(full).size });
    }
  }
  return results;
}

function readAsarHeaderAndBaseOffset(asarPath) {
  const fd = fs.openSync(asarPath, 'r');
  try {
    const headerBuf = Buffer.alloc(16);
    fs.readSync(fd, headerBuf, 0, 16, 0);
    const headerSize = headerBuf.readUInt32LE(4);
    const jsonSize = headerBuf.readUInt32LE(12);
    const jsonBuf = Buffer.alloc(jsonSize);
    fs.readSync(fd, jsonBuf, 0, jsonSize, 16);
    const tree = JSON.parse(jsonBuf.toString('utf8'));
    const baseOffset = 8 + headerSize;
    return { tree, baseOffset };
  } finally {
    fs.closeSync(fd);
  }
}

function readAsarFileList(asarPath) {
  const { tree } = readAsarHeaderAndBaseOffset(asarPath);
  const paths = [];
  const visit = (node, prefix = '') => {
    if (!node || typeof node !== 'object' || !node.files) return;
    for (const [name, child] of Object.entries(node.files)) {
      const rel = prefix ? `${prefix}/${name}` : name;
      if (child.files) {
        visit(child, rel);
      } else {
        paths.push({ rel, size: Number(child.size || 0), offset: child.offset });
      }
    }
  };
  visit(tree);
  return paths;
}

function hashFileInsideAsar(asarPath, relPath) {
  const { tree, baseOffset } = readAsarHeaderAndBaseOffset(asarPath);
  const parts = relPath.replace(/\\/g, '/').split('/').filter(Boolean);
  let node = tree;
  for (const part of parts) {
    if (!node?.files?.[part]) {
      return null;
    }
    node = node.files[part];
  }
  if (!node || node.files || node.unpacked) {
    return null;
  }
  const fileOffset = baseOffset + Number(node.offset);
  const fileSize = Number(node.size);
  const fd = fs.openSync(asarPath, 'r');
  try {
    const buf = Buffer.alloc(fileSize);
    let totalRead = 0;
    while (totalRead < fileSize) {
      const readNow = fs.readSync(fd, buf, totalRead, fileSize - totalRead, fileOffset + totalRead);
      if (readNow <= 0) break;
      totalRead += readNow;
    }
    assert.equal(totalRead, fileSize, `Short read inside ASAR for ${relPath}`);
    return { size: fileSize, sha256: sha256Buffer(buf) };
  } finally {
    fs.closeSync(fd);
  }
}

function resolvePackageDir(pkgName, fromDir) {
  let cursor = fromDir;
  while (true) {
    const candidate = path.join(cursor, 'node_modules', ...pkgName.split('/'));
    if (fs.existsSync(path.join(candidate, 'package.json'))) {
      return candidate;
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
  const rootCandidate = path.join(ROOT_DIR, 'node_modules', ...pkgName.split('/'));
  if (fs.existsSync(path.join(rootCandidate, 'package.json'))) {
    return rootCandidate;
  }
  return null;
}

function stageRuntimeNodeModules(rootNodePackages, targetNodeModulesDir) {
  fs.mkdirSync(targetNodeModulesDir, { recursive: true });
  const visited = new Set();
  const queue = [];

  for (const pkgName of rootNodePackages) {
    const dir = resolvePackageDir(pkgName, ROOT_DIR);
    assert.ok(dir, `Missing required runtime dependency in node_modules: ${pkgName}`);
    queue.push({ pkgName, srcDir: dir, destDir: path.join(targetNodeModulesDir, ...pkgName.split('/')) });
  }

  const stagedPackages = [];

  while (queue.length > 0) {
    const { pkgName, srcDir, destDir } = queue.shift();
    const visitKey = `${pkgName}=>${destDir}`;
    if (visited.has(visitKey)) continue;
    visited.add(visitKey);

    const pkgJson = JSON.parse(fs.readFileSync(path.join(srcDir, 'package.json'), 'utf8'));
    stagedPackages.push({ name: pkgJson.name, version: pkgJson.version });

    fs.mkdirSync(path.dirname(destDir), { recursive: true });
    fs.cpSync(srcDir, destDir, {
      recursive: true,
      dereference: true,
      filter: (src) => {
        const base = path.basename(src);
        if (src !== srcDir && base === 'node_modules') return false;
        return true;
      },
    });

    const depNames = [
      ...Object.keys(pkgJson.dependencies || {}),
      ...Object.keys(pkgJson.optionalDependencies || {}),
    ];
    for (const depName of depNames) {
      const resolved = resolvePackageDir(depName, srcDir);
      if (!resolved) {
        if (pkgJson.optionalDependencies && depName in pkgJson.optionalDependencies) {
          continue;
        }
        throw new Error(`Unable to resolve transitive dependency '${depName}' for '${pkgName}'.`);
      }
      const isNested = resolved.startsWith(path.join(srcDir, 'node_modules'));
      const depDestDir = isNested
        ? path.join(destDir, 'node_modules', ...depName.split('/'))
        : path.join(targetNodeModulesDir, ...depName.split('/'));
      queue.push({ pkgName: depName, srcDir: resolved, destDir: depDestDir });
    }
  }

  return stagedPackages;
}

const ONLINE_EXCLUDED_SUBSTRINGS = [
  '.gguf',
  'llama-server',
  'ggml-',
  'whisper-cli',
  'vosk-model-',
  'local-ai/',
];

function assertCleanEntries(entries, contextLabel, mode) {
  const violations = [];
  const personalAllowSet = new Set(
    PERSONAL_ALLOWED_AVATAR_FILES.map((p) => p.toLowerCase())
  );
  const keepPersonalArt = mode === 'personal' || mode === 'personal-online';
  const onlineNoOfflineBundles = mode === 'online' || mode === 'personal-online';

  for (const item of entries) {
    const normalized = item.rel.replace(/\\/g, '/').toLowerCase();
    for (const needle of FORBIDDEN_ALWAYS_SUBSTRINGS) {
      if (normalized.includes(needle)) {
        violations.push(`${item.rel} (matched forbidden '${needle}')`);
      }
    }
    if (onlineNoOfflineBundles) {
      for (const needle of ONLINE_EXCLUDED_SUBSTRINGS) {
        if (normalized.includes(needle)) {
          violations.push(`${item.rel} (matched online-excluded offline AI dependency '${needle}')`);
        }
      }
    }

    if (!keepPersonalArt) {
      for (const needle of FORBIDDEN_PUBLIC_ONLY_SUBSTRINGS) {
        if (mode === 'online' && needle === 'assets/naina-v2/' &&
            personalAllowSet.has(normalized.replace(/^dist\//, ''))) continue;
        if (normalized.includes(needle)) {
          violations.push(`${item.rel} (matched public-excluded '${needle}')`);
        }
      }
      if (normalized === 'naina.png' || normalized.endsWith('/naina.png')) {
        violations.push(`${item.rel} (matched public-excluded 'naina.png')`);
      }
    } else {
      // Personal build: allow ONLY explicitly allowlisted character assets under dist/
      const relNoDist = normalized.startsWith('dist/') ? normalized.slice(5) : normalized;
      if (
        (relNoDist.includes('.glb') ||
          relNoDist.includes('.gltf') ||
          relNoDist.startsWith('avatars/')) &&
        !personalAllowSet.has(relNoDist)
      ) {
        violations.push(`${item.rel} (unallowlisted 3D/avatar file in personal build)`);
      }
    }
  }

  assert.equal(
    violations.length,
    0,
    `Forbidden files detected in ${contextLabel} (${mode} mode):\n${violations.join('\n')}`
  );
}

function runCmd(command, args, { env = process.env, cwd = ROOT_DIR } = {}) {
  execFileSync(command, args, {
    cwd,
    env,
    stdio: 'inherit',
    windowsHide: true,
  });
}

async function main() {
  const modeFlagIdx = process.argv.indexOf('--mode');
  const mode = modeFlagIdx === -1 ? 'public' : process.argv[modeFlagIdx + 1];
  assert.ok(
    ['personal', 'public', 'standalone', 'lightweight', 'personal-online', 'online'].includes(mode),
    'Unknown release profile'
  );
  const isPersonalOnline = mode === 'personal-online';
  const isOnlineDist = mode === 'online';
  const isOnlineFirst = isPersonalOnline || isOnlineDist;
  const isPersonal = mode === 'personal' || isPersonalOnline;
  const includePortrait = isPersonal || isOnlineDist;
  const isStandalone = mode === 'standalone';
  const isLightweight = mode === 'lightweight';
  const isFriendClean = isStandalone || isLightweight || isOnlineDist;
  const zipOnly = process.argv.includes('--zip-only');
  const setupOnly = !isStandalone && process.argv.includes('--setup-only');
  const standaloneInstaller = isStandalone && process.argv.includes('--standalone-installer');
  const modelFlag = process.argv.indexOf('--local-ai-assets');
  const modelAssets = !isOnlineFirst && modelFlag >= 0 && process.argv[modelFlag + 1]
    ? path.resolve(process.argv[modelFlag + 1])
    : null;
  const outputFlag = process.argv.indexOf('--output-root');
  const outputRoot = outputFlag >= 0 && process.argv[outputFlag + 1]
    ? path.resolve(process.argv[outputFlag + 1]) : path.join(ROOT_DIR, 'release-candidates');
  const skipAgent = process.argv.includes('--skip-agent');
  const finalizeFlagIdx = process.argv.indexOf('--finalize-only');
  const finalizeOnlyDir =
    finalizeFlagIdx !== -1 && process.argv[finalizeFlagIdx + 1]
      ? path.resolve(ROOT_DIR, process.argv[finalizeFlagIdx + 1])
      : null;
  assert.ok(!isStandalone || modelAssets || finalizeOnlyDir, 'Standalone requires verified --local-ai-assets');

  const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  const version = rootPkg.version || '0.1.2';
  const folderPrefix = isPersonalOnline
    ? `personal-online-v${version}`
    : isOnlineDist
      ? `online-v${version}`
      : isPersonal
        ? `personal-v${version}`
        : isStandalone
          ? `standalone-v${version}`
          : isLightweight
            ? `lightweight-v${version}`
            : `v${version}`;
  const releaseStamp = finalizeOnlyDir
    ? path.basename(finalizeOnlyDir)
    : `${folderPrefix}-${formatTimestamp()}`;
  const releaseOutDir =
    finalizeOnlyDir || path.join(outputRoot, releaseStamp);
  const stagedLocalAi = path.join(outputRoot, '.local-ai-staging');

  const setupPrefix = isPersonalOnline
    ? 'Naina-AI-Personal-Online-Setup'
    : isOnlineDist
      ? 'Naina-AI-Online-Setup'
      : isPersonal
        ? 'Naina-AI-Personal-Setup'
        : isStandalone
          ? 'Naina-AI-Standalone-Offline-Setup'
          : isLightweight
            ? 'Naina-AI-Lightweight-Setup'
            : 'Naina-AI-Setup';
  const portablePrefix = isPersonalOnline
    ? 'Naina-AI-Personal-Online-Portable'
    : isOnlineDist
      ? 'Naina-AI-Online-Portable'
      : isPersonal
        ? 'Naina-AI-Personal-Portable'
        : isStandalone
          ? 'Naina-AI-Standalone-Offline'
          : isLightweight
            ? 'Naina-AI-Lightweight'
            : 'Naina-AI-Portable';
  const productName = isPersonalOnline
    ? 'Naina Personal Online'
    : isOnlineDist
      ? 'Naina AI Online'
      : isStandalone
        ? 'Naina Standalone Offline'
        : isLightweight
          ? 'Naina AI Lightweight'
          : 'Naina AI';
  const appId = isOnlineDist
    ? 'com.naina.online'
    : isStandalone
      ? 'com.naina.offline'
      : isLightweight
        ? 'com.naina.lightweight'
        : 'com.naina.voice';
  const auditFileName = isPersonalOnline
    ? 'personal-online-package-audit.json'
    : isOnlineDist
      ? 'online-package-audit.json'
      : isPersonal
        ? 'personal-package-audit.json'
        : isLightweight
          ? 'lightweight-package-audit.json'
          : 'package-audit.json';

  let stagedNodeModules = [];
  let distFiles = [];
  let originalMasterHash = null;

  if (includePortrait) {
    const srcMasterPath = path.join(
      ROOT_DIR,
      'public',
      'assets',
      'naina-v2',
      'character',
      'naina_master_idle.webp'
    );
    assert.ok(fs.existsSync(srcMasterPath), `Missing built-in Naina v2 master asset: ${srcMasterPath}`);
    originalMasterHash = sha256File(srcMasterPath);
  }

  if (!finalizeOnlyDir) {
    console.log(
      `[release:build] Starting clean ${mode.toUpperCase()} release build (${releaseStamp})...`
    );
    if (modelAssets) {
      fs.mkdirSync(outputRoot, { recursive: true });
      stageLocalAi(modelAssets, stagedLocalAi);
    }

    // 1. Cleared icon + Electron main/preload build
    runCmd(process.execPath, [path.join(ROOT_DIR, 'scripts', 'generate-icon.mjs')]);
    runCmd(process.execPath, [
      path.join(ROOT_DIR, 'node_modules', 'typescript', 'bin', 'tsc'),
      '-p',
      path.join(ROOT_DIR, 'tsconfig.electron.json'),
    ]);
    runCmd(process.execPath, [path.join(ROOT_DIR, 'scripts', 'copy-electron-assets.mjs')]);

    // 2. Build/verify standalone PyInstaller worker (online-first strips Vosk bundles cleanly)
    const agentExe = path.join(STAGING_RESOURCES_DIR, 'agent', 'naina-agent.exe');
    const voskModelFolder = path.join(STAGING_RESOURCES_DIR, 'agent', 'models', 'vosk');
    if (isOnlineFirst && skipAgent && fs.existsSync(voskModelFolder)) {
      fs.rmSync(voskModelFolder, { recursive: true, force: true });
    }
    if (!skipAgent || !fs.existsSync(agentExe)) {
      console.log(`[release:build] Building standalone Python worker (includeVosk=${!isOnlineFirst})...`);
      await buildStandaloneAgent({ includeVosk: !isOnlineFirst });
    } else {
      console.log('[release:build] Reusing verified staged Python worker (--skip-agent).');
    }
    assert.ok(fs.existsSync(agentExe), `Missing standalone agent executable: ${agentExe}`);

    // 3. Stage clean app directory
    fs.rmSync(STAGING_APP_DIR, { recursive: true, force: true });
    fs.mkdirSync(STAGING_APP_DIR, { recursive: true });

    const stagedDistDir = path.join(STAGING_APP_DIR, 'dist');
    runCmd(process.execPath, [
      path.join(ROOT_DIR, 'node_modules', 'vite', 'bin', 'vite.js'),
      'build',
      '--outDir',
      stagedDistDir,
      '--emptyOutDir',
      // Release output is separate from the dev and regression output directories.
      '--bypass-lock',
    ], {
      env: {
        ...process.env,
        VITE_NAINA_STANDALONE: isStandalone ? '1' : '0',
        VITE_NAINA_PERSONAL_DIRECT: isPersonalOnline ? '1' : '0',
        VITE_NAINA_ONLINE_ONLY: isOnlineFirst ? '1' : '0',
      },
    });

    // Remove legacy obsolete character files (old headphone character & old 3D model) from all builds
    fs.rmSync(path.join(stagedDistDir, 'avatars'), { recursive: true, force: true });
    for (const legacyFile of LEGACY_EXCLUDED_AVATAR_FILES) {
      fs.rmSync(path.join(stagedDistDir, legacyFile), { force: true });
    }

    if (includePortrait) {
      // Only the approved runtime portrait pack ships with the online installer.
      for (const rel of PERSONAL_ALLOWED_AVATAR_FILES) {
        const full = path.join(stagedDistDir, rel);
        assert.ok(fs.existsSync(full), `Missing required personal Naina v2 asset in staged dist: ${rel}`);
      }
      const stagedMasterHash = sha256File(
        path.join(stagedDistDir, 'assets', 'naina-v2', 'character', 'naina_master_idle.webp')
      );
      assert.equal(stagedMasterHash, originalMasterHash);
    } else {
      // Public build strictly strips personal character artwork
      fs.rmSync(path.join(stagedDistDir, 'assets', 'naina-v2'), { recursive: true, force: true });
      const index = path.join(stagedDistDir, 'index.html');
      fs.writeFileSync(index, fs.readFileSync(index, 'utf8').replace(/<link[^>]+rel="preload"[^>]+naina-v2[^>]+>/gu, ''));
    }

    // Copy compiled Electron main/preload + Node relay server + notices
    fs.cpSync(path.join(ROOT_DIR, 'dist-electron'), path.join(STAGING_APP_DIR, 'dist-electron'), {
      recursive: true,
    });
    fs.cpSync(path.join(ROOT_DIR, 'server'), path.join(STAGING_APP_DIR, 'server'), {
      recursive: true,
    });
    const stagedSkillsDir = path.join(STAGING_DIR, 'resources', 'skills');
    fs.rmSync(stagedSkillsDir, { recursive: true, force: true });
    fs.cpSync(path.join(ROOT_DIR, 'skills'), stagedSkillsDir, { recursive: true });

    const extSrcDir = path.join(ROOT_DIR, 'extensions', 'naina-browser-bridge');
    const stagedExtDir = path.join(STAGING_DIR, 'resources', 'extension');
    fs.rmSync(stagedExtDir, { recursive: true, force: true });
    if (fs.existsSync(extSrcDir)) {
      fs.cpSync(extSrcDir, stagedExtDir, { recursive: true });
    }
    fs.copyFileSync(
      path.join(ROOT_DIR, 'THIRD_PARTY_NOTICES.md'),
      path.join(STAGING_APP_DIR, 'THIRD_PARTY_NOTICES.md')
    );

    const stagedPkg = {
      name: isStandalone
        ? 'naina-standalone-offline'
        : isLightweight
          ? 'naina-lightweight'
          : isOnlineDist
            ? 'naina-online'
            : rootPkg.name,
      version,
      private: true,
      description: isPersonalOnline
        ? 'Naina Personal Online (Lightweight Cloud AI + Personal Companion)'
        : isOnlineDist
          ? 'Naina AI Online (Lightweight Cloud AI Distribution)'
          : isPersonal
            ? 'Naina AI — Personal Local Build (Interactive Anime Companion)'
            : isLightweight
              ? 'Naina AI — Lightweight Friend Build (Guided Local Model Setup)'
              : 'Naina AI — Personal Windows AI Voice Assistant',
      author: 'Naina AI',
      type: 'module',
      main: 'dist-electron/main.js',
      dependencies: {
        '@google/genai': rootPkg.dependencies['@google/genai'],
        '@modelcontextprotocol/sdk': rootPkg.dependencies['@modelcontextprotocol/sdk'],
        ws: rootPkg.dependencies['ws'],
        zod: rootPkg.dependencies['zod'],
      },
    };
    if (isFriendClean) {
      for (const { full, rel } of walkFiles(STAGING_APP_DIR)) {
        if (!/\.(?:js|mjs|cjs|svg|html|json|md|mts)$/i.test(rel)) continue;
        const source = fs.readFileSync(full, 'utf8');
        assert.ok(!/[A-Za-z]:[\\/]+Users[\\/]+[^\\/]+/iu.test(source), `Owner machine path in ${rel}`);
        const clean = source.replace(/\bPERSONAL_OWNER_NAME\b/giu, 'the user');
        if (clean !== source) fs.writeFileSync(full, clean, 'utf8');
        assert.ok(!/\bAIza[0-9A-Za-z_-]{30,}\b|-----BEGIN [A-Z ]*PRIVATE KEY-----/u.test(clean), `Credential-like text in ${rel}`);
      }
    }
    fs.writeFileSync(
      path.join(STAGING_APP_DIR, 'package.json'),
      `${JSON.stringify(stagedPkg, null, 2)}\n`,
      'utf8'
    );

    stagedNodeModules = stageRuntimeNodeModules(
      ['@google/genai', '@modelcontextprotocol/sdk', 'ws', 'zod'],
      path.join(STAGING_APP_DIR, 'node_modules')
    );

    distFiles = walkFiles(stagedDistDir);
    assertCleanEntries(distFiles, 'staged dist/', mode);
    assert.ok(fs.existsSync(path.join(stagedDistDir, 'index.html')), 'Missing staged dist/index.html');
    assert.ok(fs.existsSync(path.join(stagedDistDir, 'naina-mark.svg')), 'Missing cleared naina-mark.svg');

    // 4. Configure unsigned x64 Windows NSIS + Portable + unpacked dir build
    fs.mkdirSync(releaseOutDir, { recursive: true });
    const builderConfig = {
      appId,
      productName,
      electronVersion: rootPkg.devDependencies.electron,
      ...(process.argv.includes('--use-installed-electron') ? {electronDist:path.join(ROOT_DIR,'node_modules','electron','dist')} : {}),
      npmRebuild: false,
      buildDependenciesFromSource: false,
      directories: {
        app: 'build-staging/app',
        output: releaseOutDir,
        buildResources: 'build',
      },
      asar: true,
      ...(isOnlineDist ? { electronLanguages: ['en-US', 'en-GB', 'hi'] } : {}),
      files: [
        'dist/**/*',
        'dist-electron/**/*',
        'server/**/*',
        'node_modules/**/*',
        'THIRD_PARTY_NOTICES.md',
        'package.json',
        '!**/*.map',
        '!**/*.d.ts',
        '!**/.DS_Store',
      ],
      extraResources: [
        ...(modelAssets ? [{ from: stagedLocalAi, to: 'local-ai' }] : []),
        {
          from: 'build-staging/resources/agent',
          to: 'agent',
        },
        {
          from: 'build-staging/resources/skills',
          to: 'skills',
        },
        {
          from: 'build-staging/resources/extension',
          to: 'extension',
        },
        {
          from: 'build/icon.png',
          to: 'naina-icon.png',
        },
        {
          from: 'THIRD_PARTY_NOTICES.md',
          to: 'THIRD_PARTY_NOTICES.md',
        },
      ],
      win: {
        icon: 'build/icon.ico',
        requestedExecutionLevel: 'asInvoker',
        forceCodeSigning: false,
        target: zipOnly ? [{target:'dir',arch:['x64']}] : isStandalone ? [
          { target: 'dir', arch: ['x64'] },
          ...(standaloneInstaller ? [{ target: 'nsis', arch: ['x64'] }] : []),
        ] : [
          { target: 'nsis', arch: ['x64'] },
          ...(setupOnly ? [] : [{ target: 'portable', arch: ['x64'] }]),
          { target: 'dir', arch: ['x64'] },
        ],
      },
      nsis: {
        oneClick: isOnlineDist,
        perMachine: false,
        allowToChangeInstallationDirectory: !isOnlineDist,
        createDesktopShortcut: true,
        createStartMenuShortcut: true,
        shortcutName: productName,
        installerIcon: 'build/icon.ico',
        uninstallerIcon: 'build/icon.ico',
        artifactName: `${setupPrefix}-\${version}-x64.\${ext}`,
      },
      portable: {
        artifactName: `${portablePrefix}-\${version}-x64.\${ext}`,
      },
    };
    fs.writeFileSync(
      ELECTRON_BUILDER_CONFIG_PATH,
      `${JSON.stringify(builderConfig, null, 2)}\n`,
      'utf8'
    );

    const builderCli = path.join(ROOT_DIR, 'node_modules', 'electron-builder', 'cli.js');
    runCmd(process.execPath, [builderCli, '--win', '--x64', '--config', ELECTRON_BUILDER_CONFIG_PATH, '--publish', 'never'], {
      env: {
        ...process.env,
        CSC_IDENTITY_AUTO_DISCOVERY: 'false',
        WIN_CSC_LINK: '',
        WIN_CSC_KEY_PASSWORD: '',
      },
    });
  } else {
    console.log(`[release:build] Finalizing & auditing existing ${mode} build: ${releaseOutDir}`);
    distFiles = walkFiles(path.join(STAGING_APP_DIR, 'dist'));
  }

  // 5. Create portable ZIP from win-unpacked
  const winUnpackedDir = path.join(releaseOutDir, 'win-unpacked');
  assert.ok(fs.existsSync(winUnpackedDir), `Missing win-unpacked directory: ${winUnpackedDir}`);
  const portableZipName = `${portablePrefix}-${version}-x64.zip`;
  const portableZipPath = path.join(releaseOutDir, portableZipName);
  if (!setupOnly) {
    fs.rmSync(portableZipPath, { force: true });
    if (zipOnly || isStandalone || modelAssets) {
      runCmd('tar.exe', ['-a', '-cf', portableZipPath, '-C', winUnpackedDir, '.']);
    } else runCmd('powershell.exe', [
      '-NoProfile',
      '-Command',
      `Compress-Archive -Path '${winUnpackedDir}\\*' -DestinationPath '${portableZipPath}' -CompressionLevel Optimal -Force`,
    ]);
  }

  // 6. Audit packaged ASAR, unpacked resources, and output deliverables
  const asarPath = path.join(winUnpackedDir, 'resources', 'app.asar');
  assert.ok(fs.existsSync(asarPath), `Missing packaged app.asar: ${asarPath}`);
  const asarEntries = readAsarFileList(asarPath);
  assertCleanEntries(asarEntries, 'app.asar', mode);

  let packagedMasterInfo = null;
  if (includePortrait) {
    packagedMasterInfo = hashFileInsideAsar(
      asarPath,
      'dist/assets/naina-v2/character/naina_master_idle.webp'
    );
    assert.ok(
      packagedMasterInfo,
      'Missing dist/assets/naina-v2/character/naina_master_idle.webp inside packaged app.asar'
    );
    assert.equal(
      packagedMasterInfo.sha256,
      originalMasterHash,
      `Packaged master character SHA-256 mismatch: expected ${originalMasterHash}, got ${packagedMasterInfo.sha256}`
    );
    for (const rel of PERSONAL_ALLOWED_AVATAR_FILES) {
      const targetRel = `dist/${rel}`.toLowerCase();
      assert.ok(
        asarEntries.some((e) => e.rel.replace(/\\/g, '/').toLowerCase() === targetRel),
        `Missing personal Naina v2 character file in app.asar: ${targetRel}`
      );
    }
    for (const legacyFile of LEGACY_EXCLUDED_AVATAR_FILES) {
      const legacyRel = `dist/${legacyFile}`.toLowerCase();
      assert.equal(
        asarEntries.some((e) => e.rel.replace(/\\/g, '/').toLowerCase() === legacyRel),
        false,
        `Obsolete legacy character file must not be packaged in app.asar: ${legacyRel}`
      );
    }
  }

  const unpackedResourcesDir = path.join(winUnpackedDir, 'resources');
  const resourceEntries = walkFiles(unpackedResourcesDir).filter(
    (entry) => entry.rel.replace(/\\/g, '/') !== 'app.asar'
  );
  assertCleanEntries(resourceEntries, 'win-unpacked/resources/', mode);
  assert.ok(
    fs.existsSync(path.join(unpackedResourcesDir, 'agent', 'naina-agent.exe')),
    'Missing resources/agent/naina-agent.exe outside ASAR'
  );
  const packagedModelsDir = path.join(unpackedResourcesDir, 'agent', 'models', 'vosk');
  const packagedWakeModels = {};
  if (fs.existsSync(packagedModelsDir)) {
    const zipEntries = walkFiles(packagedModelsDir).filter((e) => e.rel.toLowerCase().endsWith('.zip'));
    assert.deepEqual(
      zipEntries.map((e) => e.rel),
      [],
      `Model archive .zip must not be bundled in resources/agent/models/vosk: ${zipEntries.map((e) => e.rel).join(', ')}`
    );
    for (const modelName of ['vosk-model-small-en-in-0.4', 'vosk-model-small-hi-0.22']) {
      const modelDir = path.join(packagedModelsDir, modelName);
      if (fs.existsSync(path.join(modelDir, 'am', 'final.mdl'))) {
        const files = walkFiles(modelDir);
        const totalBytes = files.reduce((sum, f) => sum + f.size, 0);
        packagedWakeModels[modelName] = { fileCount: files.length, totalBytes };
      }
    }
  }
  if ((isPersonal && !isOnlineFirst) || isStandalone || isLightweight) {
    assert.ok(
      packagedWakeModels['vosk-model-small-en-in-0.4'],
      'Missing bundled vosk-model-small-en-in-0.4'
    );
    assert.ok(
      packagedWakeModels['vosk-model-small-hi-0.22'],
      'Missing bundled vosk-model-small-hi-0.22'
    );
  }
  if (isOnlineFirst) {
    assert.equal(fs.existsSync(path.join(unpackedResourcesDir, 'local-ai')), false, 'Online distribution must not bundle local-ai/');
    assert.equal(Object.keys(packagedWakeModels).length, 0, 'Online distribution must not bundle Vosk models');
  }
  assert.ok(
    fs.existsSync(path.join(unpackedResourcesDir, 'naina-icon.png')),
    'Missing resources/naina-icon.png'
  );
  assert.ok(
    fs.existsSync(path.join(unpackedResourcesDir, 'THIRD_PARTY_NOTICES.md')),
    'Missing resources/THIRD_PARTY_NOTICES.md'
  );

  // Section 23 mandatory release gate: cryptographic source-to-ASAR consistency audit
  const criticalRelPaths = [
    'server/relay.mjs',
    'server/tools/AgentBridge.mjs',
    'server/tools/UserIntentGate.mjs',
    'server/tools/ToolManager.mjs',
    'server/tools/ExecutionLedger.mjs',
    'server/providers/LocalLlama.mjs',
    'server/providers/LocalModelManager.mjs',
    'server/providers/OpenRouterProvider.mjs',
    'server/providers/MetaMuseProvider.mjs',
    'server/providers/MuseCreativeProvider.mjs',
    'server/providers/ConfiguredChat.mjs',
    'server/providers/CloudGatewayProvider.mjs',
    'server/providers/ProviderRouter.mjs',
    'server/memory/MemoryService.mjs',
    'server/memory/MemoryStore.mjs',
    'server/conversations/ConversationService.mjs',
    'server/mcp/NainaMemoryMcpServer.mjs',
    'dist-electron/main.js',
    'dist-electron/preload.cjs',
    'dist/index.html',
  ];
  const sourceToAsarChecks = {};
  const sourceToAsarMismatches = [];
  for (const relPath of criticalRelPaths) {
    const stagedFile = path.join(STAGING_APP_DIR, relPath);
    const asarInfo = hashFileInsideAsar(asarPath, relPath);
    if (!fs.existsSync(stagedFile) || !asarInfo) {
      sourceToAsarMismatches.push({ relPath, reason: !asarInfo ? 'missing_in_asar' : 'missing_in_staging' });
      continue;
    }
    const stagedHash = sha256File(stagedFile);
    if (stagedHash !== asarInfo.sha256) {
      sourceToAsarMismatches.push({ relPath, reason: 'sha256_mismatch', stagedHash, asarHash: asarInfo.sha256 });
    } else {
      sourceToAsarChecks[relPath] = { sha256: asarInfo.sha256, sizeBytes: asarInfo.size };
    }
  }
  assert.deepEqual(sourceToAsarMismatches, [], `Source-to-ASAR consistency mismatch: ${JSON.stringify(sourceToAsarMismatches)}`);

  const setupExeName = `${setupPrefix}-${version}-x64.exe`;
  const portableExeName = `${portablePrefix}-${version}-x64.exe`;
  const packagedLocalAi = path.join(unpackedResourcesDir, 'local-ai');
  if (isStandalone || modelAssets) {
    assert.equal(sha256File(path.join(packagedLocalAi, MODEL_FILE)), MODEL_SHA);
    assert.ok(fs.existsSync(path.join(packagedLocalAi, 'llama-server.exe')));
  }
  const artifactNames = zipOnly ? [portableZipName] : isStandalone
    ? [...(standaloneInstaller ? [setupExeName] : []), portableZipName]
    : setupOnly ? [setupExeName] : [setupExeName, portableExeName, portableZipName];
  const artifacts = artifactNames.map((name) => {
    const fullPath = path.join(releaseOutDir, name);
    assert.ok(fs.existsSync(fullPath), `Missing expected release artifact: ${fullPath}`);
    return {
      name,
      path: fullPath,
      sizeBytes: fs.statSync(fullPath).size,
      sha256: sha256File(fullPath),
      signed: false,
    };
  });

  const shaLines = artifacts.map((a) => `${a.sha256} *${a.name}`).join('\n') + '\n';
  fs.writeFileSync(path.join(releaseOutDir, 'SHA256SUMS.txt'), shaLines, 'utf8');

  const auditReport = {
    zipOnly,
    releaseStamp,
    mode,
    distributionNotice: isPersonal
      ? 'PERSONAL LOCAL USE — NOT FOR PUBLIC DISTRIBUTION'
      : 'PUBLIC RELEASE CANDIDATE (UNCLEARED ASSETS EXCLUDED)',
    version,
    signed: false,
    appId,
    productName,
    userDataFolderName: isStandalone
      ? 'naina-standalone-offline'
      : isLightweight
        ? 'naina-lightweight'
        : isOnlineDist
          ? 'naina-online'
          : rootPkg.name,
    onlineFirst: isOnlineFirst,
    offlineDependenciesRemoved: isOnlineFirst,
    offlineModelBundleCount: isOnlineFirst ? 0 : (isStandalone || modelAssets ? 1 : 0),
    sourceToAsarConsistency: {
      verified: true,
      checkedFilesCount: Object.keys(sourceToAsarChecks).length,
      mismatches: sourceToAsarMismatches,
      files: sourceToAsarChecks,
    },
    localModelSha256: isStandalone || modelAssets ? MODEL_SHA : null,
    builtInCharacter: includePortrait
      ? {
          primary: 'dist/assets/naina-v2/character/naina_master_idle.webp',
          floatingCompact: [
            'dist/assets/naina-v2/floating/naina_floating_224x310.png',
            'dist/assets/naina-v2/floating/naina_floating_288x396.png',
            'dist/assets/naina-v2/floating/naina_floating_368x500.png',
          ],
          floatingFullBody: 'dist/assets/naina-v2/fullbody/naina_fullbody_overlay.webp',
          chatAvatar: 'dist/assets/naina-v2/icons/naina_avatar_96.webp',
          environments: [
            'dist/assets/naina-v2/backgrounds/bedroom_morning.webp',
            'dist/assets/naina-v2/backgrounds/bedroom_night.webp',
          ],
          runtimeAssetCount: PERSONAL_ALLOWED_AVATAR_FILES.length,
          emergencyFallback: 'VoiceOrb',
          sourceMasterSha256: originalMasterHash,
          packagedMasterSha256: packagedMasterInfo?.sha256 ?? null,
          packagedMasterSizeBytes: packagedMasterInfo?.size ?? null,
          hashVerifiedMatch: packagedMasterInfo?.sha256 === originalMasterHash,
        }
      : {
          primary: 'VoiceOrb',
          excludedUnclearedAssets: [
            'public/assets/naina-v2/**',
            'public/avatars/Naina_4C.glb',
            'public/naina.png',
            'public/naina-hands.png',
            'public/naina-room.png',
          ],
        },
    stagedNodeModules,
    stagedDistFileCount: distFiles.length,
    asarEntryCount: asarEntries.length,
    unpackedResourceFileCount: resourceEntries.length,
    wakeWordEngine: isOnlineFirst
      ? {
          engine: 'online_voice_and_cloud_stt',
          bundledVoskModelsCount: 0,
        }
      : isPersonal || isStandalone || isLightweight
        ? {
            engine: 'vosk',
            version: '0.3.41',
            license: 'Apache-2.0',
            models: packagedWakeModels,
          }
        : undefined,
    artifacts,
  };
  fs.writeFileSync(
    path.join(releaseOutDir, auditFileName),
    `${JSON.stringify(auditReport, null, 2)}\n`,
    'utf8'
  );

  console.log(`[release:build] ${mode.toUpperCase()} Audit passed cleanly:`);
  console.log(JSON.stringify(auditReport, null, 2));
}

main().catch((err) => {
  console.error('[release:build] Failed:', err);
  process.exitCode = 1;
});
