/* 后台 Service Worker：拦截导航、改写搜索地址
 *
 * 说明：Chrome 不允许扩展直接修改「默认搜索引擎」，所以这里用
 * webNavigation 在导航真正发出前把地址换掉，效果等价于换了搜索引擎。
 */
'use strict';

importScripts('shared/defaults.js', 'shared/engines.js');

const AIS = globalThis.AIS;
const DEBUG = false;
const MAX_RECENT = 8;
const INTENT_TTL = 30000; // 用户显式意图的存活时间
const STATE_KEY = 'navState';
const PAUSE_ALARM = 'ais-pause-expiry';

let cachedSettings = null;
let loadingPromise = null;

async function getSettings() {
  if (cachedSettings) return cachedSettings;
  if (!loadingPromise) {
    loadingPromise = AIS.loadSettings()
      .then((s) => {
        cachedSettings = s;
        return s;
      })
      .finally(() => {
        loadingPromise = null;
      });
  }
  return loadingPromise;
}

/* ---------------- 标签页状态 ----------------
 *
 * 以前这些 Map 只活在内存里，MV3 的 Service Worker 空闲约 30 秒就被回收，
 * 于是「上一页是不是同引擎结果页」的判断会丢，站内点相关搜索会被误改写。
 * 现在落 chrome.storage.session（内存级、不写盘、无需额外权限）。
 */

let tabPrev = new Map(); // tabId -> 最后一次真正提交的地址
let tabRecent = new Map(); // tabId -> 最近改写记录 {url, from, ts}，用于防打转
let tabIntent = new Map(); // tabId -> 用户显式要去的地址 {url, ts}

let stateLoaded = null;

function loadState() {
  if (stateLoaded) return stateLoaded;
  stateLoaded = (async () => {
    try {
      if (!chrome.storage.session) return;
      const got = await chrome.storage.session.get(STATE_KEY);
      const st = got && got[STATE_KEY];
      if (!st || typeof st !== 'object') return;
      tabPrev = new Map(Object.entries(st.prev || {}).map(([k, v]) => [Number(k), v]));
      tabRecent = new Map(
        Object.entries(st.recent || {}).map(([k, v]) => [Number(k), Array.isArray(v) ? v : []])
      );
      tabIntent = new Map(
        Object.entries(st.intent || {}).map(([k, v]) => [Number(k), v])
      );
    } catch (e) {
      /* session 存储不可用时退化为纯内存，不影响主流程 */
    }
  })();
  return stateLoaded;
}

let persistTimer = 0;
function persistState() {
  if (!chrome.storage.session) return;
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    const prev = {};
    for (const [k, v] of tabPrev) prev[k] = v;
    const recent = {};
    for (const [k, v] of tabRecent) recent[k] = v;
    const intent = {};
    for (const [k, v] of tabIntent) intent[k] = v;
    try {
      chrome.storage.session.set({ [STATE_KEY]: { prev, recent, intent } }).catch(() => {});
    } catch (e) {
      /* 忽略 */
    }
  }, 60);
}

function pushRecent(tabId, entry) {
  const list = tabRecent.get(tabId) || [];
  list.push(entry);
  while (list.length > MAX_RECENT) list.shift();
  tabRecent.set(tabId, list);
}

function setIntent(tabId, url) {
  tabIntent.set(tabId, { url, ts: Date.now() });
  persistState();
}

function getIntent(tabId) {
  const it = tabIntent.get(tabId);
  if (!it) return null;
  if (Date.now() - (Number(it.ts) || 0) > INTENT_TTL) {
    tabIntent.delete(tabId);
    return null;
  }
  return it;
}

function clearTabState(tabId) {
  tabPrev.delete(tabId);
  tabRecent.delete(tabId);
  tabIntent.delete(tabId);
}

chrome.webNavigation.onCommitted.addListener((details) => {
  if (details.frameId !== 0) return;
  loadState().then(() => {
    tabPrev.set(details.tabId, details.url);
    // 导航已落地，意图用完即弃
    tabIntent.delete(details.tabId);
    persistState();
  });
});

chrome.tabs.onRemoved.addListener((tabId) => {
  clearTabState(tabId);
  persistState();
});

if (chrome.tabs.onReplaced) {
  chrome.tabs.onReplaced.addListener((added, removed) => {
    clearTabState(removed);
    persistState();
  });
}

/* ---------------- 核心：改写导航 ---------------- */

chrome.webNavigation.onBeforeNavigate.addListener((details) => {
  if (details.frameId !== 0) return;
  if (details.tabId < 0) return;
  handleNavigation(details).catch((e) => {
    if (DEBUG) console.warn('[AI搜索] 处理失败', e);
  });
});

async function handleNavigation(details) {
  await loadState();
  const settings = await getSettings();
  const result = AIS.computeRedirect({
    url: details.url,
    transitionType: details.transitionType,
    qualifiers: details.transitionQualifiers || [],
    prevUrl: tabPrev.get(details.tabId),
    settings,
    recent: tabRecent.get(details.tabId) || [],
    intent: getIntent(details.tabId),
    now: Date.now()
  });

  if (!result || !result.url) {
    if (DEBUG) console.log('[AI搜索] 跳过(' + (result && result.skip) + ')', details.url);
    return;
  }

  pushRecent(details.tabId, { url: result.url, from: details.url, ts: Date.now() });
  persistState();
  if (DEBUG) console.log('[AI搜索] 改写', details.url, '->', result.url);

  chrome.tabs.update(details.tabId, { url: result.url }, () => {
    void chrome.runtime.lastError;
  });
}

/* ---------------- 图标徽标 ---------------- */

async function refreshBadge() {
  const s = await getSettings();
  const paused = AIS.isPaused(s);
  let text = '';
  let color = '#1a73e8';
  if (!s.enabled || paused) {
    text = 'OFF';
    color = '#9aa0a6';
  } else {
    text = s.mode === 'ai' ? 'AI' : '';
    color = s.engine === 'bing' ? '#0b7d8a' : '#1a73e8';
  }
  try {
    await chrome.action.setBadgeText({ text });
    await chrome.action.setBadgeBackgroundColor({ color });
    await chrome.action.setTitle({ title: 'AI 搜索模式 · ' + AIS.describe(s) });
  } catch (e) {
    /* 忽略 */
  }
}

/* 暂停到期后要主动恢复徽标，否则会一直显示 OFF 直到下次设置变动 */
async function syncPauseAlarm() {
  try {
    if (!chrome.alarms) return;
    const s = await getSettings();
    const until = Number(s.pausedUntil) || 0;
    await chrome.alarms.clear(PAUSE_ALARM);
    if (until > Date.now()) {
      chrome.alarms.create(PAUSE_ALARM, { when: until + 1000 });
    }
  } catch (e) {
    /* 忽略 */
  }
}

if (chrome.alarms) {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (!alarm || alarm.name !== PAUSE_ALARM) return;
    // 到点了：把 pausedUntil 清掉，徽标自然恢复
    AIS.saveSettings({ pausedUntil: 0 })
      .then((next) => {
        cachedSettings = next;
        refreshBadge();
      })
      .catch(() => refreshBadge());
  });
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.settings) return;
  cachedSettings = AIS.normalizeSettings(changes.settings.newValue);
  refreshBadge();
  syncPauseAlarm();
});

/* ---------------- 右键菜单 ---------------- */

function createMenus() {
  chrome.contextMenus.removeAll(() => {
    void chrome.runtime.lastError;
    chrome.contextMenus.create(
      { id: 'ais-google', title: '用 Google AI 模式搜索「%s」', contexts: ['selection'] },
      () => void chrome.runtime.lastError
    );
    chrome.contextMenus.create(
      { id: 'ais-bing', title: '用 Bing Copilot 搜索「%s」', contexts: ['selection'] },
      () => void chrome.runtime.lastError
    );
    chrome.contextMenus.create(
      { id: 'ais-current', title: '用当前设置搜索「%s」', contexts: ['selection'] },
      () => void chrome.runtime.lastError
    );
    chrome.contextMenus.create(
      { id: 'ais-sep', type: 'separator', contexts: ['selection'] },
      () => void chrome.runtime.lastError
    );
    chrome.contextMenus.create(
      { id: 'ais-options', title: 'AI 搜索模式设置…', contexts: ['selection', 'page'] },
      () => void chrome.runtime.lastError
    );
  });
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const id = String(info.menuItemId || '');
  if (id === 'ais-options') {
    chrome.runtime.openOptionsPage();
    return;
  }
  const text = String(info.selectionText || '').trim();
  if (!text) return;

  getSettings()
    .then((s) => {
      let engine = s.engine;
      let mode = s.mode;
      if (id === 'ais-google') {
        engine = 'google';
        mode = 'ai';
      } else if (id === 'ais-bing') {
        engine = 'bing';
        mode = 'ai';
      }
      const url = AIS.buildTargetURL(engine, mode, text, null, s);
      const opts = { url, active: true };
      if (tab && typeof tab.index === 'number') opts.index = tab.index + 1;
      // 新标签页会被 onBeforeNavigate 拦一次，先登记意图，别被自己的策略打回
      chrome.tabs.create(opts, (created) => {
        void chrome.runtime.lastError;
        if (created && typeof created.id === 'number') {
          loadState().then(() => setIntent(created.id, url));
        }
      });
    })
    .catch(() => {});
});

/* ---------------- 地址栏关键字：ai 空格 关键词 ---------------- */

chrome.omnibox.setDefaultSuggestion({ description: '用当前引擎的 AI 模式搜索：%s' });

chrome.omnibox.onInputChanged.addListener((text, suggest) => {
  getSettings()
    .then((s) => {
      suggest([
        {
          content: text,
          description: '用 ' + AIS.describe(s) + ' 搜索：' + escapeXml(text)
        }
      ]);
    })
    .catch(() => {});
});

chrome.omnibox.onInputEntered.addListener((text) => {
  const q = String(text || '').trim();
  if (!q) return;
  getSettings()
    .then((s) => {
      const url = AIS.buildTargetURL(s.engine, s.mode, q, null, s);
      chrome.tabs.update({ url });
    })
    .catch(() => {});
});

function escapeXml(s) {
  return String(s).replace(/[<>&"']/g, (c) => {
    return { '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c];
  });
}

/* ---------------- 消息通道 ---------------- */

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      const type = msg && msg.type;
      if (type === 'get-state') {
        const s = await getSettings();
        sendResponse({ ok: true, settings: s, now: Date.now() });
        return;
      }
      if (type === 'set-settings') {
        const next = await AIS.saveSettings(msg.patch || {});
        cachedSettings = next;
        refreshBadge();
        syncPauseAlarm();
        sendResponse({ ok: true, settings: next });
        return;
      }
      if (type === 'search') {
        const s = await getSettings();
        const q = String((msg && msg.q) || '').trim();
        if (!q) {
          sendResponse({ ok: false, error: 'empty-query' });
          return;
        }
        const engine = msg.engine || s.engine;
        const mode = msg.mode || s.mode;
        const url = AIS.buildTargetURL(engine, mode, q, msg.sourceHost || null, s);
        await loadState();
        if (msg.newTab) {
          chrome.tabs.create({ url }, (created) => {
            void chrome.runtime.lastError;
            if (created && typeof created.id === 'number') setIntent(created.id, url);
          });
        } else {
          const tabId = sender && sender.tab && sender.tab.id;
          const target = typeof tabId === 'number' ? tabId : null;
          if (target !== null) {
            // 悬浮按钮：这是用户显式选择，登记意图，避免被 unifyEngine 规则拉回
            setIntent(target, url);
            chrome.tabs.update(target, { url });
          } else {
            chrome.tabs.update({ url });
          }
        }
        sendResponse({ ok: true, url });
        return;
      }
      if (type === 'pause') {
        const minutes = Number(msg.minutes) || 0;
        const next = await AIS.saveSettings({
          pausedUntil: minutes > 0 ? Date.now() + minutes * 60000 : 0
        });
        cachedSettings = next;
        refreshBadge();
        syncPauseAlarm();
        sendResponse({ ok: true, settings: next });
        return;
      }
      if (type === 'open-options') {
        chrome.runtime.openOptionsPage();
        sendResponse({ ok: true });
        return;
      }
      sendResponse({ ok: false, error: 'unknown-message' });
    } catch (e) {
      sendResponse({ ok: false, error: String((e && e.message) || e) });
    }
  })();
  return true; // 异步 sendResponse
});

/* ---------------- 图标徽标 ---------------- */

chrome.runtime.onInstalled.addListener((details) => {
  createMenus();
  cachedSettings = null;
  stateLoaded = null;
  refreshBadge();
  syncPauseAlarm();
  // 首次安装给个引导，不然用户装完不知道去哪配
  if (details && details.reason === 'install') {
    chrome.runtime.openOptionsPage();
  }
});

chrome.runtime.onStartup.addListener(() => {  cachedSettings = null;
  stateLoaded = null;
  refreshBadge();
  syncPauseAlarm();
});

getSettings().then(refreshBadge).catch(() => {});
