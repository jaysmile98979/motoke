// 纯逻辑单测：node 内置 assert，零依赖。运行: node cloudfunctions/planRoute/test/core.test.js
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

run('fmtDuration 60秒边界', () => {
  assert.strictEqual(_test.fmtDuration(59), '1分钟');
  assert.strictEqual(_test.fmtDuration(60), '1分钟');
  assert.strictEqual(_test.fmtDuration(3540), '59分钟');
  assert.strictEqual(_test.fmtDuration(3599), '1小时0分');
  assert.strictEqual(_test.fmtDuration(3600), '1小时0分');
});

run('normalizeEvent 校验坐标和目的地', () => {
  const out = _test.normalizeEvent({
    origin: { latitude: '30.1', longitude: '120.2' },
    destName: '  宜春明月山  ',
    destLoc: { latitude: 27.8, longitude: 114.4 },
    originName: '新余'
  });
  assert.deepStrictEqual(out.origin, { latitude: 30.1, longitude: 120.2 });
  assert.strictEqual(out.destName, '宜春明月山');
  assert.deepStrictEqual(out.destLoc, { latitude: 27.8, longitude: 114.4 });
  assert.strictEqual(out.originCity, '新余');
});

run('normalizeEvent 无效坐标降级为空', () => {
  const out = _test.normalizeEvent({
    origin: { latitude: 200, longitude: 120 },
    destName: 'A',
    destLoc: { latitude: 'x', longitude: 120 }
  });
  assert.strictEqual(out.origin, null);
  assert.strictEqual(out.destLoc, null);
  assert.strictEqual(_test.normalizeEvent({ origin: { latitude: '', longitude: '' } }).origin, null);
});

pending.push(run('main 非法入参快速返回', async () => {
  const r = await main({ origin: { latitude: 'x', longitude: 1 }, destName: '宜春' });
  assert.strictEqual(r.ok, false);
  assert.ok(/起点坐标无效/.test(r.msg));
}));

// ============ samplePoints：按累计里程等距采样 ============
// 造一条沿纬线向东的路线（每点 +0.01° 经度，约 1km 步长），共 100 点 ≈ 100km。
function mkEwLine(n, stepDeg = 0.01, baseLat = 30) {
  const pts = [];
  for (let i = 0; i < n; i++) pts.push({ latitude: baseLat, longitude: 114 + i * stepDeg });
  return pts;
}

run('samplePoints 点数不足时原样返回', () => {
  const pts = mkEwLine(3);
  assert.strictEqual(_test.samplePoints(pts, 5), pts, '点数不足应返回原引用');
  const empty = [];
  assert.strictEqual(_test.samplePoints(empty, 3), empty, '空数组应返回原引用');
  assert.strictEqual(_test.samplePoints(null, 3), null);
});

run('samplePoints 首尾保留且数量正确', () => {
  const pts = mkEwLine(100); // ≈100km 直线
  const out = _test.samplePoints(pts, 9);
  assert.strictEqual(out.length, 9, '采样数量应等于请求数, 实际 ' + out.length);
  assert.deepStrictEqual(out[0], pts[0], '首点必须精确');
  assert.deepStrictEqual(out[out.length - 1], pts[99], '尾点必须精确');
});

run('samplePoints 中间点按里程均匀分布', () => {
  const pts = mkEwLine(100); // 每点约 1km，总长 ≈ 100km
  const out = _test.samplePoints(pts, 9); // 期望每 ~12.5km 一个
  const mid = out[4]; // 第 5 个点（中间）
  const midIndex = pts.indexOf(mid);
  assert.ok(midIndex >= 42 && midIndex <= 58, '中间点应落在路线中段(索引40-60), 实际索引 ' + midIndex);
});

run('samplePoints 密度不均仍均匀覆盖（直道稀疏不丢中段）', () => {
  // 模拟高德点密度不均：前 80 点挤在 20km（城市段，索引密），后 20 点覆盖 80km（直道，索引疏）。
  // 总点 100 个。若按索引等距取 5 点，会全部落在城市段；按里程等距必须覆盖到直道。
  const pts = [];
  for (let i = 0; i < 80; i++) pts.push({ latitude: 30, longitude: 114 + i * 0.0025 });   // 80 点 × 0.28km ≈ 22.5km
  for (let i = 0; i < 20; i++) pts.push({ latitude: 30, longitude: 114.2 + i * 0.005 });  // 20 点 × 0.55km ≈ 11km → 总长 ≈ 33.5km
  const out = _test.samplePoints(pts, 5);
  assert.strictEqual(out.length, 5);
  const lastMid = out[3]; // 第 4 个点应已越过城市段进入直道
  assert.ok(lastMid.longitude > 114.2, '第4个采样点应覆盖到直道段(经度>114.2), 实际 ' + lastMid.longitude.toFixed(4));
});

pending.push(run('main 目的地名太短快速返回', async () => {
  const r = await main({ origin: { latitude: 30, longitude: 120 }, destName: 'a' });
  assert.strictEqual(r.ok, false);
  assert.ok(/2-60/.test(r.msg));
}));

Promise.all(pending).then(() => {
  if (!process.exitCode) console.log('EXIT=0');
});
