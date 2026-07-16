// amap.js —— 高德 Web 服务 API 封装（推荐页用到：天气、逆地理、地理编码、路径估算）
const { httpGet } = require('./http.js');
const { AMAP_KEY } = require('./config.js');

const BASE = 'https://restapi.amap.com/v3';

// 逆地理编码：坐标 → 城市信息（拿 adcode 查天气）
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

// 实时天气（按 adcode）
async function weather(adcode) {
  const url = `${BASE}/weather/weatherInfo?key=${AMAP_KEY}&city=${adcode}&extensions=base`;
  const res = await httpGet(url);
  if (res.status === '1' && res.lives && res.lives.length) {
    const w = res.lives[0];
    return {
      temp: w.temperature,
      text: w.weather,
      windDir: w.winddirection,
      windScale: w.windpower,
      humidity: w.humidity
    };
  }
  return null;
}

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

// 直线距离估算（供推荐卡片显示大概里程，不占路径规划额度）
function roughDistance(a, b) {
  const R = 6371;
  const dLat = (b.latitude - a.latitude) * Math.PI / 180;
  const dLng = (b.longitude - a.longitude) * Math.PI / 180;
  const lat1 = a.latitude * Math.PI / 180;
  const lat2 = b.latitude * Math.PI / 180;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  const km = R * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
  return km;
}

module.exports = { regeo, weather, geocode, roughDistance };
