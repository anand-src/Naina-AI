// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/App';
import { LiveSession } from '../../src/LiveSession';
import { StateManager } from '../../src/StateManager';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  if (typeof window.matchMedia !== 'function') {
    window.matchMedia = () =>
      ({
        matches: false,
        media: '',
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }) as unknown as MediaQueryList;
  }
  if (typeof HTMLDialogElement !== 'undefined') {
    if (!HTMLDialogElement.prototype.showModal) {
      HTMLDialogElement.prototype.showModal = function () {
        this.setAttribute('open', '');
      };
    }
    if (!HTMLDialogElement.prototype.close) {
      HTMLDialogElement.prototype.close = function () {
        this.removeAttribute('open');
      };
    }
  }
  if (!window.fetch) {
    window.fetch = vi.fn(async () => new Response('{}', { status: 200 })) as unknown as typeof fetch;
  } else {
    vi.spyOn(window, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));
  }
});

let mountedRoot: Root | null = null;
let mountedContainer: HTMLElement | null = null;

afterEach(async () => {
  if (mountedRoot) {
    await act(async () => {
      mountedRoot!.unmount();
    });
    mountedRoot = null;
  }
  mountedContainer?.remove();
  mountedContainer = null;
});

function createIdleMockSession() {
  const sm = new StateManager();
  const mockSession = {
    state: sm,
    readMouth: () => ({ a: 0, i: 0, o: 0, open: 0, smile: 0, flat: 0 }),
    attachUnloadHandlers: () => () => {},
    getScreenStream: () => null,
    updateScreenConfig: vi.fn(),
    setPcControlEnabled: vi.fn(),
    setQuickControlsEnabled: vi.fn(),
    setAskBeforeOpeningApps: vi.fn(),
    setUiControlEnabled: vi.fn(),
    stopScreenShare: vi.fn(),
    clearTargetWindow: vi.fn(),
    setQuietMode: vi.fn((active: boolean) => sm.setQuietModeActive(active)),
    confirmMemoryProposal: vi.fn(),
    cancelMemoryProposal: vi.fn(),
    setPrivateSession: vi.fn(),
    startCleanSession: vi.fn(),
    clearCaptions: vi.fn(),
    clearActionHistory: vi.fn(),
    triggerEmergencyStop: vi.fn(),
    end: vi.fn(async () => {}),
    dispose: vi.fn(),
  } as unknown as LiveSession;
  return { sm, mockSession };
}

function renderApp(session: LiveSession) {
  mountedContainer = document.createElement('div');
  document.body.appendChild(mountedContainer);
  mountedRoot = createRoot(mountedContainer);
  return act(async () => {
    mountedRoot!.render(createElement(App, { session }));
  });
}

describe('Phase 5 UI Components, Proactive Suppression, Quiet Mode & Memory Isolation', () => {
  it('shows proactive study suggestion during idle and suppresses during screen sharing, quiet mode, or approvals', async () => {
    const { sm, mockSession } = createIdleMockSession();
    (window as unknown as { __nainaProactiveIdleMs?: number }).__nainaProactiveIdleMs = 25;

    sm.setMemoryState({
      desktopMemoryAvailable: true,
      storageAvailable: true,
      storageError: null,
      schemaVersion: 1,
      protectionMode: 'dpapi_safestorage',
      protectionDescription: 'DPAPI protected',
      rememberEnabled: true,
      shareWithGemini: false,
      proactiveEnabled: true,
      privateSession: false,
      epoch: 1,
      proactiveStudyCandidate: {
        id: 'proactive-study-1',
        memoryId: 'mem-1',
        category: 'study',
        text: 'Aaj 10-minute revision karein?',
        detail: 'Based on your approved study preference (course).',
      },
    });

    await renderApp(mockSession);

    await act(async () => {
      await new Promise((r) => setTimeout(r, 45));
    });

    const card = document.querySelector('[data-testid="proactive-suggestion-card"]');
    expect(card?.textContent).toContain('Aaj 10-minute revision karein?');

    // Suppressed immediately when screen sharing becomes active
    await act(async () => {
      sm.setScreenState('active', { label: 'Screen 1' });
      await new Promise((r) => setTimeout(r, 15));
    });
    expect(document.querySelector('[data-testid="proactive-suggestion-card"]')).toBeNull();

    // Suppressed while Quiet mode is active
    await act(async () => {
      sm.setScreenState('stopped', {});
      sm.setQuietModeActive(true);
      await new Promise((r) => setTimeout(r, 40));
    });
    expect(document.querySelector('[data-testid="quiet-mode-banner"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="proactive-suggestion-card"]')).toBeNull();

    // Clicking Resume calls LiveSession.setQuietMode(false)
    await act(async () => {
      const btn = document.querySelector('[data-testid="quiet-mode-resume-btn"]') as HTMLButtonElement;
      btn.click();
    });
    expect((mockSession as any).setQuietMode).toHaveBeenCalledWith(false);
    expect(document.querySelector('[data-testid="quiet-mode-banner"]')).toBeNull();

    delete (window as unknown as { __nainaProactiveIdleMs?: number }).__nainaProactiveIdleMs;
  });

  it('shows browser-isolated notice in browser mode without exposing desktop memory controls', async () => {
    const { mockSession } = createIdleMockSession();
    await renderApp(mockSession);

    await act(async () => {
      const btn = Array.from(document.querySelectorAll('nav button')).find(btn => btn.textContent?.trim() === 'Settings') as HTMLButtonElement;
      btn.click();
    });
    await act(async () => {
      const tab = document.querySelector('[data-testid="settings-tab-privacy"]') as HTMLButtonElement;
      tab.click();
    });
    expect(document.querySelector('[data-testid="memory-browser-isolated-notice"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="memory-remember-toggle"]')).toBeNull();
  });
});
