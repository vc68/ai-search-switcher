/* 搜索结果页悬浮按钮：一键在 AI 模式 / 网页结果、Google / Bing 之间切换 */
(function () {
  'use strict';

  if (window.__aisWidgetMounted) return;
  window.__aisWidgetMounted = true;

  const AIS = globalThis.AIS;
  if (!AIS) return;

  const SPARK =
    '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M12 2.6c.4 3.1 1.6 5.3 3.4 6.6 1.3.9 3 1.4 4.9 1.6-2.9.5-4.9 1.4-6.2 2.8-1.3 1.4-1.9 3.3-2.1 5.8-.4-3.1-1.6-5.3-3.4-6.6-1.3-.9-3-1.4-4.9-1.6 2.9-.5 4.9-1.4 6.2-2.8 1.3-1.4 1.9-3.3 2.1-5.8z"/></svg>';
  const GEAR =
    '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M12 8.4a3.6 3.6 0 100 7.2 3.6 3.6 0 000-7.2zm0 5.9a2.3 2.3 0 110-4.6 2.3 2.3 0 010 4.6z"/><path fill="currentColor" d="M19.4 13.6l1.5 1.2-1.6 2.8-1.8-.7c-.5.4-1 .8-1.6 1l-.3 1.9h-3.2l-.3-1.9c-.6-.2-1.1-.6-1.6-1l-1.8.7-1.6-2.8 1.5-1.2a6.4 6.4 0 010-1.9L4.9 10.5l1.6-2.8 1.8.7c.5-.4 1-.8 1.6-1l.3-1.9h3.2l.3 1.9c.6.2 1.1.6 1.6 1l1.8-.7 1.6 2.8-1.5 1.2c.1.6.1 1.3 0 1.9z" opacity=".85"/></svg>';

  const COLLAPSE_KEY = 'ais-widget-collapsed';

  const CSS = `
    :host { all: initial; }
    .wrap {
      position: fixed; right: 20px; bottom: 108px; z-index: 2147483600;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
      font-size: 13px; line-height: 1; color: #1f2328;
      -webkit-font-smoothing: antialiased;
    }
    .pill {
      display: flex; align-items: center; gap: 2px; padding: 4px;
      background: #fff; border: 1px solid rgba(0,0,0,.09); border-radius: 999px;
      box-shadow: 0 6px 22px rgba(15,23,42,.14), 0 1px 2px rgba(15,23,42,.06);
    }
    .btn {
      display: inline-flex; align-items: center; gap: 5px;
      height: 30px; padding: 0 12px; border: 0; border-radius: 999px;
      background: transparent; color: #1f2328; font: inherit; font-weight: 500;
      cursor: pointer; white-space: nowrap; transition: background .14s ease, color .14s ease;
    }
    .btn:hover { background: #f1f3f4; }
    .btn:focus-visible, .icon:focus-visible, .fab:focus-visible {
      outline: 2px solid #5b6cff; outline-offset: 2px;
    }
    .btn.primary {
      background: linear-gradient(135deg, #5b6cff, #22b8cf); color: #fff;
      box-shadow: 0 1px 3px rgba(59,91,255,.35);
    }
    .btn.primary:hover { filter: brightness(1.06); }
    .btn.primary svg { opacity: .95; }
    .icon {
      display: inline-flex; align-items: center; justify-content: center;
      width: 28px; height: 28px; border: 0; border-radius: 999px;
      background: transparent; color: #5f6368; cursor: pointer; font: inherit;
      transition: background .14s ease, color .14s ease;
    }
    .icon:hover { background: #f1f3f4; color: #1f2328; }
    .fold { font-size: 16px; line-height: 1; padding-bottom: 2px; }
    .fab {
      display: none; align-items: center; justify-content: center;
      width: 38px; height: 38px; border: 0; border-radius: 999px;
      background: linear-gradient(135deg, #5b6cff, #22b8cf); color: #fff;
      box-shadow: 0 6px 20px rgba(59,91,255,.36); cursor: pointer;
    }
    .fab:hover { filter: brightness(1.07); }
    @media (prefers-color-scheme: dark) {
      .wrap { color: #e8eaed; }
      .pill { background: #202124; border-color: rgba(255,255,255,.12); box-shadow: 0 6px 22px rgba(0,0,0,.5); }
      .btn { color: #e8eaed; }
      .btn:hover, .icon:hover { background: #2d2f31; }
      .icon { color: #9aa0a6; }
      .icon:hover { color: #e8eaed; }
    }
  `;

  let settings = AIS.normalizeSettings(null);
  let info = AIS.parseSearchURL(location.href);
  let collapsed = false;
  let hostEl = null;
  let shadow = null;
  const refs = {};

  function attachStyles(root) {
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(CSS);
      root.adoptedStyleSheets = [sheet];
      return;
    } catch (e) {
      /* 老浏览器兜底 */
    }
    const st = document.createElement('style');
    st.textContent = CSS;
    root.appendChild(st);
  }

  function mount() {
    hostEl = document.createElement('div');
    hostEl.id = 'ais-widget-root';
    hostEl.style.setProperty('all', 'initial', 'important');
    shadow = hostEl.attachShadow({ mode: 'open' });
    attachStyles(shadow);

    const wrap = document.createElement('div');
    wrap.className = 'wrap';
    wrap.innerHTML =
      '<div class="pill" role="group" aria-label="AI 搜索模式快捷操作">' +
      '<button class="btn primary" data-ref="modeBtn" type="button">' + SPARK + '<span data-ref="modeText">AI 模式</span></button>' +
      '<button class="btn" data-ref="engineBtn" type="button">换 Bing</button>' +
      '<button class="icon" data-ref="optBtn" type="button" aria-label="打开设置" title="打开设置">' + GEAR + '</button>' +
      '<button class="icon fold" data-ref="foldBtn" type="button" aria-label="收起 AI 搜索按钮" title="收起">×</button>' +
      '</div>' +
      '<button class="fab" data-ref="fab" type="button" aria-label="展开 AI 搜索按钮" title="展开 AI 搜索按钮">' + SPARK + '</button>';
    shadow.appendChild(wrap);

    refs.modeBtn = shadow.querySelector('[data-ref="modeBtn"]');
    refs.modeText = shadow.querySelector('[data-ref="modeText"]');
    refs.engineBtn = shadow.querySelector('[data-ref="engineBtn"]');
    refs.optBtn = shadow.querySelector('[data-ref="optBtn"]');
    refs.foldBtn = shadow.querySelector('[data-ref="foldBtn"]');
    refs.fab = shadow.querySelector('[data-ref="fab"]');
    refs.pill = shadow.querySelector('.pill');

    refs.modeBtn.addEventListener('click', () => {
      if (!info) return;
      go(info.engine, info.isAI ? 'web' : 'ai');
    });
    refs.engineBtn.addEventListener('click', () => {
      if (!info) return;
      go(info.engine === 'google' ? 'bing' : 'google', info.isAI ? 'ai' : 'web');
    });
    refs.optBtn.addEventListener('click', () => {
      send({ type: 'open-options' });
    });
    refs.foldBtn.addEventListener('click', () => {
      collapsed = true;
      saveCollapsed();
      render();
    });
    refs.fab.addEventListener('click', () => {
      collapsed = false;
      saveCollapsed();
      render();
    });

    (document.documentElement || document.body).appendChild(hostEl);
  }

  function saveCollapsed() {
    try {
      chrome.storage.local.set({ [COLLAPSE_KEY]: collapsed }).catch(() => {});
    } catch (e) {
      /* 忽略 */
    }
  }

  function send(payload, cb) {
    try {
      chrome.runtime.sendMessage(payload, (res) => {
        void chrome.runtime.lastError;
        if (cb) cb(res);
      });
    } catch (e) {
      /* 扩展被更新/卸载时会抛，忽略 */
    }
  }

  function go(engine, mode) {
    if (!info || !info.q) return;
    send({ type: 'search', q: info.q, engine, mode, sourceHost: info.host });
  }

  function render() {
    const visible =
      settings.enabled &&
      settings.showWidget &&
      !AIS.isPaused(settings) &&
      info &&
      info.kind === 'serp' &&
      !!info.q;

    // 非搜索页（Gmail / Drive / 地图…）一个节点都不插，避免干扰页面
    if (!visible) {
      if (hostEl) hostEl.style.setProperty('display', 'none', 'important');
      return;
    }

    if (!hostEl || !hostEl.isConnected) mount();
    hostEl.style.setProperty('display', 'block', 'important');
    refs.modeText.textContent = info.isAI ? '网页结果' : 'AI 模式';
    refs.modeBtn.title = info.isAI ? '切回普通网页搜索结果' : '改用 AI 模式回答';
    refs.modeBtn.setAttribute('aria-label', refs.modeBtn.title);
    refs.engineBtn.textContent = info.engine === 'google' ? '换 Bing' : '换 Google';
    refs.engineBtn.title = '换个搜索引擎继续搜同一句话';
    refs.engineBtn.setAttribute('aria-label', refs.engineBtn.title);

    refs.pill.style.display = collapsed ? 'none' : 'flex';
    refs.fab.style.display = collapsed ? 'flex' : 'none';
  }

  function refreshInfo() {
    info = AIS.parseSearchURL(location.href);
    render();
  }

  AIS.loadSettings()
    .then((s) => {
      settings = s;
      render();
    })
    .catch(() => render());

  try {
    chrome.storage.local.get(COLLAPSE_KEY).then((got) => {
      if (got && got[COLLAPSE_KEY]) {
        collapsed = true;
        render();
      }
    }).catch(() => {});
  } catch (e) {
    /* 忽略 */
  }

  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes[COLLAPSE_KEY]) {
        collapsed = !!changes[COLLAPSE_KEY].newValue;
        render();
        return;
      }
      if (!changes.settings) return;
      settings = AIS.normalizeSettings(changes.settings.newValue);
      render();
    });
  } catch (e) {
    /* 忽略 */
  }

  /* 搜索结果页大量使用前端路由。以前是 800ms 无条件轮询 location.href。
   *
   * 注意：不能靠包装 history.pushState 来感知站内跳转 —— 内容脚本跑在隔离世界
   * （isolated world）里，改写的是本世界的 wrapper，页面的调用走的是页面自己的
   * wrapper，拦不到。所以这里用「popstate/hashchange + 前台低频轮询」兜底。 */
  let lastHref = location.href;

  function checkHref() {
    if (location.href === lastHref) return;
    lastHref = location.href;
    refreshInfo();
  }

  window.addEventListener('popstate', () => setTimeout(refreshInfo, 60));
  window.addEventListener('hashchange', () => setTimeout(refreshInfo, 60));

  // 低频兜底：只在前台标签页里跑，后台页面不空转
  setInterval(() => {
    if (document.hidden) return;
    checkHref();
  }, 1500);
})();
