(() => {
  const titleEl = document.getElementById('title');
  const messageEl = document.getElementById('message');
  const hintEl = document.getElementById('hint');
  const retryBtn = document.getElementById('retry-btn');
  const quitBtn = document.getElementById('quit-btn');

  function renderStatus(snap) {
    if (!snap || typeof snap !== 'object') return;
    if (snap.hasConflict) {
      titleEl.textContent = `Port ${snap.relayPort || 8787} is already in use`;
      messageEl.textContent =
        snap.conflictMessage ||
        'Another Naina preview or local service is using the configured port. Stop that process so Naina Desktop stays single-instance with one Python worker and hotkey.';
      hintEl.textContent = 'Close the conflicting preview terminal cleanly, then click Retry startup.';
    } else if (snap.buildMissing) {
      titleEl.textContent = 'Desktop web assets missing';
      messageEl.textContent =
        snap.errorMessage || 'Run "npm.cmd run desktop:build" before launching Naina Desktop.';
      hintEl.textContent = 'Command: npm.cmd run desktop:build';
    } else {
      titleEl.textContent = 'Desktop backend startup error';
      messageEl.textContent = snap.errorMessage || 'Unknown desktop startup failure.';
      hintEl.textContent = `Relay state: ${snap.relayState || 'error'}`;
    }
  }

  async function init() {
    if (!window.nainaDesktop) return;
    const snap = await window.nainaDesktop.getStatus();
    renderStatus(snap);
    window.nainaDesktop.onStatusChanged(renderStatus);
  }

  retryBtn.addEventListener('click', () => {
    void window.nainaDesktop?.retryStartup();
  });

  quitBtn.addEventListener('click', () => {
    window.close();
  });

  void init();
})();
