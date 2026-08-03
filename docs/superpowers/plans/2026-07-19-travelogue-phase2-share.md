# 游记模块 · 第二期（分享）实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 给游记加分享——转发好友卡片（好友点开在小程序看完整游记含照片）+ 生成封面海报图发朋友圈（含小程序码，未发布时占位降级）。

**Architecture:** 新增两个云函数：`getShareDetail`（访客用管理员权限读游记+换照片临时链接，绕过免费版云存储权限限制）、`genQRCode`（调 getUnlimitedQRCode 生成带游记id的小程序码，失败降级）。改造 `pages/travelogue-detail`：加 onShareAppMessage、区分作者态/访客态三条加载路径、canvas 2D 画海报。数据库权限已由用户改为"所有用户可读，仅创建者可写"；云存储权限不动。

**Tech Stack:** 微信云开发（云数据库 + 云存储 + 云函数，**首次引入 wx-server-sdk 依赖**）+ 微信小程序 canvas 2D + getUnlimitedQRCode openapi。

---

## 文件结构

**新增云函数 `cloudfunctions/getShareDetail/`：**
- `package.json` — 依赖 wx-server-sdk
- `share.js` — **纯逻辑**：把 doc + urlMap 组装成访客返回结构（可单测，无 IO）
- `index.js` — cloud.init + 读 doc + getTempFileURL 换图 + 调 share.js 组装

**新增云函数 `cloudfunctions/genQRCode/`：**
- `package.json` — 依赖 wx-server-sdk
- `qr.js` — **纯逻辑**：scene/page 参数校验与构造（可单测，无 IO）
- `index.js` — 查缓存 → getUnlimitedQRCode → uploadFile → 返回 fileID；失败 ok:false

**新增测试：**
- `cloudfunctions/getShareDetail/test/share.test.js`
- `cloudfunctions/genQRCode/test/qr.test.js`

**修改前端 `pages/travelogue-detail/`：**
- `travelogue-detail.js` — onLoad 分作者/访客态；onShareAppMessage；生成海报逻辑
- `travelogue-detail.wxml` — 分享按钮、海报 canvas、海报预览弹层、访客态隐藏编辑删除
- `travelogue-detail.wxss` — 分享按钮 / 海报弹层样式
- `travelogue-detail.json` — 保持（分享能力默认开，无需改；如需页面级分享按钮用 button open-type=share）

**用户在云开发控制台配合（非代码，见 Task 7）：** 部署两个云函数（云端安装依赖）；执行超时 genQRCode 给 20s；小程序正式发布后小程序码才真生效。

**共享数据契约（跨任务，务必一致）：**
- getShareDetail 入参 `{ id }`；出参 `{ ok:true, doc:{ title, content, destName, originName, photos:[{url,caption}] } }` 或 `{ ok:false, msg }`
- genQRCode 入参 `{ id }`；出参 `{ ok:true, fileID }` 或 `{ ok:false, msg }`
- 详情页访客态进入方式：转发卡片 path `?id=<id>&from=share`；扫码 `query.scene`=<id>（需 decodeURIComponent）

---
### Task 1: getShareDetail 纯逻辑 share.js（TDD）

**Files:**
- Test: `cloudfunctions/getShareDetail/test/share.test.js`
- Create: `cloudfunctions/getShareDetail/share.js`

- [ ] **Step 1: 写失败测试**

`cloudfunctions/getShareDetail/test/share.test.js`:

```js
// 纯逻辑单测：node 内置 assert，零依赖。运行: node cloudfunctions/getShareDetail/test/share.test.js
const assert = require('assert');
const { assembleShareDoc } = require('../share.js');

function run(name, fn) {
  try { fn(); console.log('PASS ' + name); }
  catch (e) { console.error('FAIL ' + name + ': ' + e.message); process.exitCode = 1; }
}

const doc = {
  title: '明月山之行', content: '正文第一段\n\n第二段',
  destName: '宜春明月山', originName: '新余',
  photos: [{ fileID: 'cloud://a.jpg', caption: '日出' }, { fileID: 'cloud://b.jpg', caption: '' }]
};

// 1. 正常：photos 换成 url + caption，字段齐全
run('assembleShareDoc 正常换图', () => {
  const urlMap = { 'cloud://a.jpg': 'https://tmp/a', 'cloud://b.jpg': 'https://tmp/b' };
  const out = assembleShareDoc(doc, urlMap);
  assert.strictEqual(out.title, '明月山之行');
  assert.strictEqual(out.content, '正文第一段\n\n第二段');
  assert.strictEqual(out.destName, '宜春明月山');
  assert.strictEqual(out.originName, '新余');
  assert.deepStrictEqual(out.photos, [
    { url: 'https://tmp/a', caption: '日出' },
    { url: 'https://tmp/b', caption: '' }
  ]);
});

// 2. 部分换图失败：该图 url 为空字符串，仍保留条目（前端显示占位）
run('assembleShareDoc 部分换图失败', () => {
  const urlMap = { 'cloud://a.jpg': 'https://tmp/a' }; // b 没换出来
  const out = assembleShareDoc(doc, urlMap);
  assert.strictEqual(out.photos[0].url, 'https://tmp/a');
  assert.strictEqual(out.photos[1].url, '');
});

// 3. 无照片：photos 为空数组
run('assembleShareDoc 无照片', () => {
  const out = assembleShareDoc({ title: 't', content: 'c', destName: 'd', originName: '', photos: [] }, {});
  assert.deepStrictEqual(out.photos, []);
});

// 4. photos 字段缺失：容错为空数组
run('assembleShareDoc photos缺失', () => {
  const out = assembleShareDoc({ title: 't', content: 'c', destName: 'd' }, {});
  assert.deepStrictEqual(out.photos, []);
  assert.strictEqual(out.originName, '');
});
```

- [ ] **Step 2: 运行确认失败**

Run: `node cloudfunctions/getShareDetail/test/share.test.js`
Expected: FAIL，`Cannot find module '../share.js'`

- [ ] **Step 3: 写实现**

`cloudfunctions/getShareDetail/share.js`:

```js
// share.js —— getShareDetail 纯逻辑：把游记 doc + fileID→url 映射组装成访客可渲染结构。无 IO，可单测。
function assembleShareDoc(doc, urlMap) {
  const d = doc && typeof doc === 'object' ? doc : {};
  const map = urlMap && typeof urlMap === 'object' ? urlMap : {};
  const photos = Array.isArray(d.photos) ? d.photos.map((p) => ({
    url: (p && p.fileID && map[p.fileID]) || '',
    caption: (p && p.caption) || ''
  })) : [];
  return {
    title: d.title || '',
    content: d.content || '',
    destName: d.destName || '',
    originName: d.originName || '',
    photos
  };
}

module.exports = { assembleShareDoc };
```

- [ ] **Step 4: 运行确认通过**

Run: `node cloudfunctions/getShareDetail/test/share.test.js`
Expected: 4 行 PASS，退出码 0

- [ ] **Step 5: 提交**

```bash
git add cloudfunctions/getShareDetail/share.js cloudfunctions/getShareDetail/test/share.test.js
git commit -m "feat(getShareDetail): 纯逻辑 share.js 组装访客游记结构 + 单测"
```

---

### Task 2: getShareDetail 骨架 + index 编排

**Files:**
- Create: `cloudfunctions/getShareDetail/package.json`
- Create: `cloudfunctions/getShareDetail/index.js`

- [ ] **Step 1: package.json（依赖 wx-server-sdk）**

```json
{
  "name": "getShareDetail",
  "version": "1.0.0",
  "description": "访客读完整游记：管理员权限读 doc + 换照片临时链接（绕过免费版云存储权限）",
  "main": "index.js",
  "dependencies": {
    "wx-server-sdk": "~2.6.3"
  }
}
```

- [ ] **Step 2: index.js**

```js
// index.js —— getShareDetail：访客拿完整游记（含照片链接）
const cloud = require('wx-server-sdk');
const { assembleShareDoc } = require('./share.js');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

exports.main = async (event) => {
  const id = event && event.id;
  if (!id) return { ok: false, msg: '缺少游记 id' };
  try {
    const db = cloud.database();
    const res = await db.collection('travelogues').doc(id).get();
    const doc = res.data;
    if (!doc) return { ok: false, msg: '游记不存在或已删除' };

    // 换照片临时链接（云函数管理员权限，不受免费版云存储限制）
    const fileList = (doc.photos || []).map((p) => p.fileID).filter(Boolean);
    const urlMap = {};
    if (fileList.length) {
      const r = await cloud.getTempFileURL({ fileList });
      (r.fileList || []).forEach((f) => { if (f.status === 0) urlMap[f.fileID] = f.tempFileURL; });
    }
    return { ok: true, doc: assembleShareDoc(doc, urlMap) };
  } catch (e) {
    console.error('[getShareDetail] 出错', e);
    return { ok: false, msg: '游记不存在或已删除' };
  }
};
```

- [ ] **Step 3: 语法检查 + 回归纯逻辑单测**

Run: `node --check cloudfunctions/getShareDetail/index.js && echo OK && node cloudfunctions/getShareDetail/test/share.test.js`
Expected: `OK` 后接 4 行 PASS

- [ ] **Step 4: 提交**

```bash
git add cloudfunctions/getShareDetail/package.json cloudfunctions/getShareDetail/index.js
git commit -m "feat(getShareDetail): 云函数编排（读游记+换图链接），依赖 wx-server-sdk"
```

---
### Task 3: genQRCode 纯逻辑 qr.js（TDD）

**Files:**
- Test: `cloudfunctions/genQRCode/test/qr.test.js`
- Create: `cloudfunctions/genQRCode/qr.js`

- [ ] **Step 1: 写失败测试**

`cloudfunctions/genQRCode/test/qr.test.js`:

```js
// 纯逻辑单测：node 内置 assert，零依赖。运行: node cloudfunctions/genQRCode/test/qr.test.js
const assert = require('assert');
const { validScene, buildQrParams, cloudPathFor, QR_PAGE } = require('../qr.js');

function run(name, fn) {
  try { fn(); console.log('PASS ' + name); }
  catch (e) { console.error('FAIL ' + name + ': ' + e.message); process.exitCode = 1; }
}

// 1. validScene：正常 id（<32、安全字符）通过
run('validScene 正常id', () => {
  assert.strictEqual(validScene('abc123DEF456'), true);
});

// 2. validScene：空/超32/非字符串 → false
run('validScene 非法', () => {
  assert.strictEqual(validScene(''), false);
  assert.strictEqual(validScene(null), false);
  assert.strictEqual(validScene('x'.repeat(33)), false);
});

// 3. buildQrParams：scene=id，page=详情页常量，check_path=false，宽度合理
run('buildQrParams 结构', () => {
  const p = buildQrParams('id123');
  assert.strictEqual(p.scene, 'id123');
  assert.strictEqual(p.page, QR_PAGE);
  assert.strictEqual(p.check_path, false); // 开发版页面未发布也能生成
  assert.ok(p.width >= 200 && p.width <= 1280);
});

// 4. cloudPathFor：按 id 生成稳定路径
run('cloudPathFor 稳定路径', () => {
  assert.strictEqual(cloudPathFor('id123'), 'qrcode/id123.png');
});

// 5. QR_PAGE 指向详情页且不带 query
run('QR_PAGE 不带query', () => {
  assert.strictEqual(QR_PAGE, 'pages/travelogue-detail/travelogue-detail');
  assert.ok(QR_PAGE.indexOf('?') === -1);
});
```

- [ ] **Step 2: 运行确认失败**

Run: `node cloudfunctions/genQRCode/test/qr.test.js`
Expected: FAIL，`Cannot find module '../qr.js'`

- [ ] **Step 3: 写实现**

`cloudfunctions/genQRCode/qr.js`:

```js
// qr.js —— genQRCode 纯逻辑：scene 校验 + getUnlimitedQRCode 参数构造 + 云存储路径。无 IO，可单测。
const QR_PAGE = 'pages/travelogue-detail/travelogue-detail';

// scene 最大 32 字符，且 getUnlimitedQRCode 只接受有限字符集；云数据库 _id 安全，这里只校验非空与长度。
function validScene(id) {
  return typeof id === 'string' && id.length > 0 && id.length <= 32;
}

// 构造 getUnlimitedQRCode 参数。check_path=false：页面未发布也允许生成（开发/体验期）。
function buildQrParams(id) {
  return { scene: id, page: QR_PAGE, check_path: false, width: 280 };
}

function cloudPathFor(id) {
  return 'qrcode/' + id + '.png';
}

module.exports = { validScene, buildQrParams, cloudPathFor, QR_PAGE };
```

- [ ] **Step 4: 运行确认通过**

Run: `node cloudfunctions/genQRCode/test/qr.test.js`
Expected: 5 行 PASS，退出码 0

- [ ] **Step 5: 提交**

```bash
git add cloudfunctions/genQRCode/qr.js cloudfunctions/genQRCode/test/qr.test.js
git commit -m "feat(genQRCode): 纯逻辑 qr.js（scene校验+参数构造+路径）+ 单测"
```

---

### Task 4: genQRCode 骨架 + index 编排

**Files:**
- Create: `cloudfunctions/genQRCode/package.json`
- Create: `cloudfunctions/genQRCode/index.js`

- [ ] **Step 1: package.json**

```json
{
  "name": "genQRCode",
  "version": "1.0.0",
  "description": "生成带游记id的小程序码（getUnlimitedQRCode），存云存储返回fileID；未发布时失败降级",
  "main": "index.js",
  "dependencies": {
    "wx-server-sdk": "~2.6.3"
  }
}
```

- [ ] **Step 2: index.js**

```js
// index.js —— genQRCode：生成带游记id的小程序码，存云存储返回 fileID。已存在则复用。
const cloud = require('wx-server-sdk');
const { validScene, buildQrParams, cloudPathFor } = require('./qr.js');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

exports.main = async (event) => {
  const id = event && event.id;
  if (!validScene(id)) return { ok: false, msg: 'id 非法或过长' };
  const cloudPath = cloudPathFor(id);
  try {
    // uploadFile 用固定 cloudPath（qrcode/<id>.png），重复调用覆盖同一文件，天然幂等，无需先查存在。
    const res = await cloud.openapi.wxacode.getUnlimitedQRCode(buildQrParams(id));
    // res.buffer 是码图 buffer
    const up = await cloud.uploadFile({ cloudPath, fileContent: res.buffer });
    return { ok: true, fileID: up.fileID };
  } catch (e) {
    console.error('[genQRCode] 生成失败（多为小程序未发布）', e.errCode, e.errMsg || e.message);
    return { ok: false, msg: '小程序码生成失败（需小程序正式发布后可用）' };
  }
};
```

- [ ] **Step 3: 语法检查 + 回归纯逻辑单测**

Run: `node --check cloudfunctions/genQRCode/index.js && echo OK && node cloudfunctions/genQRCode/test/qr.test.js`
Expected: `OK` 后接 5 行 PASS

- [ ] **Step 4: 提交**

```bash
git add cloudfunctions/genQRCode/package.json cloudfunctions/genQRCode/index.js
git commit -m "feat(genQRCode): 云函数编排（getUnlimitedQRCode+存云存储，失败降级），依赖 wx-server-sdk"
```

---
### Task 5: 详情页 —— 访客态加载 + 转发卡片

**Files:**
- Modify: `pages/travelogue-detail/travelogue-detail.js`
- Modify: `pages/travelogue-detail/travelogue-detail.wxml`
- Modify: `pages/travelogue-detail/travelogue-detail.wxss`

- [ ] **Step 1: js —— data 加 isVisitor，onLoad 区分来源**

把 `travelogue-detail.js` 顶部的 `data` 和 `onLoad` 替换为：

```js
  data: {
    id: '', loading: true, doc: null,
    photos: [],          // [{ url, caption }]  已换临时链接
    paragraphs: [],      // 正文按 \n\n 分段
    editing: false,
    editTitle: '', editContent: '',
    isVisitor: false,    // true=从分享/扫码进入（访客态，隐藏编辑删除）
    posterShow: false,   // 海报预览弹层
    posterImg: ''        // 生成的海报临时路径
  },

  onLoad(q) {
    // 三种进入：1) scene（扫小程序码，访客）2) id+from=share（好友转发，访客）3) 仅 id（作者自己）
    const fromShare = q.from === 'share';
    const scene = q.scene ? decodeURIComponent(q.scene) : '';
    const id = scene || q.id || '';
    const isVisitor = !!(scene || fromShare);
    this.setData({ id, isVisitor });
    if (isVisitor) this.loadAsVisitor();
    else this.load();
  },
```

- [ ] **Step 2: js —— 新增 loadAsVisitor（调 getShareDetail）**

在 `load()` 方法之后插入：

```js
  // 访客态：调云函数拿完整游记（含照片链接），不走数据库直读（照片换链接需管理员权限）
  async loadAsVisitor() {
    try {
      const res = await wx.cloud.callFunction({ name: 'getShareDetail', data: { id: this.data.id } });
      const r = res.result;
      if (!r || !r.ok) {
        this.setData({ loading: false });
        wx.showModal({ title: '打不开', content: (r && r.msg) || '这篇游记不存在或已被作者删除', showCancel: false });
        return;
      }
      const doc = r.doc;
      const paragraphs = (doc.content || '').split(/\n\n+/).filter((s) => s.trim());
      const photos = (doc.photos || []).map((p) => ({ url: p.url || '', caption: p.caption || '' }));
      this.setData({ doc, photos, paragraphs, loading: false });
    } catch (e) {
      console.error('[travelogue-detail] 访客加载失败', e);
      this.setData({ loading: false });
      wx.showToast({ title: '加载失败', icon: 'none' });
    }
  },

  // 转发给好友/群：卡片带 id&from=share，好友点开走访客态
  onShareAppMessage() {
    return {
      title: (this.data.doc && this.data.doc.title) || '我的摩旅游记',
      path: '/pages/travelogue-detail/travelogue-detail?id=' + this.data.id + '&from=share',
      imageUrl: (this.data.photos[0] && this.data.photos[0].url) || ''
    };
  },
```

- [ ] **Step 3: wxml —— 访客态隐藏编辑/删除，加分享按钮**

把展示态的 `.td-actions`（编辑/删除那块）替换为：

```html
    <view class="td-actions" wx:if="{{!isVisitor}}">
      <button class="td-btn" bindtap="startEdit">编辑</button>
      <button class="td-btn td-del" bindtap="onDelete">删除</button>
    </view>

    <!-- 分享区：作者和访客都能再分享 -->
    <view class="td-share">
      <button class="td-share-btn" open-type="share">分享给朋友</button>
      <button class="td-share-btn td-poster" bindtap="onMakePoster">生成海报</button>
    </view>
```

- [ ] **Step 4: wxss —— 分享区样式**

在 `travelogue-detail.wxss` 末尾追加：

```css
.td-share { display: flex; gap: 20rpx; margin-top: 24rpx; }
.td-share-btn { flex: 1; font-size: 28rpx; background: #e94560; color: #fff; border-radius: 999rpx; }
.td-share-btn.td-poster { background: #fff; color: #e94560; border: 2rpx solid #e94560; }
```

- [ ] **Step 5: 语法检查 + 编译粗筛**

Run: `node --check pages/travelogue-detail/travelogue-detail.js && echo OK`
Expected: `OK`
（onMakePoster 在 Task 6 实现；本步 wxml 已引用它，但 JS 里还没有——微信运行时点了才报错，`node --check` 只验语法通过即可。Task 6 补上。）

- [ ] **Step 6: 提交**

```bash
git add pages/travelogue-detail/
git commit -m "feat(travelogue-share): 详情页访客态加载(getShareDetail) + 转发卡片 + 分享按钮"
```

---
### Task 6: 详情页 —— 海报 canvas 绘制 + 保存相册

**Files:**
- Modify: `pages/travelogue-detail/travelogue-detail.js`
- Modify: `pages/travelogue-detail/travelogue-detail.wxml`
- Modify: `pages/travelogue-detail/travelogue-detail.wxss`

海报用新版 canvas 2D（`type="2d"`）。尺寸固定 750×1100 逻辑像素，按设备像素比缩放保证清晰。

- [ ] **Step 1: wxml —— 加隐藏 canvas + 海报预览弹层**

在 `travelogue-detail.wxml` 最外层 `</view>` 之前插入：

```html
  <!-- 海报画布（离屏，隐藏在视口外） -->
  <canvas type="2d" id="posterCanvas" class="poster-canvas"></canvas>

  <!-- 海报预览弹层 -->
  <view class="poster-mask" wx:if="{{posterShow}}" bindtap="closePoster">
    <view class="poster-box" catchtap="noop">
      <image class="poster-preview" wx:if="{{posterImg}}" src="{{posterImg}}" mode="widthFix"></image>
      <view class="poster-tip">长按图片或点下方按钮保存，再发朋友圈</view>
      <view class="poster-actions">
        <button class="poster-save" bindtap="onSavePoster">保存到相册</button>
        <button class="poster-close" bindtap="closePoster">关闭</button>
      </view>
    </view>
  </view>
```

- [ ] **Step 2: wxss —— canvas 藏到视口外 + 弹层样式**

在 `travelogue-detail.wxss` 末尾追加：

```css
/* canvas 藏到视口外（不能 display:none，否则取不到绘图上下文） */
.poster-canvas { position: fixed; left: -9999rpx; top: 0; width: 750rpx; height: 1100rpx; }
.poster-mask { position: fixed; inset: 0; background: rgba(0,0,0,0.6); z-index: 100; display: flex; align-items: center; justify-content: center; }
.poster-box { width: 84%; background: #fff; border-radius: 20rpx; padding: 24rpx; }
.poster-preview { width: 100%; border-radius: 12rpx; display: block; }
.poster-tip { font-size: 24rpx; color: #8a8a8e; text-align: center; margin: 16rpx 0; }
.poster-actions { display: flex; gap: 20rpx; }
.poster-save { flex: 1; font-size: 28rpx; background: #e94560; color: #fff; border-radius: 999rpx; }
.poster-close { flex: 1; font-size: 28rpx; background: #f0f0f2; color: #333; border-radius: 999rpx; }
```

- [ ] **Step 3: js —— 海报绘制主流程 onMakePoster**

在 `onShareAppMessage()` 之后插入。核心：取码（失败则占位）→ 下载首图和码图为本地路径 → canvas 2D 绘制 → 导出临时图 → 弹预览。

```js
  noop() {},
  closePoster() { this.setData({ posterShow: false }); },

  // 生成海报：封面明信片（首图/渐变 + 标题 + 目的地 + 小程序码/占位 + 扫码提示）
  async onMakePoster() {
    wx.showLoading({ title: '生成海报中…', mask: true });
    try {
      // 1. 取小程序码（失败→noQR 占位降级）
      let qrPath = '';
      try {
        const qr = await wx.cloud.callFunction({ name: 'genQRCode', data: { id: this.data.id } });
        if (qr.result && qr.result.ok) {
          const u = await wx.cloud.getTempFileURL({ fileList: [qr.result.fileID] });
          const url = u.fileList[0] && u.fileList[0].status === 0 ? u.fileList[0].tempFileURL : '';
          if (url) qrPath = await this.downloadImage(url);
        }
      } catch (e) { /* 未发布等：noQR 降级 */ }

      // 2. 首图（有则下载，无则画渐变）
      let coverPath = '';
      if (this.data.photos[0] && this.data.photos[0].url) {
        try { coverPath = await this.downloadImage(this.data.photos[0].url); } catch (e) { coverPath = ''; }
      }

      // 3. 画
      const img = await this.drawPoster({ coverPath, qrPath });
      wx.hideLoading();
      this.setData({ posterShow: true, posterImg: img });
    } catch (e) {
      console.error('[poster] 生成失败', e);
      wx.hideLoading();
      wx.showToast({ title: '海报生成失败，请重试', icon: 'none' });
    }
  },

  // 下载网络图为本地临时路径（canvas 只能画本地图）
  downloadImage(url) {
    return new Promise((resolve, reject) => {
      wx.getImageInfo({ src: url, success: (r) => resolve(r.path), fail: reject });
    });
  },
```

- [ ] **Step 4: js —— drawPoster（canvas 2D 实际绘制）**

紧接 `downloadImage` 之后插入：

```js
  // canvas 2D 绘制海报，返回临时文件路径
  drawPoster({ coverPath, qrPath }) {
    const W = 750, H = 1100;
    const doc = this.data.doc || {};
    return new Promise((resolve, reject) => {
      const q = wx.createSelectorQuery().in(this);
      q.select('#posterCanvas').fields({ node: true, size: true }).exec((res) => {
        if (!res[0] || !res[0].node) { reject(new Error('canvas 未就绪')); return; }
        const canvas = res[0].node;
        const dpr = wx.getSystemInfoSync().pixelRatio || 2;
        canvas.width = W * dpr;
        canvas.height = H * dpr;
        const ctx = canvas.getContext('2d');
        ctx.scale(dpr, dpr);

        // 白底
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, W, H);

        const drawRest = () => {
          // 标题
          ctx.fillStyle = '#1a1a2e';
          ctx.font = 'bold 40px sans-serif';
          ctx.fillText(this._ellipsis(ctx, doc.title || '我的摩旅', 34, 640), 40, 620);
          // 目的地
          ctx.fillStyle = '#8a8a8e';
          ctx.font = '26px sans-serif';
          ctx.fillText('📍 ' + (doc.destName || ''), 40, 675);

          // 小程序码 / 占位（右下）
          const qrSize = 160, qx = W - qrSize - 40, qy = H - qrSize - 90;
          if (qrPath) {
            const qi = canvas.createImage();
            qi.onload = () => {
              ctx.drawImage(qi, qx, qy, qrSize, qrSize);
              finishText();
            };
            qi.onerror = () => { drawQrPlaceholder(); finishText(); };
            qi.src = qrPath;
          } else {
            drawQrPlaceholder();
            finishText();
          }

          function drawQrPlaceholder() {
            ctx.fillStyle = '#f0f0f2';
            ctx.fillRect(qx, qy, qrSize, qrSize);
            ctx.fillStyle = '#b0b0b5';
            ctx.font = '20px sans-serif';
            ctx.fillText('小程序发布后', qx + 20, qy + 70);
            ctx.fillText('显示扫码', qx + 36, qy + 100);
          }
          function finishText() {
            ctx.fillStyle = '#8a8a8e';
            ctx.font = '26px sans-serif';
            ctx.fillText('扫码看完整游记 · 摩旅', 40, H - 60);
            wx.canvasToTempFilePath({
              canvas,
              success: (r) => resolve(r.tempFilePath),
              fail: reject
            });
          }
        };

        // 顶部封面区（0~560）：有图画图，无图画渐变
        if (coverPath) {
          const ci = canvas.createImage();
          ci.onload = () => {
            // 等比裁剪铺满 750×560
            const tw = 750, th = 560;
            const scale = Math.max(tw / ci.width, th / ci.height);
            const dw = ci.width * scale, dh = ci.height * scale;
            ctx.save();
            ctx.beginPath(); ctx.rect(0, 0, tw, th); ctx.clip();
            ctx.drawImage(ci, (tw - dw) / 2, (th - dh) / 2, dw, dh);
            ctx.restore();
            drawRest();
          };
          ci.onerror = () => { this._drawGradientCover(ctx, doc); drawRest(); };
          ci.src = coverPath;
        } else {
          this._drawGradientCover(ctx, doc);
          drawRest();
        }
      });
    });
  },

  // 无照片时的渐变封面
  _drawGradientCover(ctx, doc) {
    const g = ctx.createLinearGradient(0, 0, 750, 560);
    g.addColorStop(0, '#3a7bd5'); g.addColorStop(1, '#3a9e6e');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 750, 560);
    ctx.fillStyle = 'rgba(255,255,255,0.95)';
    ctx.font = 'bold 56px sans-serif';
    ctx.fillText(doc.destName || '摩旅', 40, 300);
  },

  // 文字超宽截断加省略号
  _ellipsis(ctx, text, maxChars, maxWidth) {
    let t = text;
    while (t.length && ctx.measureText(t).width > maxWidth) t = t.slice(0, -1);
    return t.length < text.length ? t.slice(0, -1) + '…' : t;
  },
```

- [ ] **Step 5: js —— 保存到相册 onSavePoster**

紧接其后插入：

```js
  onSavePoster() {
    if (!this.data.posterImg) return;
    wx.saveImageToPhotosAlbum({
      filePath: this.data.posterImg,
      success: () => wx.showToast({ title: '已保存到相册', icon: 'success' }),
      fail: (e) => {
        if (/auth|deny/i.test(e.errMsg || '')) {
          wx.showModal({
            title: '需要相册权限', content: '请在设置里开启保存到相册', confirmText: '去设置',
            success: (m) => { if (m.confirm) wx.openSetting(); }
          });
        } else {
          wx.showToast({ title: '保存失败', icon: 'none' });
        }
      }
    });
  },
```

- [ ] **Step 6: 语法检查**

Run: `node --check pages/travelogue-detail/travelogue-detail.js && echo OK`
Expected: `OK`

- [ ] **Step 7: 提交**

```bash
git add pages/travelogue-detail/
git commit -m "feat(travelogue-share): canvas 2D 生成封面海报(码/占位降级) + 保存到相册"
```

---

### Task 7: 部署 + 编译粗筛 + 真机验证（用户执行为主）

**Files:** 无（部署 + 验证 + 收尾）

- [ ] **Step 1: 部署两个云函数（用户，云端安装依赖）**

开发者工具左侧分别右键 `cloudfunctions/getShareDetail`、`cloudfunctions/genQRCode` →「上传并部署：云端安装依赖」（含 wx-server-sdk，必须云端装）。genQRCode 执行超时设 20s。

- [ ] **Step 2: 编译粗筛**

Run: `cd "/d/software/weixindeveloptool" && ./node.exe cli.js auto-preview --project "d:/yingyongkaifa/motorcycle-touring" --port 33207 2>&1 | tail -12`
Expected: `✔ auto-preview`

- [ ] **Step 3: 真机/模拟器验证（用户，逐条）**

- 自己进游记详情（从游记列表）→ 编辑/删除按钮仍在，能编辑能删。
- 点"分享给朋友"→ 微信转发卡片（标题+首图）→ 好友点开 → 看到完整游记含照片，无编辑/删除。
- 点"生成海报"→ 弹出海报预览（首图/渐变+标题+目的地+码或占位+扫码提示）→ "保存到相册"成功。
- 开发版：海报里小程序码位是占位方块+"小程序发布后显示扫码"，不报错。
- 游记已删后访客打开 → 提示"不存在或已删除"，不白屏。
- **海报视觉真机看**（canvas 机型差异；模拟器仅参考）。

- [ ] **Step 4: 推送（用户，本机连 GitHub 时）**

```bash
git push
```

---

## 交付验收标准

- 转发好友卡片 → 好友在小程序看到完整游记（含照片，经 getShareDetail 换链接绕过免费版云存储限制）。
- 作者态编辑/删除不受影响；访客态隐藏编辑删除且数据库无写权限（双保险）。
- 生成海报（封面明信片）可保存到相册手动发朋友圈。
- 小程序码：genQRCode 生成带 id 的码；未发布时海报占位降级、不崩。
- 扫码进入 `query.scene` 经 decodeURIComponent 得 id → getShareDetail 打开。
- 两个云函数纯逻辑单测通过（share.js 4项 / qr.js 5项）。
- 全程不改云存储权限（免费版限制），靠云函数绕过。
- 分享是游记模块最后一块；至此游记模块（一期闭环 + 二期分享）完成。
