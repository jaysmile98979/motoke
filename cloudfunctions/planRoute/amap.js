// amap.js —— 高德 Web 服务 API 封装
const { httpGet } = require('./http.js');
const { AMAP_KEY } = require('./config.js');

const BASE = 'https://restapi.amap.com/v3';

// polyline 抽稀：高德返回的点密到几十米一个，长途(如跨省)会有几万个点，
// 整条塞进云函数返回体会超 1MB 硬上限(errCode -501000)。等距抽稀到最多
// maxPoints 个，保留首尾(起终点必须精确)，画在地图上 overview 视觉无差别。
function downsamplePoints(points, maxPoints) {
  if (!Array.isArray(points) || points.length <= maxPoints || maxPoints < 2) return points;
  const out = [];
  const step = (points.length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints - 1; i++) out.push(points[Math.round(i * step)]);
  out.push(points[points.length - 1]); // 终点精确
  return out;
}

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

// 地理编码：地名 → 坐标。网络抖动/超时时重试一次（高德偶发抽风，重试成本低收益大）。
// status !== '1' 属"确实查不到"，重试无益，直接返回 null。
async function geocode(address, city) {
  const url = `${BASE}/geocode/geo?key=${AMAP_KEY}&address=${encodeURIComponent(address)}` +
    (city ? `&city=${encodeURIComponent(city)}` : '');
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await httpGet(url, 6000);
      if (res.status === '1' && res.geocodes && res.geocodes.length) {
        const [lng, lat] = res.geocodes[0].location.split(',').map(Number);
        return { latitude: lat, longitude: lng };
      }
      return null; // 查无结果，重试也没用
    } catch (e) {
      if (attempt === 1) { console.warn('[geocode] 失败', address, e.message); return null; }
      // 首次网络错误：继续 for 循环重试一次
    }
  }
  return null;
}

/**
 * 驾车路径规划（摩托车通用做法：驾车 + 避开高速）
 * strategy: 高德策略码。我们用几个不同策略产出差异化路线。
 * 返回 { points:[{latitude,longitude}], distance(米), duration(秒) }
 */
async function driving(origin, dest, strategy) {
  const o = `${origin.longitude},${origin.latitude}`;
  const d = `${dest.longitude},${dest.latitude}`;
  const url = `${BASE}/direction/driving?key=${AMAP_KEY}&origin=${o}&destination=${d}` +
    `&strategy=${strategy}&extensions=base`;
  const res = await httpGet(url);
  if (res.status !== '1' || !res.route || !res.route.paths || !res.route.paths.length) {
    return null;
  }
  const path = res.route.paths[0];
  const points = [];
  path.steps.forEach((step) => {
    step.polyline.split(';').forEach((pair) => {
      const [lng, lat] = pair.split(',').map(Number);
      if (!isNaN(lat) && !isNaN(lng)) points.push({ latitude: lat, longitude: lng });
    });
  });
  return {
    // 抽稀到最多 1000 个点，避免长途 polyline 撑爆云函数 1MB 返回体上限。
    // 1000 点/条 × 3 条 ≈ 150KB，远低于 1MB；跨省超长途(如喀什)线条也更顺。
    points: downsamplePoints(points, 1000),
    distance: Number(path.distance),
    duration: Number(path.duration)
  };
}

/**
 * 周边搜索 POI
 * @param {object} loc 中心点
 * @param {string} types 高德 POI 类型码
 * @param {number} radius 半径(米)
 */
async function around(loc, types, radius = 3000) {
  const url = `${BASE}/place/around?key=${AMAP_KEY}&location=${loc.longitude},${loc.latitude}` +
    `&types=${types}&radius=${radius}&sortrule=weight&offset=10&page=1&extensions=base`;
  const res = await httpGet(url);
  if (res.status !== '1' || !res.pois) return [];
  return res.pois.map((p) => {
    const [lng, lat] = p.location.split(',').map(Number);
    return {
      id: p.id,
      name: p.name,
      type: p.type,
      address: p.address || (p.pname + p.cityname + p.adname),
      latitude: lat,
      longitude: lng
    };
  });
}

module.exports = { geocode, driving, around, regeo, downsamplePoints, AMAP_KEY };
