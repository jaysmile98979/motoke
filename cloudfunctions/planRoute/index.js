// cloudfunctions/planRoute/index.js —— 路线规划核心（功能1）
// 三源合成：DeepSeek知识库 + 智谱联网攻略 + 高德坐标核实
// 60s 云函数限制下的原则：AI推荐为主，但所有外部源都限时，超时就降级返回路线。
const { geocode, driving, around, regeo } = require('./amap.js');
const { askJson, getLastFailReason, setLastFailReason } = require('./deepseek.js');
const { gatherGuide } = require('./search.js');
const { filterAndGradeWaypoints, planTier, mapLimit, haversineKm } = require('./geo.js');
const { checkNoRide } = require('./noRide.js');

// 高德驾车策略：产出 3 条差异化路线。摩托不能上高速，默认都避开高速。
// 3=不走高速；4=躲避拥堵且不走高速；6=不走高速且距离优先
const STRATEGIES = [
  { code: 3, title: '推荐路线' },
  { code: 4, title: '避堵路线' },
  { code: 6, title: '最短路线' }
];

// 高德 POI 类型码：加油站(010100)
const TYPE_GAS = '010100';

function fmtDistance(m) {
  return m >= 1000 ? (m / 1000).toFixed(1) + ' 公里' : m + ' 米';
}
function fmtDuration(s) {
  const totalMin = Math.max(0, Math.round(Number(s || 0) / 60));
  const h = Math.floor(totalMin / 60);
  const min = totalMin % 60;
  return h > 0 ? `${h}小时${min}分` : `${min}分钟`;
}

function normalizeCoord(p) {
  if (!p || typeof p !== 'object') return null;
  const latitude = Number(p.latitude);
  const longitude = Number(p.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
  return { latitude, longitude };
}

function normalizeDestName(v) {
  return String(v || '').trim();
}

function isValidCoord(p) {
  if (!p || typeof p !== 'object') return false;
  if (p.latitude === '' || p.longitude === '' || p.latitude == null || p.longitude == null) return false;
  const latitude = Number(p.latitude);
  const longitude = Number(p.longitude);
  return Number.isFinite(latitude) && Number.isFinite(longitude) &&
    latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180;
}

function normalizeEvent(event = {}) {
  return {
    origin: isValidCoord(event.origin) ? { latitude: Number(event.origin.latitude), longitude: Number(event.origin.longitude) } : null,
    destName: normalizeDestName(event.destName),
    destLoc: isValidCoord(event.destLoc) ? { latitude: Number(event.destLoc.latitude), longitude: Number(event.destLoc.longitude) } : null,
    originCity: String(event.originCity || event.originName || '').trim()
  };
}

// 沿路按累计里程等距采样（而非按索引等距）：
// 高德 polyline 点密度不均（城市/弯道密、直道疏），按索引等距会导致
// 中段直道（跨区县路段）采样点稀疏、走廊漏掉实际途经区县。
// 按里程等距保证采样点地理上均匀覆盖全程；保留首尾（起终点必须精确）。
function samplePoints(points, count) {
  if (!Array.isArray(points) || points.length <= count || count < 2) return points;
  // 累计里程（公里），dist[i] = 从起点到 points[i] 的路线里程
  const dist = [0];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += haversineKm(points[i - 1], points[i]);
    dist.push(total);
  }
  if (total <= 0) return points; // 全部同点的退化场景：原样返回
  const out = [points[0]];
  const target = total / (count - 1);
  let cursor = 1;
  for (let i = 1; i < count - 1; i++) {
    const want = i * target;
    while (cursor < dist.length - 1 && dist[cursor] < want) cursor++;
    out.push(points[cursor]);
  }
  out.push(points[points.length - 1]);
  return out;
}

function dedupeByName(list) {
  const seen = new Set();
  return (Array.isArray(list) ? list : []).filter((p) => {
    if (!p || typeof p !== 'object' || !p.name || seen.has(p.name)) return false;
    seen.add(p.name);
    return true;
  });
}

function normKind(kind) {
  return kind === 'food' ? 'food' : kind === 'gas' ? 'gas' : kind === 'town' ? 'town' : 'scenery';
}

function asArray(v) {
  return Array.isArray(v) ? v : [];
}

function blankDestPackage() {
  return { comment: '', waypoints: [], experiences: [], food: [], events: [] };
}

function withTimeout(promise, ms, fallback) {
  if (ms <= 0) return Promise.resolve(fallback);
  let timer;
  const safe = Promise.resolve(promise).catch(() => fallback);
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  return Promise.race([safe, timeout]).finally(() => clearTimeout(timer));
}

// 给一个地名补坐标：高德地理编码；编不出用城市中心兜底并标 approx
async function resolveCoord(name, cityHint, cityCenter) {
  try {
    const g = await geocode(name, cityHint);
    if (g && g.latitude) return { latitude: g.latitude, longitude: g.longitude, approx: false };
  } catch (e) {
    console.warn('[resolveCoord] 失败', name, e.message);
  }
  if (cityCenter) return { latitude: cityCenter.latitude, longitude: cityCenter.longitude, approx: true };
  return null;
}

// ============ 目的地级推荐包（AI 只生成一次候选，各路线再各自分级）============
// 一次 DeepSeek 同时参考自身知识 + 联网攻略 + 路线走廊；联网/走廊只是补强。
// 候选 waypoints 交由 exports.main 按每条路线的 polyline 各自 filterAndGradeWaypoints。
// 返回 { comment, waypoints[], experiences[], food[], events[] }；失败各字段降级为空。
async function buildDestPackage(destName, originCity, cityCenter, corridor, budgetMs, tier) {
  const wpLimit = (tier && tier.waypointLimit) || 8;
  const useGuide = !tier || tier.useGuide !== false; // 默认调；中长途 tier.useGuide=false 时跳过
  // 智谱联网搜攻略是增强项，最多等 3s；慢了就直接退化为空串（省时间给 DeepSeek 正文）。
  // 长途跳过：搜"目的地攻略"对跨省沿途无用、白占预算，省下的时间全给 DeepSeek 正文。
  const guide = useGuide
    ? await withTimeout(gatherGuide(destName, originCity), Math.min(3000, budgetMs), '')
    : '';
  const corridorText = (Array.isArray(corridor) && corridor.length) ? corridor.join('、') : '';
  // 短途/中途：途经县少，强制每个县尽量给一个点，别让"没大景点"的县(如分宜)被跳过导致沿途空。
  const coverClause = (!tier || tier.coverEachCounty !== false)
    ? '【务必覆盖】对上面"实际途经区县"里的每一个县/区，都尽量推荐一个当地代表性的点——哪怕是小众古村、地方小吃、老街，也不要因为它"没有大牌景点"就整个跳过这个县，保证沿途每一段都有内容；' +
      '【禁止充数】name 必须是具体的景点/古村/古镇/老街/寺庙/湖库/馆子或特色菜名，' +
      '严禁用"XX县城""XX市区""XX县""XX区"这类行政地名或行政中心来凑数——那不是"值得停的点"；' +
      '如果一个县你确实想不出具体的点，就去挖它的历史人文遗迹、地方特色美食、乡野风景，也不要退回行政地名；'
    : '';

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
    'waypoints 是出发地到目的地之间、路上顺道能停的古镇/观景台/地道馆子(带 city 便于定位)，最多' + wpLimit + '个；' +
    '【重要】waypoints 必须落在或紧贴上面给出的“实际途经区县”，不要推荐离这条路很远、需要专门大幅绕道的点；' +
    coverClause +
    '如果这是一条跨多省的长途路线，请沿途均匀分布推荐点，覆盖各个途经省市，不要只集中在起点或终点附近；' +
    'mustSee 字段：只有当这个点是当地公认招牌/必看、值得为它专门绕一小段路时才填 true，普通顺路点填 false；' +
    'experiences 是到达目的地后值得体验的人文/自然景点、招牌体验(如温泉/演出)，最多5个；' +
    'food 最多3个；events 只列近期真实活动(没有就空数组)。' +
    '如果途经区县资料为空或不足，也尽量用经验知识给出合理的顺路点。只给真实存在的地名。';

  // AI 正文超时：短途给 budgetMs-3000（联网占了 3s）；长途跳过联网，把省下的时间还给正文（budgetMs-3000）。
  // 封顶 32s：总预算 4+6+8.8+3+30≈52s < 60s（云端 DeepSeek 长输出实测需 25-30s）。
  const aiBudget = budgetMs - 3000;
  let merged = await withTimeout(
    askJson(prompt, JSON.stringify({ 出发地: originCity || '', 目的地: destName, 途经区县: corridorText, 联网攻略资料: guide || '' })),
    Math.min(32000, Math.max(0, aiBudget)),
    null
  ) || blankDestPackage();

  // DeepSeek 慢/失败时也要给用户基础内容，不能只剩起点终点。
  // aiGenerated：true=AI 真正产出了推荐内容；false=走了本地兜底（前端据此提示"AI 暂不可用"）。
  let aiGenerated = true;
  if (asArray(merged.waypoints).length === 0 && asArray(merged.experiences).length === 0 && asArray(merged.food).length === 0) {
    aiGenerated = false;
    // askJson 本身没报错（超时/解析失败）但内容全空 → 模型未按 schema 输出，记一个可读原因
    if (!getLastFailReason()) setLastFailReason('AI 返回了空内容（模型未按指定 JSON 格式输出）');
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
  // waypoints（dropOnFail=true）：精确坐标编不出 → 退到「所属区县」中心（AI 给的 a.city，
  //   如「分宜县」，路线确实穿过该县，等于锚定到路线走廊上），标 approx；连区县都编不出才丢弃。
  //   不再一失败就整点消失，也不 planted 到终点。
  // experiences/food（dropOnFail=false）：坐标编不出用目的地中心兜底并标 approx（它们本就绑目的地）。
  const resolveList = async (list, fixedKind, limit, dropOnFail) => {
    const arr = dedupeByName(list).slice(0, limit);
    const out = await Promise.all(arr.map(async (a) => {
      const hint = a.city || destName;
      let coord = await withTimeout(resolveCoord(a.name, hint, dropOnFail ? null : cityCenter), 5000, null);
      if (!coord) {
        if (dropOnFail) {
          // 沿途点：退到所属区县中心（真实坐标、在路线走廊内），不消失
          if (a.city) {
            const c = await withTimeout(geocode(a.city), 5000, null);
            if (c && c.latitude) coord = { latitude: c.latitude, longitude: c.longitude, approx: true };
          }
          if (!coord) return null;   // 连所属区县都编不出，才丢弃
        } else {
          coord = { latitude: cityCenter.latitude, longitude: cityCenter.longitude, approx: true }; // experiences/food：目的地中心兜底
        }
      }
      return { name: a.name, desc: a.desc || '', kind: normKind(fixedKind || a.kind),
        latitude: coord.latitude, longitude: coord.longitude, approx: coord.approx,
        mustSee: !!a.mustSee };
    }));
    return out.filter(Boolean);
  };

  const [waypoints, experiences, food] = await Promise.all([
    resolveList(merged.waypoints, '', wpLimit, true),
    resolveList(merged.experiences, 'scenery', 5, false),
    resolveList(merged.food, 'food', 3, false)
  ]);

  return {
    comment: merged.comment || '',
    waypoints,
    experiences,
    food,
    events: asArray(merged.events).slice(0, 3),
    aiGenerated,
    // AI 失败时的具体原因（脱敏），随返回带给前端展示
    aiFailReason: aiGenerated ? '' : getLastFailReason()
  };
}

// ============ 路线走廊：采样 + 逆地理编码 ============
// 沿代表性路线等距采样，逆地理编码得到实际途经区县（去重），供 AI 贴着真路推荐。
// 超时/失败降级为空数组（退回“只给地名”旧行为），不报错、不阻塞出图。
async function buildCorridor(points, sampleCount) {
  const samples = samplePoints(points, sampleCount || 7);
  // 分批并发（每批5个）逆地理编码，避免一次性几十个并发触发高德QPS限流；失败点降级为 null。
  const regeos = await mapLimit(samples, 5, (pt) => withTimeout(regeo(pt), 2500, null));
  const names = [];
  regeos.forEach((g) => {
    if (!g) return;
    const nm = g.district || g.city;
    if (nm && names.indexOf(nm) === -1) names.push(nm);
  });
  console.log('[corridor] 采样', samples.length, '点，认出途经区县:', names.join('、') || '(空)');
  return names;
}

// ============ 路线级：高德沿途加油站（每条路线各搜一次）============
// AI 推荐为主后，这里只补加油站这类“纯工具信息”——高德 POI 没点评，
// 不适合当“哪里值得停”的主角。值得停的点由 AI 的 waypoints 提供。
async function gatherGasStations(route) {
  const samples = samplePoints(route.points, 2);
  const results = await Promise.all(samples.map((pt) => around(pt, TYPE_GAS, 3000).catch(() => [])));
  let gas = [];
  results.forEach((list) => { gas = gas.concat(list); });
  return dedupeByName(gas).slice(0, 2).map((p) => ({
    name: p.name, desc: p.address || '', kind: 'gas',
    latitude: p.latitude, longitude: p.longitude, approx: false
  }));
}

async function main(event = {}) {
  const t0 = Date.now();
  const normalized = normalizeEvent(event);
  const origin = normalized.origin;
  const destName = normalized.destName;
  const destLoc = normalized.destLoc;
  if (!origin) return { ok: false, msg: '起点坐标无效，请重新授权定位或重新选择起点' };
  if (destName.length < 2 || destName.length > 60) return { ok: false, msg: '目的地名称需为 2-60 个字' };
  if (event.destLoc && !destLoc) return { ok: false, msg: '目的地坐标无效，请重新选择目的地' };
  try {
    // 1. 目的地坐标（4s 够，通常 1-2s 返回；省 2s 给 AI）
    let dest = destLoc;
    if (!dest) dest = await withTimeout(geocode(destName), 4000, null);
    if (!dest) return { ok: false, msg: '无法识别目的地：' + destName };

    const originCity = normalized.originCity;

    // 2. 先算路线（多策略并行，6s 够），走廊和 AI 推荐都要基于真实路线
    const planned = await Promise.all(STRATEGIES.map(async (s) => {
      const r = await withTimeout(driving(origin, dest, s.code), 6000, null);
      return (r && r.points.length) ? Object.assign(r, { title: s.title }) : null;
    }));

    // 去掉里程几乎相同的重复路线，保留策略顺序
    const rawRoutes = [];
    planned.filter(Boolean).forEach((r) => {
      const dup = rawRoutes.find((x) => Math.abs(x.distance - r.distance) < 50);
      if (!dup) rawRoutes.push(r);
    });
    if (rawRoutes.length === 0) return { ok: false, msg: '未能规划出路线' };

    // 里程分档：短/中/长途自适应走廊采样密度、沿途点上限、绕行阈值（新余→乌鲁木齐这种跨省长途才有内容）
    const tier = planTier(rawRoutes[0].distance);

    // 3. 路线走廊：代表性一条 polyline 采样逆地理编码，拿到实际途经区县（采样数随里程放大，长途精确到更多途经县区）
    // 走廊超时随采样数放宽：短途 7 点 6s 足够；长途 20 点分批(每批5)约需 4 批，给到 14s，仍在 60s 总预算内(AI 仍占 32s)。
    const corridorMs = Math.min(14000, 6000 + tier.corridorSamples * 400);
    const corridor = await withTimeout(buildCorridor(rawRoutes[0].points, tier.corridorSamples), corridorMs, []);

    // 3.5 禁摩区域检测：基于路线走廊的途经区县匹配禁摩城市
    const noRideWarning = checkNoRide(corridor);

    // 4.【目的地级】AI 推荐包（喂真路走廊，限时）+【路线级】高德加油站（限时），并发
    // budgetMs=33000：总预算 4+6+8.8+3+30≈52s，确保不超 60s 云函数上限。
    const [destPkg, gasPerRoute] = await Promise.all([
      withTimeout(buildDestPackage(destName, originCity, dest, corridor, 33000, tier), 37000, blankDestPackage()),
      withTimeout(Promise.all(rawRoutes.map((r) => withTimeout(gatherGasStations(r), 4000, []))), 5000, rawRoutes.map(() => []))
    ]);

    // 5. 组装：每条路线用自己的 polyline 各自分级（onroute 收、detour 仅 mustSee 收并标绕行、toofar 剔除）
    const routes = rawRoutes.map((r, i) => {
      const graded = filterAndGradeWaypoints(destPkg.waypoints, r.points, tier.onrouteKm, tier.detourMaxKm);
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
        waypoints,             // 沿途经过型：AI推荐点(带理由) + 加油站
        experiences,           // 目的地体验型：景点/招牌体验/美食
        events: asArray(destPkg.events), // 近期活动（目的地共用）
        noRideWarning: noRideWarning || undefined
      };
    });

    // 5.5 AI 内容可用性标记：buildDestPackage 走了本地兜底（DeepSeek 失败/超时/全空）即标记，
    // 前端据此显示"AI 推荐暂不可用"提示；aiFallbackReason 给出具体失败原因（环境变量/HTTP 错误等）。
    const aiFallback = destPkg.aiGenerated === false;

    console.log('[planRoute] 完成，总耗时', Date.now() - t0, 'ms，aiFallback:', aiFallback);
    return { ok: true, dest, routes, aiFallback, aiFallbackReason: destPkg.aiFailReason || '' };
  } catch (e) {
    console.error('[planRoute] 出错', e);
    return { ok: false, msg: e.message };
  }
}

exports.main = main;
exports._test = {
  fmtDistance,
  fmtDuration,
  normalizeCoord,
  normalizeDestName,
  isValidCoord,
  normalizeEvent,
  samplePoints,
  dedupeByName,
  normKind,
  asArray,
  blankDestPackage,
  withTimeout,
  checkNoRide
};
