/* 全局命名空间 AIS：搜索引擎 URL 的解析与目标地址生成
 *
 * 这一层是纯函数（不碰 chrome.*），可以直接在 node 里跑测试。
 */
(function () {
  'use strict';

  const AIS = (globalThis.AIS = globalThis.AIS || {});

  // google.com / google.com.hk / google.co.jp / google.co.uk ...
  const GOOGLE_HOST_RE = /^(?:[a-z0-9-]+\.)*google\.[a-z]{2,4}(?:\.[a-z]{2,4})?$/;
  // www.bing.com / cn.bing.com / bing.com
  const BING_HOST_RE = /^(?:[a-z0-9-]+\.)*bing\.com$/;

  // 垂直搜索（图片/视频/地图…）：这些一律不接管，避免把用户点开的标签页顶掉
  const GOOGLE_VERTICAL_TBM = ['isch', 'vid', 'nws', 'shop', 'bks', 'lcl', 'fin', 'pts'];
  const BING_VERTICAL_PATH = ['/images', '/videos', '/news', '/maps', '/shop', '/travel', '/flights', '/dict', '/translator', '/weather'];

  // udm 里属于「用户明确选了结果类型」的取值：14 是纯网页结果，其余是图片/视频/新闻等垂直搜索。
  // 50 是 AI 模式，属于主结果页。不再用「非 50 即垂直」的写法，
  // 这样 Google 新增 udm 值不会把普通搜索误判成垂直搜索。
  const GOOGLE_VERTICAL_UDM = ['2', '3', '7', '8', '12', '14', '18', '26', '28', '33', '36', '37', '38', '39', '40', '44', '47', '48', '51', '52'];

  // 改写时值得从原地址带过去的参数（语言 / 地区 / 安全搜索 / 结果数…）
  const KEEP_PARAM_KEYS = ['hl', 'gl', 'lr', 'cr', 'num', 'safe', 'nfpr', 'filter', 'pws', 'cc'];
  const MAX_KEPT_PARAM_LEN = 512;

  // 防打转窗口：只有「同一个 来源→目标 改写」在这个时间内重复出现才认为是打转
  const LOOP_WINDOW_MS = 2500;

  function engineOfHost(host) {
    const h = String(host || '').toLowerCase();
    if (!h) return null;
    if (GOOGLE_HOST_RE.test(h)) return 'google';
    if (BING_HOST_RE.test(h)) return 'bing';
    return null;
  }

  function hostOf(urlStr) {
    try {
      return new URL(String(urlStr)).hostname.toLowerCase();
    } catch (e) {
      return '';
    }
  }

  /** '0' / '' / 缺失 都视为「第一页」 */
  function isFirstPage(v) {
    if (v === null || v === undefined) return true;
    const s = String(v).trim();
    return s === '' || s === '0' || s === '1';
  }

  /**
   * 解析一个 URL，判断它是不是某个引擎的搜索页。
   * 返回 null 表示不是这两个引擎的地址。
   * kind: 'serp' 结果页 | 'vertical' 垂直搜索 | 'paged' 翻页 | 'home' 首页 | 'other'
   */
  function parseSearchURL(urlStr) {
    let u;
    try {
      u = new URL(String(urlStr));
    } catch (e) {
      return null;
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;

    const host = u.hostname.toLowerCase();
    const engine = engineOfHost(host);
    if (!engine) return null;

    const path = u.pathname.replace(/\/+$/, '') || '/';
    const p = u.searchParams;
    const q = (p.get('q') || p.get('query') || '').trim();
    const base = { engine, host, path, q };

    if (path === '/') return Object.assign(base, { kind: 'home', isAI: false });

    if (engine === 'google') {
      if (path !== '/search' && path !== '/webhp') {
        return Object.assign(base, { kind: 'other', isAI: false });
      }
      // tbm 与 udm 谁出现都算数：先判垂直搜索（tbm 优先，因为它更具体）
      const tbm = (p.get('tbm') || '').toLowerCase();
      if (tbm && GOOGLE_VERTICAL_TBM.indexOf(tbm) >= 0) {
        return Object.assign(base, { kind: 'vertical', isAI: false });
      }
      const udm = (p.get('udm') || '').toLowerCase();
      const isAI = udm === '50';
      if (udm && !isAI && GOOGLE_VERTICAL_UDM.indexOf(udm) >= 0) {
        return Object.assign(base, { kind: 'vertical', isAI: false });
      }
      if (!isFirstPage(p.get('start'))) return Object.assign(base, { kind: 'paged', isAI });
      return Object.assign(base, { kind: 'serp', isAI });
    }

    // bing
    if (path === '/copilotsearch' || path === '/chat') {
      return Object.assign(base, { kind: 'serp', isAI: true });
    }
    if (path === '/search') {
      if (!isFirstPage(p.get('first')) || p.has('filters') || p.has('qft')) {
        return Object.assign(base, { kind: 'paged', isAI: false });
      }
      const isAI = p.get('copilot') === '1' || p.get('copilotsearch') === '1';
      return Object.assign(base, { kind: 'serp', isAI });
    }
    for (const pre of BING_VERTICAL_PATH) {
      if (path === pre || path.indexOf(pre + '/') === 0) {
        return Object.assign(base, { kind: 'vertical', isAI: false });
      }
    }
    return Object.assign(base, { kind: 'other', isAI: false });
  }

  function templateKey(engine, mode) {
    return engine + (mode === 'ai' ? 'AI' : 'Web');
  }

  /** 从原地址里挑出值得保留的参数，拼成查询串（不含 '?'） */
  function keptParams(urlStr) {
    let u;
    try {
      u = new URL(String(urlStr));
    } catch (e) {
      return '';
    }
    const parts = [];
    let total = 0;
    for (const k of KEEP_PARAM_KEYS) {
      const v = u.searchParams.get(k);
      if (v === null || v === '') continue;
      if (v.length > 64) continue;
      const piece = encodeURIComponent(k) + '=' + encodeURIComponent(v);
      total += piece.length + 1;
      if (total > MAX_KEPT_PARAM_LEN) break;
      parts.push(piece);
    }
    return parts.join('&');
  }

  /**
   * 生成目标搜索地址。
   * sourceHost：当前所在的引擎域名（keepHost 打开且同引擎时会沿用，保住本地化结果）
   */
  function buildTargetURL(engine, mode, q, sourceHost, settings, sourceURL) {
    const norm = AIS.normalizeSettings || ((x) => x);
    const s = norm(settings);
    const key = templateKey(engine === 'bing' ? 'bing' : 'google', mode === 'web' ? 'web' : 'ai');
    const tpl = (s.templates && s.templates[key]) || AIS.DEFAULT_SETTINGS.templates[key];
    let out = tpl.split('{q}').join(encodeURIComponent(String(q == null ? '' : q)));

    // 带上原地址里的语言 / 地区等参数，别把用户的偏好弄丢
    if (s.keepParams && sourceURL) {
      const extra = keptParams(sourceURL);
      if (extra) out += (out.indexOf('?') >= 0 ? '&' : '?') + extra;
    }

    if (s.keepHost && sourceHost && engineOfHost(sourceHost) === (engine === 'bing' ? 'bing' : 'google')) {
      try {
        const t = new URL(out);
        t.hostname = sourceHost;
        out = t.toString();
      } catch (e) {
        /* 模板非法时保留原样 */
      }
    }
    return out;
  }

  function sameURL(a, b) {
    if (!a || !b) return false;
    if (a === b) return true;
    try {
      const x = new URL(a);
      const y = new URL(b);
      return x.origin + x.pathname + x.search === y.origin + y.pathname + y.search;
    } catch (e) {
      return false;
    }
  }

  /**
   * 核心决策：这次导航要不要改写、改成什么。
   * 返回 { url, engine, mode, q, from } 表示要跳转；返回 { skip: 原因 } 表示不动。
   *
   * ctx.intent：用户显式意图（悬浮按钮 / 右键菜单 / omnibox 发起的地址），
   *             命中就直接放行 —— 否则用户点「换 Bing」会被自己的 unifyEngine 规则打回。
   */
  function computeRedirect(ctx) {
    const c = ctx || {};
    const now = Number(c.now) || Date.now();
    const norm = AIS.normalizeSettings || ((x) => x);
    const s = norm(c.settings);

    // 用户显式点过、要去的地址：无条件尊重，且不受总开关 / 暂停影响
    if (c.intent && c.intent.url) {
      const live = Number(c.intent.ts) || 0;
      if (now - live < 30000 && sameURL(c.intent.url, c.url)) {
        return { skip: 'user-intent' };
      }
    }

    if (!s.enabled) return { skip: 'disabled' };
    if (Number(s.pausedUntil) > now) return { skip: 'paused' };

    const info = parseSearchURL(c.url);
    if (!info) return { skip: 'not-engine' };
    if (info.kind === 'home' || info.kind === 'other') return { skip: 'not-serp' };
    if (info.kind === 'vertical') return { skip: 'vertical' };
    if (info.kind === 'paged') return { skip: 'paged' };
    if (!info.q) return { skip: 'no-query' };

    const trans = String(c.transitionType || '');
    const quals = Array.isArray(c.qualifiers) ? c.qualifiers : [];
    const fromAddressBar =
      quals.indexOf('from_address_bar') >= 0 || trans === 'typed' || trans === 'keyword';

    // 地址栏/手动输入 = 一次全新的搜索，一定按设置改写；
    // 其它来源（点链接、结果页里改词、刷新）如果上一页就是同引擎，说明是站内二次操作，放过。
    if (!fromAddressBar) {
      const prev = c.prevUrl ? parseSearchURL(c.prevUrl) : null;
      // 只有「上一页也是同引擎的搜索页」才算站内操作；从引擎首页发起的搜索要照常改写
      if (prev && prev.engine === info.engine && /^(serp|vertical|paged)$/.test(prev.kind)) {
        return { skip: 'in-site-nav' };
      }
    }

    const targetEngine = s.unifyEngine ? s.engine : info.engine;
    const srcMode = info.isAI ? 'ai' : 'web';
    const targetMode = s.applyMode ? s.mode : srcMode;

    if (targetEngine === info.engine && targetMode === srcMode) return { skip: 'already' };

    const target = buildTargetURL(targetEngine, targetMode, info.q, info.host, s, c.url);
    if (sameURL(target, c.url)) return { skip: 'already' };

    // 防打转：只有「同一个改写动作在短时间内重复触发」才拦。
    // 以前是「target 最近出现过就拦」，会误伤「同一句话再搜一次」和正常回访。
    //
    // 地址栏输入是用户的全新意图，不参与配对判断（否则连搜同一个词会被当成打转），
    // 但仍受「短时间内改写次数上限」约束，防止站点重定向把我们带进死循环。
    const recent = Array.isArray(c.recent) ? c.recent : [];
    const live = recent.filter((r) => r && now - (Number(r.ts) || 0) < LOOP_WINDOW_MS);
    if (!fromAddressBar) {
      for (const r of live) {
        if (r.from && sameURL(r.from, c.url) && sameURL(r.url, target)) return { skip: 'loop' };
      }
    }
    if (live.length >= 4) return { skip: 'too-many' };

    return {
      url: target,
      engine: targetEngine,
      mode: targetMode,
      q: info.q,
      from: info.engine
    };
  }

  Object.assign(AIS, {
    GOOGLE_HOST_RE,
    BING_HOST_RE,
    GOOGLE_VERTICAL_TBM,
    GOOGLE_VERTICAL_UDM,
    BING_VERTICAL_PATH,
    KEEP_PARAM_KEYS,
    LOOP_WINDOW_MS,
    engineOfHost,
    hostOf,
    parseSearchURL,
    buildTargetURL,
    keptParams,
    computeRedirect,
    templateKey,
    sameURL
  });
})();
