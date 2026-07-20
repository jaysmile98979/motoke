// 纯逻辑单测：node 内置 assert，零依赖。运行: node cloudfunctions/genQRCode/test/qr.test.js
const assert = require('assert');
const { validScene, buildQrParams, cloudPathFor, QR_PAGE } = require('../qr.js');

function run(name, fn) {
  try { fn(); console.log('PASS ' + name); }
  catch (e) { console.error('FAIL ' + name + ': ' + e.message); process.exitCode = 1; }
}

// 1. validScene：正常 id（<32、安全字符）通过
run('validScene 正常id', () => {
  assert.strictEqual(validScene('abc123DEF456'), true);
});

// 2. validScene：空/超32/非字符串 → false
run('validScene 非法', () => {
  assert.strictEqual(validScene(''), false);
  assert.strictEqual(validScene(null), false);
  assert.strictEqual(validScene('x'.repeat(33)), false);
});

// 3. buildQrParams：scene=id，page=详情页常量，check_path=false，宽度合理
run('buildQrParams 结构', () => {
  const p = buildQrParams('id123');
  assert.strictEqual(p.scene, 'id123');
  assert.strictEqual(p.page, QR_PAGE);
  assert.strictEqual(p.check_path, false); // 开发版页面未发布也能生成
  assert.ok(p.width >= 200 && p.width <= 1280);
});

// 4. cloudPathFor：按 id 生成稳定路径
run('cloudPathFor 稳定路径', () => {
  assert.strictEqual(cloudPathFor('id123'), 'qrcode/id123.png');
});

// 5. QR_PAGE 指向详情页且不带 query
run('QR_PAGE 不带query', () => {
  assert.strictEqual(QR_PAGE, 'pages/travelogue-detail/travelogue-detail');
  assert.ok(QR_PAGE.indexOf('?') === -1);
});
