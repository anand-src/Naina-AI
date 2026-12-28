import { describe, expect, it, vi } from 'vitest';
import type { DesktopWakeDetectedEvent, DesktopWakeEngineStatus } from '../../electron/types';
import {
  DEFAULT_WAKE_SETTINGS,
  WakeWordManager,
  loadWakeSettings,
  type WakeBackendAdapter,
} from '../../src/wake/WakeWordManager';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    dump: () => Object.fromEntries(map.entries()),
  };
}

function createFakeStreamerFactory() {
  const instances: Array<{
    started: number;
    stopped: number;
    callbacks: any;
    emitFrame: (bytes?: number) => void;
    revoke: () => void;
    failStartWith?: Error;
  }> = [];

  let nextFail: Error | null = null;

  const factory = () => {
    const inst: any = {
      started: 0,
      stopped: 0,
      callbacks: null,
      emitFrame(bytes = 3200) {
        inst.callbacks?.onFrame?.(new ArrayBuffer(bytes), 0.15);
      },
      revoke() {
        inst.callbacks?.onEnded?.();
      },
      async start(cb: any) {
        if (nextFail) {
          const e = nextFail;
          nextFail = null;
          throw e;
        }
        inst.started += 1;
        inst.callbacks = cb;
      },
      async stop() {
        inst.stopped += 1;
        inst.callbacks = null;
      },
    };
    instances.push(inst);
    return inst;
  };

  return {
    factory,
    instances,
    failNextStart: (err: Error) => {
      nextFail = err;
    },
  };
}

function createFakeBackend(available = true) {
  let detectedCb: ((evt: DesktopWakeDetectedEvent) => void) | null = null;
  let forceStopCb: ((evt: { reason: string }) => void) | null = null;
  const fedFrames: Array<{ pcmBase64: string; generation: number }> = [];
  const trayLabels: string[] = [];
  let configureCalls = 0;
  let disableCalls = 0;
  let resetCalls = 0;
  let lastConfiguredGen = 0;
  let configOk = true;
  let configError = 'missing model';

  const status: DesktopWakeEngineStatus = {
    available,
    engine: available ? 'vosk' : 'none',
    enModelPresent: available,
    hiModelPresent: available,
    loaded: false,
    enabled: false,
  };

  const backend: WakeBackendAdapter = {
    isAvailable: () => available,
    getStatus: async () => ({ ...status }),
    configure: async (opts) => {
      configureCalls += 1;
      lastConfiguredGen = Number(opts.generation || 0);
      if (!configOk) {
        return { ok: false, error: configError };
      }
      return { ok: true, status: { ...status, enabled: true, loaded: true } };
    },
    feedPcm: (pcmBase64, generation) => {
      fedFrames.push({ pcmBase64, generation });
    },
    reset: async () => {
      resetCalls += 1;
      return { ok: true };
    },
    disable: async () => {
      disableCalls += 1;
      return { ok: true };
    },
    setTrayState: (label) => {
      trayLabels.push(label);
    },
    onDetected: (cb) => {
      detectedCb = cb;
      return () => {
        detectedCb = null;
      };
    },
    onForceStop: (cb) => {
      forceStopCb = cb;
      return () => {
        forceStopCb = null;
      };
    },
  };

  return {
    backend,
    fedFrames,
    trayLabels,
    getConfigureCalls: () => configureCalls,
    getDisableCalls: () => disableCalls,
    getResetCalls: () => resetCalls,
    getLastConfiguredGen: () => lastConfiguredGen,
    setConfigResult: (ok: boolean, error = 'missing model') => {
      configOk = ok;
      configError = error;
    },
    emitDetected: (evt: Partial<DesktopWakeDetectedEvent>) =>
      detectedCb?.({
        type: 'wake_detected',
        phrase: evt.phrase ?? 'hey_naina',
        label: evt.label ?? 'Hey Naina',
        confidence: evt.confidence ?? 0.94,
        generation: evt.generation ?? lastConfiguredGen,
      }),
    emitForceStop: (reason: string) => forceStopCb?.({ reason }),
  };
}

describe('Phase 7 — WakeWordManager Single-Mic Lifecycle & Security Regressions', () => {
  it('defaults strictly OFF with zero mic capture and zero cloud bytes before activation', async () => {
    const storage = createMemoryStorage();
    expect(loadWakeSettings(storage)).toEqual(DEFAULT_WAKE_SETTINGS);
    expect(DEFAULT_WAKE_SETTINGS.enabled).toBe(false);

    const fakeBackend = createFakeBackend(true);
    const streamers = createFakeStreamerFactory();
    const cloudBytes = { sent: 0 };
    const activate = vi.fn(() => {
      cloudBytes.sent += 1;
    });

    const mgr = new WakeWordManager({
      backend: fakeBackend.backend,
      createStreamer: streamers.factory,
      playCue: async () => {},
      onWakeActivate: activate,
      storage,
      cooldownMs: 30,
    });

    expect(mgr.getSnapshot().state).toBe('off');
    expect(streamers.instances.length).toBe(0);
    expect(cloudBytes.sent).toBe(0);

    // Enable local wake listening -> frames go ONLY to local IPC backend, zero cloud bytes
    await mgr.updateSettings({ enabled: true });
    expect(mgr.getSnapshot().state).toBe('locally_listening');
    expect(streamers.instances.length).toBe(1);
    streamers.instances[0].emitFrame(3200);
    streamers.instances[0].emitFrame(3200);
    expect(fakeBackend.fedFrames.length).toBe(2);
    expect(activate).not.toHaveBeenCalled();
    expect(cloudBytes.sent).toBe(0);

    await mgr.dispose();
  });

  it('activates exactly ONCE on both Hey Naina & सुनो नैना, releases local mic first, and drops stale/duplicate detections', async () => {
    const fakeBackend = createFakeBackend(true);
    const streamers = createFakeStreamerFactory();
    const order: string[] = [];
    let liveStarts = 0;

    const mgr = new WakeWordManager({
      backend: fakeBackend.backend,
      createStreamer: () => {
        const s = streamers.factory();
        const origStop = s.stop;
        s.stop = async () => {
          order.push('local_mic_released');
          await origStop();
        };
        return s;
      },
      playCue: async () => {
        order.push('cue_played');
      },
      onWakeActivate: async (evt) => {
        order.push(`live_started:${evt.phrase}`);
        liveStarts += 1;
      },
      storage: createMemoryStorage(),
      cooldownMs: 25,
    });

    await mgr.updateSettings({ enabled: true });
    const gen1 = mgr.getSnapshot().generation;

    // Two simultaneous wake detections in the same generation -> exactly ONE activation!
    await Promise.all([
      mgr.handleBackendDetection({ type: 'wake_detected', phrase: 'hey_naina', label: 'Hey Naina', confidence: 0.95, generation: gen1 }),
      mgr.handleBackendDetection({ type: 'wake_detected', phrase: 'suno_naina', label: 'सुनो नैना', confidence: 0.97, generation: gen1 }),
    ]);

    expect(liveStarts).toBe(1);
    expect(order[0]).toBe('local_mic_released');
    expect(order[1]).toBe('cue_played');
    expect(order[2]).toBe('live_started:hey_naina');

    // End call -> cooldown -> re-arms locally -> delayed stale detection from gen1 is ignored, fresh gen works for सुनो नैना
    await mgr.notifySessionStatus('live');
    await mgr.notifySessionStatus('idle');
    await new Promise((r) => setTimeout(r, 60));
    expect(mgr.getSnapshot().state).toBe('locally_listening');
    const gen2 = mgr.getSnapshot().generation;
    expect(gen2).toBeGreaterThan(gen1);

    await mgr.handleBackendDetection({ type: 'wake_detected', phrase: 'hey_naina', label: 'Hey Naina', confidence: 0.9, generation: gen1 });
    expect(liveStarts).toBe(1); // Stale gen1 rejected!

    await mgr.handleBackendDetection({ type: 'wake_detected', phrase: 'suno_naina', label: 'सुनो नैना', confidence: 0.99, generation: gen2 });
    expect(liveStarts).toBe(2);

    await mgr.dispose();
  });

  it('local test mode counts detections without ever starting Gemini', async () => {
    const fakeBackend = createFakeBackend(true);
    const streamers = createFakeStreamerFactory();
    const activate = vi.fn();
    const mgr = new WakeWordManager({
      backend: fakeBackend.backend,
      createStreamer: streamers.factory,
      playCue: async () => {},
      onWakeActivate: activate,
      storage: createMemoryStorage(),
    });

    await mgr.updateSettings({ enabled: true, testMode: true });
    const gen = mgr.getSnapshot().generation;
    await mgr.handleBackendDetection({ type: 'wake_detected', phrase: 'hey_naina', label: 'Hey Naina', confidence: 0.91, generation: gen });
    await mgr.handleBackendDetection({ type: 'wake_detected', phrase: 'suno_naina', label: 'सुनो नैना', confidence: 0.96, generation: gen });
    expect(mgr.getSnapshot().localTestCount).toBe(2);
    expect(activate).not.toHaveBeenCalled();
    expect(mgr.getSnapshot().state).toBe('locally_listening');
    await mgr.dispose();
  });

  it('suspends cleanly for Quiet mode, manual Start, Test mic, Push-to-talk, and disables on Emergency Stop / Lock / Mic loss', async () => {
    const fakeBackend = createFakeBackend(true);
    const streamers = createFakeStreamerFactory();
    const activate = vi.fn();
    const mgr = new WakeWordManager({
      backend: fakeBackend.backend,
      createStreamer: streamers.factory,
      playCue: async () => {},
      onWakeActivate: activate,
      storage: createMemoryStorage(),
      cooldownMs: 20,
    });

    await mgr.updateSettings({ enabled: true });
    expect(mgr.getSnapshot().state).toBe('locally_listening');

    // Quiet mode suspends local mic; resuming restores it
    await mgr.setQuietSuspended(true);
    expect(mgr.getSnapshot().state).toBe('suspended');
    await mgr.setQuietSuspended(false);
    expect(mgr.getSnapshot().state).toBe('locally_listening');

    // Test mic suspends wake detector so only 1 mic owner exists
    await mgr.notifySessionStatus('mic_testing');
    expect(mgr.getSnapshot().state).toBe('suspended');
    await mgr.notifySessionStatus('idle');
    await new Promise((r) => setTimeout(r, 40));
    expect(mgr.getSnapshot().state).toBe('locally_listening');

    // Push-to-talk hold suspends wake detector
    await mgr.setPushToTalkActive(true);
    expect(mgr.getSnapshot().state).toBe('suspended');
    await mgr.setPushToTalkActive(false);

    // Delayed trigger after Disable must NOT activate
    await mgr.updateSettings({ enabled: true });
    const oldGen = mgr.getSnapshot().generation;
    await mgr.disableCompletely('user');
    await mgr.handleBackendDetection({ type: 'wake_detected', phrase: 'hey_naina', label: 'Hey Naina', confidence: 0.99, generation: oldGen });
    expect(activate).not.toHaveBeenCalled();

    // Emergency stop & Lock require explicit re-arming
    await mgr.updateSettings({ enabled: true });
    fakeBackend.emitForceStop('emergency_stop');
    await new Promise((r) => setTimeout(r, 20));
    expect(mgr.getSnapshot().state).toBe('off');
    expect(mgr.getSnapshot().settings.enabled).toBe(false);
    expect(mgr.getSnapshot().rearmRequired).toBe(true);

    // Screen lock force stop
    await mgr.updateSettings({ enabled: true });
    fakeBackend.emitForceStop('screen_locked');
    await new Promise((r) => setTimeout(r, 20));
    expect(mgr.getSnapshot().state).toBe('off');
    expect(mgr.getSnapshot().rearmRequired).toBe(true);

    // Mic revocation / device loss disables auto-reconnect
    await mgr.updateSettings({ enabled: true });
    const activeStreamer = streamers.instances[streamers.instances.length - 1];
    activeStreamer.revoke();
    await new Promise((r) => setTimeout(r, 20));
    expect(mgr.getSnapshot().state).toBe('error');
    expect(mgr.getSnapshot().settings.enabled).toBe(false);
    expect(mgr.getSnapshot().rearmRequired).toBe(true);

    // Permission refusal handled cleanly without loop
    streamers.failNextStart(new Error('Permission denied'));
    await mgr.updateSettings({ enabled: true });
    expect(mgr.getSnapshot().state).toBe('error');
    expect(mgr.getSnapshot().settings.enabled).toBe(false);

    await mgr.dispose();
  });

  it('survives 20 consecutive enable/disable cycles cleanly with zero leaks and missing-model guard', async () => {
    const fakeBackend = createFakeBackend(true);
    const streamers = createFakeStreamerFactory();
    const mgr = new WakeWordManager({
      backend: fakeBackend.backend,
      createStreamer: streamers.factory,
      playCue: async () => {},
      onWakeActivate: vi.fn(),
      storage: createMemoryStorage(),
      cooldownMs: 10,
    });

    for (let i = 0; i < 20; i++) {
      await mgr.updateSettings({ enabled: true });
      expect(mgr.getSnapshot().state).toBe('locally_listening');
      await mgr.updateSettings({ enabled: false });
      expect(mgr.getSnapshot().state).toBe('off');
    }
    const totalStarted = streamers.instances.reduce((acc, s) => acc + s.started, 0);
    const totalStopped = streamers.instances.reduce((acc, s) => acc + s.stopped, 0);
    expect(totalStarted).toBe(20);
    expect(totalStopped).toBe(20);

    // Missing model reports clear error without crashing
    fakeBackend.setConfigResult(false, 'missing vosk-model-small-hi-0.22');
    await mgr.updateSettings({ enabled: true });
    expect(mgr.getSnapshot().state).toBe('error');
    expect(mgr.getSnapshot().error).toMatch(/missing/i);

    await mgr.dispose();
  });
});
