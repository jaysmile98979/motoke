# 游记模块 · 第一期（核心闭环）实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 从已有路线一键生成游记——用户传照片+短标签+感受，DeepSeek Flash 写成第一人称游记全文，存云数据库+云存储，游记 tab 里列表/详情/编辑/删除。

**Architecture:** 新增零依赖云函数 `genTravelogue`（只做「调 AI 写全文」一件事，纯逻辑部分 TDD）。照片直传云存储、游记写云数据库都在前端（`wx.cloud` SDK），云函数不碰照片。新增 3 个页面（列表 tab / 详情 / 生成），收藏页与路线详情页加「生成游记」入口。

**Tech Stack:** 微信云开发（云数据库 travelogues + 云存储 + 云函数）+ DeepSeek V4 Flash（Node 内置 https，零依赖）+ 微信小程序前端。

---

## 文件结构

**新增云函数 `cloudfunctions/genTravelogue/`：**
- `package.json` — 零依赖
- `config.js` — DeepSeek 密钥/模型（照搬 spotDetail）
- `http.js` — HTTPS 封装（照搬 spotDetail）
- `travelogue.js` — 纯逻辑：`buildSystemPrompt` / `buildUserPayload` / `normalizeArticle`（含降级）。可单测
- `deepseek.js` — IO：调 DeepSeek 拿原始 JSON
- `index.js` — 编排：调 AI → 归一化 → 返回
- `test/travelogue.test.js` — 纯逻辑单测

**新增前端页面：**
- `pages/travelogues/` — 游记列表（tab 入口）：travelogues.{js,wxml,wxss,json}
- `pages/travelogue-detail/` — 详情+编辑+删除：travelogue-detail.{js,wxml,wxss,json}
- `pages/travelogue-create/` — 生成页：travelogue-create.{js,wxml,wxss,json}

**修改：**
- `app.json` — pages 加 3 个页面；tabBar.list 加「游记」
- `pages/route-detail/route-detail.js` + `.wxml` — 加「生成游记」入口
- `pages/favorites/favorites.js` + `.wxml` — 每张卡片加「生成游记」入口

**用户在云开发控制台配合（非代码）：** 建集合 `travelogues`（仅创建者可读写）；给 `genTravelogue` 配 `DEEPSEK_KEY`；部署 `genTravelogue`。见 Task 9。

**数据契约（贯穿全程，各任务共用）：**
- 云函数入参：`{ destName, originName, routeBrief:{distance,duration,waypoints:[{name,desc}],aiComment}, photoCaptions:[string], feeling:string }`
- 云函数出参：`{ ok:true, title, content }`（失败/降级也返回 ok:true + 基础版）
- 数据库文档：`{ title, content, destName, originName, routeBrief, photos:[{fileID,caption}], createdAt }`（`_id`/`_openid` 云端自动）

---
### Task 1: genTravelogue 云函数骨架（零依赖 + 密钥 + HTTP）

**Files:**
- Create: `cloudfunctions/genTravelogue/package.json`
- Create: `cloudfunctions/genTravelogue/config.js`
- Create: `cloudfunctions/genTravelogue/http.js`

- [ ] **Step 1: package.json（零依赖）**

```json
{
  "name": "genTravelogue",
  "version": "1.0.0",
  "description": "游记全文生成：DeepSeek Flash 把路线+标签+感受写成第一人称游记（零依赖）",
  "main": "index.js",
  "dependencies": {}
}
```

- [ ] **Step 2: config.js（照搬 spotDetail，只读环境变量）**

```js
// config.js — 服务端密钥（仅云函数内使用）。只从环境变量读，代码里不留明文。
// 环境变量在 [云开发 → 云函数 genTravelogue → 环境变量] 配置：DEEPSEK_KEY（少一个 E，也兼容 DEEPSEEK_KEY）
module.exports = {
  DEEPSEEK_KEY: process.env.DEEPSEEK_KEY || process.env.DEEPSEK_KEY || '',
  DEEPSEEK_BASE: process.env.DEEPSEEK_BASE || 'https://api.deepseek.com',
  DEEPSEEK_MODEL: process.env.DEEPSEEK_MODEL || 'deepseek-v4-flash'
};
```

- [ ] **Step 3: http.js（照搬 spotDetail 的 HTTPS 封装）**

```js
// http.js —— 极简 HTTPS 请求封装（Node 内置 https，无需依赖）
const https = require('https');
const { URL } = require('url');

function httpPostJson(urlStr, body, headers = {}, timeoutMs = 20000) {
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

module.exports = { httpPostJson };
```

- [ ] **Step 4: 语法检查**

Run: `node --check cloudfunctions/genTravelogue/config.js && node --check cloudfunctions/genTravelogue/http.js && echo OK`
Expected: 输出 `OK`

- [ ] **Step 5: 提交**

```bash
git add cloudfunctions/genTravelogue/package.json cloudfunctions/genTravelogue/config.js cloudfunctions/genTravelogue/http.js
git commit -m "feat(genTravelogue): 云函数骨架，零依赖 + 环境变量配置 + HTTP 封装"
```

---
### Task 2: travelogue.js 纯逻辑（prompt + 归一化 + 降级，TDD）

**Files:**
- Test: `cloudfunctions/genTravelogue/test/travelogue.test.js`
- Create: `cloudfunctions/genTravelogue/travelogue.js`

- [ ] **Step 1: 先写失败测试**

`cloudfunctions/genTravelogue/test/travelogue.test.js`:

```js
// 纯逻辑单测：node 内置 assert，零依赖。运行: node cloudfunctions/genTravelogue/test/travelogue.test.js
const assert = require('assert');
const { buildSystemPrompt, buildUserPayload, normalizeArticle, fallbackArticle } = require('../travelogue.js');

function run(name, fn) {
  try { fn(); console.log('PASS ' + name); }
  catch (e) { console.error('FAIL ' + name + ': ' + e.message); process.exitCode = 1; }
}

const ctx = {
  destName: '宜春明月山', originName: '新余',
  routeBrief: { distance: '84.6 公里', duration: '2小时', waypoints: [{ name: '温汤镇', desc: '温泉小镇' }], aiComment: '山水温泉线' },
  photoCaptions: ['明月山日出', '路边的粉'],
  feeling: '山路弯道过瘾'
};

// 1. system prompt 含第一人称与时间线要求
run('buildSystemPrompt 含关键要求', () => {
  const p = buildSystemPrompt();
  assert.ok(p.includes('第一人称') && p.includes('title') && p.includes('content'));
});

// 2. user payload 带入目的地/出发地/沿途点/标签/感受
run('buildUserPayload 带全信息', () => {
  const s = buildUserPayload(ctx);
  assert.ok(s.includes('宜春明月山') && s.includes('新余') && s.includes('温汤镇')
    && s.includes('明月山日出') && s.includes('山路弯道过瘾'));
});

// 3. 空标签空感受也能构造 payload，不抛
run('buildUserPayload 空标签空感受', () => {
  const s = buildUserPayload({ destName: '喀什', originName: '', routeBrief: {}, photoCaptions: [], feeling: '' });
  assert.ok(typeof s === 'string' && s.includes('喀什'));
});

// 4. normalizeArticle：完整对象原样取用
run('normalizeArticle 完整字段', () => {
  const a = normalizeArticle({ title: '明月山之旅', content: '正文第一段\n\n第二段' }, ctx);
  assert.strictEqual(a.title, '明月山之旅');
  assert.ok(a.content.includes('第二段'));
});

// 5. normalizeArticle：title 缺失用「{destName} 之行」
run('normalizeArticle title 缺失降级', () => {
  const a = normalizeArticle({ content: '有正文' }, ctx);
  assert.strictEqual(a.title, '宜春明月山 之行');
});

// 6. normalizeArticle：content 缺失用兜底模板（含目的地或沿途点）
run('normalizeArticle content 缺失降级', () => {
  const a = normalizeArticle({ title: '标题' }, ctx);
  assert.ok(a.content && a.content.length > 0 && (a.content.includes('宜春明月山') || a.content.includes('温汤镇')));
});

// 7. fallbackArticle：AI 全失败时的基础版，title/content 都非空
run('fallbackArticle 基础版非空', () => {
  const a = fallbackArticle(ctx);
  assert.ok(a.title && a.title.includes('宜春明月山'));
  assert.ok(a.content && a.content.length > 10);
});

// 8. fallbackArticle：把感受融进正文
run('fallbackArticle 含感受', () => {
  const a = fallbackArticle(ctx);
  assert.ok(a.content.includes('山路弯道过瘾'));
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node cloudfunctions/genTravelogue/test/travelogue.test.js`
Expected: FAIL，报 `Cannot find module '../travelogue.js'`

- [ ] **Step 3: 写实现**

`cloudfunctions/genTravelogue/travelogue.js`:

```js
// travelogue.js —— 纯逻辑：游记 prompt 构造 + AI 输出归一化 + 降级。无 IO，可单测。

function buildSystemPrompt() {
  return '你是一位热爱摩旅的骑行者，正在把刚结束的一趟旅程写成一篇游记。' +
    '要求：用第一人称、有画面感和真情实感；按「出发 → 沿途走走停停 → 抵达目的地」的时间线叙事；' +
    '把用户给的照片标签自然嵌进对应段落；融入用户的整体感受；不要写成路线说明书或流水账。' +
    '输出 JSON：{"title":"游记标题(15字内,有味道)","content":"正文,分段,段落之间用\\n\\n分隔,约300-600字"}。';
}

function asArray(v) { return Array.isArray(v) ? v : []; }

function buildUserPayload(ctx) {
  const rb = (ctx && ctx.routeBrief) || {};
  const wps = asArray(rb.waypoints).map((w) => w && w.name ? (w.desc ? `${w.name}(${w.desc})` : w.name) : '').filter(Boolean);
  const payload = {
    出发地: (ctx && ctx.originName) || '',
    目的地: (ctx && ctx.destName) || '',
    里程: rb.distance || '',
    用时: rb.duration || '',
    沿途停靠点: wps,
    原路线点评: rb.aiComment || '',
    照片标签: asArray(ctx && ctx.photoCaptions).filter(Boolean),
    整体感受: (ctx && ctx.feeling) || ''
  };
  return JSON.stringify(payload);
}

// 把 AI 原始对象归一化成 { title, content }；缺字段就降级，不返回空。
function normalizeArticle(raw, ctx) {
  const dest = (ctx && ctx.destName) || '这趟旅程';
  const obj = raw && typeof raw === 'object' ? raw : {};
  const title = (typeof obj.title === 'string' && obj.title.trim()) ? obj.title.trim() : `${dest} 之行`;
  let content = (typeof obj.content === 'string' && obj.content.trim()) ? obj.content.trim() : '';
  if (!content) content = fallbackArticle(ctx).content;
  return { title, content };
}

// AI 全失败时的基础版：用路线骨架 + 感受拼几段，保证非空。
function fallbackArticle(ctx) {
  const c = ctx || {};
  const rb = c.routeBrief || {};
  const dest = c.destName || '目的地';
  const origin = c.originName ? `从${c.originName}出发，` : '';
  const wps = asArray(rb.waypoints).map((w) => w && w.name).filter(Boolean);
  const paras = [];
  paras.push(`${origin}这趟骑行的终点是${dest}${rb.distance ? `，全程约${rb.distance}` : ''}。`);
  if (wps.length) paras.push(`路上依次经过了${wps.join('、')}，走走停停，慢慢感受沿途的风景。`);
  if (rb.aiComment) paras.push(rb.aiComment);
  if (c.feeling) paras.push(c.feeling);
  paras.push('一趟说走就走的摩旅，记录在此。');
  return { title: `${dest} 之行`, content: paras.join('\n\n') };
}

module.exports = { buildSystemPrompt, buildUserPayload, normalizeArticle, fallbackArticle };
```

- [ ] **Step 4: 运行测试确认通过**

Run: `node cloudfunctions/genTravelogue/test/travelogue.test.js`
Expected: 8 行全部 `PASS`，退出码 0

- [ ] **Step 5: 提交**

```bash
git add cloudfunctions/genTravelogue/travelogue.js cloudfunctions/genTravelogue/test/travelogue.test.js
git commit -m "feat(genTravelogue): 纯逻辑 travelogue.js（prompt + 归一化 + 降级）+ 单测"
```

---
### Task 3: genTravelogue deepseek.js + index.js 编排

**Files:**
- Create: `cloudfunctions/genTravelogue/deepseek.js`
- Create: `cloudfunctions/genTravelogue/index.js`

- [ ] **Step 1: deepseek.js（IO 层，照搬 spotDetail 结构，max_tokens 2000 / 超时 20s）**

```js
// deepseek.js —— 调 DeepSeek 拿游记全文原始 JSON（IO 层）
const { httpPostJson } = require('./http.js');
const { DEEPSEEK_KEY, DEEPSEEK_BASE, DEEPSEEK_MODEL } = require('./config.js');
const { buildSystemPrompt, buildUserPayload } = require('./travelogue.js');

// 返回解析后的原始对象；失败/超时/无内容返回 null（由 index 决定降级）
async function askArticle(ctx) {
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
        temperature: 0.9,
        max_tokens: 2000
      },
      { Authorization: `Bearer ${DEEPSEEK_KEY}` },
      20000
    );
    const content = res.choices && res.choices[0] && res.choices[0].message.content;
    if (!content) return null;
    return JSON.parse(content);
  } catch (e) {
    console.error('[genTravelogue deepseek] 调用失败', e.message);
    return null;
  }
}

module.exports = { askArticle };
```

- [ ] **Step 2: index.js（编排：调 AI → 归一化 → 返回；AI 失败走降级，ok 始终 true 保证前端能写库）**

```js
// index.js —— 游记全文生成编排
const { askArticle } = require('./deepseek.js');
const { normalizeArticle, fallbackArticle } = require('./travelogue.js');

exports.main = async (event) => {
  const ctx = {
    destName: event.destName || '',
    originName: event.originName || '',
    routeBrief: event.routeBrief || {},
    photoCaptions: Array.isArray(event.photoCaptions) ? event.photoCaptions : [],
    feeling: event.feeling || ''
  };
  try {
    const raw = await askArticle(ctx);
    const article = raw ? normalizeArticle(raw, ctx) : fallbackArticle(ctx);
    return { ok: true, title: article.title, content: article.content };
  } catch (e) {
    console.error('[genTravelogue] 出错，返回降级版', e);
    const fb = fallbackArticle(ctx);
    return { ok: true, title: fb.title, content: fb.content };
  }
};
```

- [ ] **Step 3: 语法检查 + 回归纯逻辑单测**

Run: `node --check cloudfunctions/genTravelogue/deepseek.js && node --check cloudfunctions/genTravelogue/index.js && echo OK && node cloudfunctions/genTravelogue/test/travelogue.test.js`
Expected: `OK` 后接 8 行 `PASS`

- [ ] **Step 4: 提交**

```bash
git add cloudfunctions/genTravelogue/deepseek.js cloudfunctions/genTravelogue/index.js
git commit -m "feat(genTravelogue): deepseek.js 调用 + index.js 编排（AI失败降级，ok恒真）"
```

---
### Task 4: app.json 注册 3 个页面 + 加「游记」tab

**Files:**
- Modify: `app.json`

- [ ] **Step 1: pages 数组加入 3 个新页面**

把 `app.json` 的 `pages` 数组：

```json
  "pages": [
    "pages/recommend/recommend",
    "pages/plan/plan",
    "pages/route-detail/route-detail",
    "pages/favorites/favorites"
  ],
```

替换为：

```json
  "pages": [
    "pages/recommend/recommend",
    "pages/plan/plan",
    "pages/route-detail/route-detail",
    "pages/favorites/favorites",
    "pages/travelogues/travelogues",
    "pages/travelogue-detail/travelogue-detail",
    "pages/travelogue-create/travelogue-create"
  ],
```

- [ ] **Step 2: tabBar.list 加「游记」（放在收藏之后）**

把 `tabBar.list` 里收藏那一项：

```json
      {
        "pagePath": "pages/favorites/favorites",
        "text": "收藏"
      }
```

替换为：

```json
      {
        "pagePath": "pages/favorites/favorites",
        "text": "收藏"
      },
      {
        "pagePath": "pages/travelogues/travelogues",
        "text": "游记"
      }
```

- [ ] **Step 3: 校验 JSON 合法**

Run: `node -e "JSON.parse(require('fs').readFileSync('app.json','utf8')); console.log('JSON OK')"`
Expected: 输出 `JSON OK`

（注意：此时 3 个页面文件还没建，开发者工具编译会报缺页面——正常，Task 5-7 建完就好。本步只校验 app.json 本身合法。）

- [ ] **Step 4: 提交**

```bash
git add app.json
git commit -m "feat(travelogue): app.json 注册游记三页面 + 新增游记 tab"
```

---
### Task 5: 游记生成页 travelogue-create（核心）

**Files:**
- Create: `pages/travelogue-create/travelogue-create.json`
- Create: `pages/travelogue-create/travelogue-create.js`
- Create: `pages/travelogue-create/travelogue-create.wxml`
- Create: `pages/travelogue-create/travelogue-create.wxss`

路线数据通过 `app.globalData.travelogueSource` 传入（对象较大，不走 url querystring）。入口页（Task 8）在跳转前写入该字段。

- [ ] **Step 1: travelogue-create.json**

```json
{
  "navigationBarTitleText": "生成游记",
  "usingComponents": {}
}
```

- [ ] **Step 2: travelogue-create.js**

```js
// pages/travelogue-create/travelogue-create.js —— 从路线生成游记
const { callFunction } = require('../../utils/cloud.js');
const app = getApp();

Page({
  data: {
    routeBrief: null,     // { distance, duration, waypoints:[{name,desc}], aiComment }
    destName: '',
    originName: '',
    stopCount: 0,
    photos: [],           // [{ tempPath, caption }]  选图后本地临时路径 + 用户配的标签
    feeling: '',
    generating: false
  },

  onLoad() {
    const src = app.globalData.travelogueSource;
    if (!src) {
      wx.showModal({ title: '缺少路线信息', content: '请从收藏或路线详情页进入', showCancel: false,
        success: () => wx.navigateBack() });
      return;
    }
    app.globalData.travelogueSource = null; // 取出即清，避免下次误用
    const rb = src.routeBrief || {};
    this.setData({
      routeBrief: rb, destName: src.destName || '', originName: src.originName || '',
      stopCount: (rb.waypoints || []).length
    });
  },

  // 选照片：多选，追加到已选列表（总数上限 9）
  choosePhotos() {
    const remain = 9 - this.data.photos.length;
    if (remain <= 0) { wx.showToast({ title: '最多 9 张', icon: 'none' }); return; }
    wx.chooseMedia({
      count: remain, mediaType: ['image'], sourceType: ['album', 'camera'],
      success: (res) => {
        const added = res.tempFiles.map((f) => ({ tempPath: f.tempFilePath, caption: '' }));
        this.setData({ photos: this.data.photos.concat(added) });
      }
    });
  },

  // 删除某张已选照片
  removePhoto(e) {
    const i = Number(e.currentTarget.dataset.index);
    const photos = this.data.photos.slice();
    photos.splice(i, 1);
    this.setData({ photos });
  },

  // 输入某张照片的标签
  onCaptionInput(e) {
    const i = Number(e.currentTarget.dataset.index);
    const photos = this.data.photos.slice();
    photos[i].caption = e.detail.value;
    this.setData({ photos });
  },

  onFeelingInput(e) { this.setData({ feeling: e.detail.value }); },

  // 点「AI 生成游记」
  async onGenerate() {
    if (this.data.generating) return;
    const hasPhoto = this.data.photos.length > 0;
    const hasFeeling = !!this.data.feeling.trim();
    if (!hasPhoto && !hasFeeling) {
      wx.showToast({ title: '至少加一张照片或写一句感受', icon: 'none' });
      return;
    }
    this.setData({ generating: true });
    wx.showLoading({ title: '正在生成游记…', mask: true });
    try {
      const uploaded = await this.uploadPhotos();   // [{fileID, caption}]
      const res = await callFunction('genTravelogue', {
        destName: this.data.destName, originName: this.data.originName,
        routeBrief: this.data.routeBrief,
        photoCaptions: uploaded.map((p) => p.caption).filter(Boolean),
        feeling: this.data.feeling.trim()
      });
      const db = wx.cloud.database();
      const addRes = await db.collection('travelogues').add({
        data: {
          title: res.title, content: res.content,
          destName: this.data.destName, originName: this.data.originName,
          routeBrief: this.data.routeBrief,
          photos: uploaded,
          createdAt: db.serverDate()
        }
      });
      wx.hideLoading();
      this.setData({ generating: false });
      wx.redirectTo({ url: `/pages/travelogue-detail/travelogue-detail?id=${addRes._id}` });
    } catch (e) {
      console.error('[travelogue-create] 生成失败', e);
      wx.hideLoading();
      this.setData({ generating: false });
      wx.showToast({ title: '生成失败，请重试', icon: 'none' });
    }
  },

  // 逐张上传到云存储；已上传成功的缓存到 this._uploaded，重试不重传
  async uploadPhotos() {
    if (!this.data.photos.length) return [];
    if (!this._uploaded) this._uploaded = {};
    const out = [];
    for (const p of this.data.photos) {
      if (this._uploaded[p.tempPath]) { out.push({ fileID: this._uploaded[p.tempPath], caption: p.caption }); continue; }
      const ext = (p.tempPath.match(/\.(\w+)$/) || [null, 'jpg'])[1];
      const cloudPath = `travelogue/${Date.now()}-${Math.floor(Math.random() * 1e6)}.${ext}`;
      const r = await wx.cloud.uploadFile({ cloudPath, filePath: p.tempPath });
      this._uploaded[p.tempPath] = r.fileID;
      out.push({ fileID: r.fileID, caption: p.caption });
    }
    return out;
  }
});
```

- [ ] **Step 3: 语法检查**

Run: `node --check pages/travelogue-create/travelogue-create.js && echo OK`
Expected: 输出 `OK`

- [ ] **Step 4: travelogue-create.wxml**

```html
<!-- pages/travelogue-create/travelogue-create.wxml -->
<view class="page">
  <view class="route-summary card">
    <view class="rs-dest">{{destName}}</view>
    <view class="rs-meta">{{routeBrief.distance}} · {{routeBrief.duration}} · {{stopCount}} 个沿途点</view>
  </view>

  <view class="section-title">照片（选填，最多 9 张）</view>
  <view class="photo-grid">
    <view class="photo-item" wx:for="{{photos}}" wx:key="index">
      <image class="photo-thumb" src="{{item.tempPath}}" mode="aspectFill"></image>
      <view class="photo-del" catchtap="removePhoto" data-index="{{index}}">✕</view>
      <input class="photo-caption" placeholder="配一句(选填)" value="{{item.caption}}"
        bindinput="onCaptionInput" data-index="{{index}}" />
    </view>
    <view class="photo-add" bindtap="choosePhotos" wx:if="{{photos.length < 9}}">＋</view>
  </view>

  <view class="section-title">这趟的整体感受（选填）</view>
  <textarea class="feeling-input" placeholder="写几句这趟骑行的感受，AI 会揉进游记里"
    value="{{feeling}}" bindinput="onFeelingInput" maxlength="300"></textarea>

  <button class="btn-primary gen-btn" bindtap="onGenerate" loading="{{generating}}"
    disabled="{{generating}}">AI 生成游记</button>
  <view class="gen-hint">照片和感受至少填一样</view>
</view>
```

- [ ] **Step 5: travelogue-create.wxss**

```css
/* pages/travelogue-create/travelogue-create.wxss */
.page { padding: 24rpx; }
.card { background: #fff; border-radius: 16rpx; padding: 24rpx; }
.route-summary { margin-bottom: 24rpx; }
.rs-dest { font-size: 34rpx; font-weight: 700; }
.rs-meta { font-size: 24rpx; color: #8a8a8e; margin-top: 8rpx; }
.section-title { font-size: 28rpx; font-weight: 600; margin: 28rpx 0 16rpx; }
.photo-grid { display: flex; flex-wrap: wrap; gap: 16rpx; }
.photo-item { width: 210rpx; position: relative; }
.photo-thumb { width: 210rpx; height: 210rpx; border-radius: 12rpx; background: #eee; }
.photo-del {
  position: absolute; top: 6rpx; right: 6rpx; width: 40rpx; height: 40rpx; line-height: 40rpx;
  text-align: center; border-radius: 50%; background: rgba(0,0,0,0.5); color: #fff; font-size: 24rpx;
}
.photo-caption { font-size: 22rpx; background: #f5f5f7; border-radius: 8rpx; padding: 8rpx 12rpx; margin-top: 8rpx; }
.photo-add {
  width: 210rpx; height: 210rpx; border-radius: 12rpx; border: 2rpx dashed #ccc;
  display: flex; align-items: center; justify-content: center; font-size: 60rpx; color: #ccc;
}
.feeling-input {
  width: 100%; box-sizing: border-box; min-height: 160rpx; background: #fff;
  border-radius: 16rpx; padding: 24rpx; font-size: 28rpx;
}
.btn-primary {
  background: #e94560; color: #fff; border-radius: 999rpx; margin-top: 40rpx; font-size: 30rpx;
}
.gen-btn { width: 100%; }
.gen-hint { text-align: center; font-size: 22rpx; color: #8a8a8e; margin-top: 16rpx; }
```

- [ ] **Step 6: 提交**

```bash
git add pages/travelogue-create/
git commit -m "feat(travelogue): 生成页（选图+配标签+写感受+校验+上传+调AI+写库+跳详情）"
```

---
### Task 6: 游记列表页 travelogues（tab 入口）

**Files:**
- Create: `pages/travelogues/travelogues.json`
- Create: `pages/travelogues/travelogues.js`
- Create: `pages/travelogues/travelogues.wxml`
- Create: `pages/travelogues/travelogues.wxss`

- [ ] **Step 1: travelogues.json**

```json
{
  "navigationBarTitleText": "我的游记",
  "usingComponents": {},
  "enablePullDownRefresh": true
}
```

- [ ] **Step 2: travelogues.js**

```js
// pages/travelogues/travelogues.js —— 游记列表（tab）
// 「仅创建者可读写」权限下，前端 get() 自动只返回当前用户的记录。
const COVER_GRADIENTS = [
  'linear-gradient(135deg,#3a9e6e,#2c7a54)',
  'linear-gradient(135deg,#e8862e,#c76a17)',
  'linear-gradient(135deg,#9b59b6,#7d3f97)',
  'linear-gradient(135deg,#3a7bd5,#2b5fa3)',
  'linear-gradient(135deg,#e94560,#b62f47)'
];
// 按目的地名稳定选一个渐变，无照片时当占位封面
function gradientFor(name) {
  let h = 0;
  for (let i = 0; i < (name || '').length; i++) h = (h + name.charCodeAt(i)) % COVER_GRADIENTS.length;
  return COVER_GRADIENTS[h];
}
function fmtDate(d) {
  const t = d instanceof Date ? d : new Date(d);
  if (isNaN(t.getTime())) return '';
  return `${t.getFullYear()}.${t.getMonth() + 1}.${t.getDate()}`;
}

Page({
  data: { list: [], loading: true },

  onShow() { this.load(); },
  onPullDownRefresh() { this.load(() => wx.stopPullDownRefresh()); },

  async load(done) {
    try {
      const db = wx.cloud.database();
      const res = await db.collection('travelogues').orderBy('createdAt', 'desc').get();
      // 收集第一张照片的 fileID 批量换临时链接
      const firstIds = res.data.map((t) => (t.photos && t.photos[0] && t.photos[0].fileID) || '').filter(Boolean);
      let urlMap = {};
      if (firstIds.length) {
        const u = await wx.cloud.getTempFileURL({ fileList: firstIds });
        u.fileList.forEach((f) => { if (f.status === 0) urlMap[f.fileID] = f.tempFileURL; });
      }
      const list = res.data.map((t) => {
        const firstId = t.photos && t.photos[0] && t.photos[0].fileID;
        return {
          _id: t._id, title: t.title, destName: t.destName,
          date: fmtDate(t.createdAt),
          cover: firstId ? (urlMap[firstId] || '') : '',
          gradient: gradientFor(t.destName)
        };
      });
      this.setData({ list, loading: false });
    } catch (e) {
      console.error('[travelogues] 加载失败', e);
      this.setData({ loading: false });
    }
    if (done) done();
  },

  onOpen(e) {
    wx.navigateTo({ url: `/pages/travelogue-detail/travelogue-detail?id=${e.currentTarget.dataset.id}` });
  }
});
```

- [ ] **Step 3: 语法检查**

Run: `node --check pages/travelogues/travelogues.js && echo OK`
Expected: 输出 `OK`

- [ ] **Step 4: travelogues.wxml**

```html
<!-- pages/travelogues/travelogues.wxml -->
<view class="page">
  <block wx:if="{{list.length > 0}}">
    <view class="tl-card" wx:for="{{list}}" wx:key="_id" bindtap="onOpen" data-id="{{item._id}}">
      <image class="tl-cover" wx:if="{{item.cover}}" src="{{item.cover}}" mode="aspectFill"></image>
      <view class="tl-cover tl-cover-ph" wx:else style="background:{{item.gradient}}">
        <text class="tl-cover-name">{{item.destName}}</text>
      </view>
      <view class="tl-info">
        <view class="tl-title">{{item.title}}</view>
        <view class="tl-meta">{{item.destName}} · {{item.date}}</view>
      </view>
    </view>
  </block>

  <view class="empty-wrap" wx:elif="{{!loading}}">
    <text>还没有游记</text>
    <text class="empty-sub">去「收藏」里选一条骑过的路线，点「生成游记」</text>
  </view>
</view>
```

- [ ] **Step 5: travelogues.wxss**

```css
/* pages/travelogues/travelogues.wxss */
.page { padding: 24rpx; }
.tl-card { background: #fff; border-radius: 16rpx; overflow: hidden; margin-bottom: 24rpx; }
.tl-cover { width: 100%; height: 320rpx; display: block; }
.tl-cover-ph { display: flex; align-items: center; justify-content: center; }
.tl-cover-name { color: #fff; font-size: 40rpx; font-weight: 700; }
.tl-info { padding: 20rpx 24rpx; }
.tl-title { font-size: 32rpx; font-weight: 700; }
.tl-meta { font-size: 24rpx; color: #8a8a8e; margin-top: 8rpx; }
.empty-wrap { display: flex; flex-direction: column; align-items: center; padding-top: 200rpx; color: #8a8a8e; }
.empty-sub { font-size: 24rpx; margin-top: 16rpx; }
```

- [ ] **Step 6: 提交**

```bash
git add pages/travelogues/
git commit -m "feat(travelogue): 游记列表页（云库查询+临时链接+渐变占位封面+空态）"
```

---
### Task 7: 游记详情页 travelogue-detail（展示 + 编辑 + 删除）

**Files:**
- Create: `pages/travelogue-detail/travelogue-detail.json`
- Create: `pages/travelogue-detail/travelogue-detail.js`
- Create: `pages/travelogue-detail/travelogue-detail.wxml`
- Create: `pages/travelogue-detail/travelogue-detail.wxss`

- [ ] **Step 1: travelogue-detail.json**

```json
{
  "navigationBarTitleText": "游记",
  "usingComponents": {}
}
```

- [ ] **Step 2: travelogue-detail.js**

```js
// pages/travelogue-detail/travelogue-detail.js —— 游记详情：展示 / 编辑 / 删除
Page({
  data: {
    id: '', loading: true, doc: null,
    photos: [],          // [{ url, caption }]  已换临时链接
    editing: false,
    editTitle: '', editContent: ''
  },

  onLoad(q) {
    this.setData({ id: q.id || '' });
    this.load();
  },

  async load() {
    try {
      const db = wx.cloud.database();
      const res = await db.collection('travelogues').doc(this.data.id).get();
      const doc = res.data;
      let photos = [];
      const ids = (doc.photos || []).map((p) => p.fileID).filter(Boolean);
      if (ids.length) {
        const u = await wx.cloud.getTempFileURL({ fileList: ids });
        const map = {};
        u.fileList.forEach((f) => { if (f.status === 0) map[f.fileID] = f.tempFileURL; });
        photos = (doc.photos || []).map((p) => ({ url: map[p.fileID] || '', caption: p.caption || '' }));
      }
      // content 按 \n\n 分段给 wxml 渲染
      const paragraphs = (doc.content || '').split(/\n\n+/).filter((s) => s.trim());
      this.setData({ doc, photos, paragraphs, loading: false,
        editTitle: doc.title, editContent: doc.content });
    } catch (e) {
      console.error('[travelogue-detail] 加载失败', e);
      this.setData({ loading: false });
      wx.showToast({ title: '加载失败', icon: 'none' });
    }
  },

  startEdit() { this.setData({ editing: true }); },
  cancelEdit() { this.setData({ editing: false, editTitle: this.data.doc.title, editContent: this.data.doc.content }); },
  onTitleInput(e) { this.setData({ editTitle: e.detail.value }); },
  onContentInput(e) { this.setData({ editContent: e.detail.value }); },

  async saveEdit() {
    const title = this.data.editTitle.trim();
    const content = this.data.editContent.trim();
    if (!title || !content) { wx.showToast({ title: '标题和正文不能为空', icon: 'none' }); return; }
    try {
      const db = wx.cloud.database();
      await db.collection('travelogues').doc(this.data.id).update({ data: { title, content } });
      const doc = Object.assign({}, this.data.doc, { title, content });
      const paragraphs = content.split(/\n\n+/).filter((s) => s.trim());
      this.setData({ doc, paragraphs, editing: false });
      wx.showToast({ title: '已保存', icon: 'success' });
    } catch (e) {
      console.error('[travelogue-detail] 保存失败', e);
      wx.showToast({ title: '保存失败', icon: 'none' });
    }
  },

  onDelete() {
    wx.showModal({
      title: '删除游记', content: '删除后无法恢复，确定吗？',
      success: async (r) => {
        if (!r.confirm) return;
        try {
          const db = wx.cloud.database();
          // 先删云存储照片，再删数据库记录
          const ids = (this.data.doc.photos || []).map((p) => p.fileID).filter(Boolean);
          if (ids.length) { try { await wx.cloud.deleteFile({ fileList: ids }); } catch (e) { /* 图删失败不阻断删记录 */ } }
          await db.collection('travelogues').doc(this.data.id).remove();
          wx.showToast({ title: '已删除', icon: 'success' });
          setTimeout(() => wx.navigateBack(), 500);
        } catch (e) {
          console.error('[travelogue-detail] 删除失败', e);
          wx.showToast({ title: '删除失败', icon: 'none' });
        }
      }
    });
  }
});
```

- [ ] **Step 3: 语法检查**

Run: `node --check pages/travelogue-detail/travelogue-detail.js && echo OK`
Expected: 输出 `OK`

- [ ] **Step 4: travelogue-detail.wxml**

```html
<!-- pages/travelogue-detail/travelogue-detail.wxml -->
<view class="page" wx:if="{{doc}}">
  <!-- 展示态 -->
  <block wx:if="{{!editing}}">
    <view class="td-title">{{doc.title}}</view>
    <view class="td-meta">{{doc.destName}}{{doc.originName ? ' · 从' + doc.originName + '出发' : ''}}</view>

    <view class="td-para" wx:for="{{paragraphs}}" wx:key="index">{{item}}</view>

    <view class="td-photos" wx:if="{{photos.length > 0}}">
      <view class="td-photo" wx:for="{{photos}}" wx:key="index">
        <image class="td-img" src="{{item.url}}" mode="widthFix"></image>
        <view class="td-cap" wx:if="{{item.caption}}">{{item.caption}}</view>
      </view>
    </view>

    <view class="td-actions">
      <button class="td-btn" bindtap="startEdit">编辑</button>
      <button class="td-btn td-del" bindtap="onDelete">删除</button>
    </view>
  </block>

  <!-- 编辑态 -->
  <block wx:else>
    <input class="td-edit-title" value="{{editTitle}}" bindinput="onTitleInput" placeholder="标题" />
    <textarea class="td-edit-content" value="{{editContent}}" bindinput="onContentInput"
      placeholder="正文" auto-height></textarea>
    <view class="td-actions">
      <button class="td-btn td-save" bindtap="saveEdit">保存</button>
      <button class="td-btn" bindtap="cancelEdit">取消</button>
    </view>
  </block>
</view>
```

- [ ] **Step 5: travelogue-detail.wxss**

```css
/* pages/travelogue-detail/travelogue-detail.wxss */
.page { padding: 32rpx 28rpx 60rpx; }
.td-title { font-size: 40rpx; font-weight: 700; line-height: 1.4; }
.td-meta { font-size: 24rpx; color: #8a8a8e; margin: 12rpx 0 32rpx; }
.td-para { font-size: 30rpx; line-height: 1.85; color: #333; margin-bottom: 24rpx; }
.td-photos { margin-top: 24rpx; }
.td-photo { margin-bottom: 24rpx; }
.td-img { width: 100%; border-radius: 12rpx; display: block; background: #eee; }
.td-cap { font-size: 24rpx; color: #8a8a8e; text-align: center; margin-top: 10rpx; }
.td-actions { display: flex; gap: 20rpx; margin-top: 40rpx; }
.td-btn { flex: 1; font-size: 28rpx; background: #f0f0f2; color: #333; border-radius: 999rpx; }
.td-del { color: #e94560; }
.td-save { background: #e94560; color: #fff; }
.td-edit-title {
  font-size: 34rpx; font-weight: 700; background: #fff; border-radius: 12rpx;
  padding: 20rpx 24rpx; margin-bottom: 20rpx;
}
.td-edit-content {
  width: 100%; box-sizing: border-box; min-height: 400rpx; background: #fff;
  border-radius: 12rpx; padding: 24rpx; font-size: 30rpx; line-height: 1.8;
}
```

- [ ] **Step 6: 提交**

```bash
git add pages/travelogue-detail/
git commit -m "feat(travelogue): 详情页（分段展示+照片+编辑标题正文+删除含云存储清理）"
```

---
### Task 8: 两个入口——收藏页 + 路线详情页加「生成游记」

**Files:**
- Modify: `pages/favorites/favorites.js`
- Modify: `pages/favorites/favorites.wxml`
- Modify: `pages/route-detail/route-detail.js`
- Modify: `pages/route-detail/route-detail.wxml`

入口统一：把 `{ destName, originName, routeBrief }` 写入 `app.globalData.travelogueSource`，再跳生成页。routeBrief 从各自已有的路线数据组装。

- [ ] **Step 1: 收藏页 favorites.js 加跳转方法**

在 `pages/favorites/favorites.js` 的 `onDelete` 方法之后（`}` 之前的最后一个方法后）加入 `onWrite` 方法。把：

```js
  onDelete(e) {
    const index = e.currentTarget.dataset.index;
    const list = this.data.list.slice();
    list.splice(index, 1);
    wx.setStorageSync('favorites', list);
    this.setData({ list });
  }
});
```

替换为：

```js
  onDelete(e) {
    const index = e.currentTarget.dataset.index;
    const list = this.data.list.slice();
    list.splice(index, 1);
    wx.setStorageSync('favorites', list);
    this.setData({ list });
  },

  // 从收藏的路线生成游记：组装 routeBrief 存全局，跳生成页
  onWrite(e) {
    const item = this.data.list[e.currentTarget.dataset.index];
    const route = item.route || {};
    app.globalData.travelogueSource = {
      destName: item.destName || item.dest || '',
      originName: item.originName || '',
      routeBrief: {
        distance: route.distance || item.distance || '',
        duration: route.duration || item.duration || '',
        waypoints: (route.waypoints || []).map((w) => ({ name: w.name, desc: w.desc || '' })),
        aiComment: route.aiComment || ''
      }
    };
    wx.navigateTo({ url: '/pages/travelogue-create/travelogue-create' });
  }
});
```

- [ ] **Step 2: 收藏页 favorites.wxml 加按钮**

把每张卡片里的删除按钮那行：

```html
      <view class="fav-del" catchtap="onDelete" data-index="{{index}}">删除</view>
```

替换为：

```html
      <view class="fav-btns">
        <view class="fav-write" catchtap="onWrite" data-index="{{index}}">生成游记</view>
        <view class="fav-del" catchtap="onDelete" data-index="{{index}}">删除</view>
      </view>
```

- [ ] **Step 3: 收藏页 favorites.wxss 加样式**

在 `pages/favorites/favorites.wxss` 末尾追加：

```css
.fav-btns { display: flex; flex-direction: column; gap: 12rpx; }
.fav-write { color: #e94560; font-size: 26rpx; }
```

- [ ] **Step 4: 路线详情 route-detail.js 加跳转方法**

在 `pages/route-detail/route-detail.js` 的 `onFavorite` 方法之后加入 `onWriteTravelogue` 方法（`onFavorite` 以 `wx.showToast({ title: '已收藏', icon: 'success' });\n  },` 结尾，在其后插入）：

```js
  // 从当前路线生成游记
  onWriteTravelogue() {
    const route = this.routesRaw[this.data.activeRoute];
    if (!route) return;
    app.globalData.travelogueSource = {
      destName: this.destName,
      originName: this.originName || '',
      routeBrief: {
        distance: route.distance || '',
        duration: route.duration || '',
        waypoints: (route.waypoints || []).map((w) => ({ name: w.name, desc: w.desc || '' })),
        aiComment: route.aiComment || ''
      }
    };
    wx.navigateTo({ url: '/pages/travelogue-create/travelogue-create' });
  },
```

- [ ] **Step 5: 路线详情 route-detail.wxml 加按钮**

找到 AI 路线点评卡片（`<view class="ai-comment card" ...>`），在它之后、`<!-- 近期活动` 之前插入一个入口条：

```html
    <!-- 生成游记入口 -->
    <view class="write-tl-bar" bindtap="onWriteTravelogue">✍️ 骑过了？把这条路线写成游记</view>
```

- [ ] **Step 6: 路线详情 route-detail.wxss 加样式**

在 `pages/route-detail/route-detail.wxss` 末尾追加：

```css
.write-tl-bar {
  margin: 20rpx 0; padding: 22rpx; text-align: center; font-size: 28rpx;
  color: #e94560; background: rgba(233,69,96,0.08); border-radius: 16rpx;
}
```

- [ ] **Step 7: 语法检查**

Run: `node --check pages/favorites/favorites.js && node --check pages/route-detail/route-detail.js && echo OK`
Expected: 输出 `OK`

- [ ] **Step 8: 提交**

```bash
git add pages/favorites/ pages/route-detail/route-detail.js pages/route-detail/route-detail.wxml pages/route-detail/route-detail.wxss
git commit -m "feat(travelogue): 收藏页与路线详情页加「生成游记」入口"
```

---
### Task 9: 云端配置 + 编译粗筛 + 验证（用户执行为主）

**Files:** 无（部署 + 验证 + 收尾）

- [ ] **Step 1: 建云数据库集合（用户在云开发控制台）**

微信开发者工具 → 云开发 → 数据库 → 新建集合 `travelogues` → 权限设置选「仅创建者可读写」。

- [ ] **Step 2: 部署 genTravelogue + 配环境变量（用户）**

左侧 `cloudfunctions/genTravelogue` 右键 →「上传并部署：云端安装依赖」。部署后在 云开发 → 云函数 → genTravelogue → 环境变量，加 `DEEPSEK_KEY`（与其他函数同名，少一个 E）。不需要 AMAP_KEY。

- [ ] **Step 3: 云端冒烟测试 genTravelogue（用户，可选）**

云函数 genTravelogue → 云端测试，传：

```json
{ "destName": "宜春明月山", "originName": "新余", "routeBrief": { "distance": "84.6 公里", "duration": "2小时", "waypoints": [{ "name": "温汤镇", "desc": "温泉小镇" }], "aiComment": "山水温泉线" }, "photoCaptions": ["明月山日出"], "feeling": "山路弯道过瘾" }
```

Expected: 返回 `{ ok: true, title, content }`，content 是一段第一人称游记。

- [ ] **Step 4: 编译粗筛（auto-preview）**

Run: `cd "/d/software/weixindeveloptool" && ./node.exe cli.js auto-preview --project "d:/yingyongkaifa/motorcycle-touring" --port 33207 2>&1 | head -40`
Expected: 出现 `✔ auto-preview`。若报缺页面/语法错，回对应任务修正。

- [ ] **Step 5: 模拟器肉眼验证（用户，逐条）**

- 底部出现第 4 个 tab「游记」，空态显示引导文案。
- 收藏页每张卡片有「生成游记」；路线详情页 AI 点评下有「写成游记」入口条。
- 点入口 → 生成页显示该路线摘要；选 0~9 张照片、配标签、写感受。
- 照片和感受都空 → 点生成被拦下 toast。
- 有照片或有感受 → 点生成，几秒后跳详情页，显示 AI 写的第一人称游记 + 照片。
- 无照片、只写感受 → 也能生成，详情纯文字；游记列表该条用渐变占位封面。
- 详情页编辑标题/正文保存生效；删除后列表消失。
- 杀掉小程序重进 → 游记还在（云端存储）。

- [ ] **Step 6: 推送（用户，本机连 GitHub 时）**

```bash
git push
```

Expected: 推送成功到 origin/main（远程见 [[git-remote-github]]）。

---

## 交付验收标准

- 从收藏/路线详情一键进生成页，带入正确路线摘要。
- 传照片(0~9)+标签+感受，AI 写出第一人称游记并存云端；照片和感受同时为空被拦。
- 无照片游记正常（详情纯文字、列表渐变占位封面）。
- 游记 tab 列表按时间倒序显示自己的游记；详情可看/可编辑/可删除。
- 换设备登录同一微信游记仍在（云数据库+云存储）。
- genTravelogue 纯逻辑 8 项单测 PASS；AI 失败时降级基础版、ok 恒真、前端照常写库。
- 云函数零依赖、不碰照片，执行远在 60s 内。
- 分享（转发卡片/海报图）**不在本期**，第二期单独做（见 [[travelogue-module-plan]]）。
