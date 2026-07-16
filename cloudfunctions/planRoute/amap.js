// amap.js —— 高德 Web 服务 API 封装
const { httpGet } = require('./http.js');
const { AMAP_KEY } = require('./config.js');

const BASE = 'https://restapi.amap.com/v3';

// 地理编码：地名 → 坐标
async function geocode(address, city) {
  const url = `${BASE}/geocode/geo?key=${AMAP_KEY}&address=${encodeURIComponent(address)}` +
    (city ? `&city=${encodeURIComponent(city)}` : '');
  const res = await httpGet(url);
  if (res.status === '1' && res.geocodes && res.geocodes.length) {
    const [lng, lat] = res.geocodes[0].location.split(',').map(Number);
    return { latitude: lat, longitude: lng };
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
    points,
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

module.exports = { geocode, driving, around, AMAP_KEY };
