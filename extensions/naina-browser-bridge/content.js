// Optional MV3 content script for Naina AI Browser Bridge.
// Reads ONLY visible non-sensitive DOM elements on user-authorized tabs. Never reads cookies, storage, or password values.

(() => {
  const SENSITIVE_RE = /password|passwd|pwd|otp|cvv|card|pin|token|secret/i;

  function extractVisibleSnapshot() {
    const headings = Array.from(document.querySelectorAll('h1,h2,h3'))
      .map((el) => (el.innerText || '').trim())
      .filter(Boolean)
      .slice(0, 24);

    const paragraphs = Array.from(document.querySelectorAll('article p, main p, p, li'))
      .map((el) => (el.innerText || '').trim())
      .filter((t) => t.length >= 20)
      .slice(0, 30);

    const tables = Array.from(document.querySelectorAll('table'))
      .slice(0, 5)
      .map((tbl) =>
        Array.from(tbl.querySelectorAll('tr'))
          .slice(0, 20)
          .map((tr) =>
            Array.from(tr.querySelectorAll('th,td'))
              .slice(0, 10)
              .map((td) => (td.innerText || '').trim().slice(0, 120))
          )
      );

    const links = Array.from(document.querySelectorAll('a[href]'))
      .map((a) => ({ text: (a.innerText || '').trim().slice(0, 120), href: a.href }))
      .filter((l) => /^https?:\/\//i.test(l.href))
      .slice(0, 30);

    const forms = Array.from(document.querySelectorAll('form'))
      .slice(0, 5)
      .map((form, index) => ({
        index,
        fields: Array.from(form.querySelectorAll('input,textarea,select'))
          .slice(0, 25)
          .map((el) => {
            const type = (el.getAttribute('type') || el.tagName || 'text').toLowerCase();
            const name = el.getAttribute('name') || el.getAttribute('id') || '';
            const labelEl = el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null;
            const label = (labelEl?.textContent || el.getAttribute('aria-label') || el.getAttribute('placeholder') || '').trim();
            const sensitive = type === 'password' || type === 'hidden' || SENSITIVE_RE.test(`${name} ${label}`);
            return {
              name,
              label,
              type: sensitive ? 'password' : type,
              required: Boolean(el.required),
              sensitive,
              empty: sensitive ? true : !(el.value || '').trim(),
              valuePreview: sensitive ? '' : String(el.value || '').slice(0, 80),
            };
          }),
      }));

    let youtube = null;
    if (location.hostname.includes('youtube.com')) {
      const video = document.querySelector('video');
      const titleEl = document.querySelector('h1.ytd-watch-metadata, #title h1');
      const ccBtn = document.querySelector('.ytp-subtitles-button');
      youtube = {
        isVideoPage: location.pathname.startsWith('/watch'),
        title: (titleEl?.textContent || document.title || '').trim(),
        paused: video ? video.paused : true,
        currentTime: video ? video.currentTime : 0,
        duration: video ? video.duration || 0 : 0,
        playbackRate: video ? video.playbackRate : 1,
        muted: video ? video.muted : false,
        volume: video ? video.volume : 1,
        captionsAvailable: Boolean(ccBtn),
        captionsEnabled: ccBtn?.getAttribute('aria-pressed') === 'true',
      };
    }

    return {
      url: location.href,
      title: document.title,
      headings,
      paragraphs,
      tables,
      links,
      forms,
      youtube,
      capturedAt: Date.now() / 1000,
    };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.action === 'read_active_page') {
      sendResponse({ ok: true, snapshot: extractVisibleSnapshot() });
      return true;
    }
    if (msg.action === 'youtube_control') {
      const video = document.querySelector('video');
      if (!video) {
        sendResponse({ ok: false, error: 'No active YouTube video element found.' });
        return true;
      }
      const cmd = msg.args?.command;
      if (cmd === 'play') void video.play();
      else if (cmd === 'pause') video.pause();
      else if (cmd === 'seek_forward') video.currentTime = Math.min(video.duration || 1e9, video.currentTime + (Number(msg.args?.seconds) || 10));
      else if (cmd === 'seek_backward') video.currentTime = Math.max(0, video.currentTime - (Number(msg.args?.seconds) || 10));
      else if (cmd === 'set_speed') video.playbackRate = Math.max(0.25, Math.min(2.0, Number(msg.args?.rate) || 1.0));
      else if (cmd === 'mute') video.muted = true;
      else if (cmd === 'unmute') video.muted = false;
      else if (cmd === 'set_volume') video.volume = Math.max(0, Math.min(1, Number(msg.args?.volume) / 100));
      else if (cmd === 'captions_toggle') {
        const ccBtn = document.querySelector('.ytp-subtitles-button');
        ccBtn?.click();
      }
      sendResponse({ ok: true, verified: true, snapshot: extractVisibleSnapshot() });
      return true;
    }
    if (msg.action === 'fill_form_fields') {
      const values = msg.args?.values || {};
      let filled = 0;
      for (const [fieldKey, val] of Object.entries(values)) {
        const el = document.querySelector(`[name="${CSS.escape(fieldKey)}"], #${CSS.escape(fieldKey)}`);
        if (!el || el.type === 'password' || SENSITIVE_RE.test(fieldKey)) continue;
        el.value = String(val);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        filled += 1;
      }
      sendResponse({ ok: filled > 0, filledCount: filled, submitted: false });
      return true;
    }
  });
})();
