(() => {
  const listsEl = document.getElementById('lists');
  const shareBtn = document.getElementById('share-btn');
  const cancelBtn = document.getElementById('cancel-btn');

  let pickerToken = '';
  let selectedId = '';
  const cardElements = [];

  function setSelected(id) {
    selectedId = id;
    for (const entry of cardElements) {
      entry.button.setAttribute('aria-pressed', entry.id === id ? 'true' : 'false');
    }
    shareBtn.disabled = !selectedId;
  }

  function renderSection(title, items) {
    if (!items.length) return;
    const heading = document.createElement('div');
    heading.className = 'section-label';
    heading.textContent = title;
    listsEl.appendChild(heading);

    const grid = document.createElement('div');
    grid.className = 'grid';
    for (const src of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'source-card';
      btn.setAttribute('aria-pressed', 'false');
      btn.dataset.sourceId = src.id;
      btn.dataset.testid = `picker-source-${src.kind}`;

      const img = document.createElement('img');
      img.alt = src.name;
      img.src = src.thumbnailDataUrl;

      const label = document.createElement('span');
      label.className = 'source-name';
      label.textContent = src.name;
      label.title = src.name;

      btn.appendChild(img);
      btn.appendChild(label);
      btn.addEventListener('click', () => setSelected(src.id));
      btn.addEventListener('dblclick', () => {
        if (pickerToken && src.id) {
          void window.nainaPicker.selectSource(pickerToken, src.id);
        }
      });

      cardElements.push({ id: src.id, button: btn });
      grid.appendChild(btn);
    }
    listsEl.appendChild(grid);
  }

  async function init() {
    try {
      const data = await window.nainaPicker.getSources();
      pickerToken = data.pickerToken || '';
      const sources = Array.isArray(data.sources) ? data.sources : [];
      const screens = sources.filter((s) => s.kind === 'screen');
      const windows = sources.filter((s) => s.kind === 'window');
      renderSection('Entire Screens', screens);
      renderSection('Application Windows', windows);
      if (!sources.length) {
        const empty = document.createElement('p');
        empty.textContent = 'No eligible screens or windows found.';
        listsEl.appendChild(empty);
      }
    } catch {
      const err = document.createElement('p');
      err.textContent = 'Could not enumerate displays or windows.';
      listsEl.appendChild(err);
    }
  }

  cancelBtn.addEventListener('click', () => {
    void window.nainaPicker.cancel(pickerToken);
  });
  shareBtn.addEventListener('click', () => {
    if (pickerToken && selectedId) {
      void window.nainaPicker.selectSource(pickerToken, selectedId);
    }
  });
  window.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      void window.nainaPicker.cancel(pickerToken);
    }
  });

  void init();
})();
