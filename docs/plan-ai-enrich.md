# 路线规划 AI 深度增强方案（三源合成）

## 目标
把路线推荐从"高德路边随机 POI"升级为"攻略级"：人文+自然景点、目的地招牌体验（明月千古情、温汤温泉）、地道美食、结合日期的当地时令活动（如端午龙舟）。

## 病根回顾
现在 `enrichRoute` 里 prompt 写死"只从给定列表里选"，而列表来自高德沿途 4km 周边搜索。导致：目的地灵魂体验进不了候选池、POI 是无灵魂的冷数据、AI 的见识被封死。

---

## 架构：三源合成

一次规划里，数据来自三处，**并发**采集、各自独立降级：

- **① DeepSeek 知识库**（第一次调用）：当资深摩旅向导，凭见识列出这条线值得玩的景点/体验/美食，每个写清理由。不联网。
- **② 智谱联网搜索**（`search_pro`）：只搜目的地一次（3 条路线共用），补时效性与冷门细节。3 条 query：攻略/美食/近期活动，`search_recency_filter: oneMonth`。
- **③ 高德**：地理编码核实坐标（编不出的降级保留，不丢）；沿途周边搜索补加油站/真实路边馆子。

**合成**（第二次 DeepSeek 调用）：把①的见识 + ②的实时小抄一起喂进去，输出融合、去重、分类、写攻略级理由的最终结果。

### 决策（已确认）
- DeepSeek **两次调用**（知识 → 合成），质量优先。
- 智谱**只搜目的地一次**，3 条路线共用搜索结果。

---

## 数据流（planRoute/index.js 新 main 流程）

```
1. 定坐标 dest（同现在）
2. 多策略 driving 得 rawRoutes（同现在）
3. 【目的地级·只做一次】并发：
   a. askKnowledge(origin城市, destName, date)  → DeepSeek 知识库候选
   b. searchDest(destName)                       → 智谱 3 条搜索，汇总 content
4. 【目的地级·只做一次】askSynthesis(知识候选 + 搜索小抄) → 最终 POI 池
   产出：{ comment, experiences[], scenery[], food[], events[] }
   （experiences=目的地体验型；scenery/food 可能含沿途型）
5. 高德地理编码：给 4 中每个地名补坐标（并发，编不出的标 approx）
6. 【每条路线】把带坐标的池分配到该路线：
   - 沿途型（离 polyline 近）→ 投影排序为途经站
   - 目的地体验型 → 归到终点附近
   - 每条路线共享同一个 AI 池，但按各自 polyline 排序
7. 返回 routes[]，每条含 aiComment + stops 分类数据
```

---

## 前后端字段契约（关键，避免前端渲染不出）

云函数每条 route 新增/调整字段：

```js
{
  title, distance, duration, points,      // 不变
  aiComment,                               // 不变
  scenery: [ {id,name,desc,latitude,longitude,approx,along} ],
  food:    [ {id,name,desc,latitude,longitude,approx,along} ],
  experiences: [ {id,name,desc,latitude,longitude,approx} ],  // 新增：目的地体验
  events:  [ {name,desc,date} ]            // 新增：近期活动（无坐标，纯提示卡）
}
```

- `approx: true` = 坐标是城市中心兜底，非精确点（前端标"大致位置"）。
- `along: true` = 沿途经过型（参与 polyline 投影排序）；false/无 = 目的地体验型（排在终点段）。

### 前端改动（route-detail.js buildStops）
- 现在只合并 scenery+food 全部投影排序。改为：
  - `along===true` 的 → 投影到 polyline 按里程排序（途经站）。
  - `along` 非真 的 experiences + 目的地端 scenery → 不投影，整体排在终点前（"到达后玩乐"段）。
- stopsView 增加 `approx` 标记；新增 events 渲染成一张"近期活动"提示卡（wxml）。

---

## 新增/修改文件清单

1. **新建 `cloudfunctions/planRoute/search.js`** — 智谱 Web Search 封装
   - `webSearch(query, {recency, count})` → 返回 `[{title,content,link,publish_date}]`
   - `searchDest(destName, originCity)` → 并发 3 条 query，汇总精简成"攻略小抄"字符串
   - 无 ZHIPU_KEY 或失败 → 返回 ''（降级，不报错）
2. **改 `cloudfunctions/planRoute/config.js`** — 加 `ZHIPU_KEY`、`ZHIPU_SEARCH_URL`
3. **改 `cloudfunctions/planRoute/index.js`** — 重写 enrich 逻辑为三源合成（拆函数：askKnowledge / askSynthesis / geocode 补坐标 / 分配到路线）
4. **改 `pages/route-detail/route-detail.js`** — buildStops 分两类；stopsView 加 approx；events
5. **改 `pages/route-detail/route-detail.wxml`** — 停靠点区分"途经/到达后"；近期活动卡；approx 标记
6. **改 `pages/route-detail/route-detail.wxss`** — 新样式（少量）

---

## 降级策略（任一源失败不崩）
- 智谱失败/无 key → 跳过搜索，只用 DeepSeek 知识库。
- DeepSeek 知识调用失败 → 退回旧逻辑（高德周边 + 一次 DeepSeek 精选）。
- 合成失败 → 用知识库原始候选直接展示。
- 高德编码失败的点 → `approx` 兜底，不丢弃。

## 成本与延迟
- 每次规划：约 2 次 DeepSeek + 3 次智谱搜索 + N 次高德编码。较原来多约 1-2 毛/次。
- 延迟：目的地级采集/合成串到路线分配前，预计 25-40 秒。前端 loadingText 分阶段提示。

## 安全（收尾）
- 所有 key（AMAP/DEEPSEEK/ZHIPU）移到云函数环境变量，清 config.js 明文默认值。
- 提醒用户重置已在对话明文出现过的智谱 key；仓库勿公开上传。

## 验证
- 改完 `auto-preview` 编译粗筛。
- 部署 planRoute（CLI cloud 或用户右键上传）。
- 用户实测"新余观山别院 → 宜春明月山"，对比是否出现 明月千古情/温汤温泉/近期活动。
