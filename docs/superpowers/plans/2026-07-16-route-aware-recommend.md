# 路线感知推荐：沿途点绑定真实路线 + 绕行分级 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让 planRoute 的沿途推荐点真正绑定实际规划出的路线——AI 贴着真路提候选，代码用「点到路线最近距离」纯数学分级（顺路/可绕/太远），太远的剔除、中间地带只留 AI 认证的招牌并标注绕行公里。

**Architecture:** 新增纯几何模块 `geo.js`（点到折线距离 + 绕行分级，可单测）。planRoute 主流程改时序：先算路线 → 沿 polyline 采样逆地理编码得「途经区县」走廊 → 喂给 AI 提候选 → 每条路线用自己的 polyline 各自分级组装。前端沿途卡片显示「需绕行约 X 公里」。

**Tech Stack:** 微信云开发云函数（Node 内置 https，零依赖）+ 高德逆地理编码 + DeepSeek Chat Completions + 微信小程序前端（WXML/WXSS/JS）。

---

## 文件结构

**新增：**
- `cloudfunctions/planRoute/geo.js` — 纯几何：`haversineKm` / `distanceToRouteKm` / `classifyDetour` / `filterAndGradeWaypoints`。无 IO，可单测。
- `cloudfunctions/planRoute/test/geo.test.js` — 纯逻辑单测（node 内置 assert，零依赖）。

**修改：**
- `cloudfunctions/planRoute/amap.js` — 新增 `regeo`（逆地理编码，照搬 recommendDest 同款）+ 导出。
- `cloudfunctions/planRoute/index.js` — 顶部引入 `regeo` / geo.js；新增 `buildCorridor`；改 `buildDestPackage`（走廊入参 + prompt + mustSee + 数量对齐 + resolveList 丢弃失败点）；重写 `exports.main`（时序 + 每路线分级）。
- `pages/route-detail/route-detail.js` — `waypointsView` 透传 `detourKm`。
- `pages/route-detail/route-detail.wxml` — 沿途卡片加绕行标注。
- `pages/route-detail/route-detail.wxss` — 绕行标注样式。

**边界：** geo.js 只做纯数学，不碰网络。走廊/逆地理编码全程 `withTimeout` 兜底，超时/失败降级为空走廊（退回「只给地名」旧行为），不阻塞出图。experiences/food 仍绑目的地、坐标失败保留中心兜底；只有 waypoints 坐标失败才丢弃。

---

### Task 1: geo.js 纯几何 + 绕行分级（TDD）

**Files:**
- Test: `cloudfunctions/planRoute/test/geo.test.js`
- Create: `cloudfunctions/planRoute/geo.js`

- [ ] **Step 1: 先写失败测试**

`cloudfunctions/planRoute/test/geo.test.js`:

```js
// 纯逻辑单测：node 内置 assert，零依赖。运行: node cloudfunctions/planRoute/test/geo.test.js
const assert = require('assert');
const { haversineKm, distanceToRouteKm, classifyDetour, filterAndGradeWaypoints } = require('../geo.js');

function run(name, fn) {
  try { fn(); console.log('PASS ' + name); }
  catch (e) { console.error('FAIL ' + name + ': ' + e.message); process.exitCode = 1; }
}

// 1. haversineKm：北京→上海约 1067km，误差 ±40km
run('haversineKm 北京-上海约1067km', () => {
  const km = haversineKm({ latitude: 39.9, longitude: 116.4 }, { latitude: 31.2, longitude: 121.5 });
  assert.ok(Math.abs(km - 1067) < 40, '实际 ' + km);
});

// 2. haversineKm：同点为 0
run('haversineKm 同点为0', () => {
  const p = { latitude: 30, longitude: 120 };
  assert.ok(haversineKm(p, p) < 1e-6);
});

// 3. distanceToRouteKm：点落在路线顶点上 ≈ 0
run('distanceToRouteKm 点在路线上约0', () => {
  const route = [{ latitude: 30, longitude: 120 }, { latitude: 31, longitude: 121 }, { latitude: 32, longitude: 122 }];
  assert.ok(distanceToRouteKm({ latitude: 31, longitude: 121 }, route) < 1e-6);
});

// 4. distanceToRouteKm：取最近顶点（约 5.5km，介于 3~8）
run('distanceToRouteKm 取最近顶点', () => {
  const route = [{ latitude: 30, longitude: 120 }, { latitude: 31, longitude: 121 }];
  const d = distanceToRouteKm({ latitude: 31.05, longitude: 121 }, route);
  assert.ok(d > 3 && d < 8, '实际 ' + d);
});

// 5. distanceToRouteKm：空路线 = Infinity
run('distanceToRouteKm 空路线', () => {
  assert.strictEqual(distanceToRouteKm({ latitude: 30, longitude: 120 }, []), Infinity);
});

// 6. classifyDetour：8 / 50 边界
run('classifyDetour 边界 8/50', () => {
  assert.strictEqual(classifyDetour(0), 'onroute');
  assert.strictEqual(classifyDetour(8), 'onroute');
  assert.strictEqual(classifyDetour(8.1), 'detour');
  assert.strictEqual(classifyDetour(50), 'detour');
  assert.strictEqual(classifyDetour(50.1), 'toofar');
});

// 7. filterAndGradeWaypoints：onroute 保留，detourKm=0
run('grade onroute 保留', () => {
  const route = [{ latitude: 30, longitude: 120 }, { latitude: 31, longitude: 121 }];
  const out = filterAndGradeWaypoints([{ name: 'A', latitude: 30, longitude: 120, mustSee: false }], route);
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].detourKm, 0);
});

// 8. filterAndGradeWaypoints：detour 非 mustSee 剔除（约 20km）
run('grade detour 非mustSee剔除', () => {
  const route = [{ latitude: 30, longitude: 120 }];
  const out = filterAndGradeWaypoints([{ name: 'B', latitude: 30.18, longitude: 120, mustSee: false }], route);
  assert.strictEqual(out.length, 0);
});

// 9. filterAndGradeWaypoints：detour + mustSee 保留并标 detourKm（约 20km）
run('grade detour mustSee保留标注', () => {
  const route = [{ latitude: 30, longitude: 120 }];
  const out = filterAndGradeWaypoints([{ name: 'C', latitude: 30.18, longitude: 120, mustSee: true }], route);
  assert.strictEqual(out.length, 1);
  assert.ok(out[0].detourKm >= 15 && out[0].detourKm <= 25, '实际 ' + out[0].detourKm);
});

// 10. filterAndGradeWaypoints：toofar 剔除（约 111km）
run('grade toofar剔除', () => {
  const route = [{ latitude: 30, longitude: 120 }];
  const out = filterAndGradeWaypoints([{ name: 'D', latitude: 31, longitude: 120, mustSee: true }], route);
  assert.strictEqual(out.length, 0);
});

// 11. filterAndGradeWaypoints：坐标缺失剔除
run('grade 坐标缺失剔除', () => {
  const route = [{ latitude: 30, longitude: 120 }];
  const out = filterAndGradeWaypoints([{ name: 'E', mustSee: true }], route);
  assert.strictEqual(out.length, 0);
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node cloudfunctions/planRoute/test/geo.test.js`
Expected: FAIL，报 `Cannot find module '../geo.js'`

- [ ] **Step 3: 写最小实现**

`cloudfunctions/planRoute/geo.js`:

```js
// geo.js —— planRoute 纯几何：点到路线距离 + 绕行分级。无 IO，可单测。

// 两经纬点球面距离（公里）
function haversineKm(a, b) {
  const R = 6371;
  const rad = Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * rad;
  const dLng = (b.longitude - a.longitude) * rad;
  const s = Math.sin(dLat / 2) ** 2 +
    Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

// 候选点到整条路线的最近距离（公里）：取到各路线顶点的最小 haversine。
// 顶点已抽稀到 ≤1000，密度足够，用“点到顶点”近似“点到折线”，零 API、毫秒级。
function distanceToRouteKm(point, routePoints) {
  if (!point || !Array.isArray(routePoints) || routePoints.length === 0) return Infinity;
  let best = Infinity;
  for (let i = 0; i < routePoints.length; i++) {
    const d = haversineKm(point, routePoints[i]);
    if (d < best) best = d;
  }
  return best;
}

// 绕行分级：顺路 ≤8km / 可绕 8~50km / 超 50km 太远
const ONROUTE_KM = 8;
const DETOUR_MAX_KM = 50;
function classifyDetour(km) {
  if (km <= ONROUTE_KM) return 'onroute';
  if (km <= DETOUR_MAX_KM) return 'detour';
  return 'toofar';
}

// 对候选沿途点按某条路线分级、过滤、标注绕行距离（纯逻辑）。
// 规则：坐标缺失剔除；toofar 剔除；detour 仅当 mustSee 保留；onroute 保留。
// 返回新数组，每项加 detourKm（onroute 为 0，detour 为四舍五入公里）。
function filterAndGradeWaypoints(waypoints, routePoints) {
  const out = [];
  (Array.isArray(waypoints) ? waypoints : []).forEach((wp) => {
    if (!wp || typeof wp.latitude !== 'number' || typeof wp.longitude !== 'number') return;
    const km = distanceToRouteKm(wp, routePoints);
    const cls = classifyDetour(km);
    if (cls === 'toofar') return;
    if (cls === 'detour' && !wp.mustSee) return;
    out.push(Object.assign({}, wp, { detourKm: cls === 'detour' ? Math.round(km) : 0 }));
  });
  return out;
}

module.exports = { haversineKm, distanceToRouteKm, classifyDetour, filterAndGradeWaypoints, ONROUTE_KM, DETOUR_MAX_KM };
```

- [ ] **Step 4: 运行测试确认通过**

Run: `node cloudfunctions/planRoute/test/geo.test.js`
Expected: 11 行全部 `PASS`，退出码 0

- [ ] **Step 5: 提交**

```bash
git add cloudfunctions/planRoute/geo.js cloudfunctions/planRoute/test/geo.test.js
git commit -m "feat(planRoute): 纯几何 geo.js（点到路线距离 + 绕行分级）+ 单测"
```

---

### Task 2: amap.js 新增逆地理编码 regeo

**Files:**
- Modify: `cloudfunctions/planRoute/amap.js`（顶部加 `regeo` 函数 + 导出）

- [ ] **Step 1: 加 regeo 函数**

在 `cloudfunctions/planRoute/amap.js` 中，`const BASE = 'https://restapi.amap.com/v3';`（第 5 行）之后、`// 地理编码：地名 → 坐标` 之前，插入：

```js

// 逆地理编码：坐标 → 省/市/区县（用于取路线实际途经区县）
async function regeo(loc) {
  const url = `${BASE}/geocode/regeo?key=${AMAP_KEY}&location=${loc.longitude},${loc.latitude}&extensions=base`;
  const res = await httpGet(url);
  if (res.status === '1' && res.regeocode) {
    const c = res.regeocode.addressComponent;
    return {
      city: (c.city && c.city.length ? c.city : c.province),
      adcode: c.adcode,
      district: c.district,
      province: c.province
    };
  }
  return null;
}
```

- [ ] **Step 2: 加入导出**

把 `cloudfunctions/planRoute/amap.js` 末尾的导出行：

```js
module.exports = { geocode, driving, around, downsamplePoints, AMAP_KEY };
```

改为：

```js
module.exports = { geocode, driving, around, regeo, downsamplePoints, AMAP_KEY };
```

- [ ] **Step 3: 语法检查**

Run: `node --check cloudfunctions/planRoute/amap.js && echo OK`
Expected: 输出 `OK`

- [ ] **Step 4: 提交**

```bash
git add cloudfunctions/planRoute/amap.js
git commit -m "feat(planRoute): amap 新增逆地理编码 regeo（取途经区县用）"
```

---

### Task 3: index.js 走廊构建 + buildDestPackage 喂真路

**Files:**
- Modify: `cloudfunctions/planRoute/index.js`（顶部引入；新增 `buildCorridor`；整体替换 `buildDestPackage`）

- [ ] **Step 1: 顶部引入 regeo 和 geo.js**

把 `cloudfunctions/planRoute/index.js` 第 4-6 行：

```js
const { geocode, driving, around } = require('./amap.js');
const { askJson } = require('./deepseek.js');
const { gatherGuide } = require('./search.js');
```

替换为：

```js
const { geocode, driving, around, regeo } = require('./amap.js');
const { askJson } = require('./deepseek.js');
const { gatherGuide } = require('./search.js');
const { filterAndGradeWaypoints } = require('./geo.js');
```

- [ ] **Step 2: 新增 buildCorridor 函数**

在 `gatherGasStations` 函数定义之前（即 `// ============ 路线级：高德沿途加油站` 注释行之前）插入：

```js
// ============ 路线走廊：采样 + 逆地理编码 ============
// 沿代表性路线等距采样，逆地理编码得到实际途经区县（去重），供 AI 贴着真路推荐。
// 超时/失败降级为空数组（退回“只给地名”旧行为），不报错、不阻塞出图。
async function buildCorridor(points) {
  const samples = samplePoints(points, 7);
  const regeos = await Promise.all(samples.map((pt) => withTimeout(regeo(pt), 2500, null)));
  const names = [];
  regeos.forEach((g) => {
    if (!g) return;
    const nm = g.district || g.city;
    if (nm && names.indexOf(nm) === -1) names.push(nm);
  });
  return names;
}

```

- [ ] **Step 3: 整体替换 buildDestPackage**

把整个 `buildDestPackage` 函数（从 `async function buildDestPackage(destName, originCity, cityCenter, budgetMs) {` 到其对应的结束 `}`）替换为：

```js
async function buildDestPackage(destName, originCity, cityCenter, corridor, budgetMs) {
  // 智谱联网搜攻略是增强项，最多等 6.5s；慢了就直接退化为空串。
  const guide = await withTimeout(gatherGuide(destName, originCity), Math.min(6500, budgetMs), '');
  const corridorText = (Array.isArray(corridor) && corridor.length) ? corridor.join('、') : '';

  const prompt =
    '你是骑行中国多年的资深摩旅领队，熟悉各地人文与自然景观、地道美食。' +
    '摩旅讲究走走停停、一段段享受，所以既要沿途值得停的点，也要目的地的招牌体验。' +
    '下面给你三类资料：一是你自己的经验知识，二是联网攻略参考，三是本条路线【实际途经的区县】。请综合后输出最终推荐。' +
    '输出 JSON：' +
    '{"comment":"一句话路线点评(40字内,有画面感)",' +
    '"waypoints":[{"name":"具体地名","city":"所在市或县","kind":"scenery|food|town","desc":"为什么值得在此停(30字内)","mustSee":true或false}],' +
    '"experiences":[{"name":"具体地名","desc":"为什么值得去(30字内)"}],' +
    '"food":[{"name":"具体店名或菜名","desc":"特色(20字内)"}],' +
    '"events":[{"name":"活动名","desc":"简介+时间(30字内)","date":"YYYY-MM或时间描述"}]}。' +
    'waypoints 是出发地到目的地之间、路上顺道能停的古镇/观景台/地道馆子(带 city 便于定位)，最多8个；' +
    '【重要】waypoints 必须落在或紧贴上面给出的“实际途经区县”，不要推荐离这条路很远、需要专门大幅绕道的点；' +
    'mustSee 字段：只有当这个点是当地公认招牌/必看、值得为它专门绕一小段路时才填 true，普通顺路点填 false；' +
    'experiences 是到达目的地后值得体验的人文/自然景点、招牌体验(如温泉/演出)，最多6个；' +
    'food 最多4个；events 只列近期真实活动(没有就空数组)。' +
    '如果途经区县资料为空或不足，也尽量用经验知识给出合理的顺路点。只给真实存在的地名。';

  let merged = await withTimeout(
    askJson(prompt, JSON.stringify({ 出发地: originCity || '', 目的地: destName, 途经区县: corridorText, 联网攻略资料: guide || '' })),
    Math.min(14000, Math.max(0, budgetMs - 9000)),
    null
  ) || blankDestPackage();

  // DeepSeek 慢/失败时也要给用户基础内容，不能只剩起点终点。
  if (asArray(merged.waypoints).length === 0 && asArray(merged.experiences).length === 0 && asArray(merged.food).length === 0) {
    if (/明月山/.test(destName)) {
      merged = {
        comment: '赣西山水线，适合走走停停，到达后泡温泉看演出。',
        waypoints: [
          { name: '分宜县城', city: '分宜县', kind: 'town', desc: '新余到宜春路上的中段补给点', mustSee: false },
          { name: '温汤镇', city: '宜春市', kind: 'town', desc: '富硒温泉小镇，适合到达后放松', mustSee: true }
        ],
        experiences: [
          { name: '明月山国家级风景名胜区', desc: '登山栈道与山景是核心体验' },
          { name: '温汤温泉', desc: '宜春富硒温泉，骑完放松很合适' },
          { name: '明月千古情景区', desc: '人文演出补足夜间体验' }
        ],
        food: [
          { name: '宜春扎粉', desc: '本地特色米粉' },
          { name: '温汤发糕', desc: '温汤镇小吃' }
        ],
        events: []
      };
    } else {
      merged = {
        comment: '先按路线抵达目的地，再围绕核心景区慢慢玩。',
        waypoints: [],
        experiences: [{ name: destName, desc: '目的地核心区域，适合到达后深度体验' }],
        food: [],
        events: []
      };
    }
  }

  // 高德给每个推荐地名补坐标。
  // dropOnFail=true（waypoints）：坐标编不出就丢弃（不再 planted 到终点）。
  // dropOnFail=false（experiences/food）：坐标编不出用目的地中心兜底并标 approx（它们本就绑目的地）。
  const resolveList = async (list, fixedKind, limit, dropOnFail) => {
    const arr = dedupeByName(list).slice(0, limit);
    const out = await Promise.all(arr.map(async (a) => {
      const hint = a.city || destName;
      let coord = await withTimeout(resolveCoord(a.name, hint, dropOnFail ? null : cityCenter), 3000, null);
      if (!coord) {
        if (dropOnFail) return null;   // waypoints：坐标编不出/超时就丢弃，不 planted 到终点
        coord = { latitude: cityCenter.latitude, longitude: cityCenter.longitude, approx: true }; // experiences/food：目的地中心兜底
      }
      return { name: a.name, desc: a.desc || '', kind: normKind(fixedKind || a.kind),
        latitude: coord.latitude, longitude: coord.longitude, approx: coord.approx,
        mustSee: !!a.mustSee };
    }));
    return out.filter(Boolean);
  };

  const [waypoints, experiences, food] = await Promise.all([
    resolveList(merged.waypoints, '', 8, true),
    resolveList(merged.experiences, 'scenery', 6, false),
    resolveList(merged.food, 'food', 4, false)
  ]);

  return {
    comment: merged.comment || '',
    waypoints,
    experiences,
    food,
    events: asArray(merged.events).slice(0, 4)
  };
}
```

- [ ] **Step 4: 语法检查**

Run: `node --check cloudfunctions/planRoute/index.js && echo OK`
Expected: 输出 `OK`

- [ ] **Step 5: 回归 geo 单测（确保没被带坏）**

Run: `node cloudfunctions/planRoute/test/geo.test.js`
Expected: 11 行 `PASS`

- [ ] **Step 6: 提交**

```bash
git add cloudfunctions/planRoute/index.js
git commit -m "feat(planRoute): 路线走廊 buildCorridor + buildDestPackage 喂真路(途经区县+mustSee+数量对齐+失败点丢弃)"
```

---

### Task 4: index.js 主流程改时序 + 每路线分级

**Files:**
- Modify: `cloudfunctions/planRoute/index.js`（整体替换 `exports.main`）

- [ ] **Step 1: 整体替换 exports.main**

把整个 `exports.main = async (event) => { ... };` 块替换为：

```js
exports.main = async (event) => {
  const { origin, destName, destLoc } = event;
  try {
    // 1. 目的地坐标
    let dest = destLoc;
    if (!dest || !dest.latitude) dest = await withTimeout(geocode(destName), 6000, null);
    if (!dest) return { ok: false, msg: '无法识别目的地：' + destName };

    const originCity = event.originCity || event.originName || '';

    // 2. 先算路线（多策略并行），走廊和 AI 推荐都要基于真实路线
    const planned = await Promise.all(STRATEGIES.map(async (s) => {
      const r = await withTimeout(driving(origin, dest, s.code), 7000, null);
      return (r && r.points.length) ? Object.assign(r, { title: s.title }) : null;
    }));

    // 去掉里程几乎相同的重复路线，保留策略顺序
    const rawRoutes = [];
    planned.filter(Boolean).forEach((r) => {
      const dup = rawRoutes.find((x) => Math.abs(x.distance - r.distance) < 50);
      if (!dup) rawRoutes.push(r);
    });
    if (rawRoutes.length === 0) return { ok: false, msg: '未能规划出路线' };

    // 3. 路线走廊：代表性一条 polyline 采样逆地理编码，拿到实际途经区县
    const corridor = await withTimeout(buildCorridor(rawRoutes[0].points), 6000, []);

    // 4.【目的地级】AI 推荐包（喂真路走廊，限时）+【路线级】高德加油站（限时），并发
    const [destPkg, gasPerRoute] = await Promise.all([
      withTimeout(buildDestPackage(destName, originCity, dest, corridor, 30000), 32000, blankDestPackage()),
      withTimeout(Promise.all(rawRoutes.map((r) => withTimeout(gatherGasStations(r), 4000, []))), 5000, rawRoutes.map(() => []))
    ]);

    // 5. 组装：每条路线用自己的 polyline 各自分级（onroute 收、detour 仅 mustSee 收并标绕行、toofar 剔除）
    const routes = rawRoutes.map((r, i) => {
      const graded = filterAndGradeWaypoints(destPkg.waypoints, r.points);
      const aiWaypoints = graded.map((p) => Object.assign({ stopType: 'waypoint' }, p));
      const gas = asArray(gasPerRoute[i]).map((p) => Object.assign({ stopType: 'waypoint' }, p));
      const waypoints = aiWaypoints.concat(gas);
      const experiences = asArray(destPkg.experiences).concat(asArray(destPkg.food)).map((p) => Object.assign({ stopType: 'experience' }, p));
      return {
        title: r.title,
        distance: fmtDistance(r.distance),
        duration: fmtDuration(r.duration),
        points: r.points,
        aiComment: destPkg.comment || '',
        waypoints,             // 沿途经过型：分级后的 AI 推荐点(带 detourKm) + 加油站
        experiences,           // 目的地体验型：景点/招牌体验/美食
        events: asArray(destPkg.events) // 近期活动（目的地共用）
      };
    });

    return { ok: true, dest, routes };
  } catch (e) {
    console.error('[planRoute] 出错', e);
    return { ok: false, msg: e.message };
  }
};
```

- [ ] **Step 2: 语法检查**

Run: `node --check cloudfunctions/planRoute/index.js && echo OK`
Expected: 输出 `OK`

- [ ] **Step 3: 回归 geo 单测**

Run: `node cloudfunctions/planRoute/test/geo.test.js`
Expected: 11 行 `PASS`

- [ ] **Step 4: 提交**

```bash
git add cloudfunctions/planRoute/index.js
git commit -m "feat(planRoute): 主流程改时序(先路线→走廊→AI) + 每条路线各自绕行分级组装"
```

---

### Task 5: 前端透传 detourKm

**Files:**
- Modify: `pages/route-detail/route-detail.js`（`selectRoute` 里的 `waypointsView` 加 `detourKm`）

- [ ] **Step 1: waypointsView 增加 detourKm 字段**

把 `pages/route-detail/route-detail.js` 中 `waypointsView` 的构造（`selectRoute` 里）：

```js
    const waypointsView = waypoints.map((p, i) => ({
      no: i + 1, markerId: wpMarkerIds[i],
      name: p.name, desc: p.desc, type: p.type, typeLabel: typeLabel(p.type),
      legText: p.legText, latitude: p.latitude, longitude: p.longitude
    }));
```

替换为：

```js
    const waypointsView = waypoints.map((p, i) => ({
      no: i + 1, markerId: wpMarkerIds[i],
      name: p.name, desc: p.desc, type: p.type, typeLabel: typeLabel(p.type),
      legText: p.legText, latitude: p.latitude, longitude: p.longitude,
      detourKm: p.detourKm || 0
    }));
```

（`buildWaypoints` 用 `Object.assign` 保留后端字段，`detourKm` 会随点透传到这里；加油站没有 `detourKm`，`|| 0` 兜底。）

- [ ] **Step 2: 语法检查**

Run: `node --check pages/route-detail/route-detail.js && echo OK`
Expected: 输出 `OK`

- [ ] **Step 3: 提交**

```bash
git add pages/route-detail/route-detail.js
git commit -m "feat(route-detail): 沿途点视图透传 detourKm(绕行公里)"
```

---

### Task 6: 前端沿途卡片绕行标注

**Files:**
- Modify: `pages/route-detail/route-detail.wxml`（沿途 stop 卡片加绕行标注）
- Modify: `pages/route-detail/route-detail.wxss`（追加样式）

- [ ] **Step 1: WXML 加绕行标注**

在 `pages/route-detail/route-detail.wxml` 沿途经过站的 `stop-body` 里，把：

```html
        <view class="stop-body" bindtap="onFocusStop" data-index="{{index}}">
          <view class="stop-name">
            {{s.name}}
            <text class="stop-tag {{s.type}}">{{s.typeLabel}}</text>
          </view>
          <view class="stop-desc" wx:if="{{s.desc}}">{{s.desc}}</view>
          <view class="stop-nav" catchtap="onNavStop" data-index="{{index}}">导航到这一站 →</view>
        </view>
```

替换为：

```html
        <view class="stop-body" bindtap="onFocusStop" data-index="{{index}}">
          <view class="stop-name">
            {{s.name}}
            <text class="stop-tag {{s.type}}">{{s.typeLabel}}</text>
            <text class="stop-detour" wx:if="{{s.detourKm > 0}}">↩ 需绕行约 {{s.detourKm}} 公里</text>
          </view>
          <view class="stop-desc" wx:if="{{s.desc}}">{{s.desc}}</view>
          <view class="stop-nav" catchtap="onNavStop" data-index="{{index}}">导航到这一站 →</view>
        </view>
```

- [ ] **Step 2: WXSS 加样式**

在 `pages/route-detail/route-detail.wxss` 末尾追加：

```css
/* 沿途点绕行标注（仅“可绕”级别的点显示） */
.stop-detour {
  display: inline-block;
  font-size: 20rpx;
  color: #c76a17;
  background: #fff7e6;
  border-radius: 6rpx;
  padding: 2rpx 10rpx;
  margin-left: 8rpx;
  vertical-align: middle;
}
```

- [ ] **Step 3: 提交**

```bash
git add pages/route-detail/route-detail.wxml pages/route-detail/route-detail.wxss
git commit -m "feat(route-detail): 沿途卡片显示“需绕行约 X 公里”标注"
```

---

### Task 7: 部署 planRoute + 云端冒烟（用户执行）

> 此任务含云端操作，由**用户在微信开发者工具**完成。planRoute 无新增依赖（geo.js 是内置逻辑文件），部署即可。

- [ ] **Step 1: 上传并部署 planRoute**

微信开发者工具左侧 `cloudfunctions/planRoute` 目录右键 →「上传并部署：云端安装依赖」。若提示函数处于 Updating 状态，等约 30s 再重试。

- [ ] **Step 2: 确认环境变量齐全**

planRoute 需要 `AMAP_KEY`（走廊逆地理编码要用）、`DEEPSEK_KEY`。这些之前已配，无需改动；确认在腾讯云控制台 → 云开发 → 云函数 → planRoute → 环境变量里存在即可。

- [ ] **Step 3: 云端冒烟（可选）**

开发者工具「云开发 → 云函数 → planRoute → 云端测试」，传入：

```json
{ "origin": { "latitude": 27.81, "longitude": 114.92 }, "originName": "新余", "destName": "宜春明月山" }
```

Expected: 返回 `{ ok: true, dest, routes: [...] }`，其中每条 route 的 `waypoints` 里 AI 推荐点带 `detourKm` 字段（顺路点为 0）。

---

### Task 8: 编译粗筛 + 模拟器验证 + 推送

**Files:** 无（验证 + 收尾）

- [ ] **Step 1: 编译粗筛（auto-preview）**

先确认微信开发者工具正在运行且开了「设置→安全→服务端口」，问用户当前端口号，记为 `<PORT>`。

Run: `cd "/d/software/weixindeveloptool" && ./node.exe cli.js auto-preview --project "d:/yingyongkaifa/motorcycle-touring" --port <PORT> 2>&1 | head -60`
Expected: 出现 `✔ auto-preview`。若报编译错误，回到对应文件修正。

- [ ] **Step 2: 模拟器肉眼验证（用户操作，逐条确认）**

在开发者工具模拟器里规划一条长途（如新余→海南 或 →新疆喀什），确认：
- 沿途停靠点**确实落在实际途经区县附近**，不再出现离路几十公里的点混进顺路列表。
- 8~50km 的点：只有被 AI 判为必看时才出现，且卡片显示「↩ 需绕行约 X 公里」。
- 切换不同路线 tab → 沿途点**各自不同**（取决于各自 polyline），不再三条一模一样。
- 地理编码失败的点不再出现在终点位置。
- 走廊超时/未配 key 时不报错、仍能出图（可临时观察正常网络下是否稳定出结果）。
- 规划耗时仍在可接受范围（比改造前多约 2~3 秒，不超时）。

- [ ] **Step 3: 若前面步骤有改动则补提交**

```bash
git add -A
git commit -m "fix(route-aware): 联调修正"
```

（无改动则跳过）

- [ ] **Step 4: 推送到远端**

```bash
git push
```

Expected: 推送成功到 `origin/main`（`https://github.com/jaysmile98979/motoke.git`）。因本机连 GitHub 不稳，push 由用户执行。

---

## 交付验收标准

- 沿途 waypoints 真正绑定实际路线：落在途经区县附近，离路太远的点被剔除。
- 8~50km 的点仅当 AI 标 `mustSee` 才保留，并在卡片标「需绕行约 X 公里」。
- 超 50km 剔除；坐标编不出的沿途点丢弃（不再 planted 到终点）。
- 三条路线沿途点各自分级、互不相同。
- 走廊/逆地理编码超时或未配 key → 优雅降级为「只给地名」旧行为，不报错、不阻塞出图。
- 云函数总耗时在 60s 内。
- 全程零新增依赖，不新建云数据库。
