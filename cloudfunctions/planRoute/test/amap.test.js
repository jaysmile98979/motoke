// 纯逻辑单测：node 内置 assert，零依赖。运行: node cloudfunctions/planRoute/test/amap.test.js
const assert = require('assert');
const { downsamplePoints } = require('../amap.js');

function run(name, fn) {
  try { fn(); console.log('PASS ' + name); }
  catch (e) { console.error('FAIL ' + name + ': ' + e.message); process.exitCode = 1; }
}

function mkPoints(n) {
  const out = [];
  for (let i = 0; i < n; i++) out.push({ latitude: i, longitude: i });
  return out;
}

// 1. 点数不超上限：原样返回（同一引用）
run('downsamplePoints 未超上限原样返回', () => {
  const pts = mkPoints(300);
  assert.strictEqual(downsamplePoints(pts, 500), pts);
});

// 2. 点数超上限：抽稀到恰好 maxPoints 个
run('downsamplePoints 超上限抽稀到 maxPoints', () => {
  const out = downsamplePoints(mkPoints(50000), 500);
  assert.strictEqual(out.length, 500);
});

// 3. 保留首尾（起终点必须精确）
run('downsamplePoints 保留首尾', () => {
  const pts = mkPoints(50000);
  const out = downsamplePoints(pts, 500);
  assert.deepStrictEqual(out[0], pts[0]);
  assert.deepStrictEqual(out[out.length - 1], pts[pts.length - 1]);
});

// 4. 单调递增、无重复错位（等距采样应保持顺序）
run('downsamplePoints 保持顺序', () => {
  const out = downsamplePoints(mkPoints(50000), 500);
  for (let i = 1; i < out.length; i++) {
    assert.ok(out[i].latitude > out[i - 1].latitude, '第' + i + '个点未递增');
  }
});

// 5. 边界：maxPoints < 2 原样返回（无法抽稀）
run('downsamplePoints maxPoints<2 原样返回', () => {
  const pts = mkPoints(100);
  assert.strictEqual(downsamplePoints(pts, 1), pts);
});

// 6. 非数组：原样返回，不抛
run('downsamplePoints 非数组原样返回', () => {
  assert.strictEqual(downsamplePoints(null, 500), null);
  assert.strictEqual(downsamplePoints(undefined, 500), undefined);
});

// 7. 恰好等于上限：原样返回
run('downsamplePoints 恰好等于上限', () => {
  const pts = mkPoints(500);
  assert.strictEqual(downsamplePoints(pts, 500), pts);
});
