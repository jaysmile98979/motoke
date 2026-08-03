# 路线规划 AI 增强实现说明

本文档记录当前已落地的 `planRoute` 实现，避免再按早期设计稿里的 `scenery/food/along` 旧契约开发。

## 当前目标

路线规划不只返回高德驾车折线，还要给摩旅用户补足两类内容：

- 沿途停靠点：顺路或小绕行值得停的古镇、观景点、地方美食、加油站。
- 到达后体验点：目的地核心景区、温泉、演出、美食等，不强行投影到路线上。

高德没有摩托车专用路线，本项目采用「驾车路线 + 避开高速 + 人工安全提示」的近似方案。真实禁摩、限行和道路风险以当地法规与现场标识为准。

## 数据来源

一次规划里主要使用三类数据，全部有超时和降级：

- 高德：目的地地理编码、驾车路线、多策略路线、逆地理走廊采样、沿途加油站。
- DeepSeek：基于目的地和实际途经区县生成路线点评、沿途停靠点、到达后体验点、近期活动。
- 智谱 Web Search：可选增强源。配置 `ZHIPU_KEY` 后查询目的地攻略和近期活动；不配置时自动降级，不影响路线返回。

## 主要流程

1. 校验入参：`origin` 经纬度必须合法，`destName` 长度为 2-60 字，`destLoc` 如存在也必须合法。
2. 解析目的地坐标：优先使用前端传入的 `destLoc`，否则用高德地理编码。
3. 多策略规划路线：高德策略 `3/4/6`，分别对应推荐、避堵、最短，均避开高速。
4. 路线走廊采样：从代表性路线抽样并逆地理，得到实际途经区县。
5. AI 生成目的地级推荐包：生成 `comment/waypoints/experiences/food/events`。
6. 坐标补全：推荐点用高德地理编码补坐标；沿途点可退到所属区县中心并标 `approx`。
7. 路线级过滤：每条路线按自己的 polyline 过滤 AI `waypoints`，离路线太远的剔除，must-see 小绕行点保留并标 `detourKm`。
8. 组装返回：沿途点加入加油站；目的地体验点合并 `experiences + food`。

## 返回契约

云函数 `planRoute` 成功时返回：

```js
{
  ok: true,
  dest: { latitude, longitude },
  routes: [{
    title,
    distance,
    duration,
    points,
    aiComment,
    waypoints,
    experiences,
    events
  }]
}
```

`waypoints[]` 固定表示沿途经过点：

```js
{
  name,
  desc,
  kind,       // scenery | food | town | gas
  latitude,
  longitude,
  approx,
  stopType: 'waypoint',
  detourKm   // 可选；大于 0 表示需绕行
}
```

`experiences[]` 固定表示到达后体验点：

```js
{
  name,
  desc,
  kind,       // scenery | food | town
  latitude,
  longitude,
  approx,
  stopType: 'experience'
}
```

`events[]` 表示目的地近期活动：

```js
{ name, desc, date }
```

## 降级策略

- `ZHIPU_KEY` 未配置或智谱失败：跳过联网攻略，只用 DeepSeek 知识和高德数据。
- DeepSeek 超时或返回空：返回基础路线，并使用本地兜底推荐包。
- 推荐点地理编码失败：沿途点尝试退到所属区县中心；体验点退到目的地中心并标 `approx`。
- 高德加油站失败：该路线只少加油站，不影响路线与 AI 推荐。

## 环境变量

`planRoute` 使用：

- `AMAP_KEY`：高德 Web 服务 Key。
- `DEEPSEEK_KEY`：DeepSeek API Key。
- `ZHIPU_KEY`：智谱 Web Search Key，可选。
- `DEEPSEEK_BASE`、`DEEPSEEK_MODEL`：可选，默认分别为 `https://api.deepseek.com`、`deepseek-v4-flash`。

代码仍兼容历史拼写 `DEEPSEK_KEY`，但新部署统一配置 `DEEPSEEK_KEY`。

## 验证建议

- 未配置 `ZHIPU_KEY` 时，规划仍能返回路线和 AI 推荐。
- 配置 `ZHIPU_KEY` 时，智谱请求使用 `content_size: 'medium'`。
- DeepSeek 超时或失败时，页面不应无限 loading。
- 规划「新余观山别院 → 宜春明月山」时，沿途停靠点不应明显偏离路线；到达后体验可包含明月山、温汤等目的地内容。
