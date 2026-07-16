// cloudfunctions/recommendDest/index.js —— 智能推荐（功能2）
// 流程：逆地理拿城市 → 查实时天气 → DeepSeek 结合天气/季节生成目的地 → 地理编码补坐标+估算里程
const { regeo, weather, geocode, roughDistance } = require('./amap.js');
const { askJson } = require('./deepseek.js');

function seasonOf(month) {
  if (month >= 3 && month <= 5) return '春季';
  if (month >= 6 && month <= 8) return '夏季';
  if (month >= 9 && month <= 11) return '秋季';
  return '冬季';
}

// 依据天气给一句骑行提示
function ridingTipOf(w) {
  if (!w) return '出发前记得检查车况，注意安全。';
  const t = Number(w.temp);
  if (/雨|雷|雪/.test(w.text)) return '有降水，路面湿滑，今天更适合近郊短途或改日再骑。';
  if (t >= 35) return '高温天，注意防晒补水，避开正午出行。';
  if (t <= 5) return '气温偏低，注意保暖防风，路面可能结冰。';
  if (Number(w.windScale) >= 6 || /[6-9]|1[0-2]/.test(String(w.windScale))) return '风力较大，骑行注意横风，握稳车把。';
  return '天气不错，正是骑行的好时候，出发吧。';
}

exports.main = async (event) => {
  const loc = { latitude: event.latitude, longitude: event.longitude };
  try {
    // 1. 城市 + 天气
    const geo = await regeo(loc);
    const w = geo ? await weather(geo.adcode) : null;
    const cityName = geo ? (geo.district || geo.city) : '';
    const season = seasonOf(new Date().getMonth() + 1);

    // 2. DeepSeek 生成目的地建议
    const ai = await askJson(
      '你是熟悉中国各地骑行路线的摩旅向导。根据用户所在城市、当前天气和季节，' +
      '推荐 4 个适合骑摩托车前往的目的地，类型要有区分度（如山景、海边、古镇、湖泊、草原、峡谷、温泉等）。' +
      '优先推荐当天天气下体验好、当季应景的地方，距离控制在单程 50~200 公里的周边。' +
      '只输出真实存在、可导航到达的地名。输出 JSON：' +
      '{"list":[{"name":"具体地名(尽量含市/区县,便于定位)","type":"类型(2-4字)","reason":"推荐理由(结合天气/季节,30字内)"}]}',
      JSON.stringify({
        所在城市: cityName || `${loc.latitude},${loc.longitude}`,
        省份: geo ? geo.province : '',
        天气: w ? `${w.text} ${w.temp}℃ ${w.windDir}风${w.windScale}` : '未知',
        季节: season
      })
    );

    let sourceList = [];
    if (ai && Array.isArray(ai.list)) {
      sourceList = ai.list;
    }

    // DeepSeek 慢/失败时也不能让发现页空白：给一个本地兜底推荐池。
    if (sourceList.length === 0) {
      const isJiangxi = geo && /江西/.test(geo.province || '');
      sourceList = isJiangxi ? [
        { name: '仙女湖风景名胜区', type: '湖景', reason: '湖岛风光适合短途骑行' },
        { name: '宜春明月山国家级风景名胜区', type: '山景', reason: '山路风景好，到达后可泡温泉' },
        { name: '萍乡武功山风景名胜区', type: '山景', reason: '高山草甸出片，适合周边摩旅' },
        { name: '分宜介桥古村', type: '古村', reason: '赣西古村落，适合走走停停' }
      ] : [
        { name: `${cityName || geo.city}周边风景区`, type: '近郊', reason: '先选近郊短途，适合试骑' }
      ];
    }

    // 3. 逐个补坐标 + 估算里程（并发）
    const recommends = await Promise.all(sourceList.slice(0, 4).map(async (item) => {
      const dest = await geocode(item.name, geo ? geo.city : '');
      let distance = '', duration = '';
      if (dest) {
        const km = roughDistance(loc, dest);
        distance = km.toFixed(0) + ' 公里';
        // 摩托车按均速约 45km/h 粗估
        const min = Math.round(km / 45 * 60);
        duration = min >= 60 ? `${Math.floor(min / 60)}小时${min % 60}分` : `${min}分钟`;
      }
      return {
        name: item.name,
        type: item.type,
        reason: item.reason,
        distance: distance || '—',
        duration: duration || '—'
      };
    }));

    return {
      ok: true,
      cityName,
      weather: w,
      ridingTip: ridingTipOf(w),
      recommends
    };
  } catch (e) {
    console.error('[recommendDest] 出错', e);
    return { ok: false, msg: e.message };
  }
};
