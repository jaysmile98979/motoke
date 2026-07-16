# 推荐点种草详情弹层 + spotDetail 云函数 + 缓存 设计

日期: 2026-07-16
状态: 已确认,待实现

## 背景与目标

摩旅小程序的核心定位是「种草 + 选路」,不是导航工具。当前路线详情页(route-detail)里,沿途停靠和到达后玩乐的推荐点只有一个名字 + 一句话理由。用户看到名字后仍需自己上网查,才能决定要不要绕过去。

本次要解决的核心诉求:

> 用户点一个感兴趣的景点/美食 → 看到直观的图文种草介绍 → 被种草了就直接导航过去,否则收起继续看别的。

第一版明确取舍:
- AI 文字为主,**不接真实图片源**(规避版权/图源问题),用类型渐变封面 + emoji 做视觉包装。
- 详情用**底部弹层**展示,不离开路线地图。
- 详情**点击时按需生成**,不在 planRoute 里一次性生成(避开 60s 云函数超时)。
- 生成结果**带缓存**,同一个点第二次点开秒回。缓存放**前端本地**(`wx.setStorageSync`),spotDetail 云函数保持零依赖,不引入云数据库,不增加部署失败面。

## 模型策略(全局)

本项目所有 AI 场景以「表达 + 常识 + 旅行知识 + 稳定 JSON 输出」为主,不需要深度推理。因此统一默认使用 **DeepSeek V4 Flash**:速度快、成本低、超时风险小。

- `recommendDest` 默认 `deepseek-v4-flash`
- `planRoute` 默认 `deepseek-v4-flash`
- 新增 `spotDetail` 默认 `deepseek-v4-flash`

保留 Pro 作为未来「深度攻略模式」(2.0)可选项,通过环境变量暴露,当前不使用:
- `DEEPSEEK_MODEL=deepseek-v4-flash`(默认)
- `DEEPSEEK_PRO_MODEL=deepseek-v4-pro`(保留口子,当前不调用)

实时请求超时可压到 8~12s,减少空白和等待。

## 范围

1. 新增 `spotDetail` 云函数:点击推荐点 → Flash 生成种草详情(零依赖,不碰数据库)。
2. 详情缓存放**前端本地** `wx.setStorageSync`:同一个点第二次点开直接读本地,不再调云函数。
3. 路线详情页(route-detail)增加底部详情弹层:点卡片主体开详情,点导航按钮直接导航。
4. 模型策略统一:三个云函数默认 `deepseek-v4-flash`,保留 Pro 环境变量。

**不在本次范围:** 2.0 游记模块(仅记录进 roadmap),真实图片源,云数据库缓存。

## 组件设计

### 1. spotDetail 云函数

目录结构与其他云函数一致,自带 `http.js` / `config.js` / `deepseek.js`(可从 recommendDest 复用同样封装),新增 `index.js`。

**零依赖**:和现有两个云函数一致,`dependencies: {}`,只用 Node 内置 https。spotDetail 不碰数据库、不装 `wx-server-sdk`,不给部署再加失败面。缓存完全由前端负责。spotDetail 每次被调用就是「生成一次详情并返回」,是否命中缓存由前端决定要不要发起调用。

#### 输入(前端点某个推荐点时传)

```js
{
  name: '温汤温泉',           // 点名(必填)
  kind: 'scenery',           // 类型: scenery|food|town|gas
  desc: '宜春富硒温泉…',      // planRoute 已生成的一句话理由(可空)
  destName: '宜春明月山',     // 所在路线的目的地(给 AI 背景)
  originName: '新余'          // 出发地(可空,给"从哪骑来"的语境)
}
```

#### 输出(结构化 JSON,前端弹层直接渲染)

```js
{
  ok: true,
  detail: {
    title: '温汤温泉',
    slogan: '骑完山路最舒服的一站',              // 一句话钩子
    intro: '150~250字种草正文(摩旅视角)…',        // 为什么值得去
    highlights: ['富硒水质', '露天泡池', '夜泡看星'], // 3~5个看点标签
    stayTime: '1~2小时',                          // 推荐停留时长
    bestTime: '傍晚或返程前',                      // 适合什么时间
    tips: '演出需提前看场次'                        // 一条小提醒(可空)
  }
}
```

失败时返回 `{ ok:false, msg }`。前端弹层显示「暂时没拿到介绍,可直接导航过去」并保留导航按钮。

#### AI 调用

- 模型:`deepseek-v4-flash`
- 超时:约 10s(复用带 timeout 的 http 封装)
- prompt:以「资深摩旅领队」口吻,针对这一个具体点,结合「在这条路线上、骑行到达」的语境写介绍;强调摩旅视角(路上怎么停、到那看什么、玩多久、适合什么时间);要求输出规定的 JSON 结构。
- 解析:`response_format: json_object`,失败/字段缺失时逐字段降级(intro 至少给 desc 兜底)。

### 2. 前端本地缓存(wx.setStorageSync)

缓存放在前端,用微信本地存储。路线详情页在调 spotDetail 之前先查本地,命中就直接用,不发起云函数调用。

存储键与结构:
```js
// key: 'spotDetail:v1:' + kind + '_' + name   例:'spotDetail:v1:scenery_温汤温泉'
// value:
{
  detail: { title, slogan, intro, highlights, stayTime, bestTime, tips },
  ts: 1721000000000   // 写入时间戳(供以后做过期,当前不设过期)
}
```

- 键里带版本段 `v1`(= `DETAIL_VERSION`)。以后 detail 结构变了就 bump 成 `v2`,旧键自然不命中,无需手动清理。
- 缓存键 = `kind + '_' + name`,同名不同类型不撞。
- 当前不设过期(种草介绍基本不变);以后要过期,用 `ts` 判断即可。
- 存储量极小(每条几百字 JSON),微信单 key 上限 1MB、总上限 10MB,足够。

#### 读写流程

```
点击某点
  → 前端用 key(spotDetail:v1:kind_name) 查 wx.getStorageSync
      命中 → 直接渲染缓存 detail(不调云函数)
      未命中 → 调 spotDetail 云函数
             → DeepSeek Flash 生成 detail
             → 成功: wx.setStorageSync 写本地 + 渲染
             → 失败: 降级(用原 desc 当 intro),不写缓存
```

`DETAIL_VERSION`(前端常量)当前为 `1`,拼进 storage key。

### 3. 路线详情页底部弹层

#### 交互
沿途停靠(waypoints)和到达后玩乐(experiences)的每个卡片:
- **点卡片主体** → 打开底部详情弹层,触发 spotDetail 调用
- **点导航按钮** → 保持现有 `wx.openLocation` 直接导航(catchtap 阻止冒泡,不触发弹层)

注意:现有卡片主体已绑定 `onFocusStop`/`onFocusExp`(地图飞点)。改为:点卡片主体既飞点又开弹层,或把「开弹层」作为主动作、地图飞点合并进去。实现时统一为「点卡片 → 开弹层(同时地图飞到该点)」。

#### 弹层结构(WXML 新增)
```
详情弹层(fixed 覆盖底部,带遮罩)
├─ 视觉封面区: 类型渐变背景 + emoji/icon + 类型标签
├─ 标题区: title + slogan
├─ 加载态: "AI 正在生成介绍…"(spotDetail 请求中)
├─ 正文: intro
├─ 看点标签: highlights(chips)
├─ 实用信息: stayTime / bestTime / tips
└─ 操作: [导航过去](主) [收起](次)
```

#### 类型视觉映射(无真实图片)
- 风景 scenery: 🏔️ 绿色渐变
- 美食 food: 🍜 橙色渐变
- 古镇 town: 🏘️ 紫色渐变
- 温泉/演出等仍归 scenery,靠 emoji 细分(可选)
- 加油 gas: ⛽ 灰色(一般不开详情,gas 卡片可不挂弹层)

#### 前端状态
```js
data: {
  detailVisible: false,
  detailLoading: false,
  detail: null,          // spotDetail 返回的 detail
  detailTarget: null     // 当前点 {name,kind,latitude,longitude} 供弹层内导航
}
```

- 打开弹层:setData 显示 + loading,调 spotDetail
- 成功:填 detail,关 loading
- 失败:关 loading,detail 置一个降级对象(intro 用原 desc,保留导航)
- 弹层内「导航过去」用 detailTarget 坐标 `wx.openLocation`

#### 缓存命中前端体验
- 命中本地缓存:同步读取,几乎瞬开,不显示 loading、不调云函数
- 未命中:显示 loading,调 spotDetail 等 Flash 生成(目标 <10s)

## 数据流

```
route-detail 列表卡片 (tap)
   │  cacheKey = kind + '_' + name
   ▼
前端查本地缓存 wx.getStorageSync('spotDetail:' + cacheKey)
   ├─ 命中且 version 匹配 → 直接渲染,结束(不调云函数)
   └─ 未命中 → 调 spotDetail 云函数 {name, kind, desc, destName, originName}
                 ▼
              DeepSeek Flash 生成 detail
                 ▼
              返回 {ok, detail}
                 ▼
              前端写本地缓存 + 渲染
   ▼
底部弹层渲染 → [导航过去] wx.openLocation(用 detailTarget 坐标)
```

## 错误处理

- spotDetail AI 失败:`{ok:false}`,前端弹层降级(用原 desc 当 intro,保留导航按钮),不写本地缓存。
- spotDetail 超时(~10s):同失败降级。
- 本地缓存读失败(存储异常/被清):降级为「按未命中处理」,直接调云函数生成,不因缓存层故障阻断。
- 本地缓存写失败(存储满/异常):忽略(不影响本次展示),下次重新生成。
- 前端调用失败(网络):弹层显示「暂时没拿到介绍,可直接导航过去」+ 导航按钮。

## 测试计划

云函数 spotDetail(本地可跑的部分,不含真实 key 的走 mock/环境变量):
- 正常路径:mock AI 返回完整 JSON → 返回 `{ok:true, detail}`,字段齐全。
- 字段缺失:mock AI 返回部分字段 → 逐字段降级(intro 用 desc 兜底,highlights 空数组等)。
- AI 失败/超时 → `{ok:false, msg}`。

前端(开发者工具真机/模拟器肉眼验证,CLI auto-preview 只做编译粗筛):
- 点沿途点卡片 → 弹层出现 + loading → 内容填充。
- 点「导航过去」→ 打开地图导航。
- 点导航按钮不触发弹层(catchtap 生效)。
- 再次点同一个点 → 本地缓存命中,几乎秒开(无 loading 或极短)。
- 缓存 version 变更后,旧缓存视为未命中,重新调云函数。

## 需要用户在云开发控制台配合

1. 给 `spotDetail` 云函数配置环境变量:`DEEPSEK_KEY`(注意少一个 E 的拼写)、可选 `DEEPSEEK_MODEL`(默认 flash)。
   - 注:spotDetail 只用 DeepSeek,不需要 AMAP_KEY,也不碰云数据库(缓存在前端)。
2. 部署 `spotDetail`,并重新部署 `planRoute` / `recommendDest`(模型默认改为 flash 后)。
   - 不需要新建任何云数据库集合。

## 与产品定位的一致性

- 强化「种草 → 选路 → 自行导航」链路,不做导航本身。
- Flash 优先保证「快速被种草」的体验,而非一次生成超长百科。
- 缓存让热门点复用,降本提速,符合小步快跑。

## 关联

- [[product-positioning]] 种草选路而非导航
- [[project-overview]] 架构与技术选型
- [[v2-travelogue-roadmap]] 2.0 游记模块方向(本次不做)
