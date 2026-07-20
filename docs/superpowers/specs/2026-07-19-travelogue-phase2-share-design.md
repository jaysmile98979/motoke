# 游记模块 · 第二期（分享）设计

日期: 2026-07-19
状态: 已确认，待实现

## 背景与目标

游记第一期（核心闭环：从路线生成游记 + 云端存储 + 列表/详情/编辑/删除）已完成上线（见 [[travelogue-module-plan]]、docs/superpowers/specs/2026-07-16-travelogue-phase1-design.md）。第二期做**分享**——把已有游记传播出去，延续「种草+选路」定位（[[product-positioning]]）到"晒出行、带人回来"。

两种分享形态（用户确认都要）：
1. **转发好友/群卡片**：微信原生 `onShareAppMessage`，好友点卡片直接进小程序看这篇游记（含照片）。
2. **海报图发朋友圈**：canvas 画一张"封面明信片"竖图，保存到相册后手动发朋友圈（微信朋友圈不支持直接放小程序链接，只能发图）。

## 已确认的关键决策

| 决策点 | 选择 |
|---|---|
| 隐私策略 | 默认全部游记可分享（不做逐篇公开开关） |
| 数据库权限 | 已改为「所有用户可读，仅创建者可读写」（用户已在控制台完成） |
| 转发看照片 | 转发打开显示完整游记，含照片 |
| 照片权限绕过 | **免费版云存储不能改权限**，改由云函数 `getShareDetail` 用管理员权限换照片临时链接（不花钱、不动云存储权限） |
| 海报内容 | 封面明信片风：首图 + 标题 + 目的地 + 小程序码 + "扫码看完整游记"，不放正文 |
| 小程序码 | 新增云函数 `genQRCode` 调 `getUnlimitedQRCode`，带游记 id |
| 海报取码降级 | getUnlimitedQRCode 要求小程序已发布；开发版取码失败时海报照常生成、码位占位，发布后自动生效 |

## 范围

**第二期做：**
1. 详情页 `onShareAppMessage`：转发卡片（标题=游记标题、图=首图、path 带 id）。
2. 详情页分享入口：一个"分享"按钮（触发转发 / 生成海报的选择）。
3. 新增云函数 `getShareDetail`：管理员权限读游记 + 换照片临时链接，供"从分享进入"的访客获取完整游记。
4. 详情页区分"自己看"和"从分享进入"两条数据加载路径。
5. 新增云函数 `genQRCode`：调 getUnlimitedQRCode 生成带游记 id 的小程序码，存云存储返回 fileID；失败降级。
6. 详情页 canvas 2D 绘制海报 + 导出 + 保存到相册。

**第二期不做（YAGNI）：**
- 游记公开浏览列表 / 社区 / 点赞评论 —— 以后
- 逐篇「公开/私密」开关 —— 已定默认全部可分享
- 海报放正文全文 / 多图长海报 —— 已定只做封面明信片风
- 改云存储权限 —— 免费版不支持，靠云函数绕过

## 数据与权限

### 云数据库 travelogues
- 权限：**所有用户可读，仅创建者可读写**（已改）。
- 文档结构不变（第一期已定）：`{ title, content, destName, originName, routeBrief, photos:[{fileID,caption}], createdAt, _openid }`。第二期只读不改结构。

### 云存储（照片）
- 权限：**保持默认（仅创建者可读写），不改**（免费版不支持改）。
- 访客看照片：不直接 `getTempFileURL`（无权限），而是调 `getShareDetail` 云函数，云函数内用管理员权限换链接后返回。

### 小程序码
- `genQRCode` 云函数用 `cloud.openapi.wxacode.getUnlimitedQRCode`（或等价 HTTP），scene 传游记 id，page 指向详情页。
- 生成的码图片存云存储 `qrcode/{id}.png`，返回 fileID；前端换临时链接画进海报。
- 码可缓存：同一游记 id 的码生成一次即可复用（存在就不重新生成）。

**需用户在云开发控制台配合**：数据库权限已改（完成）；两个新云函数部署 + 执行超时按需调（getShareDetail 快、genQRCode 调 openapi 可能稍慢，超时给到 20s）；小程序**正式发布后**小程序码才真正可用。

## 组件设计

### 云函数 1: getShareDetail（访客读完整游记）

用 `wx-server-sdk` 的 `cloud.database()` + `cloud.getTempFileURL()`（云函数内是管理员权限，不受免费版云存储限制）。

- 输入：`{ id }`（游记 _id）
- 逻辑：`db.collection('travelogues').doc(id).get()` 拿游记 → 收集 photos 的 fileID → `cloud.getTempFileURL` 批量换链接 → 组装返回
- 输出：`{ ok:true, doc:{ title, content, destName, originName, photos:[{url,caption}] } }`；游记不存在返回 `{ ok:false, msg:'游记不存在或已删除' }`
- **依赖 wx-server-sdk**：这是本项目第一个需要在云函数里读数据库/云存储的云函数（planRoute/genTravelogue 都是纯 https 无依赖）。package.json 加 `wx-server-sdk`，部署时"云端安装依赖"。cloud.init 用 `DYNAMIC_CURRENT_ENV`。

### 云函数 2: genQRCode（生成小程序码）

- 输入：`{ id }`（游记 _id）
- 逻辑：
  1. 先查云存储是否已有 `qrcode/{id}.png`（用 db 存一个 qr 映射，或直接尝试 getTempFileURL 该路径）——已存在直接返回，避免重复生成。
  2. 不存在：`cloud.openapi.wxacode.getUnlimitedQRCode({ scene: id, page: 'pages/travelogue-detail/travelogue-detail', ... })` 拿到码 buffer → `cloud.uploadFile` 存 `qrcode/{id}.png` → 返回 fileID。
- 输出：`{ ok:true, fileID }`；失败（未发布报 45009/41030 之类）返回 `{ ok:false, msg }`，前端据此走占位降级。
- 依赖 wx-server-sdk（同上）。
- 注意：scene 参数最大 32 字符，游记 _id 是云数据库自动 id（长度 <32、字符集安全），可直接用。page 不能带 query，id 通过 scene 传。
- **scene 解析坑**：扫码进入时 `onLoad(query)` 拿到的 `query.scene` 是被 URL 编码过的，需 `decodeURIComponent(query.scene)` 才是原始 id。实现时务必解码，否则 doc(id) 查不到。

### 前端改造 pages/travelogue-detail

**a) onLoad 区分来源**
- query 带 `scene`（扫小程序码进入）：scene 就是游记 id，且是"访客态"——调 `getShareDetail` 拿数据。
- query 带 `id` + `from=share`（好友转发卡片进入）：访客态，调 `getShareDetail`。
- query 只带 `id`（自己从游记列表进）：作者态，走原有 `db.doc(id).get()` + 自己换图链接，保留编辑/删除入口。
- 访客态：隐藏"编辑/删除"，隐藏不必要的作者操作；仍可再次转发。

**b) onShareAppMessage**
```
onShareAppMessage() {
  return {
    title: this.data.doc.title,
    path: '/pages/travelogue-detail/travelogue-detail?id=' + this.data.id + '&from=share',
    imageUrl: this.data.photos[0] && this.data.photos[0].url  // 首图作卡片图，无则用默认
  };
}
```
并在 json 里 `"enableShareAppMessage": true`（或页面配置允许分享），页面加"分享给朋友"按钮 `open-type="share"`。

**c) 海报 canvas**
- 页面放隐藏 canvas（新版 2D 接口 `type="2d"`）。
- 点"生成海报"：
  1. 调 genQRCode 拿码 fileID（失败则标记 noQR）
  2. 把首图、码图 `getTempFileURL` → `wx.getImageInfo` 下载成本地路径（canvas 只能画本地图）
  3. canvas 绘制：白底竖图（如 750×1100）→ 顶部首图（无照片画类型渐变色块+目的地名）→ 标题 → 目的地 → 底部小程序码（noQR 时画占位方块+"小程序发布后显示扫码"）→ "扫码看完整游记"
  4. `wx.canvasToTempFilePath` 导出 → 展示预览 + "保存到相册"按钮（`wx.saveImageToPhotosAlbum`，需相册授权）

## 数据流

```
【转发好友】
详情页(自己) → onShareAppMessage 返回卡片(title/首图/path带id&from=share)
  → 好友点卡片 → 打开详情页(访客态) → 调 getShareDetail(id)
  → 云函数管理员权限读游记+换图链接 → 展示完整游记（无编辑/删除）

【扫小程序码】
海报上的码(scene=id) → 扫码打开详情页 → onLoad 从 scene 取 id(访客态)
  → 同上 getShareDetail

【生成海报】
详情页 点"生成海报"
  → genQRCode(id) 拿码fileID（失败→noQR占位）
  → 下载首图+码图为本地路径 → canvas 2D 绘制 → canvasToTempFilePath
  → 预览 + 保存到相册 → 用户手动发朋友圈
```

## 错误处理

- getShareDetail：游记不存在/已删 → `ok:false`，详情页显示"这篇游记不存在或已被作者删除"。
- getShareDetail 换图失败（个别图）：该图位显示占位，不阻断文字展示。
- genQRCode 失败（未发布/接口报错）：前端 noQR 降级，海报照常生成、码位占位。
- 海报：canvas 绘制/导出失败 → toast"海报生成失败，请重试"，不崩页。
- 保存相册：用户拒授权 → 引导去设置开启（`wx.openSetting`）。
- 访客态防误操作：隐藏编辑/删除，避免访客改到（数据库权限也已保证访客无写权限，双保险）。

## 验收标准

- 自己详情页点"分享给朋友" → 微信转发卡片（标题+首图）→ 好友点开 → 看到完整游记含照片，无编辑/删除按钮。
- 自己从游记列表进详情 → 仍可编辑/删除（作者态不受影响）。
- 点"生成海报" → 生成一张竖图（首图/渐变+标题+目的地+码/占位+扫码提示）→ 可保存到相册。
- 开发版：genQRCode 取码失败 → 海报仍出、码位是占位；不报错崩溃。
- 游记已删/不存在时访客打开 → 友好提示，不白屏。
- 云函数总耗时在超时内（getShareDetail 快；genQRCode ≤20s）。

## 测试计划

云函数纯逻辑（能抽离的部分用 node assert；含 cloud SDK 的 IO 部分靠云端测试/真机）：
- getShareDetail：拼装返回结构的纯函数（把 doc + urlMap 组装成 {doc:{...photos:[{url,caption}]}}）可单测：完整、无照片、部分换图失败三种。
- genQRCode：scene 长度校验（id≤32）、page 常量、失败返回 ok:false 的分支（mock openapi）。

前端（真机/模拟器肉眼，CLI auto-preview 只验编译）：
- 转发卡片、好友态打开、作者态编辑删除仍在。
- 海报生成、占位降级、保存相册。
- **海报视觉必须真机验收**（canvas 机型差异）。

## 关联
- 第一期 [[travelogue-module-plan]]；定位 [[product-positioning]]。
- 云函数部署/超时避坑、端口见 [[devtools-port]]；远程 [[git-remote-github]]。
- 云函数首次引入 wx-server-sdk 依赖（此前 planRoute/genTravelogue 均零依赖），部署需"云端安装依赖"。
