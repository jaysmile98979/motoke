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

pending.push(run('main 目的地名太短快速返回', async () => {
  const r = await main({ origin: { latitude: 30, longitude: 120 }, destName: 'a' });
  assert.strictEqual(r.ok, false);
  assert.ok(/2-60/.test(r.msg));
}));

Promise.all(pending).then(() => {
  if (!process.exitCode) console.log('EXIT=0');
});
