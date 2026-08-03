// diag-real-prompt.js —— 用与云端 planRoute 完全一致的真实 prompt 测 DeepSeek 耗时
// 用法: $env:DEEPSEEK_KEY="sk-xxx"; node tools/diag-real-prompt.js
const { askJson } = require('../cloudfunctions/planRoute/deepseek.js');

// 与 buildDestPackage 相同的真实 prompt（完整复制核心约束）
const wpLimit = 8;
const coverClause =
  '【务必覆盖】对上面"实际途经区县"里的每一个县/区，都尽量推荐一个当地代表性的点——哪怕是小众古村、地方小吃、老街，也不要因为它"没有大牌景点"就整个跳过这个县，保证沿途每一段都有内容；' +
  '【禁止充数】name 必须是具体的景点/古村/古镇/老街/寺庙/湖库/馆子或特色菜名，' +
  '严禁用"XX县城""XX市区""XX县""XX区"这类行政地名或行政中心来凑数——那不是"值得停的点"；' +
  '如果一个县你确实想不出具体的点，就去挖它的历史人文遗迹、地方特色美食、乡野风景，也不要退回行政地名；';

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
  '【重要】waypoints 必须落在或紧贴上面给出的"实际途经区县"，不要推荐离这条路很远、需要专门大幅绕道的点；' +
  coverClause +
  '如果这是一条跨多省的长途路线，请沿途均匀分布推荐点，覆盖各个途经省市，不要只集中在起点或终点附近；' +
  'mustSee 字段：只有当这个点是当地公认招牌/必看、值得为它专门绕一小段路时才填 true，普通顺路点填 false；' +
  'experiences 是到达目的地后值得体验的人文/自然景点、招牌体验(如温泉/演出)，最多5个；' +
  'food 最多3个；events 只列近期真实活动(没有就空数组)。' +
  '如果途经区县资料为空或不足，也尽量用经验知识给出合理的顺路点。只给真实存在的地名。';

const user = JSON.stringify({
  出发地: '南昌站',
  目的地: '庐山西海风景名胜区',
  途经区县: '西湖区、新建区、永修县',
  联网攻略资料: ''
});

(async () => {
  console.log('🚀 开始真实 prompt 测试（与云端 planRoute 完全一致）...');
  const t0 = Date.now();
  const r = await askJson(prompt, user);
  const cost = ((Date.now() - t0) / 1000).toFixed(1);
  if (r) {
    console.log(`✅ 耗时 ${cost}s，返回字段:`, Object.keys(r).join(','),
      'waypoints:', Array.isArray(r.waypoints) ? r.waypoints.length : '缺',
      'experiences:', Array.isArray(r.experiences) ? r.experiences.length : '缺');
    console.log('示例 waypoint:', JSON.stringify((r.waypoints || [])[0] || null).slice(0, 200));
  } else {
    console.log(`❌ 耗时 ${cost}s，返回 null（失败）`);
  }
  console.log('本地结论: ' + (cost < 20 ? '本地快 → 问题在云端网络' : '本地也慢 → 生成速度是瓶颈'));
})();
