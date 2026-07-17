# 游记模块 · 第一期（核心闭环）设计

日期: 2026-07-16
状态: 已确认，待实现

## 背景与目标

摩旅小程序的定位是「种草 + 选路」（见 [[product-positioning]]）——把价值兑现在出发前的决策。游记模块把这条价值链**延伸到出行后的沉淀**：骑完一趟，把走过的路、停过的点、拍的照片、当时的感受，交给 AI 写成一篇有画面感的游记，存到云端、随时回看。

核心诉求（用户原话方向）：完成摩旅后，把去过的地方/美食/路线体验/照片整理成游记，AI 生成文案。

**本模块拆两期做（用户已同意，见 [[travelogue-module-plan]]）：**
- **第一期（本 spec）：核心闭环** —— 从已有路线生成游记、传照片写短标签/感受、AI 写全文、云端存储、游记 tab + 列表 + 详情 + 生成页。做完即可完整「记录→生成→回看」。
- **第二期（欠账，另开 spec）：分享** —— 转发好友卡片（onShareAppMessage + 公开可读权限）+ canvas 海报图发朋友圈。依赖第一期的数据结构与权限放开。**不在本 spec 范围，但已承诺要做，勿忘。**

## 已确认的关键决策

| 决策点 | 选择 |
|---|---|
| 存储 | 云端：文字存云数据库 `travelogues`，照片存云存储。本项目首次用云开发数据库+存储（此前只有云函数，收藏用本地 storage） |
| 游记来源 | 从已有路线生成——收藏页/路线详情页一键「生成游记」，复用路线骨架 |
| AI 角色 | AI 写全文——用户传照片+短标签+感受，AI 揉成完整游记，用户可再编辑 |
| AI 看图 | 不看图。照片只展示；AI 用「路线数据+文字标签+感受」写文，继续用 DeepSeek V4 Flash 纯文本 |
| 照片/感受门槛 | 全部选填，但**照片和感受不能同时全空**（至少有一样，避免 AI 只能写成路线说明书） |
| 无照片游记 | 支持。列表页用「类型渐变色块+目的地名」占位封面；详情页纯文字排版 |

## 范围

**第一期做：**
1. 云数据库集合 `travelogues`（权限：仅创建者可读写）
2. 云存储存照片（前端直传，云函数不碰照片）
3. 新增云函数 `genTravelogue`（DeepSeek Flash 写全文，零依赖）
4. tabBar 增加第 4 个「游记」tab
5. 游记列表页 `pages/travelogues`
6. 游记详情页 `pages/travelogue-detail`（含编辑标题/正文）
7. 游记生成页 `pages/travelogue-create`
8. 收藏页 + 路线详情页各加「生成游记」入口

**第一期不做（留第二期或以后）：**
- 分享（转发卡片、海报图）——第二期
- AI 看图（多模态）——已决定不做
- 收藏数据上云——收藏仍用本地 storage，本期不动
- 游记的公开浏览/社区——以后

## 数据设计

### 云数据库集合 `travelogues`
一篇游记一条文档：

```js
{
  _id,                 // 云数据库自动生成
  _openid,             // 微信自动注入，标识作者（用于只查自己的游记）
  title,               // AI 生成的标题，用户可编辑
  content,             // AI 生成的正文（分段，含换行），用户可编辑
  destName,            // 目的地（来自路线）
  originName,          // 出发地（来自路线，可空）
  routeBrief: {        // 生成时带入的路线骨架，只读留档
    distance,          // 里程文本，如 "84.6 公里"
    duration,          // 时长文本
    waypoints: [{ name, desc }],  // 沿途点名 + 理由
    aiComment          // 之前的 AI 路线点评
  },
  photos: [            // 照片列表，可空数组
    { fileID, caption }   // fileID=云存储地址；caption=用户配的短标签，可空
  ],
  createdAt            // 服务端时间戳
}
```

### 云存储
- 照片路径：`travelogue/{openid}/{时间戳}-{随机}.jpg`
- 数据库只存 `fileID`（云存储返回的地址）
- 展示时用 `wx.cloud.getTempFileURL` 批量换临时链接（临时链接有有效期，每次进详情/列表时换）

### 权限
- `travelogues` 集合权限设「仅创建者可读写」——用户只能看/改自己的游记
- 第二期做分享时再放开「所有人可读」，届时单独处理（这也是分享单独一期的原因之一）
- 云存储默认权限即可（fileID 不公开猜测，读取走临时链接）

**需用户在云开发控制台手动建集合 `travelogues`，权限选「仅创建者可读写」。**

## 页面与流程

### tabBar
从 3 个（发现/规划/收藏）变 4 个，新增「游记」。app.json 的 tabBar.list 加一项指向 `pages/travelogues/travelogues`。

### 1. 游记列表页 `pages/travelogues`（tab 入口）
- onShow 拉云数据库自己的游记（「仅创建者可读写」权限下，前端 `db.collection('travelogues').orderBy('createdAt','desc').get()` 会自动只返回当前登录用户的记录，无需也无法显式 where `_openid`），按 createdAt 倒序
- 每条卡片：封面（有照片用第一张的临时链接；无照片用「按目的地名生成的渐变色块 + 目的地名」占位）+ 标题 + 目的地 + 日期
- 空态："还没有游记，去收藏的路线里生成第一篇"
- 点卡片 → 详情页（带 `_id`）

### 2. 游记详情页 `pages/travelogue-detail`
- onLoad 按 `_id` 拉单条，照片 fileID 批量换临时链接
- 展示：标题 + 正文（保留换行分段）+ 照片（每张带 caption）
- 顶部「编辑」→ 进入可编辑态，改标题/正文，保存回写云数据库（AI 生成的允许改）
- 删除游记入口（删数据库记录；照片云存储文件一并删）
- 分享按钮位第二期加，本期先留位不实现

### 3. 游记生成页 `pages/travelogue-create`（核心）
- 从收藏/路线详情带路线数据进来（destName/originName/routeBrief）
- UI：
  - 顶部显示这条路线摘要（目的地、里程、沿途点数）让用户确认是这趟
  - 选照片：`wx.chooseMedia` 多选（上限如 9 张），每张下方一个输入框配短标签（选填）
  - 一个多行输入框写整体感受（选填）
  - 「AI 生成游记」按钮
- 点生成的校验：照片和感受**不能同时为空**，否则 toast 提示"至少加一张照片或写一句感受"
- 生成流程（见下）→ 成功跳详情页

### 完整数据流
```
收藏页卡片 / 路线详情页 →(点「生成游记」)→ travelogue-create（带 routeBrief）
  用户选图 + 配标签 + 写感受
  →(点「AI 生成游记」，前端校验非全空)
  → 1. 前端 wx.cloud.uploadFile 逐张上传照片到云存储，拿 fileID[]
  → 2. 调云函数 genTravelogue（传 destName/originName/routeBrief/photoCaptions/feeling）
  → 3. 云函数用 DeepSeek Flash 写全文，返回 {title, content}
  → 4. 前端把 {title, content, destName, originName, routeBrief, photos:[{fileID,caption}], createdAt}
       写入云数据库 travelogues.add
  → 5. 跳详情页展示
之后：游记 tab → 列表 → 详情（可编辑/删除）
```

设计取舍：照片上传、写数据库都放**前端**做（`wx.cloud` 前端 SDK 直接支持），云函数只负责「调 AI 写全文」这一件纯计算的事。这样云函数零依赖、不碰照片、执行极快，且照片直传云存储不经过云函数（避免 60s 上限和体积问题）。

## 云函数 `genTravelogue`

零依赖结构，照搬现有云函数（自带 http.js / config.js / deepseek.js，用 DeepSeek Flash）。只做一件事：把路线+标签+感受写成游记全文。

### 输入
```js
{
  destName, originName,
  routeBrief: { distance, duration, waypoints: [{name, desc}], aiComment },
  photoCaptions: ['明月山日出', '路边的粉'],   // 可空数组
  feeling: '这趟山路弯道过瘾'                    // 可空字符串
}
```

### AI 调用
- 模型：DeepSeek V4 Flash（`config.js` 默认 `deepseek-v4-flash`）
- `max_tokens`: 2000（游记比单点介绍长）
- 超时：20s（游记只调一次 AI，20s 稳在云函数 60s 上限内）
- prompt 要点：以「摩旅者第一人称」写，按「出发→沿途走停→到达」时间线叙事；把 photoCaptions 的片段自然嵌进对应段落；融入 feeling 的情绪；不要写成路线说明书。输出 JSON：`{"title":"游记标题(15字内)","content":"正文(分段,段落间用\\n\\n)"}`
- 解析：`response_format: json_object`，字段缺失时降级（title 用「{destName} 之行」，content 用兜底模板）

### 输出
```js
{ ok: true, title, content }        // 成功
{ ok: false, msg }                  // 失败（前端可选择用本地兜底或提示重试）
```

### 降级
Flash 失败/超时 → 云函数返回一个用 routeBrief 拼的基础版：title=「{destName} 之行」，content= 套模板把出发地、沿途点、感受串成几段，保证用户点了生成不会空手而归。

## 错误处理

- 照片上传失败（个别张）：跳过失败的，其余继续；全部失败则提示"照片上传失败，可只用文字生成或重试"，仍允许无照片生成（若有感受）。
- genTravelogue AI 失败/超时：走云函数内降级基础版；前端拿到基础版照常写库、跳详情，不阻断。
- 写数据库失败：toast 提示重试，照片已上传的 fileID 暂存于页面 data，重试直接复用不重传。
- 列表/详情换临时链接失败：图位显示占位色块，不白屏。
- 校验：照片和感受同时为空 → 阻止提交并 toast。

## 验收标准

- 从收藏/路线详情点「生成游记」→ 能带路线数据进生成页。
- 传照片（0~9 张）+ 配标签 + 写感受，点生成 → 几秒内 AI 写出一篇第一人称游记、跳详情展示。
- 无照片、只写感受 → 也能生成，详情页纯文字、列表页渐变占位封面。
- 照片和感受都空 → 被拦下并提示。
- 游记 tab → 列表按时间倒序显示自己的游记；点开详情可看/可编辑标题正文/可删除。
- 换手机/重装登录同一微信 → 游记还在（云端存储验证）。
- 云函数总耗时在 60s 内（实际远低于）。

## 测试计划

云函数 genTravelogue（纯逻辑部分，node 内置 assert，沿用项目习惯）：
- prompt 构造函数：含 routeBrief、photoCaptions、feeling 时拼装正确。
- 输出归一化：完整 JSON 原样返回；title 缺失用「{destName} 之行」；content 缺失用兜底模板。
- 降级：AI 返回 null 时返回基础版且 ok 仍为 true（保证前端能写库）。

前端（开发者工具真机/模拟器肉眼验证，CLI auto-preview 只做编译粗筛）：
- tab 出现「游记」；列表空态/有数据两种。
- 生成页选图、配标签、写感受、校验、生成、跳详情全流程。
- 详情页编辑保存、删除。
- 无照片游记的占位封面与纯文字详情。

## 需用户在云开发控制台配合

1. 新建云数据库集合 `travelogues`，权限「仅创建者可读写」。
2. 给云函数 `genTravelogue` 配环境变量 `DEEPSEK_KEY`（与其他云函数同名，少一个 E），可选 `DEEPSEEK_MODEL`（默认 flash）。不需要 AMAP_KEY。
3. 部署 `genTravelogue`。
4. 云存储无需手动建目录，前端 uploadFile 时按路径自动创建。

## 关联
- 定位准绳 [[product-positioning]]；模块两期计划与决策留痕 [[travelogue-module-plan]]。
- 云函数零依赖 + Flash 默认，沿用 [[route-aware-recommend-progress]] 同套结构。
- 开发者工具端口见 [[devtools-port]]；远程仓库见 [[git-remote-github]]。
