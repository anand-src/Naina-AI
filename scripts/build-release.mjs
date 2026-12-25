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

const FORBIDDEN_RELEASE_SUBSTRINGS = [
  '.glb',
  '.gltf',
  '.blend',
  'naina-hands.png',
  'naina-room.png',
  'avatars/',
  '.env',
  '.venv',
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

function formatTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const data = fs.readFileSync(filePath);
  hash.update(data);
  return hash.digest('hex');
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

function readAsarFileList(asarPath) {
  const fd = fs.openSync(asarPath, 'r');
  try {
    const headerBuf = Buffer.alloc(16);
    fs.readSync(fd, headerBuf, 0, 16, 0);
    // Chromium pickle header:
    // bytes 0..3: payload size 4, bytes 4..7: size1, bytes 8..11: size2, bytes 12..15: json string byte length
    const jsonSize = headerBuf.readUInt32LE(12);
    const jsonBuf = Buffer.alloc(jsonSize);
    fs.readSync(fd, jsonBuf, 0, jsonSize, 16);
    const tree = JSON.parse(jsonBuf.toString('utf8'));
    const paths = [];
    const visit = (node, prefix = '') => {
      if (!node || typeof node !== 'object' || !node.files) return;
      for (const [name, child] of Object.entries(node.files)) {
        const rel = prefix ? `${prefix}/${name}` : name;
        if (child.files) {
          visit(child, rel);
        } else {
          paths.push({ rel, size: Number(child.size || 0) });
        }
      }
    };
    visit(tree);
    return paths;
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
        // Never copy nested node_modules blindly; resolve explicitly below so layout stays valid.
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
      // If resolved came from a nested <srcDir>/node_modules/<depName>, preserve nested path if top-level conflicts;
      // otherwise copy into top-level staging node_modules.
      const isNested = resolved.startsWith(path.join(srcDir, 'node_modules'));
      const depDestDir = isNested
        ? path.join(destDir, 'node_modules', ...depName.split('/'))
        : path.join(targetNodeModulesDir, ...depName.split('/'));
      queue.push({ pkgName: depName, srcDir: resolved, destDir: depDestDir });
    }
  }

  return stagedPackages;
}

function assertCleanEntries(entries, contextLabel) {
  const violations = [];
  for (const item of entries) {
    const normalized = item.rel.replace(/\\/g, '/').toLowerCase();
    for (const needle of FORBIDDEN_RELEASE_SUBSTRINGS) {
      if (normalized.includes(needle)) {
        violations.push(`${item.rel} (matched '${needle}')`);
      }
    }
    if (normalized === 'naina.png' || normalized.endsWith('/naina.png')) {
      violations.push(`${item.rel} (matched uncleared 'naina.png')`);
    }
  }
  assert.equal(
    violations.length,
    0,
    `Forbidden or uncleared files detected in ${contextLabel}:\n${violations.join('\n')}`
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
  const skipAgent = process.argv.includes('--skip-agent');
  const finalizeFlagIdx = process.argv.indexOf('--finalize-only');
  const finalizeOnlyDir =
    finalizeFlagIdx !== -1 && process.argv[finalizeFlagIdx + 1]
      ? path.resolve(ROOT_DIR, process.argv[finalizeFlagIdx + 1])
      : null;

  const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  const version = rootPkg.version || '0.1.0';
  const releaseStamp = finalizeOnlyDir
    ? path.basename(finalizeOnlyDir)
    : `v${version}-${formatTimestamp()}`;
  const releaseOutDir =
    finalizeOnlyDir || path.join(ROOT_DIR, 'release-candidates', releaseStamp);

  let stagedNodeModules = [];
  let distFiles = [];

  if (!finalizeOnlyDir) {
    console.log(`[release:build] Starting clean release build (${releaseStamp})...`);

  // 1. Cleared icon + Electron main/preload build
  runCmd(process.execPath, [path.join(ROOT_DIR, 'scripts', 'generate-icon.mjs')]);
  runCmd(process.execPath, [
    path.join(ROOT_DIR, 'node_modules', 'typescript', 'bin', 'tsc'),
    '-p',
    path.join(ROOT_DIR, 'tsconfig.electron.json'),
  ]);
  runCmd(process.execPath, [path.join(ROOT_DIR, 'scripts', 'copy-electron-assets.mjs')]);

  // 2. Build/verify standalone PyInstaller worker (unless explicitly skipped)
  const agentExe = path.join(STAGING_RESOURCES_DIR, 'agent', 'naina-agent.exe');
  if (!skipAgent || !fs.existsSync(agentExe)) {
    console.log('[release:build] Building standalone Python worker...');
    await buildStandaloneAgent();
  } else {
    console.log('[release:build] Reusing verified staged Python worker (--skip-agent).');
  }
  assert.ok(fs.existsSync(agentExe), `Missing standalone agent executable: ${agentExe}`);

  // 3. Stage clean app directory (outside ASAR dev clutter, excluding uncleared assets)
  fs.rmSync(STAGING_APP_DIR, { recursive: true, force: true });
  fs.mkdirSync(STAGING_APP_DIR, { recursive: true });

  const stagedDistDir = path.join(STAGING_APP_DIR, 'dist');
  runCmd(process.execPath, [
    path.join(ROOT_DIR, 'node_modules', 'vite', 'bin', 'vite.js'),
    'build',
    '--outDir',
    stagedDistDir,
    '--emptyOutDir',
  ]);

  // Strip uncleared artwork and 3D avatar assets from staged renderer dist only (leave public/ intact)
  fs.rmSync(path.join(stagedDistDir, 'avatars'), { recursive: true, force: true });
  for (const uncleared of ['naina.png', 'naina-hands.png', 'naina-room.png']) {
    fs.rmSync(path.join(stagedDistDir, uncleared), { force: true });
  }

  // Copy compiled Electron main/preload + Node relay server + notices
  fs.cpSync(path.join(ROOT_DIR, 'dist-electron'), path.join(STAGING_APP_DIR, 'dist-electron'), {
    recursive: true,
  });
  fs.cpSync(path.join(ROOT_DIR, 'server'), path.join(STAGING_APP_DIR, 'server'), {
    recursive: true,
  });
  fs.copyFileSync(
    path.join(ROOT_DIR, 'THIRD_PARTY_NOTICES.md'),
    path.join(STAGING_APP_DIR, 'THIRD_PARTY_NOTICES.md')
  );

  // Minimal runtime package.json preserving original identity ("naina-voice")
  const stagedPkg = {
    name: rootPkg.name,
    version,
    private: true,
    description: 'Naina — Personal Windows AI Voice Assistant',
    author: 'Anand',
    type: 'module',
    main: 'dist-electron/main.js',
    dependencies: {
      '@google/genai': rootPkg.dependencies['@google/genai'],
      ws: rootPkg.dependencies['ws'],
    },
  };
  fs.writeFileSync(
    path.join(STAGING_APP_DIR, 'package.json'),
    `${JSON.stringify(stagedPkg, null, 2)}\n`,
    'utf8'
  );

  stagedNodeModules = stageRuntimeNodeModules(
    ['@google/genai', 'ws'],
    path.join(STAGING_APP_DIR, 'node_modules')
  );

  distFiles = walkFiles(stagedDistDir);
  assertCleanEntries(distFiles, 'staged dist/');
  assert.ok(fs.existsSync(path.join(stagedDistDir, 'index.html')), 'Missing staged dist/index.html');
  assert.ok(fs.existsSync(path.join(stagedDistDir, 'naina-mark.svg')), 'Missing cleared naina-mark.svg');

  // 4. Configure unsigned x64 Windows NSIS + Portable + unpacked dir build
  fs.mkdirSync(releaseOutDir, { recursive: true });
  const builderConfig = {
    appId: 'com.naina.voice',
    productName: 'Naina AI',
    electronVersion: rootPkg.devDependencies.electron,
    npmRebuild: false,
    buildDependenciesFromSource: false,
    directories: {
      app: 'build-staging/app',
      output: releaseOutDir,
      buildResources: 'build',
    },
    asar: true,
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
      {
        from: 'build-staging/resources/agent',
        to: 'agent',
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
      target: [
        { target: 'nsis', arch: ['x64'] },
        { target: 'portable', arch: ['x64'] },
        { target: 'dir', arch: ['x64'] },
      ],
    },
    nsis: {
      oneClick: false,
      perMachine: false,
      allowToChangeInstallationDirectory: true,
      createDesktopShortcut: true,
      createStartMenuShortcut: true,
      shortcutName: 'Naina AI',
      installerIcon: 'build/icon.ico',
      uninstallerIcon: 'build/icon.ico',
      artifactName: 'Naina-AI-Setup-${version}-x64.${ext}',
    },
    portable: {
      artifactName: 'Naina-AI-Portable-${version}-x64.${ext}',
    },
  };
  fs.writeFileSync(
    ELECTRON_BUILDER_CONFIG_PATH,
    `${JSON.stringify(builderConfig, null, 2)}\n`,
    'utf8'
  );

  const builderCli = path.join(ROOT_DIR, 'node_modules', 'electron-builder', 'cli.js');
  runCmd(process.execPath, [builderCli, '--win', '--x64', '--config', ELECTRON_BUILDER_CONFIG_PATH], {
    env: {
      ...process.env,
      CSC_IDENTITY_AUTO_DISCOVERY: 'false',
      WIN_CSC_LINK: '',
      WIN_CSC_KEY_PASSWORD: '',
    },
  });
  } else {
    console.log(`[release:build] Finalizing & auditing existing build: ${releaseOutDir}`);
    distFiles = walkFiles(path.join(STAGING_APP_DIR, 'dist'));
  }

  // 5. Create portable ZIP from win-unpacked
  const winUnpackedDir = path.join(releaseOutDir, 'win-unpacked');
  assert.ok(fs.existsSync(winUnpackedDir), `Missing win-unpacked directory: ${winUnpackedDir}`);
  const portableZipName = `Naina-AI-Portable-${version}-x64.zip`;
  const portableZipPath = path.join(releaseOutDir, portableZipName);
  fs.rmSync(portableZipPath, { force: true });
  runCmd('powershell.exe', [
    '-NoProfile',
    '-Command',
    `Compress-Archive -Path '${winUnpackedDir}\\*' -DestinationPath '${portableZipPath}' -CompressionLevel Optimal -Force`,
  ]);

  // 6. Audit packaged ASAR, unpacked resources, and output deliverables
  const asarPath = path.join(winUnpackedDir, 'resources', 'app.asar');
  assert.ok(fs.existsSync(asarPath), `Missing packaged app.asar: ${asarPath}`);
  const asarEntries = readAsarFileList(asarPath);
  assertCleanEntries(asarEntries, 'app.asar');

  const unpackedResourcesDir = path.join(winUnpackedDir, 'resources');
  const resourceEntries = walkFiles(unpackedResourcesDir).filter(
    (entry) => entry.rel.replace(/\\/g, '/') !== 'app.asar'
  );
  assertCleanEntries(resourceEntries, 'win-unpacked/resources/');
  assert.ok(
    fs.existsSync(path.join(unpackedResourcesDir, 'agent', 'naina-agent.exe')),
    'Missing resources/agent/naina-agent.exe outside ASAR'
  );
  assert.ok(
    fs.existsSync(path.join(unpackedResourcesDir, 'naina-icon.png')),
    'Missing resources/naina-icon.png'
  );
  assert.ok(
    fs.existsSync(path.join(unpackedResourcesDir, 'THIRD_PARTY_NOTICES.md')),
    'Missing resources/THIRD_PARTY_NOTICES.md'
  );

  const setupExeName = `Naina-AI-Setup-${version}-x64.exe`;
  const portableExeName = `Naina-AI-Portable-${version}-x64.exe`;
  const artifacts = [setupExeName, portableExeName, portableZipName].map((name) => {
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
    releaseStamp,
    version,
    signed: false,
    appId: 'com.naina.voice',
    productName: 'Naina AI',
    userDataFolderName: rootPkg.name,
    excludedUnclearedAssets: [
      'public/avatars/Naina_4C.glb',
      'public/naina.png',
      'public/naina-hands.png',
      'public/naina-room.png',
    ],
    stagedNodeModules,
    stagedDistFileCount: distFiles.length,
    asarEntryCount: asarEntries.length,
    unpackedResourceFileCount: resourceEntries.length,
    artifacts,
  };
  fs.writeFileSync(
    path.join(releaseOutDir, 'package-audit.json'),
    `${JSON.stringify(auditReport, null, 2)}\n`,
    'utf8'
  );

  console.log('[release:build] Audit passed cleanly:');
  console.log(JSON.stringify(auditReport, null, 2));
}

main().catch((err) => {
  console.error('[release:build] Failed:', err);
  process.exitCode = 1;
});
