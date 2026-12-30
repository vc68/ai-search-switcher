/* 全局命名空间 AIS：默认设置 + 读写存储
 * 被 background.js / popup / options / content script 共用（普通脚本，非 ESM）
 */
(function () {
  'use strict';

  const AIS = (globalThis.AIS = globalThis.AIS || {});
  const STORAGE_KEY = 'settings';

  const DEFAULT_SETTINGS = {
    version: 1,
    enabled: true, // 总开关
    engine: 'google', // 'google' | 'bing' —— 首选引擎
    mode: 'ai', // 'ai' | 'web' —— 首选搜索模式
    unifyEngine: true, // 把另一个引擎的搜索也转到首选引擎
    applyMode: true, // 改写搜索模式（AI / 网页）
    keepHost: true, // 同引擎时保留原域名（如 google.com.hk / cn.bing.com）
    showWidget: true, // 搜索结果页显示悬浮按钮
    keepParams: true, // 保留原搜索地址里的 hl / gl / num 等参数
    pausedUntil: 0, // 临时暂停的截止时间戳
    templates: {
      // {q} 会被替换成 URL 编码后的查询词
      googleAI: 'https://www.google.com/search?q={q}&udm=50',
      googleWeb: 'https://www.google.com/search?q={q}',
      bingAI: 'https://www.bing.com/copilotsearch?q={q}',
      bingWeb: 'https://www.bing.com/search?q={q}'
    }
  };

  const ENGINE_LABEL = { google: 'Google', bing: 'Bing' };
  const MODE_LABEL = { ai: 'AI 模式', web: '网页搜索' };

  // 明确表示「假」的字面量。以前只认 'false'，导致 '0' / '' / 'no' 被当成 true
  const FALSY_STRINGS = ['false', '0', 'no', 'off', 'null', 'undefined'];

  function bool(v, dflt) {
    if (v === undefined || v === null) return dflt;
    if (typeof v === 'string') {
      const s = v.trim().toLowerCase();
      if (!s) return false;
      if (FALSY_STRINGS.indexOf(s) >= 0) return false;
      return true;
    }
    return Boolean(v);
  }

  /** 把任意输入（可能是旧版本 / 残缺 / 脏数据）规范化成完整设置对象 */
  function normalizeSettings(raw) {
    const d = DEFAULT_SETTINGS;
    const r = raw && typeof raw === 'object' ? raw : {};
    const inTpl = r.templates && typeof r.templates === 'object' ? r.templates : {};
    const templates = {};
    for (const k of Object.keys(d.templates)) {
      const v = inTpl[k];
      templates[k] = typeof v === 'string' && v.indexOf('{q}') >= 0 && /^https?:\/\//i.test(v)
        ? v
        : d.templates[k];
    }
    const paused = Number(r.pausedUntil);
    return {
      version: d.version,
      enabled: bool(r.enabled, d.enabled),
      engine: r.engine === 'bing' ? 'bing' : 'google',
      mode: r.mode === 'web' ? 'web' : 'ai',
      unifyEngine: bool(r.unifyEngine, d.unifyEngine),
      applyMode: bool(r.applyMode, d.applyMode),
      keepHost: bool(r.keepHost, d.keepHost),
      showWidget: bool(r.showWidget, d.showWidget),
      keepParams: bool(r.keepParams, d.keepParams),
      pausedUntil: Number.isFinite(paused) && paused > 0 ? paused : 0,
      templates
    };
  }

  function isPaused(s, now) {
    const t = Number(now || Date.now());
    return !!s && Number(s.pausedUntil) > t;
  }

  /* ---------------- 存储 ---------------- */

  // storage.local 用来跨浏览器会话保存设置；storage.sync 可用时顺带同步一份，
  // 这样换台电脑装上同一个扩展，设置能自己跟过来。
  async function readLocal() {
    try {
      const got = await chrome.storage.local.get(STORAGE_KEY);
      return got && got[STORAGE_KEY];
    } catch (e) {
      return undefined;
    }
  }

  async function readSync() {
    try {
      if (!chrome.storage.sync) return undefined;
      const got = await chrome.storage.sync.get(STORAGE_KEY);
      return got && got[STORAGE_KEY];
    } catch (e) {
      return undefined;
    }
  }

  async function loadSettings() {
    const local = await readLocal();
    if (local) return normalizeSettings(local);
    // 本机没有（新装 / 换设备）时，尝试从同步区恢复
    const synced = await readSync();
    if (synced) {
      const s = normalizeSettings(synced);
      try {
        await chrome.storage.local.set({ [STORAGE_KEY]: s });
      } catch (e) {
        /* 回填失败不影响本次使用 */
      }
      return s;
    }
    return normalizeSettings(null);
  }

  let writeChain = Promise.resolve();

  function doSave(patch) {
    return (async () => {
      const cur = await loadSettings();
      const p = patch && typeof patch === 'object' ? patch : {};
      const merged = normalizeSettings(
        Object.assign({}, cur, p, {
          templates: Object.assign({}, cur.templates, p.templates || {})
        })
      );
      await chrome.storage.local.set({ [STORAGE_KEY]: merged });
      // 同步区写失败（配额 / 未登录 / 无该权限）不应该让整个保存失败
      try {
        if (chrome.storage.sync) await chrome.storage.sync.set({ [STORAGE_KEY]: merged });
      } catch (e) {
        /* 忽略 */
      }
      return merged;
    })();
  }

  /**
   * 保存设置。串行化，避免 popup 与设置页同时写导致「读-改-写」丢更新。
   */
  function saveSettings(patch) {
    const next = writeChain.then(
      () => doSave(patch),
      () => doSave(patch)
    );
    // 链本身吞掉异常，避免一次失败卡死后续所有写入
    writeChain = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  function describe(s) {
    const engine = ENGINE_LABEL[s.engine] || s.engine;
    const mode = MODE_LABEL[s.mode] || s.mode;
    if (!s.enabled) return '已关闭';
    if (isPaused(s)) return '已暂停';
    if (!s.unifyEngine && !s.applyMode) return '不接管';
    return engine + ' · ' + mode;
  }

  Object.assign(AIS, {
    STORAGE_KEY,
    DEFAULT_SETTINGS,
    ENGINE_LABEL,
    MODE_LABEL,
    normalizeSettings,
    isPaused,
    loadSettings,
    saveSettings,
    describe
  });
})();
