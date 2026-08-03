// cloudfunctions/recommendDest/index.js —— 智能推荐（功能2）
// 流程：推荐中心 → 天气 → 高德 POI 候选池 → DeepSeek 从候选池排序润色 → 区间硬过滤返回。
const { regeo, weather, geocode, aroundPois, textPois, roughDistance } = require('./amap.js');
const { askJson } = require('./deepseek.js');

const RADIUS_OPTIONS = [20, 50, 100, 200, 400];
const RADIUS_BANDS = [
  { min: 0, max: 20, label: '0-20km', scope: '短途休闲' },
  { min: 20, max: 50, label: '20-50km', scope: '半日骑行' },
  { min: 50, max: 100, label: '50-100km', scope: '一日往返' },
  { min: 100, max: 200, label: '100-200km', scope: '长距离探索' },
  { min: 200, max: 400, label: '200-400km', scope: '一天极限摩旅' }
];
const DEFAULT_RADIUS_KM = 50;
const MAX_RESULT_COUNT = 6;
const MAX_AI_CANDIDATES = 24;

const PRIMARY_KEYWORDS = '风景区|公园|古镇|湖|山|温泉|观景台|露营地|老街|水库';
const EXTRA_KEYWORDS = ['风景区', '古镇', '森林公园', '温泉', '水库', '老街'];
// 风景名胜、科教文化、餐饮休闲等类型混合；最终仍会按名称/类型清洗。
const DEST_TYPES = '110000|080000|050000';

function seasonOf(month) {
  if (month >= 3 && month <= 5) return '春季';
  if (month >= 6 && month <= 8) return '夏季';
  if (month >= 9 && month <= 11) return '秋季';
  return '冬季';
}

function normalizeCoord(v) {
  if (!v || typeof v !== 'object') return null;
  if (v.latitude === '' || v.longitude === '' || v.latitude == null || v.longitude == null) return null;
  const latitude = Number(v.latitude);
  const longitude = Number(v.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
  return { latitude, longitude };
}

function normalizeRadius(v) {
  const n = Number(v);
  return RADIUS_OPTIONS.indexOf(n) >= 0 ? n : DEFAULT_RADIUS_KM;
}

function radiusBandOf(v) {
  const max = normalizeRadius(v);
  return RADIUS_BANDS.find((item) => item.max === max) || RADIUS_BANDS[1];
}

function radiusLabelOf(v) {
  return radiusBandOf(v).label;
}

function normalizeCenterName(name, geo, loc) {
  const text = String(name || '').trim();
  if (text) return text.slice(0, 30);
  if (geo) return geo.district || geo.city || geo.province || '';
  return `${loc.latitude.toFixed(4)},${loc.longitude.toFixed(4)}`;
}

// 依据天气给一句骑行提示
function ridingTipOf(w, radiusKm) {
  const band = radiusBandOf(radiusKm);
  const scope = band.scope;
  if (!w) return `${scope}也要先检查车况，注意安全。`;
  const t = Number(w.temp);
  if (/雨|雷|雪/.test(w.text)) return `有降水，路面湿滑，建议改选更近的区间或改日再骑。`;
  if (t >= 35) return `高温天，适合清晨出发，${scope}注意防晒补水。`;
  if (t <= 5) return `气温偏低，${scope}也要注意保暖防风。`;
  if (Number(w.windScale) >= 6 || /[6-9]|1[0-2]/.test(String(w.windScale))) return `风力较大，${scope}注意横风，握稳车把。`;
  return `天气不错，适合${scope}。`;
}

function normalizeRecommendItem(item) {
  const obj = item && typeof item === 'object' ? item : {};
  const name = String(obj.name || '').trim();
  if (!name) return null;
  return {
    name,
    type: String(obj.type || '近郊').trim().slice(0, 4) || '近郊',
    reason: String(obj.reason || '适合周边短途骑行').trim().slice(0, 40)
  };
}

function fallbackRecommends(geo, cityName) {
  if (geo && /江西/.test(geo.province || '')) {
    return [
      { name: '仙女湖风景名胜区', type: '湖景', reason: '湖岛风光适合短途骑行' },
      { name: '宜春明月山国家级风景名胜区', type: '山景', reason: '山路风景好，到达后可泡温泉' },
      { name: '萍乡武功山风景名胜区', type: '山景', reason: '高山草甸出片，适合周边摩旅' },
      { name: '分宜介桥古村', type: '古村', reason: '赣西古村落，适合走走停停' }
    ];
  }
  const baseCity = cityName || (geo && geo.city) || '当前位置';
  return [{ name: `${baseCity}周边风景区`, type: '近郊', reason: '先选近郊短途，适合试骑' }];
}

function fmtRideDuration(km) {
  const min = Math.max(1, Math.round(Number(km || 0) / 45 * 60));
  return min >= 60 ? `${Math.floor(min / 60)}小时${min % 60}分` : `${min}分钟`;
}

function distanceLabel(km) {
  const n = Number(km || 0);
  return n >= 10 ? `${Math.round(n)} 公里` : `${n.toFixed(1)} 公里`;
}

function destinationPoint(origin, km, bearingDeg) {
  const R = 6371;
  const brng = bearingDeg * Math.PI / 180;
  const lat1 = origin.latitude * Math.PI / 180;
  const lon1 = origin.longitude * Math.PI / 180;
  const d = km / R;
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(brng));
  const lon2 = lon1 + Math.atan2(
    Math.sin(brng) * Math.sin(d) * Math.cos(lat1),
    Math.cos(d) - Math.sin(lat1) * Math.sin(lat2)
  );
  return {
    latitude: lat2 * 180 / Math.PI,
    longitude: ((lon2 * 180 / Math.PI + 540) % 360) - 180
  };
}

function searchCenters(center, radiusKm) {
  const band = radiusBandOf(radiusKm);
  if (band.max <= 50) return [{ loc: center, radiusMeters: band.max * 1000 }];

  const bearings = band.max <= 100 ? [0, 90, 180, 270] : [0, 60, 120, 180, 240, 300];
  const ringDistances = band.max <= 100
    ? [band.min + (band.max - band.min) / 2]
    : [band.min + 25, band.min + 75];
  return ringDistances.flatMap((ringKm) => bearings.map((b) => ({
    loc: destinationPoint(center, ringKm, b),
    radiusMeters: 50000
  })));
}

function guessType(p) {
  const name = p.name || '';
  const type = p.type || '';
  if (/温泉/.test(name + type)) return '温泉';
  if (/古镇|古村|老街|古城|村/.test(name + type)) return '古镇';
  if (/湖|水库|湿地|江|河/.test(name + type)) return '湖景';
  if (/山|峰|峡谷|森林|风景|景区|公园/.test(name + type)) return '山景';
  if (/餐饮|美食|小吃|农庄/.test(type + name)) return '美食';
  return '近郊';
}

function isUsefulPoi(p) {
  const name = String((p && p.name) || '').trim();
  if (name.length < 2) return false;
  if (/停车场|售票|卫生间|入口|出口|游客中心|服务中心|派出所|管理处|公司|酒店|宾馆|厕所|公交|地铁/.test(name)) return false;
  return true;
}

function enrichCandidate(p, center, radiusKm, source) {
  if (!isUsefulPoi(p)) return null;
  const dest = normalizeCoord(p);
  if (!dest) return null;
  const distanceKm = roughDistance(center, dest);
  const band = radiusBandOf(radiusKm);
  if (distanceKm > band.max) return null;
  if (band.min > 0 && distanceKm <= band.min) return null;
  return {
    name: String(p.name || '').trim(),
    type: guessType(p),
    address: p.address || '',
    latitude: dest.latitude,
    longitude: dest.longitude,
    distanceKm: Number(distanceKm.toFixed(1)),
    distance: distanceLabel(distanceKm),
    distanceLabel: distanceLabel(distanceKm),
    duration: fmtRideDuration(distanceKm),
    source
  };
}

function dedupeCandidates(list) {
  const seen = new Set();
  return (Array.isArray(list) ? list : []).filter((item) => {
    if (!item || !item.name) return false;
    const key = item.name.replace(/\s+/g, '');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function rankCandidateScore(item, radiusKm) {
  const band = radiusBandOf(radiusKm);
  let score = 0;
  if (/山景|湖景|古镇|温泉/.test(item.type)) score += 8;
  if (item.distanceKm <= band.max) score += 4;
  const bandSpan = Math.max(1, band.max - band.min);
  const bandCenter = band.min + bandSpan / 2;
  const nearBandCenter = Math.abs(item.distanceKm - bandCenter);
  if (nearBandCenter <= Math.max(8, bandSpan * 0.25)) score += 3;
  if (item.distanceKm <= Math.max(band.min + 5, bandCenter)) score += 1;
  if (/风景区|森林|湿地|古镇|温泉|水库|湖|山/.test(item.name + item.address)) score += 3;
  return score - nearBandCenter / Math.max(8, bandSpan);
}

function selectCandidatePool(candidates, radiusKm) {
  return dedupeCandidates(candidates)
    .sort((a, b) => rankCandidateScore(b, radiusKm) - rankCandidateScore(a, radiusKm))
    .slice(0, MAX_AI_CANDIDATES);
}

async function collectPoiCandidates(center, geo, radiusKm) {
  const centers = searchCenters(center, radiusKm);
  const aroundJobs = centers.map((c) => aroundPois(c.loc, {
    keywords: PRIMARY_KEYWORDS,
    types: DEST_TYPES,
    radius: c.radiusMeters,
    offset: 20,
    timeoutMs: 5000
  }).catch(() => []));

  const city = geo && (geo.city || geo.district || geo.province);
  const textJobs = radiusKm >= 50
    ? EXTRA_KEYWORDS.slice(0, radiusKm >= 100 ? 6 : 3).map((kw) => textPois(city, kw, { offset: 20, timeoutMs: 5000 }).catch(() => []))
    : [];

  const groups = await Promise.all(aroundJobs.concat(textJobs));
  const raw = [];
  groups.forEach((g) => { raw.push.apply(raw, g); });
  const enriched = raw.map((p) => enrichCandidate(p, center, radiusKm, 'poi')).filter(Boolean);
  return selectCandidatePool(enriched, radiusKm);
}

async function collectFallbackCandidates(center, geo, cityName, radiusKm) {
  const names = fallbackRecommends(geo, cityName);
  const out = [];
  for (const item of names) {
    try {
      const loc = await geocode(item.name, geo ? geo.city : '');
      if (!loc) continue;
      const c = enrichCandidate(Object.assign({}, item, loc, { address: item.reason }), center, radiusKm, 'fallback');
      if (c) out.push(Object.assign(c, { type: item.type, reason: item.reason }));
    } catch (e) {
      console.warn('[recommendDest] fallback 编码失败', item.name, e.message);
    }
  }
  return dedupeCandidates(out);
}

function baseReason(item, weatherText, radiusKm) {
  const band = radiusBandOf(radiusKm);
  const weather = weatherText ? `，${weatherText}天可顺路看看` : '';
  if (band.max <= 20) return `${item.distanceLabel}内轻松可达${weather}`;
  return `${item.distanceLabel}，适合${band.scope}${weather}`;
}

async function aiPickCandidates(candidates, ctx) {
  const pool = selectCandidatePool(candidates, ctx.radiusKm);
  if (!pool.length) return [];
  const byName = {};
  pool.forEach((c) => { byName[c.name] = c; });

  const ai = await askJson(
    '你是熟悉中国摩旅的路线推荐助手。用户给你一个推荐中心、天气、骑行区间和候选地点列表。' +
    '你只能从候选列表中挑选，严禁编造候选列表以外的地名；优先选择适合摩托车到达、风景或体验有差异、符合天气和区间的地点。' +
    '输出 JSON：{"list":[{"name":"必须完全等于候选列表里的地点名","type":"山景|湖景|古镇|温泉|近郊|美食","reason":"推荐理由(30字内)"}]}。最多6个。',
    JSON.stringify({
      推荐中心: ctx.centerName,
      骑行区间: ctx.radiusLabel,
      天气: ctx.weatherText || '未知',
      季节: ctx.season,
      候选地点: pool.map((c) => ({
        name: c.name,
        type: c.type,
        distanceKm: c.distanceKm,
        address: c.address || ''
      }))
    })
  );

  const picked = [];
  const seen = new Set();
  const list = ai && Array.isArray(ai.list) ? ai.list : [];
  list.forEach((raw) => {
    const norm = normalizeRecommendItem(raw);
    if (!norm || seen.has(norm.name) || !byName[norm.name]) return;
    seen.add(norm.name);
    const base = byName[norm.name];
    picked.push(Object.assign({}, base, {
      type: norm.type || base.type,
      reason: norm.reason || baseReason(base, ctx.weatherText, ctx.radiusKm)
    }));
  });

  pool.forEach((item) => {
    if (picked.length >= MAX_RESULT_COUNT) return;
    if (seen.has(item.name)) return;
    seen.add(item.name);
    picked.push(Object.assign({}, item, { reason: baseReason(item, ctx.weatherText, ctx.radiusKm) }));
  });

  return picked.slice(0, MAX_RESULT_COUNT);
}

async function main(event = {}) {
  const center = normalizeCoord(event);
  if (!center) return { ok: false, msg: '推荐中心坐标无效，请重新选择地点' };
  const radiusKm = normalizeRadius(event.radiusKm);
  try {
    const geo = await regeo(center);
    const w = geo ? await weather(geo.adcode) : null;
    const cityName = geo ? (geo.district || geo.city) : '';
    const centerName = normalizeCenterName(event.centerName, geo, center);
    const season = seasonOf(new Date().getMonth() + 1);
    const weatherText = w ? `${w.text} ${w.temp}℃ ${w.windDir}风${w.windScale}` : '';
    const radiusLabel = radiusLabelOf(radiusKm);

    let candidates = await collectPoiCandidates(center, geo, radiusKm);
    if (candidates.length < MAX_RESULT_COUNT) {
      candidates = dedupeCandidates(candidates.concat(await collectFallbackCandidates(center, geo, cityName, radiusKm)));
    }

    const recommends = await aiPickCandidates(candidates, { centerName, radiusKm, radiusLabel, weatherText, season });

    return {
      ok: true,
      centerName,
      radiusKm,
      radiusLabel,
      cityName,
      weather: w,
      ridingTip: ridingTipOf(w, radiusKm),
      recommends
    };
  } catch (e) {
    console.error('[recommendDest] 出错', e);
    return { ok: false, msg: e.message };
  }
}

exports.main = main;
exports._test = {
  RADIUS_OPTIONS,
  DEFAULT_RADIUS_KM,
  seasonOf,
  normalizeCoord,
  normalizeRadius,
  normalizeCenterName,
  ridingTipOf,
  normalizeRecommendItem,
  fallbackRecommends,
  fmtRideDuration,
  distanceLabel,
  radiusBandOf,
  radiusLabelOf,
  destinationPoint,
  searchCenters,
  guessType,
  isUsefulPoi,
  enrichCandidate,
  dedupeCandidates,
  rankCandidateScore,
  selectCandidatePool,
  baseReason
};
