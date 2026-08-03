// 纯逻辑单测：node 内置 assert，零依赖。运行: node cloudfunctions/recommendDest/test/recommend.test.js
const assert = require('assert');
const { _test, main } = require('../index.js');

function run(name, fn) {
  try {
    const r = fn();
    if (r && typeof r.then === 'function') {
      return r.then(() => console.log('PASS ' + name), (e) => {
        console.error('FAIL ' + name + ': ' + e.message);
        process.exitCode = 1;
      });
    }
    console.log('PASS ' + name);
  } catch (e) {
    console.error('FAIL ' + name + ': ' + e.message);
    process.exitCode = 1;
  }
}

const pending = [];

run('normalizeCoord 校验经纬度', () => {
  assert.deepStrictEqual(_test.normalizeCoord({ latitude: '30.1', longitude: '120.2' }), { latitude: 30.1, longitude: 120.2 });
  assert.strictEqual(_test.normalizeCoord({ latitude: 200, longitude: 120 }), null);
  assert.strictEqual(_test.normalizeCoord({ latitude: '', longitude: '' }), null);
  assert.strictEqual(_test.normalizeCoord(null), null);
});

run('normalizeRadius 只接受固定档位', () => {
  assert.strictEqual(_test.normalizeRadius(20), 20);
  assert.strictEqual(_test.normalizeRadius('100'), 100);
  assert.strictEqual(_test.normalizeRadius(30), _test.DEFAULT_RADIUS_KM);
  assert.strictEqual(_test.normalizeRadius(null), _test.DEFAULT_RADIUS_KM);
});

run('normalizeRecommendItem 截断清洗', () => {
  const item = _test.normalizeRecommendItem({ name: '  明月山  ', type: '山景', reason: '适合周末骑行，风景很好很适合拍照' });
  assert.deepStrictEqual(item, { name: '明月山', type: '山景', reason: '适合周末骑行，风景很好很适合拍照' });
  assert.strictEqual(_test.normalizeRecommendItem({ name: '   ' }), null);
});

run('fallbackRecommends 江西兜底', () => {
  const list = _test.fallbackRecommends({ province: '江西省', city: '新余市' }, '新余市');
  assert.ok(list.length >= 4);
  assert.strictEqual(list[0].name, '仙女湖风景名胜区');
});

run('fallbackRecommends 非江西兜底', () => {
  const list = _test.fallbackRecommends({ province: '湖北省', city: '武汉市' }, '武汉市');
  assert.strictEqual(list.length, 1);
  assert.ok(list[0].name.includes('武汉市周边风景区'));
});

run('fmtRideDuration 边界', () => {
  assert.strictEqual(_test.fmtRideDuration(0), '1分钟');
  assert.strictEqual(_test.fmtRideDuration(45), '1小时0分');
  assert.strictEqual(_test.fmtRideDuration(10), '13分钟');
});

run('searchCenters 大半径增加采样点', () => {
  const center = { latitude: 30, longitude: 120 };
  assert.strictEqual(_test.searchCenters(center, 20).length, 1);
  assert.ok(_test.searchCenters(center, 100).length > 1);
  assert.ok(_test.searchCenters(center, 200).length > _test.searchCenters(center, 100).length);
});

run('radiusBandOf 返回互斥区间', () => {
  assert.strictEqual(_test.radiusBandOf(20).label, '0-20km');
  assert.strictEqual(_test.radiusBandOf(50).label, '20-50km');
  assert.strictEqual(_test.radiusBandOf(100).label, '50-100km');
  assert.strictEqual(_test.radiusBandOf(200).label, '100-200km');
  assert.strictEqual(_test.radiusBandOf(400).label, '200-400km');
  assert.strictEqual(_test.radiusBandOf(400).scope, '一天极限摩旅');
});

run('enrichCandidate 按区间硬过滤', () => {
  const center = { latitude: 30, longitude: 120 };
  const mk = (name, km) => ({
    name,
    latitude: 30 + km / 111,
    longitude: 120,
    type: '风景名胜'
  });
  assert.ok(_test.enrichCandidate(mk('近处点', 10), center, 20, 'poi'));
  assert.strictEqual(_test.enrichCandidate(mk('18公里点', 18), center, 50, 'poi'), null);
  assert.ok(_test.enrichCandidate(mk('30公里点', 30), center, 50, 'poi'));
  assert.strictEqual(_test.enrichCandidate(mk('30公里点', 30), center, 100, 'poi'), null);
  assert.ok(_test.enrichCandidate(mk('70公里点', 70), center, 100, 'poi'));
  assert.strictEqual(_test.enrichCandidate(mk('70公里点', 70), center, 200, 'poi'), null);
  assert.ok(_test.enrichCandidate(mk('150公里点', 150), center, 200, 'poi'));
  assert.strictEqual(_test.enrichCandidate(mk('180公里点', 180), center, 400, 'poi'), null);
  assert.ok(_test.enrichCandidate(mk('250公里点', 250), center, 400, 'poi'));
  assert.ok(_test.enrichCandidate(mk('350公里点', 350), center, 400, 'poi'));
});

run('selectCandidatePool 去重并优先风景类', () => {
  const list = _test.selectCandidatePool([
    { name: '普通地点', type: '近郊', distanceKm: 5, address: '' },
    { name: '明月山风景区', type: '山景', distanceKm: 15, address: '风景区' },
    { name: '明月山风景区', type: '山景', distanceKm: 16, address: '风景区' }
  ], 50);
  assert.strictEqual(list.length, 2);
  assert.strictEqual(list[0].name, '明月山风景区');
});

pending.push(run('main 非法定位快速返回', async () => {
  const r = await main({ latitude: 'x', longitude: 120 });
  assert.strictEqual(r.ok, false);
  assert.ok(/推荐中心坐标无效/.test(r.msg));
}));

Promise.all(pending).then(() => {
  if (!process.exitCode) console.log('EXIT=0');
});
