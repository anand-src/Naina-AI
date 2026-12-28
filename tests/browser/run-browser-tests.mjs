import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';
import { createRelayServer } from '../../server/relay.mjs';

async function launchBrowser() {
  for (const channel of ['msedge', 'chrome']) {
    try {
      return await chromium.launch({ channel, headless: true });
    } catch {
      // try next installed browser channel
    }
  }
  return chromium.launch({ headless: true });
}

async function run() {
  const modeState = {
    rejectWithInvalidKey: false,
    activeCallbacks: null,
    audioFramesReceived: 0,
    imageFramesReceived: 0,
    audioStreamEnds: 0,
    toolResponses: [],
    executedTools: [],
    connectionsCreated: 0,
    sessionsClosed: 0,
  };

  const fakeAgentBridge = {
    getInfo: () => ({
      status: 'online',
      message: 'Agent Online',
      deps: { pycaw: true, pywin32: true, psutil: true, uiautomation: true },
      approvedLocations: {
        desktop: 'C:\\Users\\Alex\\OneDrive\\Desktop',
        documents: 'C:\\Users\\Alex\\OneDrive\\Documents',
      },
      hotkey: { registered: true, combo: 'Ctrl+Alt+Shift+X' },
    }),
    start: async () => fakeAgentBridge.getInfo(),
    stop: async () => {},
    cancelQueued: () => 0,
    on: () => {},
    off: () => {},
    execute: async (tool, args) => {
      modeState.executedTools.push({ tool, args });
      if (tool === 'open_app' && String(args.app_name).toLowerCase() === 'chrome') {
        return {
          ok: true,
          status: 'needs_user_choice',
          needs_user_choice: true,
          app: 'chrome',
          message: 'Chrome profile select karna baaki hai.',
        };
      }
      if (tool === 'list_eligible_windows') {
        return {
          ok: true,
          count: 2,
          windows: [
            {
              window_id: 'win_notepad_1',
              app: 'notepad',
              display_name: 'Notepad',
              title: 'Untitled - Notepad',
              minimized: false,
              foreground: true,
            },
            {
              window_id: 'win_calc_1',
              app: 'calculator',
              display_name: 'Calculator',
              title: 'Calculator',
              minimized: false,
              foreground: false,
            },
          ],
        };
      }
      if (tool === 'select_window' || tool === 'list_window_targets') {
        const isCalc =
          args?.window_id === 'win_calc_1' ||
          String(args?.app_name || '').toLowerCase() === 'calculator' ||
          String(args?.window_title || '').toLowerCase() === 'calculator';
        if (isCalc) {
          return {
            ok: true,
            status: 'window_selected',
            selection_id: 'sel_calc_browser_1',
            window: {
              window_id: 'win_calc_1',
              selection_id: 'sel_calc_browser_1',
              app: 'calculator',
              display_name: 'Calculator',
              title: 'Calculator',
              minimized: false,
              foreground: true,
            },
            targets: [],
          };
        }
        return {
          ok: true,
          status: 'window_selected',
          selection_id: 'sel_browser_1',
          window: {
            window_id: 'win_notepad_1',
            selection_id: 'sel_browser_1',
            app: 'notepad',
            display_name: 'Notepad',
            title: 'Untitled - Notepad',
            minimized: false,
            foreground: true,
          },
          targets: [
            {
              target_id: 't_doc_1',
              selection_id: 'sel_browser_1',
              app: 'notepad',
              window_title: 'Untitled - Notepad',
              control_type: 'Document',
              name: 'Text Editor',
              actions: ['type', 'shortcut', 'scroll'],
            },
          ],
        };
      }
      if (tool === 'check_app_status') {
        return {
          ok: true,
          app: String(args.app_name || 'chrome').toLowerCase(),
          status: 'running',
        };
      }
      if (tool === 'prepare_calculator_plan') {
        return {
          ok: true,
          expression: '7 + 5 =',
          existing_display: '0',
          buttons: ['7', '+', '5', '='],
          needs_clear: false,
          expected_result: '12',
        };
      }
      if (tool === 'calculate_in_calculator') {
        await new Promise((r) => setTimeout(r, 250));
        return {
          ok: true,
          verified: true,
          status: 'completed',
          expression: '7 + 5 =',
          expected_result: '12',
          actual_display: '12',
        };
      }
      if (tool === 'type_text') {
        return {
          ok: true,
          status: 'typed',
          verified: true,
          inserted_chars: String(args.text || '').length,
          total_chars: String(args.text || '').length,
        };
      }
      return { ok: true, status: 'ready', verified: true, tool, args };
    },
  };

  const relay = createRelayServer({
    port: 0,
    serveDist: true,
    distDir: path.resolve(process.cwd(), 'dist'),
    getEnvApiKey: () => 'test-browser-key',
    agentBridge: fakeAgentBridge,
    enableAgent: false,
    connectGemini: async ({ callbacks }) => {
      modeState.connectionsCreated += 1;
      if (modeState.rejectWithInvalidKey) {
        modeState.rejectWithInvalidKey = false;
        throw new Error('401 API_KEY_INVALID');
      }
      modeState.activeCallbacks = callbacks;
      setTimeout(() => {
        callbacks.onmessage?.({
          setupComplete: { sessionId: `browser-${modeState.connectionsCreated}` },
        });
      }, 20);
      return {
        sendRealtimeInput: (payload) => {
          if (payload?.audio) modeState.audioFramesReceived += 1;
          if (payload?.video) modeState.imageFramesReceived += 1;
          if (payload?.audioStreamEnd) modeState.audioStreamEnds += 1;
        },
        sendToolResponse: (payload) => {
          modeState.toolResponses.push(payload);
        },
        sendClientContent: () => {},
        close: () => {
          modeState.sessionsClosed += 1;
        },
      };
    },
  });

  const { host, port } = await relay.start();
  const baseUrl = `http://${host}:${port}`;

  let browser;
  try {
    browser = await launchBrowser();
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });

    await context.addInitScript(() => {
      window.__TEST_AUDIO__ = {
        denyMic: false,
        denyScreen: false,
        screenColor: '#1b6b63',
        screenCount: 0,
        activeScreenTracks: [],
        tracksStopped: 0,
        screenTracksStopped: 0,
        activeWorkletPorts: [],
        sourcesStarted: 0,
        sourcesStopped: 0,
        wsConnections: 0,
      };

      const RealWS = window.WebSocket;
      window.WebSocket = class extends RealWS {
        constructor(url, protocols) {
          super(url, protocols);
          window.__TEST_AUDIO__.wsConnections += 1;
        }
      };

      class FakeTrack {
        constructor(kind, label, surface) {
          this.kind = kind;
          this.label = label;
          this.surface = surface;
          this.onended = null;
          this.readyState = 'live';
        }
        getSettings() {
          return this.kind === 'video' ? { displaySurface: this.surface } : {};
        }
        stop() {
          if (this.readyState !== 'ended') {
            this.readyState = 'ended';
            if (this.kind === 'video') {
              window.__TEST_AUDIO__.screenTracksStopped += 1;
            } else {
              window.__TEST_AUDIO__.tracksStopped += 1;
            }
          }
        }
      }

      class FakeMediaStream {
        constructor(tracks) {
          this.tracks = tracks;
        }
        getTracks() {
          return this.tracks;
        }
        getAudioTracks() {
          return this.tracks.filter((t) => t.kind === 'audio');
        }
        getVideoTracks() {
          return this.tracks.filter((t) => t.kind === 'video');
        }
        removeTrack(track) {
          this.tracks = this.tracks.filter((t) => t !== track);
        }
      }

      const origDrawImage = CanvasRenderingContext2D.prototype.drawImage;
      CanvasRenderingContext2D.prototype.drawImage = function (source, ...args) {
        if (source && source.tagName === 'VIDEO' && source.srcObject) {
          const w = args[2] || this.canvas.width || 960;
          const h = args[3] || this.canvas.height || 540;
          this.fillStyle = window.__TEST_AUDIO__.screenColor;
          this.fillRect(0, 0, w, h);
          return;
        }
        return origDrawImage.call(this, source, ...args);
      };

      const origSrcObjectDesc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'srcObject');
      Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', {
        configurable: true,
        get() {
          return this._fakeSrcObject || null;
        },
        set(val) {
          this._fakeSrcObject = val;
          if (this.tagName === 'VIDEO' && val) {
            Object.defineProperty(this, 'videoWidth', { configurable: true, value: 1920 });
            Object.defineProperty(this, 'videoHeight', { configurable: true, value: 1080 });
            Object.defineProperty(this, 'readyState', { configurable: true, value: 4 });
          } else if (origSrcObjectDesc?.set && val === null) {
            this._fakeSrcObject = null;
          }
        },
      });
      HTMLMediaElement.prototype.play = async function () {};

      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: {
          getUserMedia: async () => {
            if (window.__TEST_AUDIO__.denyMic) {
              window.__TEST_AUDIO__.denyMic = false;
              const err = new Error('Permission denied');
              err.name = 'NotAllowedError';
              throw err;
            }
            return new FakeMediaStream([new FakeTrack('audio', 'Mic', '')]);
          },
          getDisplayMedia: async () => {
            if (window.__TEST_AUDIO__.denyScreen) {
              window.__TEST_AUDIO__.denyScreen = false;
              const err = new Error('Display permission denied');
              err.name = 'NotAllowedError';
              throw err;
            }
            window.__TEST_AUDIO__.screenCount += 1;
            const track = new FakeTrack('video', 'Untitled - Notepad', 'window');
            window.__TEST_AUDIO__.activeScreenTracks.push(track);
            return new FakeMediaStream([track]);
          },
        },
      });

      class FakeAudioBuffer {
        constructor(length, sampleRate) {
          this.length = length;
          this.sampleRate = sampleRate;
          this.duration = length / sampleRate;
        }
        copyToChannel() {}
      }

      class FakeBufferSource {
        constructor() {
          this.buffer = null;
          this.onended = null;
        }
        connect() {}
        disconnect() {}
        start() {
          window.__TEST_AUDIO__.sourcesStarted += 1;
        }
        stop() {
          window.__TEST_AUDIO__.sourcesStopped += 1;
        }
      }

      class FakeAudioWorkletNode {
        constructor() {
          this.port = {
            onmessage: null,
            postMessage: (msg) => {
              if (msg?.type === 'stop' && this._timer) {
                clearInterval(this._timer);
                this._timer = null;
              }
            },
          };
          this._timer = setInterval(() => {
            if (this.port.onmessage) {
              const pcm = new ArrayBuffer(1280);
              const view = new DataView(pcm);
              for (let i = 0; i < 640; i++) {
                view.setInt16(i * 2, 1200, true);
              }
              this.port.onmessage({
                data: { type: 'pcm', buffer: pcm, rms: 0.32 },
              });
            }
          }, 40);
          window.__TEST_AUDIO__.activeWorkletPorts.push(this.port);
        }
        connect() {}
        disconnect() {
          if (this._timer) {
            clearInterval(this._timer);
            this._timer = null;
          }
        }
      }

      window.AudioWorkletNode = FakeAudioWorkletNode;
      window.AudioContext = class FakeAudioContext {
        constructor() {
          this.state = 'running';
          this.currentTime = 0.5;
          this.destination = {};
          this.audioWorklet = {
            addModule: async () => {},
          };
        }
        async resume() {
          this.state = 'running';
        }
        createMediaStreamSource() {
          return { connect() {}, disconnect() {} };
        }
        createGain() {
          return { gain: { value: 0 }, connect() {}, disconnect() {} };
        }
        createBuffer(_ch, len, rate) {
          return new FakeAudioBuffer(len, rate);
        }
        createBufferSource() {
          return new FakeBufferSource();
        }
        async close() {
          this.state = 'closed';
        }
      };
    });

    const page = await context.newPage();
    await page.goto(baseUrl, { waitUntil: 'networkidle' });

    assert.equal(await page.getByTestId('agent-status-badge').textContent(), 'Agent Online');
    assert.equal(await page.getByTestId('pc-control-badge').textContent(), 'PC Control Disabled');

    // Verify NightHome redesigned UI has no 4-tab drawer
    assert.equal(await page.locator('[role="tab"]').count(), 0, 'Old 4-tab drawer must never be restored');

    // 1. Local mic test via NightHome More menu (Phase 1 regression)
    await page.locator('.halo-more summary').click();
    await page.getByRole('button', { name: 'Test mic' }).click();
    await page.waitForFunction(() => {
      const el = document.querySelector('[data-testid="mic-meter-percent"]');
      return el && parseInt(el.textContent || '0', 10) > 0;
    });
    assert.equal(await page.evaluate(() => window.__TEST_AUDIO__.wsConnections), 0);
    await page.getByRole('button', { name: 'Stop' }).click();

    // 2. Start conversation + enable PC Control (inside Session controls panel in NightHome UI)
    await page.getByRole('button', { name: 'Start conversation' }).click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="session-status"]')?.textContent === 'Listening…'
    );

    await page.locator('.halo-more summary').click();
    await page.getByRole('button', { name: 'Session controls' }).click();
    await page.getByTestId('pc-control-toggle').click();
    await page.waitForFunction(
      () =>
        document.querySelector('[data-testid="pc-control-badge"]')?.textContent ===
        'PC Control Enabled'
    );
    const syncText = await page.getByTestId('pc-control-sync-status').textContent();
    assert.ok(syncText?.includes('Enabled & synced'), `Expected synced status, got ${syncText}`);

    // Phase 3B.3 manual safe diagnostics ("Test PC Control" & "Test Notepad") now live cleanly under Settings → Advanced
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByTestId('settings-tab-advanced').click();
    await page.locator('[data-testid="settings-advanced-pane"] summary', { hasText: 'Diagnostics' }).click();
    await page.getByTestId('test-pc-control-details-button').click();
    await page.waitForFunction(() =>
      document.querySelector('[data-testid="pc-control-diagnostic-result"]')?.textContent?.includes(
        'PC Control connected successfully'
      )
    );
    await page.getByTestId('test-notepad-details-button').click();
    await page.waitForFunction(() =>
      document.querySelector('[data-testid="pc-control-diagnostic-result"]')?.textContent?.includes(
        'Notepad launched successfully'
      )
    );
    await page.getByTestId('settings-close-btn').click();

    // 2a. Direct launch sequence with MutationObserver proving ZERO permission dialogs (even transient) ever appeared
    await page.evaluate(() => {
      window.__DIRECT_DIALOG_COUNT__ = 0;
      const checkNode = (node) => {
        if (!(node instanceof Element)) return;
        if (
          node.matches('[data-testid="action-confirmation-dialog"]') ||
          node.querySelector('[data-testid="action-confirmation-dialog"]')
        ) {
          window.__DIRECT_DIALOG_COUNT__ += 1;
        }
      };
      const obs = new MutationObserver((mutations) => {
        for (const m of mutations) {
          for (const node of m.addedNodes) checkNode(node);
        }
      });
      obs.observe(document.body, { childList: true, subtree: true });
      window.__STOP_DIALOG_OBS__ = () => obs.disconnect();
    });

    // Turn 1: "Naina Notepad kholo" -> direct launch + same-turn duplicate callId skipped cleanly
    modeState.activeCallbacks.onmessage({
      serverContent: { inputTranscription: { text: 'Naina Notepad kholo', finished: true } },
    });
    modeState.activeCallbacks.onmessage({
      toolCall: {
        functionCalls: [{ id: 'e2e-direct-1', name: 'open_app', args: { app_name: 'Notepad' } }],
      },
    });
    await page.waitForFunction(() =>
      document.querySelector('[data-testid="tool-status-message"]')?.textContent?.includes('Direct launch')
    );
    modeState.activeCallbacks.onmessage({
      toolCall: {
        functionCalls: [{ id: 'e2e-direct-1-dup', name: 'open_app', args: { app_name: 'Notepad' } }],
      },
    });
    await page.waitForFunction(() =>
      document.querySelector('[data-testid="tool-status-message"]')?.textContent?.includes('Reused verified')
    );
    modeState.activeCallbacks.onmessage({ serverContent: { turnComplete: true } });

    // Turn 2 (fresh spoken turn): "Naina Notepad kholo" again + preflight batch -> still 0 popups!
    modeState.activeCallbacks.onmessage({
      serverContent: { inputTranscription: { text: 'Naina Notepad kholo', finished: true } },
    });
    modeState.activeCallbacks.onmessage({
      toolCall: {
        functionCalls: [
          { id: 'e2e-pre-list', name: 'list_running_apps', args: {} },
          { id: 'e2e-direct-2', name: 'open_app', args: { app_name: 'Notepad' } },
        ],
      },
    });
    await page.waitForFunction(() =>
      document.querySelector('[data-testid="tool-status-message"]')?.textContent?.includes('Direct launch')
    );
    modeState.activeCallbacks.onmessage({ serverContent: { turnComplete: true } });

    // Turn 2c (Phase 3B.3 Stage 1): Missing Gemini open_app call when Gemini responds verbally with a false denial
    // triggers deterministic local router AND suppresses contradictory denial caption/audio!
    const executedBeforeLocalRecovery = modeState.executedTools.length;
    modeState.activeCallbacks.onmessage({
      serverContent: { inputTranscription: { text: 'Naina Calculator kholo', finished: true } },
    });
    modeState.activeCallbacks.onmessage({
      serverContent: {
        outputTranscription: { text: 'Mujhe PC control permission nahi hai.', finished: true },
        turnComplete: true,
      },
    });
    await page.waitForFunction(() => {
      const msg = document.querySelector('[data-testid="tool-status-message"]')?.textContent || '';
      return msg.includes('Direct launch') && msg.toLowerCase().includes('calculator');
    });
    assert.ok(
      modeState.executedTools.some(
        (entry) => entry.tool === 'open_app' && String(entry.args.app_name).toLowerCase() === 'calculator'
      ),
      'Deterministic local router should launch Calculator when Gemini omits open_app'
    );
    const captionsTextAfterRecovery = await page.evaluate(() => document.body.innerText);
    assert.equal(
      captionsTextAfterRecovery.includes('Mujhe PC control permission nahi hai.'),
      false,
      'Contradictory denial caption must not be rendered on recovered open_app turn'
    );

    // Turn 2d (Phase 3B.3 Stage 1): Silent turnComplete (no output, no toolCall) shows clear diagnostic + safe Retry button without blind launch!
    const executedBeforeSilent = modeState.executedTools.length;
    modeState.activeCallbacks.onmessage({
      serverContent: { inputTranscription: { text: 'Naina Paint kholo', finished: true } },
    });
    modeState.activeCallbacks.onmessage({
      serverContent: { turnComplete: true },
    });
    await page.getByTestId('retry-open-app-button').waitFor({ state: 'visible' });
    assert.equal(
      modeState.executedTools.length,
      executedBeforeSilent,
      'Silent turnComplete must never auto-launch without explicit retry'
    );
    await page.getByTestId('retry-open-app-button').click();
    await page.waitForFunction(() => {
      const msg = document.querySelector('[data-testid="tool-status-message"]')?.textContent || '';
      return msg.toLowerCase().includes('paint');
    });
    assert.equal(modeState.executedTools.length, executedBeforeSilent + 1);

    // Turn 3 & 4: "Chrome open hai kya?" + "Chrome mat kholo" -> 0 popups, 0 launches!
    modeState.activeCallbacks.onmessage({
      serverContent: { inputTranscription: { text: 'Chrome open hai kya?', finished: true } },
    });
    modeState.activeCallbacks.onmessage({
      toolCall: {
        functionCalls: [{ id: 'e2e-status-chrome', name: 'list_running_apps', args: {} }],
      },
    });
    await page.waitForFunction(() =>
      document.querySelector('[data-testid="tool-status-message"]')?.textContent?.includes('running')
    );
    modeState.activeCallbacks.onmessage({ serverContent: { turnComplete: true } });

    modeState.activeCallbacks.onmessage({
      serverContent: { inputTranscription: { text: 'Chrome mat kholo', finished: true } },
    });
    modeState.activeCallbacks.onmessage({
      toolCall: {
        functionCalls: [{ id: 'e2e-neg-chrome', name: 'open_app', args: { app_name: 'Chrome' } }],
      },
    });
    await page.waitForFunction(() =>
      document.querySelector('[data-testid="tool-status-message"]')?.textContent?.includes('negated')
    );
    modeState.activeCallbacks.onmessage({ serverContent: { turnComplete: true } });

    const observedDirectPopups = await page.evaluate(() => {
      window.__STOP_DIALOG_OBS__?.();
      return window.__DIRECT_DIALOG_COUNT__;
    });
    assert.equal(observedDirectPopups, 0, 'Direct launch & status/negation sequence must never show any permission dialog');

    // 2b. Chrome profile picker -> Needs your input (NOT Completed!)
    modeState.activeCallbacks.onmessage({
      serverContent: { inputTranscription: { text: 'Chrome kholo', finished: true } },
    });
    modeState.activeCallbacks.onmessage({
      toolCall: {
        functionCalls: [{ id: 'e2e-chrome-picker', name: 'open_app', args: { app_name: 'Chrome' } }],
      },
    });
    await page.waitForFunction(
      () => document.querySelector('[data-testid="tool-state-badge"]')?.textContent === 'Needs your input'
    );
    modeState.activeCallbacks.onmessage({ serverContent: { turnComplete: true } });

    // 2c. Two simultaneous approval calls (distinct categories: browser + write) -> FIFO queue (+1 more waiting), cancel A leaves B intact & executes B
    modeState.activeCallbacks.onmessage({
      toolCall: {
        functionCalls: [
          { id: 'e2e-fifo-A', name: 'open_website', args: { url: 'https://example.com' } },
          { id: 'e2e-fifo-B', name: 'create_file', args: { directory: 'Desktop', filename: 'notes.txt', content: 'BCA Timetable' } },
        ],
      },
    });
    await page.getByTestId('action-confirmation-dialog').waitFor();
    assert.equal(
      await page.getByTestId('approval-queue-count').textContent(),
      '+1 more waiting'
    );
    // Cancel A -> B advances immediately
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.waitForFunction(() =>
      document.querySelector('[data-testid="approval-target"]')?.textContent?.includes('notes.txt')
    );
    await page.getByRole('button', { name: 'Allow once' }).click();
    await page.waitForFunction(() =>
      document.querySelector('[data-testid="tool-status-message"]')?.textContent?.includes('notes.txt')
    );

    // Verify browser client cannot access desktop SQLite memory controls
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByTestId('settings-tab-privacy').click();
    await page.getByTestId('memory-browser-isolated-notice').waitFor({ state: 'visible' });
    assert.equal(await page.getByTestId('memory-remember-toggle').count(), 0);
    await page.getByRole('button', { name: 'Close', exact: true }).click();

    // Open Activity via NightHome More menu to verify Direct launch & approved create_file history entries
    await page.locator('.halo-more summary').click();
    await page.locator('.halo-more').getByRole('button', { name: 'Activity', exact: true }).click();
    await page.getByTestId('action-history-list').waitFor({ state: 'visible' });
    const historyText = await page.getByTestId('action-history-list').textContent();
    assert.ok(historyText?.includes('Direct launch'));
    assert.ok(historyText?.includes('notes.txt'));
    await page.locator('.halo-more summary').click();
    await page.getByRole('button', { name: 'Session controls' }).click();

    // 2d. TargetPicker -> select Notepad -> type_text Hindi Unicode preview -> Allow once -> Verified
    await page.getByTestId('refresh-windows-button').click();
    await page.getByTestId('eligible-windows-list').waitFor();
    await page.getByTestId('eligible-windows-list').getByRole('button').first().click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="ui-window-badge"]')?.textContent === 'UI: Notepad'
    );

    modeState.activeCallbacks.onmessage({
      toolCall: {
        functionCalls: [
          {
            id: 'e2e-type-hi',
            name: 'type_text',
            args: { target_id: 't_doc_1', text: 'नमस्ते Alex', require_blank: true },
          },
        ],
      },
    });
    await page.getByTestId('action-confirmation-dialog').waitFor();
    assert.ok((await page.getByTestId('approval-preview').textContent())?.includes('नमस्ते Alex'));
    await page.getByRole('button', { name: 'Allow once' }).click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="tool-state-badge"]')?.textContent === 'Verified'
    );

    // 2.8 Single-approval Calculator flow shows ordered buttons preview + visible Cancel action while executing + Activity Hinglish reason
    await page.getByTestId('refresh-windows-button').click();
    await page.getByTestId('eligible-windows-list').waitFor();
    await page
      .getByTestId('eligible-windows-list')
      .locator('button', { hasText: 'Calculator' })
      .click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="target-picker-status"]')?.textContent?.includes('Authorized: Calculator')
    );

    modeState.activeCallbacks.onmessage({
      toolCall: {
        functionCalls: [{ id: 'e2e-calc-1', name: 'calculate_in_calculator', args: { expression: '7 + 5 =' } }],
      },
    });
    await page.getByTestId('action-confirmation-dialog').waitFor();
    const calcPreviewText = await page.getByTestId('approval-preview').textContent();
    assert.ok(calcPreviewText?.includes('1. 7  2. +  3. 5  4. ='));
    await page.getByRole('button', { name: 'Allow once' }).click();
    await page.getByTestId('cancel-executing-tool').waitFor({ state: 'visible' });
    await page.waitForFunction(
      () => document.querySelector('[data-testid="tool-state-badge"]')?.textContent === 'Verified'
    );

    // Pause / Stop screen share revokes selected target window and surfaces re-selection notice
    await page.getByRole('button', { name: 'Start Screen Share' }).click();
    await page.getByTestId('screen-privacy-indicator').waitFor();
    await page.getByTestId('refresh-windows-button').click();
    await page.getByTestId('eligible-windows-list').locator('button').first().click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="target-picker-status"]')?.textContent?.includes('Authorized:')
    );
    await page.getByRole('button', { name: 'Stop Screen Share' }).click();
    await page.waitForFunction(
      () =>
        document
          .querySelector('[data-testid="target-picker-status"]')
          ?.textContent?.includes('UI window authorization cleared')
    );

    // 3. Screen share + zero frames after Stop + Focus mode & approval modal safety controls
    await page.getByRole('button', { name: 'Start Screen Share' }).click();
    await page.getByTestId('screen-privacy-indicator').waitFor();
    await page.waitForFunction(
      () =>
        document
          .querySelector('[data-testid="screen-frame-counts"]')
          ?.textContent?.includes('Sent: 1'),
      null,
      { timeout: 5000 }
    );

    // Focus mode keeps Stop sharing and Emergency stop visible & reachable
    await page.getByRole('button', { name: 'Focus on Naina' }).click();
    await page.getByTestId('header-screen-badge').waitFor({ state: 'visible' });
    await page.getByTestId('sticky-emergency-stop').waitFor({ state: 'visible' });
    await page.getByRole('button', { name: 'Show session controls' }).click();

    // While an approval modal is open AND sharing is active, Stop sharing & Emergency stop remain accessible inside modal
    modeState.activeCallbacks.onmessage({
      toolCall: { functionCalls: [{ id: 'e2e-modal-safety', name: 'create_folder', args: { directory: 'Desktop', folder_name: 'SafetyTest' } }] },
    });
    await page.getByTestId('action-confirmation-dialog').waitFor();
    const permDialog = page.getByRole('dialog', { name: 'Permission required' });
    await permDialog.getByTestId('modal-stop-sharing').waitFor({ state: 'visible' });
    await permDialog.getByRole('button', { name: 'Emergency stop' }).waitFor({ state: 'visible' });
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByTestId('action-confirmation-dialog').waitFor({ state: 'hidden' });

    const framesBeforeStop = modeState.imageFramesReceived;
    await page.getByRole('button', { name: 'Stop Screen Share' }).click();
    await new Promise((r) => setTimeout(r, 1400));
    assert.equal(modeState.imageFramesReceived, framesBeforeStop);

    // 4. Ask before opening apps toggle never auto-enables PC Control, and reconnect resets PC Control
    await page.getByTestId('sticky-emergency-stop').click();
    await page.waitForFunction(
      () =>
        document.querySelector('[data-testid="pc-control-badge"]')?.textContent ===
        'PC Control Disabled'
    );
    await page.getByRole('button', { name: 'PC Control settings' }).click();
    await page.getByTestId('mode-radio-ask').check();
    assert.equal(await page.getByTestId('pc-control-badge').textContent(), 'PC Control Disabled');
    await page.getByTestId('settings-close-btn').click();

    // Open Settings & Activity panels cleanly in NightHome
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('dialog', { name: 'Settings' }).waitFor({ state: 'visible' });
    await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Close' }).click();
    await page.locator('.halo-more summary').click();
    await page.locator('.halo-more').getByRole('button', { name: 'Activity', exact: true }).click();
    await page.getByTestId('action-hinglish-reason').first().waitFor({ state: 'visible' });
    await page.locator('[data-testid="action-history-list"] summary', { hasText: 'Details' }).first().click();
    await page.getByTestId('action-reason-code').first().waitFor({ state: 'visible' });
    const diagText = await page.getByTestId('action-diagnostics').first().textContent();
    assert.ok(diagText?.includes('PC:ON') && diagText?.includes('Dispatch:'));
    await page.getByRole('button', { name: 'Close panel' }).click();

    await page.getByRole('button', { name: 'End call' }).click();
    await page.getByRole('button', { name: 'Start conversation' }).click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="session-status"]')?.textContent === 'Listening…'
    );
    await page.locator('.halo-more summary').click();
    await page.getByRole('button', { name: 'Session controls' }).click();
    assert.equal(await page.getByTestId('pc-control-badge').textContent(), 'PC Control Disabled');

    // Ask ON persisted across reconnect; PC Control OFF rejects open_app; enabling PC Control lets Ask ON prompt ONCE and never reopen after Cancel
    const executedBeforeAskOff = modeState.executedTools.length;
    modeState.activeCallbacks.onmessage({
      serverContent: { inputTranscription: { text: 'Paint kholo', finished: true } },
    });
    modeState.activeCallbacks.onmessage({
      toolCall: { functionCalls: [{ id: 'e2e-pcoff-paint', name: 'open_app', args: { app_name: 'Paint' } }] },
    });
    await page.waitForFunction(() =>
      document.querySelector('[data-testid="tool-status-message"]')?.textContent?.includes('PC Control is disabled')
    );
    assert.equal(modeState.executedTools.length, executedBeforeAskOff);
    modeState.activeCallbacks.onmessage({ serverContent: { turnComplete: true } });

    await page.getByTestId('pc-control-toggle').click();
    await page.waitForFunction(
      () =>
        document.querySelector('[data-testid="pc-control-badge"]')?.textContent ===
        'PC Control Enabled'
    );
    modeState.activeCallbacks.onmessage({
      serverContent: { inputTranscription: { text: 'Paint kholo', finished: true } },
    });
    modeState.activeCallbacks.onmessage({
      toolCall: { functionCalls: [{ id: 'e2e-ask-paint-1', name: 'open_app', args: { app_name: 'Paint' } }] },
    });
    await page.getByTestId('action-confirmation-dialog').waitFor();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByTestId('action-confirmation-dialog').waitFor({ state: 'hidden' });
    modeState.activeCallbacks.onmessage({
      toolCall: { functionCalls: [{ id: 'e2e-ask-paint-2', name: 'open_app', args: { app_name: 'Paint' } }] },
    });
    await page.waitForFunction(() =>
      document.querySelector('[data-testid="tool-status-message"]')?.textContent?.includes('declined')
    );
    assert.equal(await page.getByTestId('action-confirmation-dialog').count(), 0);
    assert.equal(modeState.executedTools.length, executedBeforeAskOff);
    modeState.activeCallbacks.onmessage({ serverContent: { turnComplete: true } });

    // Restore Smart mode preference cleanly
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByTestId('settings-tab-pc_control').click();
    await page.getByTestId('mode-radio-smart').check();
    await page.getByTestId('settings-close-btn').click();
    await page.getByTestId('pc-control-toggle').click();
    await page.getByRole('button', { name: 'Close panel' }).click();

    // Check permanent responsive breakpoints: 320, 390, 1024, 1280, 1536, 1920 px
    for (const width of [320, 390, 1024, 1280, 1536, 1920]) {
      await page.setViewportSize({ width, height: 800 });
      const layout = await page.evaluate(() => {
        const overflow = document.documentElement.scrollWidth > window.innerWidth;
        const buttons = Array.from(document.querySelectorAll('.halo-actions button, .halo-actions summary, button[aria-label*="Naina"], button[aria-label*="session controls"]'));
        const outOfBounds = buttons
          .filter((b) => b instanceof HTMLElement && b.offsetParent !== null)
          .map((b) => b.getBoundingClientRect())
          .some((r) => r.left < -1 || r.right > window.innerWidth + 1 || r.width === 0);
        return { overflow, outOfBounds };
      });
      assert.equal(layout.overflow, false, `Viewport ${width}px must not overflow horizontally`);
      assert.equal(layout.outOfBounds, false, `Viewport ${width}px controls must remain inside bounds`);
    }

    // Check active safety + Focus + caption positioning inside voice-dock at 320px narrow viewport
    await page.setViewportSize({ width: 320, height: 640 });
    await page.getByRole('button', { name: 'Screen Vision', exact: true }).click();
    await page.getByTestId('pc-control-toggle').click();
    await page.getByRole('button', { name: 'Start Screen Share' }).click();
    await page.getByRole('button', { name: 'Close panel' }).click();
    await page.getByRole('button', { name: 'Focus on Naina' }).click();
    const focused320 = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth > window.innerWidth,
      stopShareBox: document.querySelector('[data-testid="header-screen-badge"]')?.getBoundingClientRect(),
      emergencyBox: document.querySelector('[data-testid="sticky-emergency-stop"]')?.getBoundingClientRect(),
    }));
    assert.equal(focused320.overflow, false, 'Focused 320px with active safety pills must not overflow');
    assert.ok(focused320.stopShareBox && focused320.stopShareBox.right <= 321);
    assert.ok(focused320.emergencyBox && focused320.emergencyBox.right <= 321);
    await page.getByRole('button', { name: 'Show session controls' }).click();
    await page.getByRole('button', { name: 'End call' }).click();

    // Check reduced motion hides animated overlays cleanly
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const auraDisplay = await page.evaluate(() => {
      const aura = document.querySelector('.aura');
      return aura ? getComputedStyle(aura).display : 'none';
    });
    assert.equal(auraDisplay, 'none', 'prefers-reduced-motion should hide animated aura overlays');

    // Check emergency VoiceOrb fallback when the approved Naina v2 master asset fails to load
    const fallbackPage = await context.newPage();
    await fallbackPage.route('**/assets/naina-v2/character/naina_master_idle.webp', (route) => route.abort());
    await fallbackPage.goto(baseUrl, { waitUntil: 'networkidle' });
    await fallbackPage.getByTestId('voice-orb').waitFor({ state: 'visible', timeout: 10_000 });
    assert.equal(await fallbackPage.locator('section.stage').getAttribute('data-avatar-style'), 'voiceorb');
    await fallbackPage.close();

    // Verify approved Naina v2 interactive character loads automatically with ZERO 3D renderer or import UI
    const animePage = await context.newPage();
    await animePage.goto(baseUrl, { waitUntil: 'networkidle' });
    try {
      await animePage.waitForSelector('[data-testid="anime-portrait-stage"][data-avatar-status="ready"]', {
        timeout: 12_000,
      });
      assert.equal(await animePage.locator('section.stage').getAttribute('data-avatar-style'), 'naina-v2');
      assert.equal(await animePage.locator('[data-testid="avatar-3d-stage"]').count(), 0);
      assert.equal(await animePage.locator('[data-testid="avatar-3d-canvas"]').count(), 0);
      assert.equal(await animePage.locator('[data-testid="naina-character-canvas"]').count(), 1);
      assert.equal(await animePage.locator('[data-testid="ribbon-waveform"]').count(), 1);
      assert.equal(await animePage.locator('[data-testid="greeting-plate"]').count(), 1);
      await animePage.getByRole('button', { name: 'Settings', exact: true }).click();
      assert.equal(await animePage.locator('[data-testid="avatar-library-panel"]').count(), 0);
      assert.equal(await animePage.locator('[data-testid="avatar-import-3d-btn"]').count(), 0);
      assert.equal(await animePage.locator('[data-testid="avatar-style-select"]').count(), 0);
    } finally {
      await animePage.close();
    }

    console.log(
      'Browser E2E tests passed:',
      JSON.stringify({
        connectionsCreated: modeState.connectionsCreated,
        audioFramesReceived: modeState.audioFramesReceived,
        imageFramesReceived: modeState.imageFramesReceived,
        executedTools: modeState.executedTools.length,
        toolResponses: modeState.toolResponses.length,
      })
    );
  } finally {
    if (browser) await browser.close();
    await relay.stop();
  }
}

run().catch((err) => {
  console.error('Browser tests failed:', err);
  process.exit(1);
});
