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
