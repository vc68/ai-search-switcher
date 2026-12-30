(function () {
  'use strict';

  const AIS = globalThis.AIS;
  let settings = AIS.normalizeSettings(null);

  const el = {
    enabled: document.getElementById('enabled'),
    status: document.getElementById('status'),
    engineSeg: document.getElementById('engineSeg'),
    modeSeg: document.getElementById('modeSeg'),
    form: document.getElementById('searchForm'),
    q: document.getElementById('q'),
    preview: document.getElementById('preview'),
    pauseBtn: document.getElementById('pauseBtn'),
    optionsBtn: document.getElementById('optionsBtn')
  };

  function pad(n) {
    return String(n).padStart(2, '0');
  }

  function fmtTime(ts) {
    const d = new Date(ts);
    return pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function render() {
    el.enabled.checked = !!settings.enabled;

    el.engineSeg.querySelectorAll('button').forEach((b) => {
      b.classList.toggle('on', b.dataset.engine === settings.engine);
    });
    el.modeSeg.querySelectorAll('button').forEach((b) => {
      b.classList.toggle('on', b.dataset.mode === settings.mode);
    });

    const paused = AIS.isPaused(settings);
    if (!settings.enabled) {
      el.status.textContent = '已关闭 · 不做任何改写';
    } else if (paused) {
      el.status.textContent = '已暂停至 ' + fmtTime(settings.pausedUntil);
    } else {
      el.status.textContent =
        '地址栏搜索 → ' + AIS.ENGINE_LABEL[settings.engine] + ' · ' + AIS.MODE_LABEL[settings.mode];
    }

    el.pauseBtn.textContent = paused ? '恢复接管' : '暂停 1 小时';

    const key = AIS.templateKey(settings.engine, settings.mode);
    const tpl = (settings.templates && settings.templates[key]) || '';
    el.preview.textContent = '实际跳转：' + tpl.split('{q}').join('关键词');
  }

  async function update(patch) {
    try {
      settings = await AIS.saveSettings(patch);
    } catch (e) {
      settings = AIS.normalizeSettings(Object.assign({}, settings, patch));
    }
    render();
  }

  el.enabled.addEventListener('change', () => update({ enabled: el.enabled.checked }));

  el.engineSeg.addEventListener('click', (ev) => {
    const btn = ev.target.closest('button[data-engine]');
    if (!btn) return;
    update({ engine: btn.dataset.engine });
  });

  el.modeSeg.addEventListener('click', (ev) => {
    const btn = ev.target.closest('button[data-mode]');
    if (!btn) return;
    update({ mode: btn.dataset.mode });
  });

  el.form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const q = el.q.value.trim();
    if (!q) {
      el.q.focus();
      return;
    }
    chrome.runtime.sendMessage({ type: 'search', q, newTab: false }, () => {
      void chrome.runtime.lastError;
      window.close();
    });
  });

  el.pauseBtn.addEventListener('click', () => {
    if (AIS.isPaused(settings)) update({ pausedUntil: 0 });
    else update({ pausedUntil: Date.now() + 60 * 60 * 1000 });
  });

  el.optionsBtn.addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
    window.close();
  });

  /* 预填当前标签页的搜索词，省得重新打一遍 */
  function prefillFromTab() {
    try {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        void chrome.runtime.lastError;
        const tab = tabs && tabs[0];
        if (!tab || !tab.url) return;
        const info = AIS.parseSearchURL(tab.url);
        if (info && info.q) el.q.value = info.q;
      });
    } catch (e) {
      /* 忽略 */
    }
  }

  AIS.loadSettings().then((s) => {
    settings = s;
    render();
    el.q.focus();
  });

  prefillFromTab();

  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.settings) return;
      settings = AIS.normalizeSettings(changes.settings.newValue);
      render();
    });
  } catch (e) {
    /* 忽略 */
  }
})();
