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

export async function verifyStandaloneAgent(agentExePath, { registerHotkeyCheck = true } = {}) {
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
    assert.equal(volRes.ok, true, `get_volume failed: ${JSON.stringify(volRes)}`);
    assert.equal(typeof volRes.result?.volume, 'number');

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
      volumeLevel: volRes.result.volume,
      notepadStatus: statusRes.result.status,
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

export async function buildStandaloneAgent() {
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
    ENTRY_SCRIPT,
  ];

  // PyInstaller --onedir writes <distpath>/naina-agent; move it to <distpath>/agent
  // so electron-builder extraResources produces resources/agent/naina-agent.exe cleanly.
  runChecked(PYINSTALLER_EXE, pyiArgs, 'PyInstaller naina-agent build');

  const builtDir = path.join(STAGING_RESOURCES_DIR, 'naina-agent');
  assert.ok(fs.existsSync(builtDir), `Expected PyInstaller output folder: ${builtDir}`);
  fs.renameSync(builtDir, AGENT_OUT_DIR);

  const builtExe = path.join(AGENT_OUT_DIR, 'naina-agent.exe');
  assert.ok(fs.existsSync(builtExe), `Expected executable: ${builtExe}`);

  const verification = await verifyStandaloneAgent(builtExe);
  return {
    agentDir: AGENT_OUT_DIR,
    agentExe: builtExe,
    verification,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const verifyOnly = process.argv.includes('--verify-only');
  const existingExe = path.join(AGENT_OUT_DIR, 'naina-agent.exe');
  const runner =
    verifyOnly && fs.existsSync(existingExe)
      ? verifyStandaloneAgent(existingExe).then((verification) => ({
          agentDir: AGENT_OUT_DIR,
          agentExe: existingExe,
          verification,
        }))
      : buildStandaloneAgent();
  runner
    .then((result) => {
      console.log(JSON.stringify({ ok: true, ...result }, null, 2));
    })
    .catch((err) => {
      console.error('[build-agent] Failed:', err);
      process.exitCode = 1;
    });
}
