# 摩旅 · 摩托车旅行小程序 — 技术全景文档

> 最后更新：2026-07-22  
> 适用范围：当前 `HEAD` 版本所有代码

---

## 1. 系统总览

### 1.1 一句话定位

一个**个人自用**的微信小程序，输入目的地 → 规划多条摩托车骑行路线 → AI 推荐沿途美食风景 → 生成游记。不发布、不上架，体验版自用。

### 1.2 技术栈一览

```
┌─────────────────────────────────────────────────┐
│          微信小程序前端（原生框架）                │
│  WXML / WXSS / JS · 基础库 3.4.10 · Skyline 关闭 │
│  地图组件 · tabBar · 本地 Storage · 云数据库直读    │
└──────────────────┬──────────────────────────────┘
                   │ wx.cloud.callFunction()
                   ▼
┌─────────────────────────────────────────────────┐
│         微信云函数（Node.js 18，60s 限制）         │
│  planRoute / recommendDest / spotDetail          │
│  genTravelogue / genQRCode / getShareDetail      │
└──────┬─────────────────────────────┬────────────┘
       │                             │
       ▼                             ▼
┌──────────────┐  ┌───────────┐  ┌───────────┐
│ 高德 Web API  │  │ DeepSeek  │  │ 智谱搜索   │
│ 地理编码/路线 │  │ Flash 模型 │  │ (可选增强) │
│ POI/天气/逆地理│ │ JSON模式   │  │ Web Search │
└──────────────┘  └───────────┘  └───────────┘
```

---

## 2. 项目结构

```
motorcycle-touring/
├── app.js / app.json / app.wxss    # 全局入口、tabBar、CSS变量
├── project.config.json             # 微信开发者工具配置
├── pages/
│   ├── recommend/                  # 发现页：智能推荐附近骑行目的地
│   ├── plan/                       # 规划页：选出发点+目的地
│   ├── route-detail/               # 路线详情：地图+多路线+停靠点（核心页面）
│   ├── favorites/                  # 收藏页：路线快照管理
│   ├── travelogues/                # 游记列表
│   ├── travelogue-create/          # 游记生成页：选图+感受 → AI生成
│   └── travelogue-detail/          # 游记详情：展示/编辑/分享/海报
├── utils/
│   ├── cloud.js                    # 云函数调用统一封装
│   └── location.js                 # 定位封装（授权+获取）
├── cloudfunctions/
│   ├── planRoute/                  # ★ 路线规划（最复杂的云函数）
│   │   ├── index.js                # 主编排（验证→路线→走廊→AI→组装）
│   │   ├── amap.js                 # 高德 API（驾车/编码/逆地理/POI/抽稀）
│   │   ├── geo.js                  # 纯几何（距离/绕行分级/里程自适应）
│   │   ├── deepseek.js             # DeepSeek chat JSON 封装
│   │   ├── search.js               # 智谱 Web Search 封装
│   │   ├── http.js                 # Node 原生 https 请求
│   │   ├── config.js               # 密钥读取（环境变量）
│   │   ├── noRide.js               # 禁摩城市检测
│   │   └── test/                   # node assert 零依赖单测
│   ├── recommendDest/              # ★ 智能推荐
│   │   ├── index.js                # 主编排（天气→POI池→AI排序→过滤）
│   │   ├── amap.js                 # 高德API（天气/POI/地理编码）
│   │   ├── deepseek.js / http.js / config.js
│   │   └── test/
│   ├── spotDetail/                 # 种草详情（单点按需生成）
│   ├── genTravelogue/              # 游记生成（AI 写文）
│   │   ├── index.js                # 编排
│   │   ├── travelogue.js           # prompt构造+输出归一化+降级
│   │   ├── deepseek.js / http.js / config.js
│   │   └── test/
│   ├── genQRCode/                  # 小程序码生成（需发布后可用）
│   └── getShareDetail/             # 访客态读取分享游记
└── docs/
    ├── plan-ai-enrich.md           # 路线规划数据契约
    └── superpowers/plans/ & specs/ # 历史设计稿
```

---

## 3. 核心功能 & 数据流

### 3.1 智能推荐（发现页）

```
用户打开/下拉刷新 → ensureLocation()
    │
    ▼
callFunction('recommendDest', { latitude, longitude, radiusKm })
    │
    ▼
[云函数 recommendDest]
    1. regeo(loc) → 城市信息 + adcode
    2. weather(adcode) → 实时天气
    3. aroundPois / textPois → 高德 POI 候选池（≤24个）
    4. askJson(DeepSeek) → 从候选池选出6个，按天气/季节/距离排序
    5. 组装返回 { weather, ridingTip, recommends[] }
    │
    ▼
前端 setData → 渲染天气卡片 + 6个推荐卡片
点卡片 → 跳转 route-detail 用推荐中心当起点
```

**关键设计**：
- 5 档骑行距离：0-20 / 20-50 / 50-100 / 100-200 / 200-400 km
- 高德 POI 生成了候选池（保证坐标真实），DeepSeek 只做排序润色（不编造地名）
- 天气 → 骑行提示语（高温/降水/大风/低温各有不同文案）

### 3.2 路线规划（核心功能）

```
用户选出发点+目的地 → 跳转 route-detail
    │
    ▼
callFunction('planRoute', { origin, destName, destLoc })
    │
    ▼
[云函数 planRoute]
    ┌─ 1. 校验入参（坐标合法、地名 2-60 字）
    ├─ 2. 地理编码（前端没选坐标时补）
    ├─ 3. 多策略驾车规划（策略 3/4/6 → 避开高速）
    │     去重：里程差 < 50m 视为重复
    ├─ 4. 路线走廊采样（polyline 等距采样 → 逆地理 → 途经区县列表）
    ├─ 4.5 禁摩检测（corridor ∩ 禁摩城市集合）
    ├─ 5. AI 目的地推荐包（并发）
    │     ├─ DeepSeek → waypoints/experiences/food/events
    │     ├─ 智谱搜索 → 联网攻略（可选，6.5s 超时）
    │     └─ 兜底：AI 全失败时硬编码「明月山」或通用模板
    ├─ 6. 坐标补全（高德地理编码，沿途点退到区县中心标 approx）
    ├─ 7. 路线级过滤（geo.js）
    │     ├─ 每个 waypoint 对各路线 polyline 算最近距离
    │     ├─ ≤ onrouteKm → 顺路保留
    │     ├─ onroute~detourMax 且 mustSee → 保留并标 detourKm
    │     └─ > detourMax → 丢弃
    └─ 8. 组装返回 { dest, routes[{ waypoints[], experiences[], events[], aiComment, noRideWarning }] }
    │
    ▼
前端 render → 地图（polyline+markers）+ 底部面板
    ├─ AI 点评卡片
    ├─ 禁摩提示卡片（黄色警示，仅途经禁摩城市时显示）
    ├─ 沿途停靠（投影排序，带序号①②③+每段里程）
    ├─ 目的地体验（合并 experiences+food）
    └─ 近期活动（智谱搜到的时效信息）
```

**降级策略（四层兜底）**：

| 层级 | 场景 | 行为 |
|------|------|------|
| L1 | 智谱 Key 未配/超时 | 跳过联网，只用 DeepSeek + 高德 |
| L2 | DeepSeek 超时/失败 | 返回基础路线 + 本地兜底包（明月山硬编码/通用模板）|
| L3 | 推荐点地理编码失败 | 沿途点退到所属区县中心标 `approx`；体验点退到目的地中心 |
| L4 | 高德加油站失败 | 该路线少加油站，不影响路线与 AI 推荐 |

**超时管理**：所有外部调用都用 `withTimeout(promise, ms, fallback)` 包装，60s 云函数限制内每个阶段有明确的时间预算。

**里程分档（planTier）**：

| 里程 | 走廊采样 | 顺路阈值 | 绕行上限 | AI 时间预算 |
|------|---------|----------|---------|------------|
| ≤20km | 7点 | 8km | 50km | 15s |
| 20-100km | 7点 | 8km | 50km | 20s |
| 100-300km | 12点 | 12km | 60km | 25s |
| >300km | 20点 | 20km | 80km | 28s |

### 3.3 种草详情（推荐点详情）

```
用户点击沿途点/体验点
    │
    ▼
本地缓存检查（wx.getStorageSync，按 kind+name 缓存）
    ├─ 命中 → 直接显示
    └─ 未命中 → callFunction('spotDetail', { name, kind, desc, destName })
                    │
                    ▼
               DeepSeek Flash → JSON { 简介, 看点, 骑行提示, 最佳季节, 美食 }
                    │
                    ▼
               前端缓存 + 弹层展示
```

**版本管理**：缓存 key 带 `DETAIL_VERSION` 前缀，结构变更时 bump 版本号使旧缓存自动失效。

### 3.4 游记系统

```
收藏列表点「写游记」→ globalData.travelogueSource 传参
    │
    ▼
travelogue-create 页
    ├─ 选照片（最多9张）→ 逐张上传云存储
    ├─ 写感受
    └─ callFunction('genTravelogue')
            │
            ▼
       DeepSeek → JSON { title(15字内), content(300-600字) }
            │
            ▼
       存入云数据库 travelogues → 跳转 detail 页
    │
    ▼
travelogue-detail 页
    ├─ 展示态：标题/正文分段/照片/编辑删除按钮
    ├─ 编辑态：标题可编辑（input），正文只读展示
    ├─ 分享：好友转发（卡片带 from=share 参数）
    ├─ 海报：canvas 2D 绘制明信片（首图+标题+目的地+小程序码）
    └─ 访客态：从分享进入 → getShareDetail 云函数换临时链接读取
```

---

## 4. 技术细节

### 4.1 坐标与地图

- **坐标体系**：全程 gcj02（火星坐标）。微信 `getLocation` 返回 gcj02，高德 API 使用 gcj02，**无需转换**。
- **坐标校验**：`normalizeCoord` / `validCoord` 多处防御，检查纬度 [-90, 90]、经度 [-180, 180]。
- **地图组件**：微信原生 `<map>`，polylines 分色（红/绿/蓝对应 3 条路线），markers 编号联动列表。
- **polyline 抽稀**：高德返回的 polyline 可达几万点（超出云函数 1MB 返回限制），`downsamplePoints` 等距抽稀到 ≤500 点，保留首尾精确。

### 4.2 AI 集成

- **模型选择**：`deepseek-v4-flash`——本项目重表达/常识/稳定 JSON，不需要深度推理，flash 更快更省更不易超时。
- **输出格式**：统一要求 `response_format: { type: 'json_object' }`，所有 AI 函数名 `askJson`。
- **降级策略**：AI 返回空/null 时绝不崩溃，有 `blankDestPackage` / `fallbackArticle` / 硬编码兜底。
- **Prompt Engineering**：
  - planRoute 的 prompt 含"途经区县覆盖"约束：强制每个途经区县都推荐一个点，禁止用行政地名凑数
  - recommendDest 的 prompt 限制"只能从候选列表中挑选"，杜绝 AI 编造地名
  - 智谱 Web Search 作为可选增强源，`ZHIPU_KEY` 未配置时自动降级

### 4.3 密钥安全

- **零明文**：所有 `config.js` 中的 Key 只从 `process.env` 读取，无任何硬编码兜底值。
- **环境变量**：Key 配置在腾讯云控制台「云函数 → 函数配置 → 环境变量」，代码仓库中不可见。
- **前端无 Key**：前端只通过 `callFunction` 调用云函数，Key 永远留在服务端。

### 4.4 纯逻辑可测试

所有包含纯计算的模块（`geo.js`、`travelogue.js`、`noRide.js`）**零 IO**，用 Node 内置 `assert` 零依赖单测即可跑：

```bash
node cloudfunctions/planRoute/test/core.test.js
node cloudfunctions/planRoute/test/geo.test.js
node cloudfunctions/planRoute/test/amap.test.js
```

`planRoute/index.js` 通过 `exports._test` 暴露纯函数供测试引用。

### 4.5 禁摩区域检测

- **数据源**：`noRide.js` 维护 70+ 禁摩城市集合（不含"市"字），匹配 corridor 中的区县名称。
- **触发时机**：路线走廊构建完成后，无额外 API 调用，纯内存匹配。
- **前端展示**：黄色警示卡片，位于 AI 点评下方，仅途经禁摩城市时显示。不途经 → 不渲染。
- **免责**：代码注释注明"非官方权威数据，仅供参考"，README 注明"以当地交规为准"。

### 4.6 收藏机制

- **存储**：本地 `wx.Storage`，`FAVORITE_LIMIT = 20`。
- **新旧兼容**：新版收藏带完整路线快照（秒开不重跑云函数），旧版收藏回退到重新规划。
- **去重**：相同目的地+相同路线标题视为重复。

### 4.7 路线策略

高德无摩托车专用模式，采用行业通用做法：

| 策略码 | 标题 | 含义 |
|--------|------|------|
| 3 | 推荐路线 | 不走高速 |
| 4 | 避堵路线 | 躲避拥堵 + 不走高速 |
| 6 | 最短路线 | 距离优先 + 不走高速 |

---

## 5. 数据契约速查

### planRoute 返回

```js
{
  ok: true,
  dest: { latitude, longitude },
  routes: [{
    title: '推荐路线',
    distance: '120.5 公里',
    duration: '2小时30分',
    points: [{ latitude, longitude }, ...],  // 抽稀到 ≤500
    aiComment: '赣西山水线，走走停停很惬意',
    noRideWarning: { warning: true, cities: ['杭州市'], tip: '...' } || undefined,
    waypoints: [{ name, desc, kind, latitude, longitude, approx, stopType:'waypoint', detourKm }],
    experiences: [{ name, desc, kind, latitude, longitude, approx, stopType:'experience' }],
    events: [{ name, desc, date }]
  }, ...]
}
```

### recommendDest 返回

```js
{
  ok: true,
  weather: { temp, text, windDir, windScale, humidity },
  cityName: '宜春市',
  ridingTip: '适合清晨出发，半日骑行注意防晒补水',
  radiusLabel: '20-50km',
  recommends: [{
    name, type, address, latitude, longitude,
    distanceKm, reason
  }, ...]  // 固定 6 个
}
```

---

## 6. 环境配置速查

| 云函数 | 必填环境变量 | 可选 |
|--------|------------|------|
| `planRoute` | `AMAP_KEY`, `DEEPSEEK_KEY` | `ZHIPU_KEY`, `DEEPSEEK_BASE`, `DEEPSEEK_MODEL` |
| `recommendDest` | `AMAP_KEY`, `DEEPSEEK_KEY` | 同上 |
| `spotDetail` | `DEEPSEEK_KEY` | 同上 |
| `genTravelogue` | `DEEPSEEK_KEY` | 同上 |
| `genQRCode` | — | — |
| `getShareDetail` | — | — |

---

## 7. 架构亮点 & 设计原则

1. **降级优先**：每个外部依赖都有 `withTimeout` + 兜底值，**永远不会因为第三方挂掉而白屏**。
2. **坐标防御**：所有进入系统的坐标都经过 `normalizeCoord` 校验，杜绝 NaN/越界污染。
3. **AI 只排序不编造**：recommendDest 中 DeepSeek 只能从高德 POI 候选池中挑选，路线规划中编不出的坐标退到区县中心标 `approx`。
4. **纯逻辑分离**：几何计算（geo.js）、游记归一化（travelogue.js）、禁摩检测（noRide.js）全部零 IO、可单测。
5. **数据量自适应**：planTier 根据路线里程自动调整走廊采样密度、沿途点上限、绕行阈值。
6. **密钥安全零泄露**：所有 API Key 仅存在于云函数环境变量，代码仓库无任何明文。
7. **个人项目克制**：不设计用户系统、不优化并发、不做审核合规——这些对个人自用都是过度设计。

---

## 8. 已知限制 & 取舍

| 限制 | 原因 | 取舍 |
|------|------|------|
| 无摩托车专用路线 | 高德无此模式 | 驾车+避开高速近似，禁摩检测补提示 |
| 4 个云函数有重复代码（http.js/deepseek.js/config.js） | 微信云函数部署机制不支持跨目录共享 | 单人维护，改动频率极低，暂不重构 |
| 收藏存本地 Storage | 零网络依赖、即时可用 | 换手机丢失（可后续迁云数据库） |
| textarea 编辑正文不可用 | 微信原生组件 IME bug | 编辑只保留标题 input，正文展示不编辑 |
| genQRCode 需发布后可用 | 微信限制 | 体验版海报降级为占位图 |
| 禁摩数据非官方 | 无权威 API | 代码注释+README 注明仅供参考 |

---

## 9. 学习路线建议

如果你想从这个项目学习技术，建议按以下顺序：

1. **看懂数据流**：从 `recommend.js` → `callFunction` → `recommendDest/index.js` → 返回 → `setData` 渲染，跟着一次推荐请求走通全链路。
2. **理解降级策略**：重点看 `withTimeout` 的用法和 `planRoute/index.js` 中四层兜底的设计。
3. **研究 AI Prompt 设计**：`planRoute/index.js` 的 `buildDestPackage` prompt 是精华——如何约束 AI 输出、如何喂入走廊数据、如何兜底。
4. **学习纯函数测试**：`geo.js` → `geo.test.js` 展示了如何把复杂计算从 IO 中抽离出来做单元测试。
5. **地图与坐标**：理解 gcj02 坐标系、polyline 抽稀、逆地理编码走廊采样的原理。
