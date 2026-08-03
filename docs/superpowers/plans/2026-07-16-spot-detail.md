# 推荐点种草详情弹层 + spotDetail 云函数 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在路线详情页点某个推荐点(沿途停靠/到达后玩乐)弹出底部图文种草详情,看完可直接导航过去;详情由新增的 spotDetail 云函数用 DeepSeek Flash 按需生成,前端本地缓存。

**Architecture:** 新增零依赖云函数 `spotDetail`(结构照搬 recommendDest:http.js/config.js/deepseek.js + 纯逻辑 detail.js + index.js),点击时生成一次详情返回。缓存放前端 `wx.setStorageSync`,命中就不调云函数。全项目 AI 模型默认切到 `deepseek-v4-flash`。

**Tech Stack:** 微信小程序(WXML/WXSS/JS) + 微信云开发云函数(Node 内置 https,零依赖) + DeepSeek Chat Completions(OpenAI 兼容,response_format json_object)。

---

## 文件结构

**新增(云函数 spotDetail,与 recommendDest 目录结构一致):**
- `cloudfunctions/spotDetail/package.json` — 零依赖声明
- `cloudfunctions/spotDetail/config.js` — 密钥/模型(默认 flash),只读环境变量
- `cloudfunctions/spotDetail/http.js` — HTTPS 封装(与现有 http.js 逐字一致)
- `cloudfunctions/spotDetail/detail.js` — **纯逻辑**:system prompt、user payload、字段归一化(可单测,无 IO)
- `cloudfunctions/spotDetail/deepseek.js` — 调 DeepSeek 拿原始 JSON(IO,不单测)
- `cloudfunctions/spotDetail/index.js` — main:调 askDetail → normalizeDetail → 返回
- `cloudfunctions/spotDetail/test/detail.test.js` — 纯逻辑单测(node 内置 assert,零依赖)

**修改:**
- `cloudfunctions/planRoute/config.js:10` — 模型默认改 flash
- `cloudfunctions/recommendDest/config.js:8` — 模型默认改 flash
- `pages/route-detail/route-detail.js` — 缓存 helper + 弹层状态/交互
- `pages/route-detail/route-detail.wxml` — 底部详情弹层
- `pages/route-detail/route-detail.wxss` — 弹层样式

**边界:** spotDetail 只负责"生成一次详情",不判断缓存;是否命中缓存由前端决定要不要发起调用。detail.js 只做纯数据变换,不碰网络。

---

### Task 1: 全局 AI 模型默认切到 Flash

**Files:**
- Modify: `cloudfunctions/planRoute/config.js:10`
- Modify: `cloudfunctions/recommendDest/config.js:8`

- [ ] **Step 1: 改 planRoute 模型默认值**

把 `cloudfunctions/planRoute/config.js` 第 10 行:

```js
  DEEPSEEK_MODEL: process.env.DEEPSEEK_MODEL || 'deepseek-v4-pro',
```

改为(默认 flash,并保留 Pro 作为 2.0 深度模式的环境变量口子):

```js
  // 默认 flash：本项目 AI 场景重表达/常识/稳定 JSON，不需要深度推理，flash 更快更省更不易超时。
  DEEPSEEK_MODEL: process.env.DEEPSEEK_MODEL || 'deepseek-v4-flash',
  // 2.0「深度攻略模式」预留：需要时手动切 Pro，当前不调用。
  DEEPSEEK_PRO_MODEL: process.env.DEEPSEEK_PRO_MODEL || 'deepseek-v4-pro',
```

- [ ] **Step 2: 改 recommendDest 模型默认值**

把 `cloudfunctions/recommendDest/config.js` 第 8 行:

```js
  DEEPSEEK_MODEL: process.env.DEEPSEEK_MODEL || 'deepseek-v4-pro'
```

改为:

```js
  DEEPSEEK_MODEL: process.env.DEEPSEEK_MODEL || 'deepseek-v4-flash',
  DEEPSEEK_PRO_MODEL: process.env.DEEPSEEK_PRO_MODEL || 'deepseek-v4-pro'
```

- [ ] **Step 3: 语法检查**

Run: `node --check cloudfunctions/planRoute/config.js && node --check cloudfunctions/recommendDest/config.js && echo OK`
Expected: 输出 `OK`(无语法错误)

- [ ] **Step 4: 提交**

```bash
git add cloudfunctions/planRoute/config.js cloudfunctions/recommendDest/config.js
git commit -m "chore: AI 模型默认切到 deepseek-v4-flash，保留 Pro 环境变量口子"
```

---

### Task 2: 搭 spotDetail 云函数骨架(零依赖)

**Files:**
- Create: `cloudfunctions/spotDetail/package.json`
- Create: `cloudfunctions/spotDetail/config.js`
- Create: `cloudfunctions/spotDetail/http.js`

- [ ] **Step 1: 建 package.json**

`cloudfunctions/spotDetail/package.json`:

```json
{
  "name": "spotDetail",
  "version": "1.0.0",
  "description": "推荐点种草详情：DeepSeek Flash 生成图文简介（零依赖）",
  "main": "index.js",
  "dependencies": {}
}
```

- [ ] **Step 2: 建 config.js(只读环境变量,默认 flash)**

`cloudfunctions/spotDetail/config.js`:

```js
// config.js — 服务端密钥（仅云函数内使用）。只从环境变量读，代码里不留明文。
// 环境变量在 [腾讯云控制台 → 云开发 → 云函数 spotDetail → 函数配置 → 环境变量] 配置：
//   DEEPSEK_KEY（注意少一个 E，也兼容 DEEPSEEK_KEY）
module.exports = {
  DEEPSEEK_KEY: process.env.DEEPSEEK_KEY || process.env.DEEPSEK_KEY || '',
  DEEPSEEK_BASE: process.env.DEEPSEEK_BASE || 'https://api.deepseek.com',
  DEEPSEEK_MODEL: process.env.DEEPSEEK_MODEL || 'deepseek-v4-flash'
};
```

- [ ] **Step 3: 建 http.js(与现有 http.js 逐字一致)**

`cloudfunctions/spotDetail/http.js`:

```js
// http.js —— 极简 HTTPS 请求封装（Node 内置 https，无需依赖）
const https = require('https');
const { URL } = require('url');

function httpGet(urlStr, timeoutMs = 7000) {
  return new Promise((resolve, reject) => {
    const req = https.get(urlStr, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        try { resolve(JSON.parse(data)); }
        catch (e) { reject(new Error('返回非JSON: ' + data.slice(0, 200))); }
      });
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`请求超时 ${timeoutMs}ms`)));
    req.on('error', reject);
  });
}

function httpPostJson(urlStr, body, headers = {}, timeoutMs = 18000) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const payload = JSON.stringify(body);
    const req = https.request({
      hostname: u.hostname,
      path: u.pathname + u.search,
      method: 'POST',
      headers: Object.assign({
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload)
      }, headers)
    }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        try { resolve(JSON.parse(data)); }
        catch (e) { reject(new Error('返回非JSON: ' + data.slice(0, 200))); }
      });
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`请求超时 ${timeoutMs}ms`)));
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

module.exports = { httpGet, httpPostJson };
```

- [ ] **Step 4: 语法检查**

Run: `node --check cloudfunctions/spotDetail/config.js && node --check cloudfunctions/spotDetail/http.js && echo OK`
Expected: 输出 `OK`

- [ ] **Step 5: 提交**

```bash
git add cloudfunctions/spotDetail/package.json cloudfunctions/spotDetail/config.js cloudfunctions/spotDetail/http.js
git commit -m "feat(spotDetail): 云函数骨架，零依赖 + 环境变量配置"
```

---

### Task 3: spotDetail 纯逻辑 detail.js(TDD)

**Files:**
- Test: `cloudfunctions/spotDetail/test/detail.test.js`
- Create: `cloudfunctions/spotDetail/detail.js`

- [ ] **Step 1: 先写失败测试**

`cloudfunctions/spotDetail/test/detail.test.js`:

```js
// 纯逻辑单测：node 内置 assert，零依赖。运行: node cloudfunctions/spotDetail/test/detail.test.js
const assert = require('assert');
const { normalizeDetail, buildUserPayload, buildSystemPrompt } = require('../detail.js');

function run(name, fn) {
  try { fn(); console.log('PASS ' + name); }
  catch (e) { console.error('FAIL ' + name + ': ' + e.message); process.exitCode = 1; }
}

// 1. 完整字段：原样保留
run('normalizeDetail 完整字段', () => {
  const raw = {
    title: '温汤温泉', slogan: '骑完山路最舒服的一站',
    intro: '富硒温泉，适合返程前泡一泡。', highlights: ['富硒水质', '露天池'],
    stayTime: '1~2小时', bestTime: '傍晚', tips: '带泳衣'
  };
  const d = normalizeDetail(raw, { name: '温汤温泉', desc: '富硒温泉' });
  assert.strictEqual(d.title, '温汤温泉');
  assert.strictEqual(d.slogan, '骑完山路最舒服的一站');
  assert.strictEqual(d.intro, '富硒温泉，适合返程前泡一泡。');
  assert.deepStrictEqual(d.highlights, ['富硒水质', '露天池']);
  assert.strictEqual(d.stayTime, '1~2小时');
  assert.strictEqual(d.bestTime, '傍晚');
  assert.strictEqual(d.tips, '带泳衣');
});

// 2. 空对象：title 用 name，intro 用 desc 兜底，其余空
run('normalizeDetail 空对象逐字段降级', () => {
  const d = normalizeDetail({}, { name: '明月山', desc: '登山栈道是核心体验' });
  assert.strictEqual(d.title, '明月山');
  assert.strictEqual(d.intro, '登山栈道是核心体验');
  assert.strictEqual(d.slogan, '');
  assert.deepStrictEqual(d.highlights, []);
  assert.strictEqual(d.stayTime, '');
  assert.strictEqual(d.tips, '');
});

// 3. highlights 非数组 → []
run('normalizeDetail highlights 非数组', () => {
  const d = normalizeDetail({ highlights: '不是数组' }, { name: 'x', desc: '' });
  assert.deepStrictEqual(d.highlights, []);
});

// 4. highlights 超 5 个 + 含非字符串/空白 → 过滤并截断到 5
run('normalizeDetail highlights 过滤截断', () => {
  const d = normalizeDetail(
    { highlights: ['a', 'b', '  ', 3, 'c', 'd', 'e', 'f'] },
    { name: 'x', desc: '' }
  );
  assert.deepStrictEqual(d.highlights, ['a', 'b', 'c', 'd', 'e']);
});

// 5. buildUserPayload：kind 映射成中文类型标签
run('buildUserPayload kind 映射', () => {
  const payload = JSON.parse(buildUserPayload({ name: '某馆子', kind: 'food', desc: '', destName: '明月山', originName: '新余' }));
  assert.strictEqual(payload['类型'], '美食');
  assert.strictEqual(payload['地点'], '某馆子');
  assert.strictEqual(payload['所在路线目的地'], '明月山');
});

// 6. buildUserPayload：未知 kind 默认「景点」
run('buildUserPayload 未知 kind 默认景点', () => {
  const payload = JSON.parse(buildUserPayload({ name: 'x', kind: undefined, desc: '', destName: '', originName: '' }));
  assert.strictEqual(payload['类型'], '景点');
});

// 7. system prompt 要求输出规定字段
run('buildSystemPrompt 含关键字段名', () => {
  const p = buildSystemPrompt();
  ['intro', 'highlights', 'stayTime', 'bestTime', 'tips'].forEach((k) => {
    assert.ok(p.includes(k), '缺少字段说明: ' + k);
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node cloudfunctions/spotDetail/test/detail.test.js`
Expected: FAIL,报 `Cannot find module '../detail.js'`(detail.js 还没建)

- [ ] **Step 3: 写最小实现**

`cloudfunctions/spotDetail/detail.js`:

```js
// detail.js —— spotDetail 纯逻辑：prompt 构造 + 字段归一化。无 IO，可单测。
const KIND_LABEL = { food: '美食', gas: '加油站', town: '古镇', scenery: '景点' };

// 给 DeepSeek 的系统指令：摩旅视角种草，输出固定 JSON 结构
function buildSystemPrompt() {
  return '你是骑行中国多年的资深摩旅领队，熟悉各地人文自然景观与地道美食。' +
    '用户正骑摩托车在一条路线上，会经过或到达某个点，想快速判断这个点值不值得停下来玩。' +
    '请针对这一个具体地点，用摩旅视角写一段有画面感、能种草的介绍，别写百科腔。' +
    '输出 JSON：' +
    '{"title":"地点名",' +
    '"slogan":"一句话钩子(15字内)",' +
    '"intro":"为什么值得去、到那看什么、适合怎么玩(120~200字，摩旅视角)",' +
    '"highlights":["看点标签(4-8字)","最多5个"],' +
    '"stayTime":"建议停留时长(如30分钟/1~2小时/半天)",' +
    '"bestTime":"适合什么时间去(如清晨/傍晚/返程前)",' +
    '"tips":"一条实用小提醒(30字内，没有就空字符串)"}。' +
    '只写真实存在的信息，不确定的不要编造。';
}

// 把点的上下文压成 user 内容
function buildUserPayload(ctx) {
  return JSON.stringify({
    地点: ctx.name || '',
    类型: KIND_LABEL[ctx.kind] || '景点',
    已有理由: ctx.desc || '',
    所在路线目的地: ctx.destName || '',
    出发地: ctx.originName || ''
  });
}

// 把 AI 返回的原始对象归一化成前端可直接渲染的 detail；逐字段降级。
function normalizeDetail(raw, ctx) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const c = ctx || {};
  const highlights = Array.isArray(r.highlights)
    ? r.highlights.filter((x) => typeof x === 'string' && x.trim()).slice(0, 5)
    : [];
  const str = (v) => (typeof v === 'string' && v.trim() ? v : '');
  return {
    title: str(r.title) || c.name || '',
    slogan: str(r.slogan),
    intro: str(r.intro) || c.desc || '',
    highlights,
    stayTime: str(r.stayTime),
    bestTime: str(r.bestTime),
    tips: str(r.tips)
  };
}

module.exports = { KIND_LABEL, buildSystemPrompt, buildUserPayload, normalizeDetail };
```

- [ ] **Step 4: 运行测试确认通过**

Run: `node cloudfunctions/spotDetail/test/detail.test.js`
Expected: 7 行全部 `PASS`,退出码 0

- [ ] **Step 5: 提交**

```bash
git add cloudfunctions/spotDetail/detail.js cloudfunctions/spotDetail/test/detail.test.js
git commit -m "feat(spotDetail): 纯逻辑 detail.js（prompt + 字段归一化）+ 单测"
```

---

### Task 4: spotDetail deepseek.js + index.js 编排

**Files:**
- Create: `cloudfunctions/spotDetail/deepseek.js`
- Create: `cloudfunctions/spotDetail/index.js`

- [ ] **Step 1: 建 deepseek.js(10s 超时)**

`cloudfunctions/spotDetail/deepseek.js`:

```js
// deepseek.js —— 调 DeepSeek 拿单点详情的原始 JSON（IO 层）
const { httpPostJson } = require('./http.js');
const { DEEPSEEK_KEY, DEEPSEEK_BASE, DEEPSEEK_MODEL } = require('./config.js');
const { buildSystemPrompt, buildUserPayload } = require('./detail.js');

// 返回解析后的原始对象；失败/超时/无内容返回 null（由 index 决定降级）
async function askDetail(ctx) {
  try {
    const res = await httpPostJson(
      `${DEEPSEEK_BASE}/chat/completions`,
      {
        model: DEEPSEEK_MODEL,
        messages: [
          { role: 'system', content: buildSystemPrompt() },
          { role: 'user', content: buildUserPayload(ctx) }
        ],
        response_format: { type: 'json_object' },
        temperature: 0.8,
        max_tokens: 900
      },
      { Authorization: `Bearer ${DEEPSEEK_KEY}` },
      10000
    );
    const content = res.choices && res.choices[0] && res.choices[0].message.content;
    if (!content) return null;
    return JSON.parse(content);
  } catch (e) {
    console.error('[spotDetail deepseek] 调用失败', e.message);
    return null;
  }
}

module.exports = { askDetail };
```

- [ ] **Step 2: 建 index.js**

`cloudfunctions/spotDetail/index.js`:

```js
// cloudfunctions/spotDetail/index.js —— 推荐点种草详情（功能1增强）
// 单点按需生成：DeepSeek Flash 出 JSON → 归一化 → 返回。缓存由前端负责。
const { askDetail } = require('./deepseek.js');
const { normalizeDetail } = require('./detail.js');

exports.main = async (event) => {
  const { name, kind, desc, destName, originName } = event || {};
  if (!name) return { ok: false, msg: '缺少地点名' };
  try {
    const raw = await askDetail({ name, kind, desc, destName, originName });
    if (!raw) return { ok: false, msg: 'AI 未返回介绍' };
    return { ok: true, detail: normalizeDetail(raw, { name, desc }) };
  } catch (e) {
    console.error('[spotDetail] 出错', e);
    return { ok: false, msg: e.message };
  }
};
```

- [ ] **Step 3: 语法检查全部 spotDetail 文件**

Run: `node --check cloudfunctions/spotDetail/deepseek.js && node --check cloudfunctions/spotDetail/index.js && echo OK`
Expected: 输出 `OK`

- [ ] **Step 4: 回归纯逻辑单测(确保没被带坏)**

Run: `node cloudfunctions/spotDetail/test/detail.test.js`
Expected: 7 行 `PASS`

- [ ] **Step 5: 提交**

```bash
git add cloudfunctions/spotDetail/deepseek.js cloudfunctions/spotDetail/index.js
git commit -m "feat(spotDetail): deepseek 调用 + index 编排，10s 超时"
```

---

### Task 5: 部署 spotDetail + 配环境变量 + 重部署另两个云函数(用户执行)

> 此任务含云端操作和密钥,由**用户在微信开发者工具/腾讯云控制台**完成。云函数目录零依赖、config 无明文,CLI 部署也可用但历史上不稳(签名/Updating 状态),优先用开发者工具右键部署。

- [ ] **Step 1: 上传 spotDetail 云函数**

在微信开发者工具左侧 `cloudfunctions/spotDetail` 目录上右键 →「上传并部署:云端安装依赖」(零依赖,秒完成)。

- [ ] **Step 2: 给 spotDetail 配环境变量**

腾讯云控制台 → 云开发 → 云函数 → spotDetail → 函数配置 → 环境变量,新增:
- `DEEPSEK_KEY` = 你的 DeepSeek key(注意少一个 E,与另两个函数一致)
- (可选)`DEEPSEEK_MODEL` = `deepseek-v4-flash`(不填也默认 flash)

spotDetail 不需要 `AMAP_KEY`,不碰云数据库。

- [ ] **Step 3: 重新部署 planRoute / recommendDest(让 flash 生效)**

对 `cloudfunctions/planRoute` 和 `cloudfunctions/recommendDest` 分别右键「上传并部署」。若提示"函数处于 Updating 状态",等约 30s 再重试。

- [ ] **Step 4: 云端冒烟(可选)**

在开发者工具「云开发 → 云函数 → spotDetail → 云端测试」,传入:

```json
{ "name": "明月山国家级风景名胜区", "kind": "scenery", "desc": "登山栈道与山景是核心体验", "destName": "宜春明月山", "originName": "新余" }
```

Expected: 返回 `{ ok: true, detail: { title, slogan, intro, highlights, stayTime, bestTime, tips } }`,intro 有 100+ 字。

---

### Task 6: 前端缓存 helper + 弹层交互(route-detail.js)

**Files:**
- Modify: `pages/route-detail/route-detail.js`(顶部加常量/helper;data 加字段;改 onFocusStop/onFocusExp;新增 openDetailFor/closeDetail/onNavDetail)

- [ ] **Step 1: 顶部加缓存 helper 与版本常量**

在 `pages/route-detail/route-detail.js` 顶部,`const app = getApp();`(第 3 行)之后插入:

```js
// —— 推荐点详情前端本地缓存 ——
// key 带版本段：以后 detail 结构变了就 bump DETAIL_VERSION，旧缓存自然不命中。
const DETAIL_VERSION = 1;
function spotCacheKey(kind, name) {
  return 'spotDetail:v' + DETAIL_VERSION + ':' + (kind || 'scenery') + '_' + name;
}
function readSpotCache(kind, name) {
  try {
    const v = wx.getStorageSync(spotCacheKey(kind, name));
    return v && v.detail ? v.detail : null;
  } catch (e) { return null; }
}
function writeSpotCache(kind, name, detail) {
  try { wx.setStorageSync(spotCacheKey(kind, name), { detail, ts: Date.now() }); }
  catch (e) { /* 存满/异常忽略，下次重新生成 */ }
}
// 弹层封面 emoji（无真实图片，用类型区分）
const DETAIL_EMOJI = { scenery: '🏔️', food: '🍜', town: '🏘️', gas: '⛽' };
```

- [ ] **Step 2: data 里加弹层状态字段**

把 `data` 里的 `focusedMarkerId: null` 那一行(第 94 行附近)替换为:

```js
    focusedMarkerId: null,  // 当前聚焦的地图点
    // —— 推荐点详情弹层 ——
    detailVisible: false,
    detailLoading: false,
    detail: null,           // spotDetail 返回的 detail
    detailTarget: null,     // 当前点 {name,kind,latitude,longitude} 供弹层内导航
    detailEmoji: '🏔️'      // 封面 emoji（按类型）
```

- [ ] **Step 3: 改 onFocusStop / onFocusExp,让点卡片同时飞点+开弹层**

把现有 `onFocusStop` 和 `onFocusExp`(第 291-300 行附近)整体替换为:

```js
  // 点沿途站卡片：地图飞到该点 + 打开种草详情弹层
  onFocusStop(e) {
    const s = this.data.currentRoute.waypoints[Number(e.currentTarget.dataset.index)];
    this.openDetailFor(s);
  },
  // 点体验点卡片：地图飞到该点 + 打开种草详情弹层
  onFocusExp(e) {
    const s = this.data.currentRoute.experiences[Number(e.currentTarget.dataset.index)];
    this.openDetailFor(s);
  },

  // 打开某个推荐点的详情弹层：先飞地图，再查本地缓存，命中直接渲染，否则调 spotDetail
  openDetailFor(s) {
    if (!s || !s.name) return;
    this.focusOn(s);
    const kind = s.type || 'scenery';
    // 加油站是纯工具信息，不做种草详情，只飞地图
    if (kind === 'gas') return;
    const target = { name: s.name, kind, latitude: s.latitude, longitude: s.longitude };
    const emoji = DETAIL_EMOJI[kind] || '🏔️';

    const cached = readSpotCache(kind, s.name);
    if (cached) {
      this.setData({ detailVisible: true, detailLoading: false, detail: cached, detailTarget: target, detailEmoji: emoji });
      return;
    }
    this.setData({ detailVisible: true, detailLoading: true, detail: null, detailTarget: target, detailEmoji: emoji });
    callFunction('spotDetail', {
      name: s.name, kind, desc: s.desc || '',
      destName: this.destName, originName: this.originName
    }).then((res) => {
      const detail = res.detail;
      writeSpotCache(kind, s.name, detail);
      this.setData({ detailLoading: false, detail });
    }).catch(() => {
      // AI 失败/网络失败：降级，用原 desc 当介绍，仍可导航
      this.setData({
        detailLoading: false,
        detail: {
          title: s.name, slogan: '', highlights: [], stayTime: '', bestTime: '', tips: '',
          intro: s.desc || '暂时没拿到更详细的介绍，可直接导航过去看看。'
        }
      });
    });
  },

  // 关闭详情弹层
  closeDetail() {
    this.setData({ detailVisible: false });
  },

  // 弹层内「导航过去」
  onNavDetail() {
    const t = this.data.detailTarget;
    if (!t || !t.latitude) return;
    wx.openLocation({ latitude: t.latitude, longitude: t.longitude, name: t.name, scale: 14 });
  },
```

- [ ] **Step 4: 语法检查**

Run: `node --check pages/route-detail/route-detail.js && echo OK`
Expected: 输出 `OK`

- [ ] **Step 5: 提交**

```bash
git add pages/route-detail/route-detail.js
git commit -m "feat(route-detail): 点卡片开种草详情弹层 + 前端本地缓存 + 弹层内导航"
```

---

### Task 7: 前端弹层 WXML + WXSS

**Files:**
- Modify: `pages/route-detail/route-detail.wxml`(在 `.page` 内、`</scroll-view>` 之后插入弹层)
- Modify: `pages/route-detail/route-detail.wxss`(追加弹层样式)

- [ ] **Step 1: 加弹层 WXML**

在 `pages/route-detail/route-detail.wxml` 中,`</scroll-view>`(第 125 行)之后、最外层 `</view>`(第 126 行)之前,插入:

```html
  <!-- 推荐点种草详情弹层 -->
  <view class="detail-mask" wx:if="{{detailVisible}}" bindtap="closeDetail"></view>
  <view class="detail-panel" wx:if="{{detailVisible}}">
    <view class="detail-cover {{detailTarget.kind}}">
      <text class="detail-cover-emoji">{{detailEmoji}}</text>
      <view class="detail-cover-close" catchtap="closeDetail">✕</view>
    </view>

    <view class="detail-loading" wx:if="{{detailLoading}}">
      <view class="loading-spinner"></view>
      <text>AI 正在生成介绍…</text>
    </view>

    <scroll-view class="detail-body" scroll-y wx:if="{{!detailLoading && detail}}">
      <view class="detail-title">{{detail.title}}</view>
      <view class="detail-slogan" wx:if="{{detail.slogan}}">{{detail.slogan}}</view>
      <view class="detail-intro">{{detail.intro}}</view>
      <view class="detail-chips" wx:if="{{detail.highlights.length > 0}}">
        <text class="detail-chip" wx:for="{{detail.highlights}}" wx:key="*this">{{item}}</text>
      </view>
      <view class="detail-meta" wx:if="{{detail.stayTime}}"><text class="detail-meta-k">建议停留</text>{{detail.stayTime}}</view>
      <view class="detail-meta" wx:if="{{detail.bestTime}}"><text class="detail-meta-k">最佳时间</text>{{detail.bestTime}}</view>
      <view class="detail-tip" wx:if="{{detail.tips}}">💡 {{detail.tips}}</view>
    </scroll-view>

    <view class="detail-actions">
      <button class="btn-primary detail-nav" catchtap="onNavDetail">导航过去</button>
      <button class="detail-cancel" catchtap="closeDetail">收起</button>
    </view>
  </view>
```

- [ ] **Step 2: 加弹层 WXSS**

在 `pages/route-detail/route-detail.wxss` 末尾追加:

```css
/* 推荐点种草详情弹层 */
.detail-mask {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.45);
  z-index: 20;
}
.detail-panel {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  max-height: 80vh;
  background: var(--bg);
  border-radius: 28rpx 28rpx 0 0;
  z-index: 21;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.detail-cover {
  height: 160rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  position: relative;
}
.detail-cover.scenery { background: linear-gradient(135deg, #3a9e6e, #2c7a54); }
.detail-cover.food { background: linear-gradient(135deg, #e8862e, #c76a17); }
.detail-cover.town { background: linear-gradient(135deg, #9b59b6, #7d3f97); }
.detail-cover.gas { background: linear-gradient(135deg, #8a8a8a, #6f6f6f); }
.detail-cover-emoji { font-size: 72rpx; }
.detail-cover-close {
  position: absolute;
  top: 20rpx;
  right: 24rpx;
  width: 52rpx;
  height: 52rpx;
  line-height: 52rpx;
  text-align: center;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.25);
  color: #fff;
  font-size: 28rpx;
}
.detail-loading {
  padding: 60rpx 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 20rpx;
  color: var(--text-2);
  font-size: 26rpx;
}
.detail-body {
  padding: 28rpx;
  flex: 1;
}
.detail-title {
  font-size: 36rpx;
  font-weight: 700;
}
.detail-slogan {
  font-size: 26rpx;
  color: var(--primary);
  margin-top: 8rpx;
}
.detail-intro {
  font-size: 28rpx;
  line-height: 1.75;
  color: var(--text);
  margin-top: 20rpx;
}
.detail-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  margin-top: 22rpx;
}
.detail-chip {
  font-size: 22rpx;
  color: var(--primary);
  background: rgba(233, 69, 96, 0.1);
  padding: 6rpx 18rpx;
  border-radius: 999rpx;
}
.detail-meta {
  font-size: 26rpx;
  color: var(--text);
  margin-top: 16rpx;
}
.detail-meta-k {
  color: var(--text-2);
  margin-right: 16rpx;
}
.detail-tip {
  font-size: 25rpx;
  color: var(--text-2);
  background: #fff7e6;
  border-radius: 12rpx;
  padding: 16rpx 20rpx;
  margin-top: 22rpx;
  line-height: 1.6;
}
.detail-actions {
  display: flex;
  gap: 16rpx;
  padding: 20rpx 28rpx calc(20rpx + env(safe-area-inset-bottom));
}
.detail-nav {
  flex: 1;
  margin: 0;
}
.detail-cancel {
  width: 180rpx;
  background: #f0f0f2;
  color: var(--text);
  margin: 0;
}
```

- [ ] **Step 3: 提交**

```bash
git add pages/route-detail/route-detail.wxml pages/route-detail/route-detail.wxss
git commit -m "feat(route-detail): 种草详情底部弹层 WXML + 样式（类型渐变封面）"
```

---

### Task 8: 编译粗筛 + 真机/模拟器验证

**Files:** 无(验证 + 收尾)

- [ ] **Step 1: 编译粗筛(auto-preview)**

先确认微信开发者工具正在运行且开了「设置→安全→服务端口」,问用户当前端口号(每次可能变),记为 `<PORT>`。

Run: `cd "/d/software/weixindeveloptool" && ./node.exe cli.js auto-preview --project "d:/yingyongkaifa/motorcycle-touring" --port <PORT> 2>&1 | head -60`
Expected: 出现 `✔ auto-preview`(编译通过)。若报编译错误,回到对应文件修正。

- [ ] **Step 2: 模拟器肉眼验证(用户操作,逐条确认)**

在开发者工具模拟器里打开一条路线详情,确认:
- 点「沿途停靠」某个卡片主体 → 底部弹层弹出,先显示"AI 正在生成介绍…",几秒后填入标题/介绍/看点标签/停留时间。
- 点「到达后玩乐」某个卡片 → 同样弹出详情。
- 弹层里点「导航过去」→ 打开微信地图导航到该点。
- 卡片上原有的「导航到这一站 →」按钮 → 直接导航,**不**弹出详情(catchtap 生效)。
- 再次点同一个点 → 几乎秒开、无 loading(本地缓存命中)。
- 加油站类停靠点 → 点卡片只飞地图、不弹详情。

- [ ] **Step 3: 若前面步骤有改动则补提交**

```bash
git add -A
git commit -m "fix(route-detail): 详情弹层联调修正"
```

(无改动则跳过)

- [ ] **Step 4: 推送到远端**

```bash
git push
```

Expected: 推送成功到 `origin/main`(`https://github.com/jaysmile98979/motoke.git`)。

---

## 交付验收标准

- 点沿途/到达后玩乐的推荐点 → 底部弹层显示 AI 图文种草介绍(标题、钩子、120~200 字介绍、看点标签、停留/时间、小提醒)。
- 弹层内可一键导航;卡片原导航按钮不误触发弹层。
- 同一点二次点开走本地缓存,几乎秒开。
- AI 失败时弹层降级(用原一句话理由当介绍)且仍可导航,不白屏。
- 三个云函数默认使用 `deepseek-v4-flash`。
- 全程零新增依赖,不新建云数据库集合。
