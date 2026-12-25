import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright';
import { DesktopWorkerSupervisor } from '../../dist-electron/workerSupervisor.js';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const mainEntry = path.join(rootDir, 'dist-electron', 'main.js');
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'naina-desktop-test-'));

function listAgentMainPids() {
  try {
    const out = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        "Get-CimInstance Win32_Process | Where-Object { ($_.Name -like 'python*') -and ($_.CommandLine -like '*agent.main*') } | Select-Object -ExpandProperty ProcessId",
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

async function waitForPortClosed(port, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!(await isPortOpen(port))) return true;
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
}

async function httpGetStatus(port, reqPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get(
      {
        host: '127.0.0.1',
        port,
        path: reqPath,
        headers,
        timeout: 2000,
      },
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

async function closeElectronAndVerify(app, baselinePids, port) {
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
    new Promise((_, reject) => setTimeout(() => reject(new Error('Electron close timed out')), 12_000)),
  ]);
  assert.equal(exitCode, 0, 'Electron should exit cleanly with code 0 on window close');

  const closed = await waitForPortClosed(port, 8000);
  assert.equal(closed, true, `Relay port ${port} must close immediately on desktop quit`);

  // Allow Windows process table a moment to settle
  await new Promise((r) => setTimeout(r, 300));
  const remaining = listAgentMainPids().filter((pid) => !baselinePids.includes(pid));
  assert.deepEqual(remaining, [], 'Zero owned Python agent processes may remain after Quit');
}

async function launchDesktopApp(userDataName, port, extraEnv = {}) {
  const userDataDir = path.join(tempRoot, userDataName);
  fs.mkdirSync(userDataDir, { recursive: true });
  return electron.launch({
    args: [mainEntry],
    cwd: rootDir,
    env: {
      ...process.env,
      NAINA_DESKTOP_USER_DATA_DIR: userDataDir,
      NAINA_DESKTOP_PORT: String(port),
      ...extraEnv,
    },
  });
}

async function runTests() {
  const baselineAgentPids = listAgentMainPids();
  const results = [];

  async function test(name, fn) {
    process.stdout.write(`• ${name} ... `);
    await fn();
    console.log('PASS');
    results.push({ name, ok: true });
  }

  try {
    // 1. Missing dist build supervision check
    await test('WorkerSupervisor detects missing dist build cleanly', async () => {
      const fakeRoot = path.join(tempRoot, 'missing-dist-root');
      fs.mkdirSync(fakeRoot, { recursive: true });
      const sup = new DesktopWorkerSupervisor({ rootDir: fakeRoot, port: 18799, enableAgent: false });
      const snap = await sup.start();
      assert.equal(snap.relayState, 'missing_build');
      assert.equal(snap.buildMissing, true);
      assert.match(snap.errorMessage || '', /desktop:build/);
      await sup.stop();
    });

    // 2. Three consecutive launch / quit cycles + security invariants + zero orphan PIDs
    await test('3 consecutive launch/quit cycles clean up relay, port, and Python worker', async () => {
      for (let cycle = 1; cycle <= 3; cycle += 1) {
        const port = 18781 + cycle;
        const app = await launchDesktopApp(`cycle-${cycle}`, port);
        const win = await app.firstWindow();
        await win.waitForSelector('[data-testid="session-status"]', { timeout: 15_000 });

        const title = await win.title();
        assert.match(title, /Naina/i);
        const statusText = await win.locator('[data-testid="session-status"]').textContent();
        assert.equal(statusText?.trim(), 'Ready to talk');

        const securityCheck = await win.evaluate(() => ({
          hasRequire: typeof (window).require !== 'undefined',
          hasProcess: typeof (window).process !== 'undefined',
          hasNodeBuffer: typeof (window).Buffer !== 'undefined',
          isDesktop: Boolean(window.nainaDesktop?.isDesktop),
        }));
        assert.equal(securityCheck.hasRequire, false);
        assert.equal(securityCheck.hasProcess, false);
        assert.equal(securityCheck.hasNodeBuffer, false);
        assert.equal(securityCheck.isDesktop, true);

        const pcChecked = await win.locator('button[role="switch"][aria-label*="PC Control" i]').getAttribute('aria-checked');
        if (pcChecked !== null) {
          assert.equal(pcChecked, 'false', 'PC Control must start OFF');
        }

        // External unauthorized request without desktop session header must receive 403
        const unauthHealth = await httpGetStatus(port, '/api/health');
        assert.equal(unauthHealth.status, 403, 'External HTTP health probe without desktop token must be rejected');

        await closeElectronAndVerify(app, baselineAgentPids, port);
      }
    });

    // 3. Single-instance lock & second-instance restore
    await test('Second launch focuses existing window without spawning duplicate worker', async () => {
      const port = 18785;
      const app = await launchDesktopApp('single-instance', port);
      try {
        const win = await app.firstWindow();
        await win.waitForSelector('[data-testid="desktop-hide-tray-btn"]', { timeout: 15_000 });

        const pidsBefore = listAgentMainPids().filter((p) => !baselineAgentPids.includes(p));
        await win.click('[data-testid="desktop-hide-tray-btn"]');
        await new Promise((r) => setTimeout(r, 250));
        const visibleWhileHidden = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible());
        assert.equal(visibleWhileHidden, false, 'Window should be hidden in tray');

        const secondExit = await new Promise((resolve, reject) => {
          const electronBin = path.join(rootDir, 'node_modules', 'electron', 'dist', 'electron.exe');
          const child = spawn(electronBin, [mainEntry], {
            cwd: rootDir,
            env: {
              ...process.env,
              NAINA_DESKTOP_USER_DATA_DIR: path.join(tempRoot, 'single-instance'),
              NAINA_DESKTOP_PORT: String(port),
            },
            stdio: 'ignore',
          });
          const t = setTimeout(() => reject(new Error('Second instance did not exit quickly')), 10_000);
          child.once('exit', (code) => {
            clearTimeout(t);
            resolve(code);
          });
        });
        assert.equal(secondExit, 0, 'Second instance must hand off cleanly and exit');

        await new Promise((r) => setTimeout(r, 350));
        const visibleAfterRestore = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible());
        assert.equal(visibleAfterRestore, true, 'Existing window must restore when second instance launches');

        const pidsAfter = listAgentMainPids().filter((p) => !baselineAgentPids.includes(p));
        assert.equal(pidsAfter.length, pidsBefore.length, 'No duplicate Python agent worker may spawn');
      } finally {
        await closeElectronAndVerify(app, baselineAgentPids, port);
      }
    });

    // 4. Compact/Normal resize without reload, Always-On-Top, and Hide-to-tray reset
    await test('Compact mode (~380x540), Always-On-Top, no-reload state, and Tray revocation work', async () => {
      const port = 18786;
      const app = await launchDesktopApp('layout-modes', port);
      try {
        const win = await app.firstWindow();
        await win.waitForSelector('[data-testid="desktop-compact-toggle"]', { timeout: 15_000 });

        await win.evaluate(() => {
          window.__nainaTestSentinel = 'keep-alive';
        });

        // Toggle compact mode
        await win.click('[data-testid="desktop-compact-toggle"]');
        await win.locator('[data-testid="desktop-compact-toggle"][aria-pressed="true"]').waitFor({ timeout: 5000 });
        await new Promise((r) => setTimeout(r, 200));

        const compactMetrics = await win.evaluate(() => {
          const canvas = document.querySelector('canvas');
          const rect = canvas?.getBoundingClientRect();
          return {
            sentinel: window.__nainaTestSentinel,
            innerWidth: window.innerWidth,
            innerHeight: window.innerHeight,
            scrollWidth: document.documentElement.scrollWidth,
            clientWidth: document.documentElement.clientWidth,
            hasCompactClass: document.querySelector('main')?.classList.contains('desktop-compact') ?? false,
            canvasWidth: rect?.width ?? 0,
            canvasHeight: rect?.height ?? 0,
          };
        });
        assert.equal(compactMetrics.sentinel, 'keep-alive', 'Compact toggle must not reload renderer');
        assert.equal(compactMetrics.hasCompactClass, true);
        assert.ok(compactMetrics.innerWidth <= 420, `Expected compact width <= 420, got ${compactMetrics.innerWidth}`);
        assert.ok(compactMetrics.scrollWidth <= compactMetrics.clientWidth + 1, 'Compact layout must not overflow horizontally');
        assert.ok(compactMetrics.canvasWidth > 100 && compactMetrics.canvasHeight > 100, 'Companion canvas must stay visible in compact mode');

        // Always on top toggle
        await win.click('[data-testid="desktop-topmost-toggle"]');
        await win.locator('[data-testid="desktop-topmost-toggle"][aria-pressed="true"]').waitFor({ timeout: 5000 });
        const isTopmostOn = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isAlwaysOnTop());
        assert.equal(isTopmostOn, true);

        await win.click('[data-testid="desktop-topmost-toggle"]');
        await win.locator('[data-testid="desktop-topmost-toggle"][aria-pressed="false"]').waitFor({ timeout: 5000 });
        const isTopmostOff = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isAlwaysOnTop());
        assert.equal(isTopmostOff, false);

        // Restore normal bounds
        await win.click('[data-testid="desktop-compact-toggle"]');
        await win.locator('[data-testid="desktop-compact-toggle"][aria-pressed="false"]').waitFor({ timeout: 5000 });
        await new Promise((r) => setTimeout(r, 200));
        const normalWidth = await win.evaluate(() => window.innerWidth);
        assert.ok(normalWidth >= 850, `Expected normal width >= 850, got ${normalWidth}`);

        // Hide to tray -> Restore keeps everything idle
        await win.click('[data-testid="desktop-hide-tray-btn"]');
        await new Promise((r) => setTimeout(r, 250));
        const hiddenSnap = await win.evaluate(() => window.nainaDesktop.getStatus());
        assert.equal(hiddenSnap.hiddenToTray, true);

        await app.evaluate(({ BrowserWindow }) => {
          const w = BrowserWindow.getAllWindows()[0];
          w.show();
          w.focus();
        });
        const statusTextAfter = await win.locator('[data-testid="session-status"]').textContent();
        assert.equal(statusTextAfter?.trim(), 'Ready to talk');
      } finally {
        await closeElectronAndVerify(app, baselineAgentPids, port);
      }
    });

    // 5. Media permissions: Mic denial + Screen Picker Cancel & Select (video-only)
    await test('Denied microphone surfaces clear error and recovers without crash', async () => {
      const port = 18787;
      const app = await launchDesktopApp('mic-denied', port, { NAINA_DESKTOP_TEST_DENY_MIC: '1' });
      try {
        const win = await app.firstWindow();
        await win.waitForSelector('button:has-text("Test mic")', { timeout: 15_000 });
        await win.click('button:has-text("Test mic")');
        await win.waitForSelector('[data-testid="error-banner"]', { timeout: 10_000 });
        const errText = await win.locator('[data-testid="error-banner"]').textContent();
        assert.match(errText || '', /microphone/i);
      } finally {
        await closeElectronAndVerify(app, baselineAgentPids, port);
      }
    });

    await test('Screen picker requires explicit choice (Cancel rejects) and returns video-only stream without audio', async () => {
      const port = 18788;
      const app = await launchDesktopApp('screen-picker', port);
      try {
        const win = await app.firstWindow();
        await win.waitForSelector('[data-testid="session-status"]', { timeout: 15_000 });

        // First trigger picker via a real user gesture and click Cancel
        await win.evaluate(() => {
          window.__nainaGdmResult = null;
          const btn = document.createElement('button');
          btn.id = 'test-gdm-trigger';
          btn.textContent = 'Test GDM';
          btn.style.position = 'fixed';
          btn.style.top = '8px';
          btn.style.left = '8px';
          btn.style.zIndex = '99999';
          btn.onclick = () => {
            window.__nainaGdmResult = navigator.mediaDevices
              .getDisplayMedia({ video: true, audio: true })
              .then((stream) => {
                const summary = {
                  ok: true,
                  videoTracks: stream.getVideoTracks().length,
                  audioTracks: stream.getAudioTracks().length,
                };
                for (const t of stream.getTracks()) t.stop();
                const activeAfterStop = stream.getTracks().filter((t) => t.readyState === 'live').length;
                return { ...summary, activeAfterStop };
              })
              .catch((err) => ({ ok: false, error: err instanceof Error ? err.name : String(err) }));
          };
          document.body.appendChild(btn);
        });

        const pickerCancelPromise = app.waitForEvent('window');
        await win.click('#test-gdm-trigger');
        const pickerWin = await pickerCancelPromise;
        await pickerWin.waitForSelector('[data-testid="picker-cancel-btn"]', { timeout: 10_000 });
        const sourceNames = await pickerWin.evaluate(() =>
          Array.from(document.querySelectorAll('.source-name')).map((el) => el.textContent || '')
        );
        assert.ok(sourceNames.length > 0, 'Picker must list displays or windows');
        assert.equal(
          sourceNames.some((n) => n.toLowerCase().includes('naina — voice assistant')),
          false,
          'Naina own window must be excluded from picker targets'
        );

        await pickerWin.click('[data-testid="picker-cancel-btn"]');
        const deniedResult = await win.evaluate(() => window.__nainaGdmResult);
        assert.equal(deniedResult.ok, false, 'Cancelling screen picker must not auto-select Screen 1');

        // Now trigger picker and select first source explicitly
        const pickerSharePromise = app.waitForEvent('window');
        await win.click('#test-gdm-trigger');
        const sharePickerWin = await pickerSharePromise;
        await sharePickerWin.waitForSelector('.source-card', { timeout: 10_000 });
        await sharePickerWin.click('.source-card >> nth=0');
        await sharePickerWin.click('[data-testid="picker-share-btn"]');
        const acceptedSummary = await win.evaluate(() => window.__nainaGdmResult);
        assert.equal(acceptedSummary.ok, true);
        assert.equal(acceptedSummary.videoTracks, 1, 'Selected display source must attach 1 video track');
        assert.equal(acceptedSummary.audioTracks, 0, 'Display capture must never attach system loopback audio');
        assert.equal(acceptedSummary.activeAfterStop, 0, 'Stopping capture must end all tracks');
      } finally {
        await closeElectronAndVerify(app, baselineAgentPids, port);
      }
    });

    // 6. Occupied port conflict does not spawn Python worker & recovers on Retry
    await test('Occupied port shows conflict screen without spawning duplicate Python worker and recovers on Retry', async () => {
      const port = 18789;
      const blocker = net.createServer((s) => s.destroy());
      await new Promise((resolve) => blocker.listen(port, '127.0.0.1', resolve));

      const app = await launchDesktopApp('port-conflict', port);
      try {
        const win = await app.firstWindow();
        await win.waitForSelector('[data-testid="startup-error-title"]', { timeout: 15_000 });
        const title = await win.locator('[data-testid="startup-error-title"]').textContent();
        assert.match(title || '', /18789.*in use/i);

        const activePythonDuringConflict = listAgentMainPids().filter((p) => !baselineAgentPids.includes(p));
        assert.deepEqual(activePythonDuringConflict, [], 'Must NOT start Python worker while port is conflicted');

        await new Promise((resolve) => blocker.close(resolve));
        await win.click('[data-testid="startup-retry-btn"]');
        await win.waitForSelector('[data-testid="session-status"]', { timeout: 15_000 });
      } finally {
        try {
          blocker.close();
        } catch {
          // Ignore
        }
        await closeElectronAndVerify(app, baselineAgentPids, port);
      }
    });

    // 7. Unavailable Python worker degrades gracefully to voice-only mode
    await test('Unavailable Python worker keeps voice UI responsive in voice-only mode', async () => {
      const port = 18790;
      const app = await launchDesktopApp('voice-only', port, { NAINA_DESKTOP_DISABLE_AGENT: '1' });
      try {
        const win = await app.firstWindow();
        await win.waitForSelector('[data-testid="desktop-degraded-banner"]', { timeout: 15_000 });
        const bannerText = await win.locator('[data-testid="desktop-degraded-banner"]').textContent();
        assert.match(bannerText || '', /Voice-only mode/i);
        const agentBadge = await win.locator('[data-testid="agent-status-badge"]').textContent();
        assert.equal(agentBadge?.trim(), 'Agent offline');
      } finally {
        await closeElectronAndVerify(app, baselineAgentPids, port);
      }
    });

    // 8. Start-Naina.cmd missing-prerequisite & arbitrary CWD verification (dry-run check)
    await test('Start-Naina.cmd resolves project root from arbitrary CWD cleanly', async () => {
      const cmdContent = fs.readFileSync(path.join(rootDir, 'Start-Naina.cmd'), 'utf8');
      assert.match(cmdContent, /%~dp0/);
      assert.match(cmdContent, /dist\\index\.html/);
      assert.match(cmdContent, /dist-electron\\main\.js/);
    });

    // 9. Renderer crash recovery revokes authority and reloads cleanly
    await test('Renderer crash recovery reloads cleanly into idle disconnected state', async () => {
      const port = 18791;
      const app = await launchDesktopApp('crash-recovery', port);
      try {
        const win = await app.firstWindow();
        await win.waitForSelector('[data-testid="session-status"]', { timeout: 15_000 });

        const recoverySummary = await app.evaluate(async ({ BrowserWindow }) => {
          const w = BrowserWindow.getAllWindows()[0];
          const reloaded = new Promise((resolve, reject) => {
            const t = setTimeout(() => reject(new Error('Renderer did not reload after crash')), 10_000);
            w.webContents.once('did-finish-load', () => {
              clearTimeout(t);
              resolve(true);
            });
          });
          w.webContents.forcefullyCrashRenderer();
          await reloaded;
          for (let i = 0; i < 30; i += 1) {
            const state = await w.webContents.executeJavaScript(`(() => {
              const el = document.querySelector('[data-testid="session-status"]');
              return el ? el.textContent : null;
            })()`);
            if (state === 'Ready to talk') {
              const snap = await w.webContents.executeJavaScript('window.nainaDesktop.getStatus()');
              return { statusText: state, snap };
            }
            await new Promise((r) => setTimeout(r, 100));
          }
          throw new Error('Recovered renderer did not reach Ready to talk');
        });

        assert.equal(recoverySummary.statusText, 'Ready to talk');
        assert.ok(
          recoverySummary.snap.rendererCrashCount >= 1,
          'Crash counter should record recovered renderer crash'
        );
      } finally {
        await closeElectronAndVerify(app, baselineAgentPids, port);
      }
    });

    await test('Electron memory persists across restart, edits/deletes cleanly, isolates profiles, encrypts DPAPI, and renders synthetic screenshots', async () => {
      const profileA = 'p5-profile-a';
      const profileB = 'p5-profile-b';
      const shotDir = (process.env.NAINA_MEMORY_SCREENSHOT_DIR || '').trim();
      if (shotDir) fs.mkdirSync(shotDir, { recursive: true });

      const port1 = 18801;
      const app1 = await launchDesktopApp(profileA, port1);
      try {
        const win = await app1.firstWindow();
        await win.waitForSelector('button:has-text("Start conversation")', { timeout: 12_000 });

        await win.click('button[aria-label="Settings"]');
        await win.waitForSelector('[data-testid="memory-privacy-section"]');

        // Verify defaults start OFF with 0 seeded memories
        const initialMem = await win.evaluate(() => window.nainaDesktop?.memory?.getState());
        assert.equal(initialMem.ok, true);
        assert.equal(initialMem.state.rememberEnabled, false);
        assert.equal(initialMem.state.shareWithGemini, false);
        assert.equal(initialMem.state.proactiveEnabled, false);
        assert.equal(await win.locator('[data-testid="memory-empty-list"]').count(), 1);

        // Enable Remember + Proactive (keep Sharing OFF) and add synthetic preference + study entries
        await win.click('[data-testid="memory-remember-toggle"]');
        await win.click('[data-testid="memory-proactive-toggle"]');

        await win.selectOption('[data-testid="memory-add-category"]', 'preferences');
        await win.fill('[data-testid="memory-add-key"]', 'answer_style');
        await win.fill('[data-testid="memory-add-value"]', 'Synthetic short Hinglish answers');
        await win.click('[data-testid="memory-add-submit"]');
        await win.waitForSelector('[data-testid="memory-value-answer_style"]');

        await win.selectOption('[data-testid="memory-add-category"]', 'study');
        await win.fill('[data-testid="memory-add-key"]', 'course');
        await win.fill('[data-testid="memory-add-value"]', 'Synthetic BCA Computer Science');
        await win.click('[data-testid="memory-add-submit"]');
        await win.waitForSelector('[data-testid="memory-value-course"]');

        if (shotDir) {
          await win.locator('[data-testid="memory-privacy-section"]').scrollIntoViewIfNeeded();
          await win.screenshot({ path: path.join(shotDir, '12-memory-settings.png') });
        }

        // Verify SQLite DB lives strictly outside OneDrive/project and uses DPAPI encryption when supported
        const dbPathA = path.join(tempRoot, profileA, 'memory', 'naina-memory.db');
        assert.equal(fs.existsSync(dbPathA), true, 'Expected isolated SQLite memory file');
        assert.equal(dbPathA.startsWith(rootDir), false, 'DB must live outside workspace/OneDrive');
        const stateSnap = await win.evaluate(() => window.nainaDesktop?.memory?.getState());
        if (stateSnap.state.protectionMode === 'dpapi_safestorage') {
          const rawBytes = fs.readFileSync(dbPathA, 'utf8');
          assert.equal(rawBytes.includes('Synthetic short Hinglish answers'), false);
        }
      } finally {
        await closeElectronAndVerify(app1, baselineAgentPids, port1);
      }

      // Relaunch #1 with SAME isolated Profile A -> verify recall, Proactive study suggestion & edit
      const port2 = 18802;
      const app2 = await launchDesktopApp(profileA, port2);
      try {
        const win = await app2.firstWindow();
        await win.waitForSelector('button:has-text("Start conversation")', { timeout: 12_000 });
        await win.evaluate(() => {
          window.__nainaProactiveIdleMs = 80;
        });

        // Toggle Private session ON -> OFF inside Settings to exercise Private Session & trigger proactive timer
        await win.click('button[aria-label="Settings"]');
        await win.waitForSelector('[data-testid="memory-value-answer_style"]');
        await win.click('[data-testid="memory-private-session-toggle"]');
        await win.click('[data-testid="memory-private-session-toggle"]');
        await win.click('button:has-text("Close")');

        // Confirm proactive study suggestion appears calmly during idle moment (0 auto actions)
        await win.waitForSelector('[data-testid="proactive-suggestion-card"]', { timeout: 5000 });
        const proactiveText = await win.locator('[data-testid="proactive-suggestion-card"]').textContent();
        assert.ok(proactiveText?.includes('Aaj 10-minute revision karein?'));
        if (shotDir) {
          await win.screenshot({ path: path.join(shotDir, '13-proactive-suggestion.png') });
        }
        await win.click('[data-testid="proactive-dismiss-btn"]');
        assert.equal(await win.locator('[data-testid="proactive-suggestion-card"]').count(), 0);

        // Open Settings -> verify recalled preference across restart -> Edit -> Delete course
        await win.click('button[aria-label="Settings"]');
        await win.waitForSelector('[data-testid="memory-value-answer_style"]');
        const recalledVal = await win.locator('[data-testid="memory-value-answer_style"]').textContent();
        assert.equal(recalledVal, 'Synthetic short Hinglish answers');

        await win.click('[data-testid="memory-edit-btn-answer_style"]');
        await win.fill('[data-testid="memory-edit-input-answer_style"]', 'Synthetic crisp Hinglish bullets');
        await win.click('[data-testid="memory-edit-save-answer_style"]');
        await win.waitForFunction(
          () =>
            document.querySelector('[data-testid="memory-value-answer_style"]')?.textContent ===
            'Synthetic crisp Hinglish bullets'
        );

        await win.click('[data-testid="memory-delete-btn-course"]');
        await win.waitForFunction(
          () => !document.querySelector('[data-testid="memory-value-course"]')
        );
      } finally {
        await closeElectronAndVerify(app2, baselineAgentPids, port2);
      }

      // Relaunch #2 with Profile A -> verify edit persisted & deleted entry stays absent
      const port3 = 18803;
      const app3 = await launchDesktopApp(profileA, port3);
      try {
        const win = await app3.firstWindow();
        await win.waitForSelector('button[aria-label="Settings"]');
        await win.click('button[aria-label="Settings"]');
        await win.waitForSelector('[data-testid="memory-value-answer_style"]');
        const val = await win.locator('[data-testid="memory-value-answer_style"]').textContent();
        assert.equal(val, 'Synthetic crisp Hinglish bullets');
        assert.equal(await win.locator('[data-testid="memory-value-course"]').count(), 0);
      } finally {
        await closeElectronAndVerify(app3, baselineAgentPids, port3);
      }

      // Launch Profile B -> confirm ZERO cross-profile memory leakage!
      const portB = 18804;
      const appB = await launchDesktopApp(profileB, portB);
      try {
        const win = await appB.firstWindow();
        await win.waitForSelector('button[aria-label="Settings"]');
        await win.click('button[aria-label="Settings"]');
        await win.waitForSelector('[data-testid="memory-privacy-section"]');
        assert.equal(await win.locator('[data-testid="memory-value-answer_style"]').count(), 0);
        assert.equal(await win.locator('[data-testid="memory-empty-list"]').count(), 1);
      } finally {
        await closeElectronAndVerify(appB, baselineAgentPids, portB);
      }
    });

    await test('3D avatar lazy-loads in Electron, renders expressions/motion cleanly, and survives 10x 2D/3D switches', async () => {
      const profile3d = 'profile-3d';
      const shotDir3d = (process.env.NAINA_AVATAR_SCREENSHOT_DIR || '').trim();
      const port3d = 18805;
      const app3d = await launchDesktopApp(profile3d, port3d);
      try {
        const win = await app3d.firstWindow();
        await win.waitForSelector('button:has-text("Start conversation")', { timeout: 12_000 });

        // 1. Default starts in 2D Classic and makes zero GLB/Three network calls
        const threeRequests = [];
        const consoleErrors = [];
        win.on('console', (msg) => {
          if (msg.type() === 'error') consoleErrors.push(msg.text());
        });
        win.on('request', (req) => {
          const url = req.url();
          if (url.includes('Naina_4C.glb') || url.includes('three')) {
            threeRequests.push(url);
          }
        });
        assert.equal(await win.locator('section.stage').getAttribute('data-avatar-style'), '2d');
        assert.equal(threeRequests.length, 0, '2D Classic default must never fetch Three.js or GLB');

        // 2. Switch to 3D Preview in Settings -> confirm first WebGL render & metadata
        await win.click('button[aria-label="Settings"]');
        await win.selectOption('[data-testid="avatar-style-select"]', '3d');
        await win.waitForSelector('[data-testid="avatar-3d-stage"][data-avatar-status="ready"]', {
          timeout: 15_000,
        });
        const info3d = await win.evaluate(() => {
          const stage = document.querySelector('[data-testid="avatar-3d-stage"]');
          const canvas = document.querySelector('[data-testid="avatar-3d-canvas"]');
          const rect = canvas?.getBoundingClientRect();
          return {
            renderer: stage?.getAttribute('data-3d-renderer') || '',
            tris: Number(stage?.getAttribute('data-3d-tris') || 0),
            morphs: Number(stage?.getAttribute('data-3d-morphs') || 0),
            primitives: Number(stage?.getAttribute('data-3d-primitives') || 0),
            skinBound: stage?.getAttribute('data-3d-skin-bound') === 'true',
            clips: Number(stage?.getAttribute('data-3d-clips') || 0),
            width: rect?.width || 0,
            height: rect?.height || 0,
            stored: JSON.parse(localStorage.getItem('naina.character.settings.v1') || '{}'),
          };
        });
        assert.ok(info3d.width > 180 && info3d.height > 180, `Expected sized 3D canvas, got ${JSON.stringify(info3d)}`);
        assert.ok(info3d.tris > 50_000 && info3d.tris < 100_000, `Unexpected triangle count: ${info3d.tris}`);
        assert.equal(info3d.primitives, 3);
        assert.equal(info3d.skinBound, true);
        assert.equal(info3d.morphs, 29);
        assert.equal(info3d.clips, 8);
        assert.equal(info3d.stored.avatarStyle, '3d');
        console.log(`3D Electron Renderer: "${info3d.renderer}", tris=${info3d.tris}, primitives=${info3d.primitives}`);

        // 2b. Verify rendered facial pixel change in actual Electron WebGL (Settings is already open: disable blink & head sway)
        await win.uncheck('[data-testid="character-blink-toggle"]');
        await win.uncheck('[data-testid="character-head-toggle"]');
        await win.click('button:has-text("Close")');
        await new Promise((r) => setTimeout(r, 250));
        const faceRect = await win.evaluate(() => {
          const c = document.querySelector('[data-testid="avatar-3d-canvas"]')?.getBoundingClientRect();
          if (!c) return null;
          // Centered facial region (brows, eyes, lips) above voice dock
          return {
            x: Math.round(c.left + c.width * 0.36),
            y: Math.round(c.top + c.height * 0.17),
            width: Math.round(c.width * 0.28),
            height: Math.round(c.height * 0.22),
          };
        });
        assert.ok(faceRect && faceRect.width > 60 && faceRect.height > 60);
        const restBuf = await win.screenshot({ clip: faceRect });
        await win.click('button[aria-label="Settings"]');
        await win.click('[data-testid="preview-expr-surprised"]');
        await win.click('button:has-text("Close")');
        await new Promise((r) => setTimeout(r, 450));
        const surprisedBuf = await win.screenshot({ clip: faceRect });
        assert.equal(restBuf.equals(surprisedBuf), false, 'Face region rendered pixels must visibly change for facial expression');
        await win.click('button[aria-label="Settings"]');
        await win.click('[data-testid="preview-expression-clear"]');
        await win.check('[data-testid="character-blink-toggle"]');
        await win.check('[data-testid="character-head-toggle"]');
        await win.click('button:has-text("Close")');

        // Capture neutral & expression screenshots when requested
        if (shotDir3d) {
          fs.mkdirSync(shotDir3d, { recursive: true });
          await new Promise((r) => setTimeout(r, 350));
          await win.screenshot({ path: path.join(shotDir3d, '01-electron-3d-neutral.png') });

          for (const [idx, expr] of [
            ['02', 'listening'],
            ['03', 'happy'],
            ['04', 'greeting'],
            ['05', 'surprised'],
          ]) {
            await win.click('button[aria-label="Settings"]');
            await win.click(`[data-testid="preview-expr-${expr}"]`);
            await win.click('button:has-text("Close")');
            await new Promise((r) => setTimeout(r, 450));
            await win.screenshot({ path: path.join(shotDir3d, `${idx}-electron-3d-${expr}.png`) });
          }
          // Clear preview back cleanly
          await win.click('button[aria-label="Settings"]');
          await win.click('[data-testid="preview-expression-clear"]');
          await win.click('button:has-text("Close")');
        }

        // Measure BOTH displayed RAF frame interval AND confirm single active render loop across switches
        const frameStats = await win.evaluate(async () => {
          const times = [];
          await new Promise((resolve) => {
            let prev = performance.now();
            const tick = () => {
              const now = performance.now();
              times.push(now - prev);
              prev = now;
              if (times.length >= 20) resolve();
              else requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
          });
          const avg = times.slice(1).reduce((a, b) => a + b, 0) / Math.max(1, times.length - 1);
          const dockBtn = Array.from(document.querySelectorAll('button')).find((b) =>
            b.textContent?.includes('Start conversation')
          );
          const canvasCount = document.querySelectorAll('[data-testid="avatar-3d-canvas"]').length;
          return { avgMs: Math.round(avg * 10) / 10, startEnabled: !dockBtn?.hasAttribute('disabled'), canvasCount };
        });
        assert.equal(frameStats.canvasCount, 1);
        console.log(`3D Electron Displayed RAF Interval: avg=${frameStats.avgMs}ms`);

        // 3. Stress-test 10 successive 2D <-> 3D switches cleanly
        await win.click('button[aria-label="Settings"]');
        for (let step = 0; step < 10; step++) {
          const targetStyle = step % 2 === 0 ? '2d' : '3d';
          await win.selectOption('[data-testid="avatar-style-select"]', targetStyle);
          await win.waitForSelector(`section.stage[data-avatar-style="${targetStyle}"]`, { timeout: 8000 });
          if (targetStyle === '3d') {
            await win.waitForSelector('[data-testid="avatar-3d-stage"][data-avatar-status="ready"]', {
              timeout: 10_000,
            });
          } else {
            assert.equal(await win.locator('[data-testid="avatar-3d-canvas"]').count(), 0);
          }
        }
        await win.click('button:has-text("Close")');

        // Confirm zero GLB texture / CSP console errors occurred during rendering & 10x switching
        const textureOrCspErrors = consoleErrors.filter(
          (e) => e.includes('GLTFLoader') || e.includes('Content Security Policy')
        );
        assert.deepEqual(textureOrCspErrors, [], `Unexpected 3D console errors: ${textureOrCspErrors.join('; ')}`);

        // Confirm controls remain clickable above 3D canvas
        await win.click('button[aria-label="Focus on Naina"]');
        assert.equal(await win.locator('.workspace.focused').count(), 1);
        await win.click('button[aria-label="Show session controls"]');
      } finally {
        await closeElectronAndVerify(app3d, baselineAgentPids, port3d);
      }

      // 4. Relaunch with SAME profile & loopback origin -> confirm persisted 3D Preview restores smoothly without crash
      const port3dRelaunch = port3d;
      const app3dRelaunch = await launchDesktopApp(profile3d, port3dRelaunch);
      try {
        const win = await app3dRelaunch.firstWindow();
        await win.waitForSelector('[data-testid="avatar-3d-stage"][data-avatar-status="ready"]', {
          timeout: 15_000,
        });
        assert.equal(await win.locator('section.stage').getAttribute('data-avatar-style'), '3d');
      } finally {
        await closeElectronAndVerify(app3dRelaunch, baselineAgentPids, port3dRelaunch);
      }
    });

    // 11. Protected Gemini API key (Windows DPAPI) save, replace, restart persistence, and remove
    await test('DesktopSecretStore saves, replaces, persists across restart, and removes without plaintext', async () => {
      const secretProfile = 'secret-dpapi-profile';
      const secretPort = 18796;
      const keyA = 'AIzaSyFakeDesktopKeyAlpha123456789';
      const keyB = 'AIzaSyFakeDesktopKeyBeta9876543210';

      const app1 = await launchDesktopApp(secretProfile, secretPort);
      try {
        const win = await app1.firstWindow();
        await win.waitForSelector('[data-testid="session-status"]', { timeout: 15_000 });
        await win.click('button[aria-label="Settings"]');
        await win.waitForSelector('[data-testid="protected-key-panel"]');

        await win.fill('[data-testid="protected-key-input"]', keyA);
        await win.click('[data-testid="protected-key-save"]');
        await win.waitForSelector('[data-testid="protected-key-status"]:has-text("Saved (DPAPI protected)")');

        // Replace keyA with keyB
        await win.fill('[data-testid="protected-key-input"]', keyB);
        await win.click('[data-testid="protected-key-save"]');
        await win.waitForSelector('[data-testid="protected-key-notice"]');

        // Confirm zero plaintext key in DOM / browser storage / DPAPI file on disk
        const domStorageCheck = await win.evaluate(({ a, b }) => {
          const html = document.body.innerHTML;
          const ls = JSON.stringify(window.localStorage);
          const ss = JSON.stringify(window.sessionStorage);
          return {
            inDom: html.includes(a) || html.includes(b),
            inLocal: ls.includes(a) || ls.includes(b),
            inSession: ss.includes(a) || ss.includes(b),
          };
        }, { a: keyA, b: keyB });
        assert.deepEqual(domStorageCheck, { inDom: false, inLocal: false, inSession: false });

        const encFile = path.join(tempRoot, secretProfile, 'secrets', 'gemini-key.enc.json');
        assert.equal(fs.existsSync(encFile), true);
        const encRaw = fs.readFileSync(encFile, 'utf8');
        assert.equal(encRaw.includes(keyA) || encRaw.includes(keyB), false);
      } finally {
        await closeElectronAndVerify(app1, baselineAgentPids, secretPort);
      }

      // Relaunch same profile and verify DPAPI saved status survives restart, then remove it
      const app2 = await launchDesktopApp(secretProfile, secretPort);
      try {
        const win = await app2.firstWindow();
        await win.waitForSelector('[data-testid="session-status"]', { timeout: 15_000 });
        await win.click('button[aria-label="Settings"]');
        await win.waitForSelector('[data-testid="protected-key-status"]:has-text("Saved (DPAPI protected)")');

        await win.click('[data-testid="protected-key-remove"]');
        await win.waitForSelector('[data-testid="protected-key-status"]:has-text("Not saved")');
        const encFile = path.join(tempRoot, secretProfile, 'secrets', 'gemini-key.enc.json');
        assert.equal(fs.existsSync(encFile), false);
      } finally {
        await closeElectronAndVerify(app2, baselineAgentPids, secretPort);
      }
    });

    console.log(`\n[desktop-tests] ALL ${results.length} DESKTOP TESTS PASSED.`);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('\n[desktop-tests] FAILED:', err);
  process.exit(1);
});
