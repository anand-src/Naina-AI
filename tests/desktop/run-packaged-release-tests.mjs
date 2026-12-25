import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCREENSHOT_DIR = path.join(rootDir, 'test-results', 'packaged');

function resolveReleaseDir() {
  const dirFlagIdx = process.argv.indexOf('--dir');
  if (dirFlagIdx !== -1 && process.argv[dirFlagIdx + 1]) {
    return path.resolve(process.argv[dirFlagIdx + 1]);
  }
  const rcRoot = path.join(rootDir, 'release-candidates');
  assert.ok(fs.existsSync(rcRoot), 'Missing release-candidates/ directory. Run release:build first.');
  const candidates = fs
    .readdirSync(rcRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name.startsWith('v'))
    .map((d) => path.join(rcRoot, d.name))
    .filter((full) => fs.existsSync(path.join(full, 'win-unpacked', 'Naina AI.exe')))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  assert.ok(candidates.length > 0, 'No built release candidate found under release-candidates/.');
  return candidates[0];
}

function listPackagedAgentPids() {
  try {
    const out = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        "Get-CimInstance Win32_Process | Where-Object { $_.Name -ieq 'naina-agent.exe' } | Select-Object -ExpandProperty ProcessId",
      ],
      { encoding: 'utf8' }
    );
    return out
      .split(/\r?\n/)
      .map((line) => Number(line.trim()))
      .filter((n) => Number.isInteger(n) && n > 0);
  } catch {
    return [];
  }
}

async function isPortOpen(port) {
  return new Promise((resolve) => {
    const sock = net.createConnection({ host: '127.0.0.1', port });
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      sock.destroy();
      resolve(v);
    };
    sock.setTimeout(300);
    sock.once('connect', () => finish(true));
    sock.once('timeout', () => finish(false));
    sock.once('error', () => finish(false));
  });
}

async function waitForPortClosed(port, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!(await isPortOpen(port))) return true;
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
}

async function httpGetRaw(port, reqPath) {
  return new Promise((resolve, reject) => {
    const req = http.get(
      { host: '127.0.0.1', port, path: reqPath, timeout: 3000 },
      (res) => {
        let body = '';
        res.on('data', (chunk) => {
          body += String(chunk);
        });
        res.on('end', () => resolve({ status: res.statusCode, body }));
      }
    );
    req.on('error', reject);
  });
}

async function waitForWindowHealth(win, predicate, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  let lastJson = null;
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      const json = await win.evaluate(async () => {
        const res = await fetch('/api/health');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      });
      lastJson = json;
      if (predicate(json)) {
        return json;
      }
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(
    `Timed out waiting for renderer /api/health: ${lastErr?.message || 'predicate false'} (lastJson=${JSON.stringify(lastJson)})`
  );
}

async function waitForCondition(fn, timeoutMs = 45_000, label = 'condition') {
  const deadline = Date.now() + timeoutMs;
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      const val = await fn();
      if (val) return val;
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timed out waiting for ${label}: ${lastErr?.message || 'false'}`);
}

async function closeElectronAndCheckClean(app, baselineAgentPids, port) {
  const proc = app.process();
  const exitPromise = new Promise((resolve) => {
    if (!proc || proc.exitCode !== null) {
      resolve(proc?.exitCode ?? 0);
      return;
    }
    proc.once('exit', (code) => resolve(code ?? 0));
  });

  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win && !win.isDestroyed()) {
      win.close();
    }
  });

  const exitCode = await Promise.race([
    exitPromise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('Packaged app close timed out')), 15_000)),
  ]);
  assert.equal(exitCode, 0, `Packaged Naina AI.exe exited with ${exitCode}`);

  const portClosed = await waitForPortClosed(port, 10_000);
  assert.equal(portClosed, true, `Relay port ${port} remained open after quit`);

  await new Promise((r) => setTimeout(r, 400));
  const remaining = listPackagedAgentPids().filter((pid) => !baselineAgentPids.includes(pid));
  assert.deepEqual(remaining, [], `Orphan naina-agent.exe remained after quit: ${remaining.join(', ')}`);
}

async function main() {
  const releaseDir = resolveReleaseDir();
  const srcUnpacked = path.join(releaseDir, 'win-unpacked');
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'naina-packaged-test-'));
  const baselineAgentPids = listPackagedAgentPids();

  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

  // Stage temporary copy of local assets OUTSIDE project folder so deleting them proves source independence
  const importSourceDir = path.join(tempRoot, 'owner-local-source');
  fs.mkdirSync(importSourceDir, { recursive: true });
  const glbSrcCopy = path.join(importSourceDir, 'Naina_4C.glb');
  fs.copyFileSync(path.join(rootDir, 'public', 'avatars', 'naina', 'Naina_4C.glb'), glbSrcCopy);
  const pngSrcCopies = ['naina.png', 'naina-hands.png', 'naina-room.png'].map((name) => {
    const dst = path.join(importSourceDir, name);
    fs.copyFileSync(path.join(rootDir, 'public', name), dst);
    return dst;
  });

  try {
    // 1. Copy unpacked release into a folder containing BOTH spaces and Hindi Unicode characters
    const unicodeInstallDir = path.join(tempRoot, 'Naina Release Test', 'नैना ऐप');
    fs.mkdirSync(unicodeInstallDir, { recursive: true });
    fs.cpSync(srcUnpacked, unicodeInstallDir, { recursive: true });
    const packagedExe = path.join(unicodeInstallDir, 'Naina AI.exe');
    assert.ok(fs.existsSync(packagedExe), `Missing copied packaged exe: ${packagedExe}`);

    const port1 = 18891;
    const userData1 = path.join(tempRoot, 'profile-packaged-1');
    fs.mkdirSync(userData1, { recursive: true });

    let imported3dId = '';
    const testSecret = 'AIzaSyPackagedReleaseDpapiTest12345';

    console.log(`• Launching packaged Naina AI.exe from Unicode path (${unicodeInstallDir}) ...`);
    const app1 = await electron.launch({
      executablePath: packagedExe,
      cwd: unicodeInstallDir,
      env: {
        ...process.env,
        NAINA_DESKTOP_USER_DATA_DIR: userData1,
        NAINA_DESKTOP_PORT: String(port1),
      },
    });

    const badAssetResponses = [];
    const consoleErrors = [];
    try {
      const win = await app1.firstWindow();
      win.on('console', (msg) => {
        if (msg.type() === 'error' || msg.type() === 'warning') {
          consoleErrors.push(`[${msg.type()}] ${msg.text()}`);
        }
      });
      win.on('pageerror', (err) => {
        consoleErrors.push(`[pageerror] ${err.message}`);
      });
      win.on('response', (res) => {
        if (res.status() >= 400 && !res.url().includes('favicon')) {
          badAssetResponses.push(`${res.status()} ${res.url()}`);
        }
      });

      await win.waitForSelector('[data-testid="session-status"]', { timeout: 20_000 });
      const health = await waitForWindowHealth(win, (h) => h?.agent?.status === 'online', 25_000);
      assert.equal(health.ok, true);
      assert.equal(health.avatar3dAvailable, false, 'Packaged release must exclude bundled 3D GLB');
      assert.equal(health.portraitAvailable, false, 'Packaged release must exclude bundled portrait PNG');
      assert.equal(health.agent.hotkey?.combo, 'Ctrl+Alt+Shift+X');
      assert.equal(health.sessionScopedPcControl, true);

      // External unauthenticated probe must still receive 403
      const extProbe = await httpGetRaw(port1, '/api/health');
      assert.equal(extProbe.status, 403);

      // Default VoiceOrb loads cleanly
      assert.equal(await win.locator('section.stage').getAttribute('data-avatar-style'), 'voiceorb');
      assert.equal(await win.locator('[data-testid="avatar-3d-canvas"]').count(), 0);
      assert.deepEqual(badAssetResponses, [], `Unexpected HTTP 4xx/5xx asset responses: ${badAssetResponses.join(', ')}`);
      await win.screenshot({ path: path.join(SCREENSHOT_DIR, '01_default_voiceorb.png') });

      // Save DPAPI key & synthetic SQLite memory item to verify persistence across restart
      await win.click('button[aria-label="Settings"]');
      await win.waitForSelector('[data-testid="protected-key-panel"]');
      await win.fill('[data-testid="protected-key-input"]', testSecret);
      await win.click('[data-testid="protected-key-save"]');
      await win.waitForSelector('[data-testid="protected-key-status"]:has-text("Saved (DPAPI protected)")');

      const memSaveRes = await win.evaluate(async () => {
        await window.nainaDesktop.memory.updateSettings({ rememberEnabled: true });
        return window.nainaDesktop.memory.saveItem({
          category: 'preferences',
          normalizedKey: 'reply_style',
          displayValue: 'Short Hinglish answers',
        });
      });
      assert.equal(memSaveRes.ok, true);

      // Import 3D GLB via real Avatar Library UI button + stubbed native Electron file picker
      await win.waitForSelector('[data-testid="avatar-library-panel"]');
      assert.equal(await win.locator('[data-testid="avatar-style-select"] option[value="3d"]').count(), 0);

      await app1.evaluate(({ dialog }, pickedPath) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [pickedPath] });
      }, glbSrcCopy);
      await win.click('[data-testid="avatar-import-3d-btn"]');
      await win.waitForSelector('[data-testid="avatar-library-notice"]', { timeout: 20_000 });

      const catAfter3d = await win.evaluate(() => window.nainaDesktop.avatar.getCatalog());
      const entry3d = catAfter3d.items.find((i) => i.kind === '3d');
      assert.ok(entry3d, 'Imported 3D GLB must appear in Avatar Library catalog');
      assert.equal(entry3d.rigMode, 'full_naina_rig');
      imported3dId = entry3d.id;

      // Remove original source GLB right after import to verify zero dependency on original source path
      fs.rmSync(glbSrcCopy, { force: true });

      // Wait for packaged WebGL 3D rendering of Naina_4C with all 3 facial mesh primitives
      try {
        await win.waitForSelector('[data-testid="avatar-3d-stage"][data-avatar-status="ready"]', {
          timeout: 12_000,
        });
      } catch (err) {
        const diag = await win.evaluate(() => ({
          stageStyle: document.querySelector('section.stage')?.getAttribute('data-avatar-style'),
          stageId: document.querySelector('section.stage')?.getAttribute('data-avatar-id'),
          avatar3dStatus: document.querySelector('[data-testid="avatar-3d-stage"]')?.getAttribute('data-avatar-status'),
          avatar3dErr: document.querySelector('[data-testid="avatar-3d-error"]')?.textContent,
          libErr: document.querySelector('[data-testid="avatar-library-error"]')?.textContent,
        }));
        throw new Error(`3D failed to reach ready (${err.message}); diag=${JSON.stringify(diag)}; console=${consoleErrors.join(' | ')}`);
      }
      const stageMeta = await win.evaluate(() => {
        const el = document.querySelector('[data-testid="avatar-3d-stage"]');
        return {
          tris: el?.getAttribute('data-3d-tris'),
          morphs: el?.getAttribute('data-3d-morphs'),
          primitives: el?.getAttribute('data-3d-primitives'),
          skinBound: el?.getAttribute('data-3d-skin-bound'),
          rigMode: el?.getAttribute('data-3d-rig-mode'),
        };
      });
      assert.equal(stageMeta.primitives, '3', 'All 3 facial primitives (Naina_PBR, MouthInterior, Teeth) must bind');
      assert.equal(stageMeta.skinBound, 'true');
      assert.equal(stageMeta.rigMode, 'full_naina_rig');
      assert.equal(Number(stageMeta.morphs), 29);
      assert.ok(Number(stageMeta.tris) >= 80_000);

      // Capture neutral 3D, Happy smile, Surprised mouth opening, and custom camera/brightness
      await win.click('button:has-text("Close")');
      await new Promise((r) => setTimeout(r, 300));
      const neutralShot = await win.screenshot({ path: path.join(SCREENSHOT_DIR, '02_imported_3d_neutral.png') });

      await win.click('button[aria-label="Settings"]');
      await win.click('[data-testid="preview-expr-happy"]');
      await win.click('button:has-text("Close")');
      await new Promise((r) => setTimeout(r, 400));
      const happyShot = await win.screenshot({ path: path.join(SCREENSHOT_DIR, '03_imported_3d_happy.png') });
      assert.notEqual(
        Buffer.compare(neutralShot, happyShot),
        0,
        '3D happy expression render must visually differ from neutral'
      );

      await win.click('button[aria-label="Settings"]');
      await win.click('[data-testid="preview-expr-surprised"]');
      await win.click('button:has-text("Close")');
      await new Promise((r) => setTimeout(r, 400));
      const surprisedShot = await win.screenshot({
        path: path.join(SCREENSHOT_DIR, '04_imported_3d_surprised_mouth.png'),
      });
      assert.notEqual(
        Buffer.compare(neutralShot, surprisedShot),
        0,
        '3D surprised mouth/eyes render must visually differ from neutral'
      );

      // Verify camera zoom, brightness & blinking/expression clear controls
      await win.click('button[aria-label="Settings"]');
      await win.click('[data-testid="preview-expression-clear"]');
      await win.locator('[data-testid="character-camera-zoom"]').fill('1.25');
      await win.locator('[data-testid="character-brightness"]').fill('1.2');
      await win.click('[data-testid="character-restore-camera-btn"]');
      assert.equal(await win.locator('[data-testid="character-camera-zoom"]').inputValue(), '1');

      // Import 2D PNG character set (naina.png, naina-hands.png, naina-room.png)
      await app1.evaluate(({ dialog }, pickedPaths) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: pickedPaths });
      }, pngSrcCopies);
      await win.click('[data-testid="avatar-import-2d-btn"]');
      await win.waitForSelector('section.stage[data-avatar-style="2d"]', { timeout: 15_000 });
      for (const p of pngSrcCopies) fs.rmSync(p, { force: true });

      await win.click('button:has-text("Close")');
      await new Promise((r) => setTimeout(r, 450));
      await win.screenshot({ path: path.join(SCREENSHOT_DIR, '05_imported_2d.png') });

      // Switch 2D -> VoiceOrb -> 3D cleanly
      await win.click('button[aria-label="Settings"]');
      await win.click('[data-testid="avatar-restore-default-btn"]');
      await win.waitForSelector('section.stage[data-avatar-style="voiceorb"]', { timeout: 8_000 });

      await win.click(`[data-testid="avatar-activate-btn-${imported3dId}"]`);
      await win.waitForSelector('[data-testid="avatar-3d-stage"][data-avatar-status="ready"]', {
        timeout: 20_000,
      });
      await win.click('button:has-text("Close")');

      // PC Control defaults OFF
      assert.equal(await win.locator('text=PC Control ON').count(), 0);
      console.log('PASS (Unicode packaged launch, VoiceOrb -> 3D GLB import -> 2D import -> switching -> DPAPI & SQLite saved)');
    } finally {
      await closeElectronAndCheckClean(app1, baselineAgentPids, port1);
    }

    // 2. Restart packaged app on SAME isolated profile -> verify 3D character, DPAPI key & SQLite memory persist
    console.log('• Restarting packaged Naina AI.exe to verify avatar, memory & DPAPI key persistence ...');
    const appRestart = await electron.launch({
      executablePath: packagedExe,
      cwd: unicodeInstallDir,
      env: {
        ...process.env,
        NAINA_DESKTOP_USER_DATA_DIR: userData1,
        NAINA_DESKTOP_PORT: String(port1),
      },
    });
    try {
      const win = await appRestart.firstWindow();
      await win.waitForSelector('[data-testid="avatar-3d-stage"][data-avatar-status="ready"]', {
        timeout: 25_000,
      });
      const persistMeta = await win.evaluate(() => ({
        primitives: document.querySelector('[data-testid="avatar-3d-stage"]')?.getAttribute('data-3d-primitives'),
        style: document.querySelector('section.stage')?.getAttribute('data-avatar-style'),
      }));
      assert.equal(persistMeta.style, '3d');
      assert.equal(persistMeta.primitives, '3');

      await win.click('button[aria-label="Settings"]');
      await win.waitForSelector('[data-testid="protected-key-status"]:has-text("Saved (DPAPI protected)")');
      const memItems = await win.evaluate(() => window.nainaDesktop.memory.listItems());
      assert.equal(memItems.ok, true);
      assert.ok(memItems.items.some((m) => m.displayValue === 'Short Hinglish answers'));

      await win.screenshot({ path: path.join(SCREENSHOT_DIR, '06_settings_avatar_library_restart.png') });
      console.log('PASS (imported 3D avatar, DPAPI key, and SQLite memory persisted cleanly across restart)');
    } finally {
      await closeElectronAndCheckClean(appRestart, baselineAgentPids, port1);
    }

    // 3. Delete active imported model.glb on disk -> relaunch and verify graceful VoiceOrb recovery
    console.log('• Verifying missing imported asset recovery back to VoiceOrb ...');
    const activeGlbFile = path.join(userData1, 'avatars', imported3dId, 'model.glb');
    assert.ok(fs.existsSync(activeGlbFile));
    fs.unlinkSync(activeGlbFile);

    const appRecovery = await electron.launch({
      executablePath: packagedExe,
      cwd: unicodeInstallDir,
      env: {
        ...process.env,
        NAINA_DESKTOP_USER_DATA_DIR: userData1,
        NAINA_DESKTOP_PORT: String(port1),
      },
    });
    try {
      const win = await appRecovery.firstWindow();
      await win.waitForSelector('section.stage[data-avatar-style="voiceorb"]', { timeout: 20_000 });
      await win.click('button[aria-label="Settings"]');
      await win.waitForSelector('[data-testid="avatar-library-error"]');
      const errText = await win.locator('[data-testid="avatar-library-error"]').textContent();
      assert.match(errText || '', /missing|VoiceOrb/i);
      console.log('PASS (missing imported asset automatically recovered to VoiceOrb)');
    } finally {
      await closeElectronAndCheckClean(appRecovery, baselineAgentPids, port1);
    }

    // 4. Controlled missing-worker fallback in packaged exe
    console.log('• Verifying packaged missing-worker graceful voice-only fallback ...');
    const port2 = 18892;
    const userData2 = path.join(tempRoot, 'profile-missing-worker');
    fs.mkdirSync(userData2, { recursive: true });
    const app2 = await electron.launch({
      executablePath: packagedExe,
      cwd: unicodeInstallDir,
      env: {
        ...process.env,
        NAINA_DESKTOP_USER_DATA_DIR: userData2,
        NAINA_DESKTOP_PORT: String(port2),
        NAINA_DESKTOP_AGENT_EXE: path.join(tempRoot, 'nonexistent', 'naina-agent.exe'),
      },
    });
    try {
      const win = await app2.firstWindow();
      await win.waitForSelector('[data-testid="session-status"]', { timeout: 20_000 });
      const health2 = await waitForWindowHealth(win, (h) => h?.agent?.status === 'error', 15_000);
      assert.equal(health2.agent.status, 'error');
      const startVisible = await win.locator('button:has-text("Start conversation")').isVisible();
      assert.equal(startVisible, true, 'Voice Start conversation button must stay available when agent is missing');
      console.log('PASS (graceful missing-worker voice-only fallback)');
    } finally {
      await closeElectronAndCheckClean(app2, baselineAgentPids, port2);
    }

    // 5. Smoke-launch unsigned Portable .exe in an isolated userData directory (never touching %APPDATA%\naina-voice)
    const portableExe = fs
      .readdirSync(releaseDir)
      .find((name) => /^Naina-AI-Portable-.*-x64\.exe$/i.test(name));
    assert.ok(portableExe, `Missing portable EXE in ${releaseDir}`);
    const portableExePath = path.join(releaseDir, portableExe);
    const port3 = 18893;
    const userData3 = path.join(tempRoot, 'profile-portable-smoke');
    fs.mkdirSync(userData3, { recursive: true });

    console.log(`• Smoke-launching unsigned ${portableExe} (isolated userData) ...`);
    const portableProc = spawn(portableExePath, [], {
      cwd: releaseDir,
      stdio: 'ignore',
      windowsHide: false,
      env: {
        ...process.env,
        NAINA_DESKTOP_USER_DATA_DIR: userData3,
        NAINA_DESKTOP_PORT: String(port3),
      },
    });

    try {
      await waitForCondition(async () => {
        const res = await httpGetRaw(port3, '/api/health');
        const newAgents = listPackagedAgentPids().filter((pid) => !baselineAgentPids.includes(pid));
        return res.status === 403 && newAgents.length > 0;
      }, 45_000, 'portable EXE relay + naina-agent.exe startup');
      console.log('PASS (portable EXE extracted, started guarded relay + bundled naina-agent.exe cleanly)');
    } finally {
      try {
        execFileSync(
          'powershell.exe',
          [
            '-NoProfile',
            '-Command',
            `$procs = Get-Process -Name 'Naina AI' -ErrorAction SilentlyContinue | Where-Object { $_.Path -like '*AppData*Temp*' }; foreach ($p in $procs) { [void]$p.CloseMainWindow() }`,
          ],
          { encoding: 'utf8' }
        );
      } catch {
        // ignore
      }
      const closed = await waitForPortClosed(port3, 12_000);
      if (!closed && portableProc.exitCode === null) {
        portableProc.kill();
      }
      await waitForPortClosed(port3, 5000);
      await new Promise((r) => setTimeout(r, 500));
      const remaining = listPackagedAgentPids().filter((pid) => !baselineAgentPids.includes(pid));
      assert.deepEqual(remaining, [], `Orphan naina-agent.exe remained after portable close: ${remaining.join(', ')}`);
    }

    console.log('\n[packaged-release-tests] ALL 5 PACKAGED  VERIFICATIONS PASSED.');
  } finally {
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      // Ignore transient Windows Defender hold
    }
  }
}

main().catch((err) => {
  console.error('\n[packaged-release-tests] FAILED:', err);
  process.exit(1);
});
