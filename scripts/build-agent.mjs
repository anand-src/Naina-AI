import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const VENV_PYTHON = path.join(ROOT_DIR, '.venv', 'Scripts', 'python.exe');
const PYINSTALLER_EXE = path.join(ROOT_DIR, '.venv', 'Scripts', 'pyinstaller.exe');
const ENTRY_SCRIPT = path.join(ROOT_DIR, 'scripts', 'pyinstaller_agent_entry.py');
const STAGING_RESOURCES_DIR = path.join(ROOT_DIR, 'build-staging', 'resources');
const AGENT_OUT_DIR = path.join(STAGING_RESOURCES_DIR, 'agent');
const PYI_WORK_DIR = path.join(ROOT_DIR, 'build-staging', 'pyinstaller-work');
const PYI_SPEC_DIR = path.join(ROOT_DIR, 'build-staging', 'pyinstaller-spec');

function runChecked(command, args, label) {
  const res = spawnSync(command, args, {
    cwd: ROOT_DIR,
    stdio: 'pipe',
    encoding: 'utf-8',
    windowsHide: true,
  });
  if (res.status !== 0) {
    throw new Error(
      `${label} failed (exit ${res.status}):\n${res.stdout || ''}\n${res.stderr || ''}`
    );
  }
  return res;
}

export async function verifyStandaloneAgent(
  agentExePath,
  { registerHotkeyCheck = true, expectVosk = true } = {}
) {
  assert.ok(fs.existsSync(agentExePath), `Missing agent executable: ${agentExePath}`);

  // Test from a path containing both spaces and Hindi characters with an empty PATH
  // so missing DLL / frozen environment issues fail loudly if present.
  const unicodeParent = fs.mkdtempSync(path.join(os.tmpdir(), 'naina-agent-test-'));
  const unicodeDir = path.join(unicodeParent, 'Naina Test', 'नैना एजेंट');
  fs.mkdirSync(unicodeDir, { recursive: true });
  fs.cpSync(path.dirname(agentExePath), unicodeDir, { recursive: true });
  const copiedExe = path.join(unicodeDir, path.basename(agentExePath));

  let child = null;
  let rl = null;
  try {
    child = spawn(copiedExe, [], {
      cwd: unicodeDir,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: {
        SystemRoot: process.env.SystemRoot || 'C:\\Windows',
        WINDIR: process.env.WINDIR || 'C:\\Windows',
        COMSPEC: process.env.COMSPEC || 'C:\\Windows\\System32\\cmd.exe',
        TEMP: os.tmpdir(),
        TMP: os.tmpdir(),
        PATH: '',
        PYTHONUTF8: '1',
        PYTHONIOENCODING: 'utf-8',
      },
    });

    const stderrChunks = [];
    child.stderr.on('data', (chunk) => {
      stderrChunks.push(chunk.toString('utf8'));
    });

    rl = readline.createInterface({ input: child.stdout });
    const waitForMessage = (predicate, timeoutMs = 10000, label = 'message') =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          cleanup();
          reject(
            new Error(
              `Timed out waiting for ${label}. Stderr:\n${stderrChunks.join('')}`
            )
          );
        }, timeoutMs);

        const onLine = (line) => {
          if (!line.trim()) return;
          let msg;
          try {
            msg = JSON.parse(line);
          } catch {
            return;
          }
          if (predicate(msg)) {
            cleanup();
            resolve(msg);
          }
        };

        const onExit = (code) => {
          cleanup();
          reject(
            new Error(
              `Agent exited early (${code}) waiting for ${label}. Stderr:\n${stderrChunks.join('')}`
            )
          );
        };

        const cleanup = () => {
          clearTimeout(timer);
          rl.off('line', onLine);
          child.off('exit', onExit);
        };

        rl.on('line', onLine);
        child.once('exit', onExit);
      });

    const ready = await waitForMessage((m) => m.type === 'ready', 15000, 'ready');
    assert.equal(ready.ok, true, `Agent ready ok=false: ${JSON.stringify(ready)}`);
    assert.deepEqual(ready.missing, [], `Missing bundled deps: ${JSON.stringify(ready.missing)}`);
    assert.equal(ready.deps?.pycaw, true);
    assert.equal(ready.deps?.pywin32, true);
    assert.equal(ready.deps?.psutil, true);
    assert.equal(ready.deps?.uiautomation, true);
    assert.equal(ready.hotkey?.combo, 'Ctrl+Alt+Shift+X');
    if (registerHotkeyCheck) {
      assert.equal(typeof ready.hotkey?.registered, 'boolean');
    }

    const sendReq = (id, payload) => {
      child.stdin.write(`${JSON.stringify({ id, ...payload })}\n`);
      return waitForMessage((m) => m.id === id, 10000, `response ${id}`);
    };

    const volRes = await sendReq('vol-1', { type: 'execute', tool: 'get_volume', args: {} });
    const noPlaybackDevice = process.env.GITHUB_ACTIONS === 'true' &&
      volRes.ok === false && volRes.error?.code === 'execution_error' &&
      String(volRes.error.message).startsWith("(-2147023728, 'Element not found.'");
    if (noPlaybackDevice) {
      console.warn('[release:agent] No audio endpoint on hosted runner. Only the error response was verified.');
    } else {
      assert.equal(volRes.ok, true, `get_volume failed: ${JSON.stringify(volRes)}`);
      assert.equal(typeof volRes.result?.volume, 'number');
    }

    const statusRes = await sendReq('app-1', {
      type: 'execute',
      tool: 'check_app_status',
      args: { app_name: 'notepad' },
    });
    assert.equal(statusRes.ok, true, `check_app_status failed: ${JSON.stringify(statusRes)}`);
    assert.ok(
      ['running', 'not_running', 'unknown'].includes(statusRes.result?.status),
      `Unexpected check_app_status result: ${JSON.stringify(statusRes.result)}`
    );

    const wakeStatusRes = await sendReq('wake-status-1', { type: 'wake_status' });
    assert.equal(wakeStatusRes.ok, true, `wake_status failed: ${JSON.stringify(wakeStatusRes)}`);
    if (expectVosk) {
      assert.equal(wakeStatusRes.result?.available, true, `wake unavailable: ${JSON.stringify(wakeStatusRes.result)}`);
      assert.equal(wakeStatusRes.result?.engine, 'vosk');
      assert.equal(wakeStatusRes.result?.enModelPresent, true);
      assert.equal(wakeStatusRes.result?.hiModelPresent, true);

      const wakeCfgRes = await sendReq(
        'wake-cfg-1',
        {
          type: 'wake_configure',
          enabled: true,
          testMode: true,
          suspended: false,
          generation: 1,
          sensitivity: 'medium',
          phrases: { heyNaina: true, sunoNaina: true },
        }
      );
      assert.equal(wakeCfgRes.ok, true, `wake_configure failed: ${JSON.stringify(wakeCfgRes)}`);
      assert.equal(wakeCfgRes.result?.status?.loaded, true);

      const wakeDisableRes = await sendReq('wake-off-1', { type: 'wake_disable', unload: true });
      assert.equal(wakeDisableRes.ok, true, `wake_disable failed: ${JSON.stringify(wakeDisableRes)}`);
      const wakeAfterOffRes = await sendReq('wake-status-2', { type: 'wake_status' });
      assert.equal(wakeAfterOffRes.ok, true);
      assert.equal(wakeAfterOffRes.result?.enabled, false);
      assert.equal(wakeAfterOffRes.result?.loaded, false);
    } else {
      assert.equal(wakeStatusRes.result?.enModelPresent, false);
      assert.equal(wakeStatusRes.result?.hiModelPresent, false);
    }

    const clipRes = await sendReq('p10-clip-1', {
      type: 'execute',
      tool: 'p10_clipboard_action',
      args: { text: '{"ok":true}', action: 'validate_json' },
    });
    assert.equal(clipRes.ok, true, `p10_clipboard_action failed: ${JSON.stringify(clipRes)}`);
    assert.equal(clipRes.result?.valid, true);

    const p11Res = await sendReq('p11-tabs-1', {
      type: 'execute',
      tool: 'p11_list_tabs',
      args: {},
    });
    assert.equal(p11Res.ok, true, `p11_list_tabs failed: ${JSON.stringify(p11Res)}`);
    assert.equal(p11Res.result?.count, 0);

    const p14CapRes = await sendReq('p14-cap-1', {
      type: 'execute',
      tool: 'get_browser_capabilities',
      args: {},
    });
    assert.equal(p14CapRes.ok, true, `get_browser_capabilities failed: ${JSON.stringify(p14CapRes)}`);
    assert.ok(Array.isArray(p14CapRes.result?.browsers));

    const embStatusRes = await sendReq('emb-st-1', { type: 'embedding_status' });
    assert.equal(embStatusRes.ok, true, `embedding_status failed: ${JSON.stringify(embStatusRes)}`);
    assert.equal(embStatusRes.result?.runtimeAvailable, true);
    assert.equal(embStatusRes.result?.activeModelId, null);

    const shutdownPromise = new Promise((resolve) => {
      child.once('exit', (code) => resolve(code));
    });
    const shutRes = await sendReq('shut-1', { type: 'shutdown' });
    assert.equal(shutRes.ok, true);
    const exitCode = await shutdownPromise;
    assert.equal(exitCode, 0, `Expected clean exit 0, got ${exitCode}`);
    rl.close();
    await new Promise((r) => setTimeout(r, 250));

    return {
      testedPath: copiedExe,
      deps: ready.deps,
      hotkey: ready.hotkey,
      volumeLevel: noPlaybackDevice ? null : volRes.result.volume,
      notepadStatus: statusRes.result.status,
      wake: {
        available: wakeStatusRes.result.available,
        engine: wakeStatusRes.result.engine,
        engineVersion: wakeStatusRes.result.engineVersion,
        enModelPresent: wakeStatusRes.result.enModelPresent,
        hiModelPresent: wakeStatusRes.result.hiModelPresent,
      },
    };
  } finally {
    try {
      rl?.close?.();
    } catch {
      // ignore
    }
    try {
      if (child && child.exitCode === null) {
        child.kill();
        await new Promise((r) => setTimeout(r, 250));
      }
    } catch {
      // ignore
    }
    try {
      fs.rmSync(unicodeParent, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 });
    } catch {
      // Ignore transient Windows Defender / DLL handle hold on temp cleanup
    }
  }
}

export async function buildStandaloneAgent({ includeVosk = true } = {}) {
  assert.ok(fs.existsSync(VENV_PYTHON), `Missing .venv python: ${VENV_PYTHON}`);
  assert.ok(fs.existsSync(PYINSTALLER_EXE), `Missing PyInstaller in .venv: ${PYINSTALLER_EXE}`);
  assert.ok(fs.existsSync(ENTRY_SCRIPT), `Missing entrypoint: ${ENTRY_SCRIPT}`);

  // Ensure comtypes.gen.UIAutomationClient is pre-generated before --collect-all comtypes.
  runChecked(
    VENV_PYTHON,
    ['-c', 'import comtypes.client; comtypes.client.GetModule("UIAutomationCore.dll")'],
    'Pre-generate comtypes UIAutomationClient'
  );

  fs.mkdirSync(STAGING_RESOURCES_DIR, { recursive: true });
  fs.rmSync(AGENT_OUT_DIR, { recursive: true, force: true });
  fs.rmSync(PYI_WORK_DIR, { recursive: true, force: true });
  fs.rmSync(PYI_SPEC_DIR, { recursive: true, force: true });
  fs.mkdirSync(PYI_WORK_DIR, { recursive: true });
  fs.mkdirSync(PYI_SPEC_DIR, { recursive: true });

  const pyiArgs = [
    '--noconfirm',
    '--clean',
    '--onedir',
    '--console',
    '--name',
    'naina-agent',
    '--paths',
    ROOT_DIR,
    '--distpath',
    STAGING_RESOURCES_DIR,
    '--workpath',
    PYI_WORK_DIR,
    '--specpath',
    PYI_SPEC_DIR,
    '--collect-submodules',
    'agent',
    '--collect-all',
    'pycaw',
    '--collect-all',
    'comtypes',
    '--collect-all',
    'psutil',
    ...(includeVosk ? ['--collect-all', 'vosk'] : ['--exclude-module', 'vosk']),
    '--collect-all',
    'PIL',
    '--collect-all',
    'requests',
    // Production hooks bundle runtime modules and DLLs without tests, headers and samples.
    ...(includeVosk ? ['--collect-all', 'numpy', '--collect-all', 'onnxruntime'] :
      ['--hidden-import', 'numpy', '--hidden-import', 'onnxruntime',
       '--exclude-module', 'numpy.tests', '--exclude-module', 'onnxruntime.tools',
       '--exclude-module', 'onnxruntime.datasets']),
    '--hidden-import',
    'pypdf',
    '--hidden-import',
    'cffi',
    '--hidden-import',
    '_cffi_backend',
    '--collect-submodules',
    'win32com',
    '--hidden-import',
    'win32gui',
    '--hidden-import',
    'win32con',
    '--hidden-import',
    'win32api',
    '--hidden-import',
    'win32process',
    '--hidden-import',
    'win32com',
    '--hidden-import',
    'win32com.client',
    '--hidden-import',
    'pywintypes',
    '--hidden-import',
    'pythoncom',
    '--hidden-import',
    'agent.browser_native_host',
    ENTRY_SCRIPT,
  ];

  // PyInstaller --onedir writes <distpath>/naina-agent; move it to <distpath>/agent
  // so electron-builder extraResources produces resources/agent/naina-agent.exe cleanly.
  runChecked(PYINSTALLER_EXE, pyiArgs, 'PyInstaller naina-agent build');

  const builtDir = path.join(STAGING_RESOURCES_DIR, 'naina-agent');
  assert.ok(fs.existsSync(builtDir), `Expected PyInstaller output folder: ${builtDir}`);
  fs.renameSync(builtDir, AGENT_OUT_DIR);

  if (includeVosk) {
    // Copy extracted Vosk wake-word models (strictly exclude .zip archives)
    const srcModelsRoot = path.join(ROOT_DIR, 'agent', 'models', 'vosk');
    const destModelsRoot = path.join(AGENT_OUT_DIR, 'models', 'vosk');
    const requiredModelDirs = ['vosk-model-small-en-in-0.4', 'vosk-model-small-hi-0.22'];
    fs.mkdirSync(destModelsRoot, { recursive: true });
    for (const modelName of requiredModelDirs) {
      const srcModel = path.join(srcModelsRoot, modelName);
      const destModel = path.join(destModelsRoot, modelName);
      assert.ok(
        fs.existsSync(path.join(srcModel, 'am', 'final.mdl')),
        `Missing extracted Vosk model: ${srcModel}`
      );
      fs.cpSync(srcModel, destModel, { recursive: true });
    }
  }

  const builtExe = path.join(AGENT_OUT_DIR, 'naina-agent.exe');
  assert.ok(fs.existsSync(builtExe), `Expected executable: ${builtExe}`);

  const verification = await verifyStandaloneAgent(builtExe, { expectVosk: includeVosk });
  return {
    agentDir: AGENT_OUT_DIR,
    agentExe: builtExe,
    includeVosk,
    verification,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const verifyOnly = process.argv.includes('--verify-only');
  const includeVosk = !process.argv.includes('--no-vosk');
  const existingExe = path.join(AGENT_OUT_DIR, 'naina-agent.exe');
  const runner =
    verifyOnly && fs.existsSync(existingExe)
      ? verifyStandaloneAgent(existingExe, { expectVosk: includeVosk }).then((verification) => ({
          agentDir: AGENT_OUT_DIR,
          agentExe: existingExe,
          includeVosk,
          verification,
        }))
      : buildStandaloneAgent({ includeVosk });
  runner
    .then((result) => {
      console.log(JSON.stringify({ ok: true, ...result }, null, 2));
    })
    .catch((err) => {
      console.error('[build-agent] Failed:', err);
      process.exitCode = 1;
    });
}
