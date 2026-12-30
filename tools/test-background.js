/* 离线自测：后台 Service Worker（mock chrome）
 * 运行：node tools/test-background.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const L = { beforeNav: [], committed: [], message: [], menu: [], installed: [], alarm: [], removed: [] };
const updates = [];
const creates = [];
const alarmsCreated = [];

/* 模拟 chrome.storage.session：Service Worker 被回收后内容仍在 */
let sessionStore = {};
/* 模拟 chrome.storage.local：设置 */
let localStore = {};

global.importScripts = function () {
  for (const f of arguments) (0, eval)(fs.readFileSync(path.join(ROOT, f), 'utf8'));
};

function makeChrome() {
  return {
    runtime: {
      onMessage: { addListener: (fn) => L.message.push(fn) },
      onInstalled: { addListener: (fn) => L.installed.push(fn) },
      onStartup: { addListener: (fn) => {} },
      openOptionsPage: () => {},
      getManifest: () => ({ version: '1.1.0' }),
      lastError: undefined
    },
    webNavigation: {
      onCommitted: { addListener: (fn) => L.committed.push(fn) },
      onBeforeNavigate: { addListener: (fn) => L.beforeNav.push(fn) }
    },
    tabs: {
      onRemoved: { addListener: (fn) => L.removed.push(fn) },
      onReplaced: { addListener: () => {} },
      update: (a, b, c) => {
        const props = typeof a === 'object' ? a : b;
        const cb = typeof b === 'function' ? b : c;
        updates.push({ tabId: typeof a === 'number' ? a : undefined, url: props && props.url });
        if (typeof cb === 'function') cb({ id: typeof a === 'number' ? a : 1 });
      },
      create: (o, cb) => {
        creates.push(o);
        if (typeof cb === 'function') cb({ id: 900 + creates.length });
      }
    },
    contextMenus: {
      removeAll: (cb) => cb && cb(),
      create: (o, cb) => cb && cb(),
      onClicked: { addListener: (fn) => L.menu.push(fn) }
    },
    omnibox: {
      setDefaultSuggestion: () => {},
      onInputChanged: { addListener: () => {} },
      onInputEntered: { addListener: () => {} }
    },
    alarms: {
      onAlarm: { addListener: (fn) => L.alarm.push(fn) },
      create: (name, info) => alarmsCreated.push({ name, info }),
      clear: async () => true
    },
    action: {
      setBadgeText: async () => {},
      setBadgeBackgroundColor: async () => {},
      setTitle: async () => {}
    },
    storage: {
      local: {
        get: async (k) => {
          const key = typeof k === 'string' ? k : null;
          if (key) return localStore[key] === undefined ? {} : { [key]: localStore[key] };
          return Object.assign({}, localStore);
        },
        set: async (o) => {
          Object.assign(localStore, o);
        }
      },
      sync: {
        get: async () => ({}),
        set: async () => {}
      },
      session: {
        get: async (k) => {
          const key = typeof k === 'string' ? k : null;
          if (key) return sessionStore[key] === undefined ? {} : { [key]: sessionStore[key] };
          return Object.assign({}, sessionStore);
        },
        set: async (o) => {
          Object.assign(sessionStore, o);
        }
      },
      onChanged: { addListener: () => {} }
    }
  };
}

const tick = (ms) => new Promise((r) => setTimeout(r, ms || 40));

function ok(cond, label, extra) {
  if (cond) {
    console.log('  ✓ ' + label);
  } else {
    console.log('  ✗ ' + label + (extra ? '  → ' + extra : ''));
    process.exitCode = 1;
  }
}

/** 启动一个「全新的 Service Worker 实例」，复用同一份 session 存储 */
function bootSW(settings) {
  localStore = { settings: Object.assign({ engine: 'bing', mode: 'ai', enabled: true }, settings || {}) };
  global.chrome = makeChrome();
  (0, eval)(fs.readFileSync(path.join(ROOT, 'background.js'), 'utf8'));
  return L.beforeNav[L.beforeNav.length - 1];
}

(async () => {
  console.log('后台脚本：');

  let nav = bootSW();
  await tick();

  ok(L.beforeNav.length >= 1, '注册了 onBeforeNavigate');
  ok(L.committed.length >= 1, '注册了 onCommitted');
  ok(L.message.length >= 1, '注册了 onMessage');
  ok(L.menu.length >= 1, '注册了 contextMenus.onClicked');
  ok(L.alarm.length >= 1, '注册了 alarms.onAlarm');

  // 1) 地址栏搜索应被改写
  updates.length = 0;
  nav({
    frameId: 0,
    tabId: 7,
    url: 'https://www.google.com/search?q=hello',
    transitionType: 'generated',
    transitionQualifiers: ['from_address_bar']
  });
  await tick();
  ok(updates.length === 1, '触发了一次 tabs.update', '实际 ' + updates.length);
  ok(
    updates[0] && updates[0].url === 'https://www.bing.com/copilotsearch?q=hello' && updates[0].tabId === 7,
    '改写目标正确（bing copilotsearch，同一标签页）',
    JSON.stringify(updates[0])
  );

  // 2) 子 frame 不处理
  updates.length = 0;
  nav({ frameId: 3, tabId: 7, url: 'https://www.google.com/search?q=hi', transitionType: 'generated' });
  await tick();
  ok(updates.length === 0, '子 frame 被忽略');

  // 3) 已在目标状态不跳
  nav({
    frameId: 0,
    tabId: 7,
    url: 'https://www.bing.com/copilotsearch?q=hello',
    transitionType: 'generated',
    transitionQualifiers: ['from_address_bar']
  });
  await tick();
  ok(updates.length === 0, '已是目标页时不重复跳转');

  // 4) 消息：search
  const res = await new Promise((resolve) => {
    L.message[0]({ type: 'search', q: '测试', newTab: true }, { tab: { id: 9 } }, resolve);
  });
  await tick();
  ok(res && res.ok === true && /copilotsearch\?q=%E6%B5%8B%E8%AF%95/.test(res.url), 'search 消息生成正确地址', JSON.stringify(res));
  ok(creates.length === 1 && creates[0].url === res.url, 'newTab 走 tabs.create');

  // 5) 消息：get-state / 未知类型
  const state = await new Promise((resolve) => L.message[0]({ type: 'get-state' }, {}, resolve));
  ok(state && state.ok && state.settings.engine === 'bing', 'get-state 返回设置');

  const bad = await new Promise((resolve) => L.message[0]({ type: 'nope' }, {}, resolve));
  ok(bad && bad.ok === false, '未知消息返回错误');

  /* ---------- 6) 用户意图：悬浮按钮「换 Bing」 ---------- */
  console.log('');
  console.log('用户显式意图：');

  localStore = {
    settings: { engine: 'google', mode: 'ai', enabled: true, unifyEngine: true, applyMode: true }
  };
  sessionStore = {};
  global.chrome = makeChrome();
  (0, eval)(fs.readFileSync(path.join(ROOT, 'background.js'), 'utf8'));
  nav = L.beforeNav[L.beforeNav.length - 1];
  await tick();

  // 让 background 先记录「当前页是 Google AI 结果页」
  L.committed[L.committed.length - 1]({
    frameId: 0,
    tabId: 21,
    url: 'https://www.google.com/search?q=hello&udm=50'
  });
  await tick();

  // 悬浮按钮点「换 Bing」：通过 search 消息发起
  updates.length = 0;
  await new Promise((resolve) => {
    L.message[L.message.length - 1](
      { type: 'search', q: 'hello', engine: 'bing', mode: 'ai', sourceHost: 'www.google.com' },
      { tab: { id: 21 } },
      resolve
    );
  });
  await tick();

  // 接着 Bing 的导航被 onBeforeNavigate 看到 —— 不应该被打回 Google
  nav({
    frameId: 0,
    tabId: 21,
    url: 'https://www.bing.com/copilotsearch?q=hello',
    transitionType: 'generated',
    transitionQualifiers: []
  });
  await tick();
  const bounced = updates.filter((u) => u.url && /google\.com\/search/.test(u.url));
  ok(bounced.length === 0, '悬浮按钮「换 Bing」不被 unifyEngine 打回', JSON.stringify(updates));

  // 7) 意图过期后不再放行（等 TTL 过去太久，这里直接构造新 SW + 旧时间戳）
  console.log('');
  console.log('状态跨 Service Worker 回收：');

  /* ---------- 8) tabPrev 落 session：SW 重启后站内导航仍被豁免 ---------- */
  sessionStore = {};
  global.chrome = makeChrome();
  (0, eval)(fs.readFileSync(path.join(ROOT, 'background.js'), 'utf8'));
  nav = L.beforeNav[L.beforeNav.length - 1];
  await tick();

  // 第一个 SW 实例里提交了 Google 结果页
  L.committed[L.committed.length - 1]({
    frameId: 0,
    tabId: 33,
    url: 'https://www.google.com/search?q=cat&udm=50'
  });
  await tick(120); // 等 persistState 的防抖落盘

  // —— 模拟 Service Worker 被回收：重新求值 background.js，内存 Map 全清空 ——
  updates.length = 0;
  global.chrome = makeChrome();
  (0, eval)(fs.readFileSync(path.join(ROOT, 'background.js'), 'utf8'));
  nav = L.beforeNav[L.beforeNav.length - 1];
  await tick();

  nav({
    frameId: 0,
    tabId: 33,
    url: 'https://www.google.com/search?q=cat+food',
    transitionType: 'link',
    transitionQualifiers: []
  });
  await tick();
  ok(
    updates.length === 0,
    'SW 回收后，站内点相关搜索仍被豁免（tabPrev 已持久化）',
    JSON.stringify(updates)
  );

  // 9) 对照：没有持久化状态时应该会改写
  sessionStore = {};
  global.chrome = makeChrome();
  (0, eval)(fs.readFileSync(path.join(ROOT, 'background.js'), 'utf8'));
  nav = L.beforeNav[L.beforeNav.length - 1];
  await tick();
  updates.length = 0;
  nav({
    frameId: 0,
    tabId: 44,
    url: 'https://www.google.com/search?q=dog',
    transitionType: 'link',
    transitionQualifiers: []
  });
  await tick();
  ok(updates.length === 1, '没有历史状态时，来自外部链接的搜索照常改写', JSON.stringify(updates));

  // 10) 暂停到期闹钟
  console.log('');
  console.log('暂停到期：');
  alarmsCreated.length = 0;
  await new Promise((resolve) => {
    L.message[L.message.length - 1]({ type: 'pause', minutes: 60 }, {}, resolve);
  });
  await tick();
  ok(
    alarmsCreated.some((a) => a.name === 'ais-pause-expiry'),
    '暂停时创建了到期闹钟',
    JSON.stringify(alarmsCreated)
  );

  localStore.settings = Object.assign({}, localStore.settings, { pausedUntil: Date.now() + 3600000 });
  L.alarm[L.alarm.length - 1]({ name: 'ais-pause-expiry' });
  await tick(60);
  ok(!localStore.settings.pausedUntil || localStore.settings.pausedUntil === 0, '闹钟触发后暂停被清除', JSON.stringify(localStore.settings.pausedUntil));

  console.log('');
  if (process.exitCode) console.log('存在失败项');
  else console.log('后台测试全部通过');
})();
