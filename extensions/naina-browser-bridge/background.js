// Optional user-installed extension for Naina AI tab & visible page assistance.
// Connects ONLY to documented native messaging host `com.naina.browser_bridge`.
// Never accesses cookies, localStorage tokens, or saved passwords.

const NATIVE_HOST_NAME = 'com.naina.browser_bridge';
let nativePort = null;
let reconnectTimer = null;
let heartbeatTimer = null;
let tabSyncTimer = null;

function detectBrowserHint() {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  if (/Edg\//i.test(ua)) return 'edge';
  if (/Brave/i.test(ua)) return 'brave';
  return 'chrome';
}

async function gatherCurrentTabs() {
  try {
    const tabs = await chrome.tabs.query({ currentWindow: true });
    return tabs.map((t) => ({
      id: t.id,
      index: t.index,
      title: t.title || '',
      url: t.url || '',
      active: Boolean(t.active),
    }));
  } catch {
    return [];
  }
}

async function postHandshakeOrState(type = 'heartbeat') {
  const port = ensureNativePort();
  if (!port) return false;
  const tabs = await gatherCurrentTabs();
  try {
    port.postMessage({
      type,
      extensionId: chrome.runtime.id,
      browser: detectBrowserHint(),
      version: chrome.runtime.getManifest?.().version || '0.1.21',
      tabs,
      timestamp: Date.now(),
    });
    return true;
  } catch {
    nativePort = null;
    scheduleReconnect();
    return false;
  }
}

function scheduleReconnect(delayMs = 3000) {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void postHandshakeOrState('handshake');
  }, delayMs);
}

function scheduleTabSync() {
  if (tabSyncTimer) clearTimeout(tabSyncTimer);
  tabSyncTimer = setTimeout(() => {
    tabSyncTimer = null;
    void postHandshakeOrState('tabs_update');
  }, 150);
}

function ensureNativePort() {
  if (nativePort) return nativePort;
  try {
    nativePort = chrome.runtime.connectNative(NATIVE_HOST_NAME);
    nativePort.onMessage.addListener(handleHostCommand);
    nativePort.onDisconnect.addListener(() => {
      nativePort = null;
      scheduleReconnect(3000);
    });
    if (!heartbeatTimer) {
      heartbeatTimer = setInterval(() => {
        if (nativePort) {
          void postHandshakeOrState('heartbeat');
        }
      }, 10000);
    }
  } catch {
    nativePort = null;
  }
  return nativePort;
}

async function sendTabContentMessage(tabId, message) {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch {
    return { ok: false, error: 'Page content script unavailable on this tab (e.g. chrome:// or restricted URL).' };
  }
}

async function handleHostCommand(msg) {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'handshake_ack' || msg.type === 'pong') return;

  const { commandId, action, args } = msg;
  if (!action) return;

  const sendReply = (payload) => {
    try {
      ensureNativePort()?.postMessage({ commandId, ...payload });
    } catch {
      // Ignore disconnected port
    }
  };

  try {
    if (action === 'ping') {
      sendReply({ ok: true, pong: true, extensionId: chrome.runtime.id, browser: detectBrowserHint() });
      return;
    }

    if (action === 'list_tabs') {
      const tabs = await gatherCurrentTabs();
      sendReply({ ok: true, tabs });
      return;
    }

    if (action === 'select_tab') {
      const tabs = await chrome.tabs.query({ currentWindow: true });
      let target = null;
      if (typeof args?.tabId === 'number') {
        target = tabs.find((t) => t.id === args.tabId) || null;
      } else if (typeof args?.tabIndex === 'number') {
        const idx = args.tabIndex >= 1 ? args.tabIndex - 1 : args.tabIndex;
        target = tabs[idx] || null;
      } else if (typeof args?.titleQuery === 'string' && args.titleQuery.trim()) {
        const q = args.titleQuery.trim().toLowerCase();
        target = tabs.find((t) => String(t.title || '').toLowerCase().includes(q)) || null;
      }
      if (!target?.id) {
        sendReply({ ok: false, error: 'Matching tab not found.' });
        return;
      }
      await chrome.tabs.update(target.id, { active: true });
      const refreshed = await gatherCurrentTabs();
      sendReply({ ok: true, verified: true, activeTab: { id: target.id, title: target.title, url: target.url }, tabs: refreshed });
      return;
    }

    if (action === 'switch_tab') {
      const tabs = await chrome.tabs.query({ currentWindow: true });
      const activeIdx = tabs.findIndex((t) => t.active);
      if (tabs.length === 0 || activeIdx < 0) {
        sendReply({ ok: false, error: 'No active tabs in window.' });
        return;
      }
      const delta = args?.direction === 'prev' ? -1 : 1;
      const nextIdx = (activeIdx + delta + tabs.length) % tabs.length;
      const target = tabs[nextIdx];
      await chrome.tabs.update(target.id, { active: true });
      const refreshed = await gatherCurrentTabs();
      sendReply({ ok: true, verified: true, activeTab: { id: target.id, title: target.title, url: target.url }, tabs: refreshed });
      return;
    }

    if (action === 'read_active_page' || action === 'youtube_control' || action === 'fill_form_fields') {
      const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!active?.id) {
        sendReply({ ok: false, error: 'No active tab' });
        return;
      }
      const res = await sendTabContentMessage(active.id, { action, args });
      sendReply(res || { ok: false, error: 'No content response' });
      return;
    }

    if (action === 'disconnect_bridge') {
      try {
        nativePort?.disconnect();
      } catch {
        // ignore
      }
      nativePort = null;
      sendReply({ ok: true, disconnected: true });
      return;
    }

    sendReply({ ok: false, error: `Unsupported extension action: ${action}` });
  } catch (err) {
    sendReply({ ok: false, error: String(err) });
  }
}

chrome.runtime.onInstalled.addListener(() => {
  void postHandshakeOrState('handshake');
});

chrome.runtime.onStartup.addListener(() => {
  void postHandshakeOrState('handshake');
});

chrome.tabs.onActivated.addListener(() => {
  if (nativePort) scheduleTabSync();
});

chrome.tabs.onUpdated.addListener((_tabId, changeInfo) => {
  if (nativePort && (changeInfo.status === 'complete' || typeof changeInfo.title === 'string')) {
    scheduleTabSync();
  }
});
