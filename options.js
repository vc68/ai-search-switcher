(function () {
  'use strict';

  const AIS = globalThis.AIS;
  const D = AIS.DEFAULT_SETTINGS;
  let settings = AIS.normalizeSettings(null);
  let toastTimer = 0;

  const BOOLS = ['enabled', 'unifyEngine', 'applyMode', 'keepHost', 'showWidget', 'keepParams'];
  const SELECTS = ['engine', 'mode'];
  const TPL_IDS = {
    googleAI: 'tpl-googleAI',
    googleWeb: 'tpl-googleWeb',
    bingAI: 'tpl-bingAI',
    bingWeb: 'tpl-bingWeb'
  };

  const savedTip = document.getElementById('saved');

  function toast(msg) {
    savedTip.textContent = msg || '已保存';
    savedTip.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => savedTip.classList.remove('show'), 1400);
  }

  function fill() {
    BOOLS.forEach((k) => {
      const el = document.getElementById(k);
      if (el) el.checked = !!settings[k];
    });
    SELECTS.forEach((k) => {
      const el = document.getElementById(k);
      if (el) el.value = settings[k];
    });
    Object.keys(TPL_IDS).forEach((k) => {
      const el = document.getElementById(TPL_IDS[k]);
      if (el) el.value = settings.templates[k];
    });
  }

  async function save(patch, tip) {
    try {
      settings = await AIS.saveSettings(patch);
    } catch (e) {
      /* 存储失败时保留内存态，UI 不至于错乱 */
      settings = AIS.normalizeSettings(Object.assign({}, settings, patch));
    }
    fill();
    toast(tip);
  }

  BOOLS.forEach((k) => {
    const el = document.getElementById(k);
    if (!el) return;
    el.addEventListener('change', () => {
      const patch = {};
      patch[k] = el.checked;
      save(patch);
    });
  });

  SELECTS.forEach((k) => {
    const el = document.getElementById(k);
    if (!el) return;
    el.addEventListener('change', () => {
      const patch = {};
      patch[k] = el.value;
      save(patch);
    });
  });

  Object.keys(TPL_IDS).forEach((k) => {
    const el = document.getElementById(TPL_IDS[k]);
    if (!el) return;
    el.addEventListener('change', () => {
      const v = el.value.trim();
      if (v.indexOf('{q}') < 0 || !/^https?:\/\//i.test(v)) {
        el.value = settings.templates[k];
        toast('模板必须是以 http(s):// 开头、且包含 {q} 的地址');
        return;
      }
      const patch = { templates: {} };
      patch.templates[k] = v;
      save(patch, '模板已保存');
    });
  });

  document.getElementById('resetTpl').addEventListener('click', () => {
    save({ templates: Object.assign({}, D.templates) }, '模板已恢复默认');
  });

  document.getElementById('resetAll').addEventListener('click', () => {
    if (!window.confirm('恢复全部默认设置？当前的自定义模板也会被清掉。')) return;
    save(
      {
        enabled: D.enabled,
        engine: D.engine,
        mode: D.mode,
        unifyEngine: D.unifyEngine,
        applyMode: D.applyMode,
        keepHost: D.keepHost,
        showWidget: D.showWidget,
        keepParams: D.keepParams,
        pausedUntil: 0,
        templates: Object.assign({}, D.templates)
      },
      '已恢复默认设置'
    );
  });

  document.querySelectorAll('[data-copy]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const text = btn.getAttribute('data-copy');
      const old = btn.textContent;
      try {
        await navigator.clipboard.writeText(text);
        btn.textContent = '已复制';
      } catch (e) {
        btn.textContent = '复制失败';
      }
      setTimeout(() => {
        btn.textContent = old;
      }, 1200);
    });
  });

  try {
    document.getElementById('ver').textContent = 'v' + chrome.runtime.getManifest().version;
  } catch (e) {
    /* 忽略 */
  }

  AIS.loadSettings().then((s) => {
    settings = s;
    fill();
  });

  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.settings) return;
      settings = AIS.normalizeSettings(changes.settings.newValue);
      fill();
    });
  } catch (e) {
    /* 忽略 */
  }
})();
