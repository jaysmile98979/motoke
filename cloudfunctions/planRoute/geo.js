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

// 绕行分级：顺路 ≤onrouteKm / 可绕 onrouteKm~detourMaxKm / 超 detourMaxKm 太远。
// 阈值可传（里程自适应）；不传时默认 8/50（短途，向后兼容）。
const ONROUTE_KM = 8;
const DETOUR_MAX_KM = 50;
function classifyDetour(km, onrouteKm, detourMaxKm) {
  const on = typeof onrouteKm === 'number' ? onrouteKm : ONROUTE_KM;
  const max = typeof detourMaxKm === 'number' ? detourMaxKm : DETOUR_MAX_KM;
  if (km <= on) return 'onroute';
  if (km <= max) return 'detour';
  return 'toofar';
}

// 对候选沿途点按某条路线分级、过滤、标注绕行距离（纯逻辑）。
// 规则：坐标缺失剔除；toofar 剔除；detour 仅当 mustSee 保留；onroute 保留。
// onrouteKm/detourMaxKm 可传（里程自适应）；不传默认 8/50。
// 返回新数组，每项加 detourKm（onroute 为 0，detour 为四舍五入公里）。
function filterAndGradeWaypoints(waypoints, routePoints, onrouteKm, detourMaxKm) {
  const out = [];
  (Array.isArray(waypoints) ? waypoints : []).forEach((wp) => {
    if (!wp || typeof wp.latitude !== 'number' || typeof wp.longitude !== 'number') return;
    const km = distanceToRouteKm(wp, routePoints);
    const cls = classifyDetour(km, onrouteKm, detourMaxKm);
    if (cls === 'toofar') return;
    if (cls === 'detour' && !wp.mustSee) return;
    out.push(Object.assign({}, wp, { detourKm: cls === 'detour' ? Math.round(km) : 0 }));
  });
  return out;
}

// 里程自适应档位：根据路线总长（米）算走廊采样数、AI 沿途点上限、绕行阈值。
// 短途<600km 保持现状(7/8/8/50)；中途 600~1500km 放大；长途>1500km 最大档。
// 采样数按每 ~70km 一个点，封顶 20；短途固定 7。
// 70km 一档：普通国道 1 小时车程，跨 1-2 个区县，采样点能跟上途经县密度，
// 避免里程等距采样下中间段跨县太多仍漏县（原 90km 一档在山区/省界处会漏县）。
// useGuide：是否调智谱联网攻略。短途<600km 调（搜目的地攻略有用）；
// 中长途跳过——联网搜"目的地攻略"对跨省沿途无帮助，白占 6.5s 预算，省下时间全给 DeepSeek 正文。
function planTier(distanceMeters) {
  const km = (typeof distanceMeters === 'number' ? distanceMeters : 0) / 1000;
  // coverEachCounty：是否强制"每个途经县尽量推一个点"。短途/中途途经县少，AI 主观过滤会导致
  // 分宜这种"没大景点"的县被跳过、沿途空，故强制覆盖；长途途经县多，只挑重点、不硬凑。
  if (km < 600) {
    return { corridorSamples: 7, waypointLimit: 8, onrouteKm: 8, detourMaxKm: 50, useGuide: true, coverEachCounty: true };
  }
  const samples = Math.min(20, Math.max(8, Math.round(km / 70)));
  if (km < 1500) {
    return { corridorSamples: samples, waypointLimit: 12, onrouteKm: 15, detourMaxKm: 100, useGuide: false, coverEachCounty: true };
  }
  return { corridorSamples: samples, waypointLimit: 20, onrouteKm: 30, detourMaxKm: 200, useGuide: false, coverEachCounty: false };
}

// 分批并发执行：把 items 按 limit 大小分批，逐批 await，控制瞬时并发（防高德 QPS 限流）。
// 返回与 items 同长、同顺序的结果数组。fn 抛错由调用方各自处理（这里配合 withTimeout 降级）。
async function mapLimit(items, limit, fn) {
  const arr = Array.isArray(items) ? items : [];
  const out = new Array(arr.length);
  const size = Math.max(1, limit | 0);
  for (let start = 0; start < arr.length; start += size) {
    const batch = arr.slice(start, start + size);
    const res = await Promise.all(batch.map((it, j) => fn(it, start + j)));
    res.forEach((v, j) => { out[start + j] = v; });
  }
  return out;
}

module.exports = { haversineKm, distanceToRouteKm, classifyDetour, filterAndGradeWaypoints, planTier, mapLimit, ONROUTE_KM, DETOUR_MAX_KM };
