// noRide.js —— 禁摩区域检测（纯逻辑，无 IO，可单测）
// 基于 corridor（途经区县列表）匹配已知禁摩城市，途经时返回警告，未途经返回 null。

// 禁摩城市集合（城市名不含"市"字，用于匹配 corridor 中的区县名）。
// 数据来源：公开的禁摩城市汇总，覆盖主要禁限摩城市。非官方权威数据，仅供参考。
const NO_RIDE_CITIES = new Set([
  // 一线/新一线
  '北京', '上海', '深圳', '广州', '杭州', '南京', '天津',
  '成都', '武汉', '西安', '郑州', '长沙', '南昌', '合肥',
  '福州', '东莞', '佛山',
  // 东部沿海
  '珠海', '厦门', '宁波', '无锡', '苏州', '常州', '温州',
  '石家庄', '南通', '徐州', '绍兴', '泉州', '烟台',
  // 东北
  '哈尔滨', '长春', '沈阳', '大连',
  // 中部
  '济南', '青岛', '太原', '呼和浩特',
  // 西部
  '贵阳', '昆明', '南宁', '海口', '兰州', '乌鲁木齐',
  '银川', '西宁', '拉萨',
  // 珠三角
  '惠州', '中山', '江门', '湛江', '茂名', '肇庆',
  '汕头', '潮州', '揭阳', '梅州', '韶关', '清远',
  // 长三角
  '嘉兴', '湖州', '金华', '台州', '扬州', '镇江', '盐城', '泰州',
  // 其他常见禁摩城市
  '唐山', '淄博', '临沂', '济宁', '洛阳', '新乡', '襄阳', '宜昌',
  '株洲', '湘潭', '柳州', '桂林', '三亚', '包头', '大庆', '鞍山'
]);

/**
 * 检测途经区县中是否包含禁摩城市。
 * @param {string[]} corridor — buildCorridor 返回的途经区县名列表，如 ['海淀区','北京市','...']
 * @returns {object|null} 禁摩警告对象，无禁摩区域时返回 null
 */
function checkNoRide(corridor) {
  if (!Array.isArray(corridor) || corridor.length === 0) return null;

  const matched = [];
  const seen = new Set();

  for (const name of corridor) {
    const s = String(name).trim();
    if (!s) continue;
    // 去掉末尾行政后缀：市/县/区/新区/自治县/县级市 等
    const bare = s.replace(/(?:自治)?[市县区]$/, '').replace(/新区$/, '');
    if (NO_RIDE_CITIES.has(bare) && !seen.has(bare)) {
      seen.add(bare);
      matched.push(s);
    }
    // 也检查是否直接出现在名称开头（如 "北京市海淀区"）
    if (!seen.has(bare)) {
      for (const city of NO_RIDE_CITIES) {
        if (s.startsWith(city) && s.length > city.length && !seen.has(city)) {
          seen.add(city);
          matched.push(city + '（' + s + '）');
          break;
        }
      }
    }
  }

  if (matched.length === 0) return null;

  return {
    warning: true,
    cities: matched,
    tip: '⚠️ 途经禁摩区域：' + matched.join('、') + '。请提前了解当地禁摩规定，必要时规划绕行路线。'
  };
}

module.exports = { checkNoRide, NO_RIDE_CITIES };
