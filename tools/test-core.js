/* 离线自测：核心路由逻辑（不需要浏览器）
 * 运行：node tools/test-core.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
for (const f of ['shared/defaults.js', 'shared/engines.js']) {
  (0, eval)(fs.readFileSync(path.join(ROOT, f), 'utf8'));
}
const AIS = globalThis.AIS;

let pass = 0;
const fails = [];

function ok(cond, label, extra) {
  if (cond) {
    pass++;
  } else {
    fails.push(label + (extra ? '  →  ' + extra : ''));
  }
}

function norm(patch) {
  return AIS.normalizeSettings(Object.assign({}, AIS.DEFAULT_SETTINGS, patch || {}));
}

function run(o) {
  return AIS.computeRedirect({
    url: o.url,
    transitionType: o.transition || 'generated',
    qualifiers: o.quals || ['from_address_bar'],
    prevUrl: o.prev || null,
    settings: norm(o.settings),
    recent: o.recent || [],
    intent: o.intent || null,
    now: o.now || 1000
  });
}

function expectUrl(label, o, expected) {
  const r = run(o);
  ok(r.url === expected, label, '实际: ' + (r.url || 'skip(' + r.skip + ')') + '  期望: ' + expected);
}

function expectSkip(label, o, reason) {
  const r = run(o);
  ok(!r.url && r.skip === reason, label, '实际: ' + (r.url || 'skip(' + r.skip + ')') + '  期望: skip(' + reason + ')');
}

/* ---------- 1. 基本改写 ---------- */

expectUrl(
  'Google 地址栏搜索 → Google AI 模式',
  { url: 'https://www.google.com/search?q=hello', settings: { engine: 'google', mode: 'ai' } },
  'https://www.google.com/search?q=hello&udm=50'
);

expectUrl(
  'Google 地址栏搜索 → Bing Copilot（换引擎）',
  { url: 'https://www.google.com/search?q=hello', settings: { engine: 'bing', mode: 'ai' } },
  'https://www.bing.com/copilotsearch?q=hello'
);

expectUrl(
  'Bing 地址栏搜索 → Google AI 模式',
  { url: 'https://www.bing.com/search?q=hello&form=QBLH', settings: { engine: 'google', mode: 'ai' } },
  'https://www.google.com/search?q=hello&udm=50'
);

expectUrl(
  'Bing Copilot 页 → Google AI 模式',
  { url: 'https://www.bing.com/copilotsearch?q=hello', settings: { engine: 'google', mode: 'ai' } },
  'https://www.google.com/search?q=hello&udm=50'
);

expectUrl(
  'Google AI 模式 → Bing Copilot（双向）',
  { url: 'https://www.google.com/search?q=hello&udm=50', settings: { engine: 'bing', mode: 'ai' } },
  'https://www.bing.com/copilotsearch?q=hello'
);

expectSkip(
  '已在目标状态（Google AI 模式）不再跳',
  { url: 'https://www.google.com/search?q=hello&udm=50', settings: { engine: 'google', mode: 'ai' } },
  'already'
);

expectSkip(
  '已在目标状态（Bing Copilot）不再跳',
  { url: 'https://www.bing.com/copilotsearch?q=hello', settings: { engine: 'bing', mode: 'ai' } },
  'already'
);

/* ---------- 2. 网页模式 / 开关组合 ---------- */

expectUrl(
  'mode=web：Bing 搜索 → Google 网页结果',
  { url: 'https://www.bing.com/search?q=hello', settings: { engine: 'google', mode: 'web' } },
  'https://www.google.com/search?q=hello'
);

expectSkip(
  'mode=web：Google 网页结果不动',
  { url: 'https://www.google.com/search?q=hello', settings: { engine: 'google', mode: 'web' } },
  'already'
);

expectUrl(
  '只改模式不换引擎（unifyEngine=false）',
  { url: 'https://www.bing.com/search?q=hello', settings: { engine: 'google', mode: 'ai', unifyEngine: false } },
  'https://www.bing.com/copilotsearch?q=hello'
);

expectUrl(
  '只换引擎不改模式（applyMode=false）',
  { url: 'https://www.google.com/search?q=hello', settings: { engine: 'bing', mode: 'ai', applyMode: false } },
  'https://www.bing.com/search?q=hello'
);

expectSkip(
  '两个都关 = 完全不接管',
  { url: 'https://www.google.com/search?q=hello', settings: { unifyEngine: false, applyMode: false } },
  'already'
);

expectSkip('总开关关闭', { url: 'https://www.google.com/search?q=hello', settings: { enabled: false } }, 'disabled');

expectSkip('暂停期间', { url: 'https://www.google.com/search?q=hello', settings: { pausedUntil: 5000 } }, 'paused');

/* ---------- 3. 不该接管的情况 ---------- */

expectSkip('图片搜索 tbm=isch', { url: 'https://www.google.com/search?q=cat&tbm=isch' }, 'vertical');
expectSkip('显式 udm=14 纯网页', { url: 'https://www.google.com/search?q=cat&udm=14' }, 'vertical');
expectSkip('Google 翻页 start=10', { url: 'https://www.google.com/search?q=cat&start=10' }, 'paged');
expectSkip('Bing 翻页 first=2', { url: 'https://www.bing.com/search?q=cat&first=2' }, 'paged');
expectSkip('Bing 图片搜索', { url: 'https://www.bing.com/images/search?q=cat' }, 'vertical');
expectSkip('Google 首页', { url: 'https://www.google.com/' }, 'not-serp');
expectSkip('Google 地图', { url: 'https://www.google.com/maps/place/x' }, 'not-serp');
expectSkip('空查询词', { url: 'https://www.google.com/search?q=' }, 'no-query');
expectSkip('非目标站点', { url: 'https://example.com/search?q=x' }, 'not-engine');
expectSkip(
  '结果页里点链接改词（站内操作）',
  {
    url: 'https://www.google.com/search?q=cat+food',
    transition: 'link',
    quals: [],
    prev: 'https://www.google.com/search?q=cat&udm=50'
  },
  'in-site-nav'
);
expectSkip(
  '结果页表单改词（站内操作）',
  {
    url: 'https://www.google.com/search?q=cat+food',
    transition: 'form_submit',
    quals: [],
    prev: 'https://www.google.com/search?q=cat'
  },
  'in-site-nav'
);

/* ---------- 4. 必须接管的边界情况 ---------- */

expectUrl(
  '从 Google 首页发起的搜索（表单提交）要改写',
  {
    url: 'https://www.google.com/search?q=cat',
    transition: 'form_submit',
    quals: [],
    prev: 'https://www.google.com/',
    settings: { engine: 'google', mode: 'ai' }
  },
  'https://www.google.com/search?q=cat&udm=50'
);

expectUrl(
  '站在结果页上、用地址栏重新搜要改写',
  {
    url: 'https://www.google.com/search?q=dog',
    transition: 'generated',
    quals: ['from_address_bar'],
    prev: 'https://www.google.com/search?q=cat&udm=50',
    settings: { engine: 'google', mode: 'ai' }
  },
  'https://www.google.com/search?q=dog&udm=50'
);

expectUrl(
  '手动输入网址（typed）要改写',
  {
    url: 'https://www.google.com/search?q=dog',
    transition: 'typed',
    quals: [],
    prev: 'https://www.google.com/search?q=cat',
    settings: { engine: 'google', mode: 'ai' }
  },
  'https://www.google.com/search?q=dog&udm=50'
);

/* ---------- 5. 保留原域名 ---------- */

expectUrl(
  'keepHost：google.com.hk 保留本地域名',
  { url: 'https://www.google.com.hk/search?q=hello', settings: { engine: 'google', mode: 'ai', keepHost: true } },
  'https://www.google.com.hk/search?q=hello&udm=50'
);

expectUrl(
  'keepHost：cn.bing.com 保留本地域名',
  { url: 'https://cn.bing.com/search?q=hello', settings: { engine: 'bing', mode: 'ai', keepHost: true } },
  'https://cn.bing.com/copilotsearch?q=hello'
);

expectUrl(
  'keepHost 不跨引擎套用域名',
  { url: 'https://www.google.com.hk/search?q=hello', settings: { engine: 'bing', mode: 'ai', keepHost: true } },
  'https://www.bing.com/copilotsearch?q=hello'
);

expectUrl(
  'keepHost 关闭时统一用模板域名',
  { url: 'https://www.google.com.hk/search?q=hello', settings: { engine: 'google', mode: 'ai', keepHost: false } },
  'https://www.google.com/search?q=hello&udm=50'
);

/* ---------- 6. 编码与防打转 ---------- */

const enc = run({ url: 'https://www.google.com/search?q=a+b%26c', settings: { engine: 'google', mode: 'ai' } });
ok(enc.url === 'https://www.google.com/search?q=a%20b%26c&udm=50', '查询词重新编码（空格/&）', '实际: ' + enc.url);

const cn = run({ url: 'https://www.google.com/search?q=%E4%BD%A0%E5%A5%BD', settings: { engine: 'bing', mode: 'ai' } });
ok(cn.url === 'https://www.bing.com/copilotsearch?q=%E4%BD%A0%E5%A5%BD', '中文查询词编码', '实际: ' + cn.url);

expectSkip(
  '防打转：同一个改写动作重复触发要拦',
  {
    url: 'https://www.google.com/search?q=hello',
    settings: { engine: 'bing', mode: 'ai' },
    transition: 'link',
    quals: [],
    recent: [{ from: 'https://www.google.com/search?q=hello', url: 'https://www.bing.com/copilotsearch?q=hello', ts: 900 }]
  },
  'loop'
);

expectUrl(
  '地址栏输入不参与打转配对（连搜同一个词要正常改写）',
  {
    url: 'https://www.google.com/search?q=hello',
    settings: { engine: 'bing', mode: 'ai' },
    transition: 'generated',
    quals: ['from_address_bar'],
    recent: [{ from: 'https://www.google.com/search?q=hello', url: 'https://www.bing.com/copilotsearch?q=hello', ts: 900 }]
  },
  'https://www.bing.com/copilotsearch?q=hello'
);

expectSkip(
  '防打转：短时间内跳了太多次',
  {
    url: 'https://www.google.com/search?q=hello',
    settings: { engine: 'bing', mode: 'ai' },
    recent: [
      { url: 'https://x.test/1', ts: 900 },
      { url: 'https://x.test/2', ts: 910 },
      { url: 'https://x.test/3', ts: 920 },
      { url: 'https://x.test/4', ts: 930 }
    ]
  },
  'too-many'
);

ok(
  run({
    url: 'https://www.google.com/search?q=hello',
    settings: { engine: 'bing', mode: 'ai' },
    recent: [{ from: 'https://www.google.com/search?q=hello', url: 'https://www.bing.com/copilotsearch?q=hello', ts: 0 }],
    now: 20000
  }).url === 'https://www.bing.com/copilotsearch?q=hello',
  '过期的防打转记录不应阻止跳转'
);

/* ---------- 6b. 防打转不再误伤「同一句话再搜一次」 ---------- */

expectUrl(
  '6 秒内重复搜同一个词，仍然进 AI 模式',
  {
    url: 'https://www.google.com/search?q=hello',
    settings: { engine: 'google', mode: 'ai' },
    recent: [{ from: 'https://www.google.com/search?q=hello', url: 'https://www.google.com/search?q=hello&udm=50', ts: 900 }],
    now: 1000 + AIS.LOOP_WINDOW_MS
  },
  'https://www.google.com/search?q=hello&udm=50'
);

expectUrl(
  '从目标页跳回来访（记录里出现过该地址）不应被拦',
  {
    url: 'https://www.bing.com/search?q=hello',
    settings: { engine: 'bing', mode: 'ai' },
    recent: [{ from: 'https://www.bing.com/copilotsearch?q=hello', url: 'https://www.google.com/search?q=hello&udm=50', ts: 900 }],
    now: 1000
  },
  'https://www.bing.com/copilotsearch?q=hello'
);

ok(
  AIS.LOOP_WINDOW_MS <= 3000,
  '防打转窗口足够短，不会误伤正常回访',
  '实际: ' + AIS.LOOP_WINDOW_MS + 'ms'
);

/* ---------- 6c. 用户显式意图放行 ---------- */

expectSkip(
  '悬浮按钮「换 Bing」：意图登记后不被 unifyEngine 打回',
  {
    url: 'https://www.bing.com/copilotsearch?q=hello',
    transition: 'link',
    quals: [],
    prev: 'https://www.google.com/search?q=hello&udm=50',
    settings: { engine: 'google', mode: 'ai', unifyEngine: true },
    intent: { url: 'https://www.bing.com/copilotsearch?q=hello', ts: 990 }
  },
  'user-intent'
);

expectSkip(
  '右键菜单「用 Bing Copilot 搜索」不被拉回',
  {
    url: 'https://www.bing.com/copilotsearch?q=hello',
    transition: 'auto_bookmark',
    quals: [],
    prev: null,
    settings: { engine: 'google', mode: 'ai', unifyEngine: true },
    intent: { url: 'https://www.bing.com/copilotsearch?q=hello', ts: 995 }
  },
  'user-intent'
);

expectSkip(
  '意图即使在总开关关闭时也放行',
  {
    url: 'https://www.bing.com/copilotsearch?q=hello',
    settings: { enabled: false },
    intent: { url: 'https://www.bing.com/copilotsearch?q=hello', ts: 995 }
  },
  'user-intent'
);

const staleIntent = run({
  url: 'https://www.bing.com/copilotsearch?q=hello',
  settings: { engine: 'google', mode: 'ai' },
  intent: { url: 'https://www.bing.com/copilotsearch?q=hello', ts: 1000 - 31000 },
  now: 1000
});
ok(staleIntent.url === 'https://www.google.com/search?q=hello&udm=50', '过期意图不再放行', '实际: ' + (staleIntent.url || staleIntent.skip));

const otherIntent = run({
  url: 'https://www.bing.com/copilotsearch?q=other',
  settings: { engine: 'google', mode: 'ai' },
  intent: { url: 'https://www.bing.com/copilotsearch?q=hello', ts: 995 },
  now: 1000
});
ok(otherIntent.url === 'https://www.google.com/search?q=other&udm=50', '意图只对登记的地址生效', '实际: ' + (otherIntent.url || otherIntent.skip));

/* ---------- 7. 解析函数 ---------- */

const p1 = AIS.parseSearchURL('https://www.google.com.hk/search?q=x&udm=50');
ok(p1 && p1.engine === 'google' && p1.isAI === true && p1.q === 'x', '解析：google.com.hk + udm=50');

const p2 = AIS.parseSearchURL('https://cn.bing.com/search?q=x');
ok(p2 && p2.engine === 'bing' && p2.isAI === false, '解析：cn.bing.com 普通搜索');

const p3 = AIS.parseSearchURL('https://www.googleusercontent.com/x');
ok(p3 === null, '解析：googleusercontent.com 不是搜索引擎');

const p4 = AIS.parseSearchURL('https://www.bing.com/chat?q=hi');
ok(p4 && p4.kind === 'serp' && p4.isAI === true, '解析：bing /chat 视为 AI 模式');

/* ---------- 7b. 边界：首页判定与 udm 白名单 ---------- */

ok(AIS.parseSearchURL('https://www.google.com/search?q=x&start=0').kind === 'serp', 'start=0 视为第一页');
ok(AIS.parseSearchURL('https://www.bing.com/search?q=x&first=0').kind === 'serp', 'first=0 视为第一页');
ok(AIS.parseSearchURL('https://www.bing.com/search?q=x&first=1').kind === 'serp', 'first=1 视为第一页');
ok(AIS.parseSearchURL('https://www.google.com/search?q=x&udm=2').kind === 'vertical', 'udm=2 图片仍是垂直搜索');
ok(AIS.parseSearchURL('https://www.google.com/search?q=x&udm=99').kind === 'serp', '未知 udm 不再误判为垂直搜索');
ok(AIS.parseSearchURL('https://www.google.com/search?q=x&tbm=isch&udm=50').kind === 'vertical', 'tbm 优先于 udm');

/* ---------- 7c. 参数保留 ---------- */

const kept = run({
  url: 'https://www.bing.com/search?q=hello&hl=zh-CN&gl=cn&form=QBLH',
  settings: { engine: 'google', mode: 'ai', keepParams: true }
});
ok(kept.url === 'https://www.google.com/search?q=hello&udm=50&hl=zh-CN&gl=cn', '改写时保留 hl/gl，丢弃 form', '实际: ' + kept.url);

const dropped = run({
  url: 'https://www.bing.com/search?q=hello&hl=zh-CN',
  settings: { engine: 'google', mode: 'ai', keepParams: false }
});
ok(dropped.url === 'https://www.google.com/search?q=hello&udm=50', 'keepParams=false 时不带参数', '实际: ' + dropped.url);

ok(AIS.keptParams('https://www.google.com/search?q=x&hl=zh-CN&evil=1') === 'hl=zh-CN', 'keptParams 只挑白名单参数');

/* ---------- 8. 设置规范化 ---------- */

const bad = AIS.normalizeSettings({ engine: 'baidu', mode: 'x', templates: { googleAI: 'not-a-url' } });
ok(bad.engine === 'google' && bad.mode === 'ai' && bad.templates.googleAI.indexOf('udm=50') > 0, '脏设置被兜底');
ok(AIS.normalizeSettings(null).enabled === true, '空设置给出默认值');

ok(AIS.normalizeSettings({ enabled: '0' }).enabled === false, "bool：字符串 '0' 视为 false");
ok(AIS.normalizeSettings({ enabled: '' }).enabled === false, 'bool：空字符串视为 false');
ok(AIS.normalizeSettings({ enabled: 'no' }).enabled === false, "bool：'no' 视为 false");
ok(AIS.normalizeSettings({ enabled: 'true' }).enabled === true, "bool：'true' 视为 true");
ok(AIS.normalizeSettings({ enabled: 0 }).enabled === false, 'bool：数字 0 视为 false');
ok(AIS.normalizeSettings(null).keepParams === true, 'keepParams 默认开启');

/* ---------- 输出 ---------- */

console.log('');
if (fails.length === 0) {
  console.log('全部通过：' + pass + ' 项');
} else {
  console.log('通过 ' + pass + ' 项，失败 ' + fails.length + ' 项：');
  fails.forEach((f) => console.log('  ✗ ' + f));
  process.exitCode = 1;
}
