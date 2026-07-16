// 纯逻辑单测：node 内置 assert，零依赖。运行: node cloudfunctions/spotDetail/test/detail.test.js
const assert = require('assert');
const { normalizeDetail, buildUserPayload, buildSystemPrompt } = require('../detail.js');

function run(name, fn) {
  try { fn(); console.log('PASS ' + name); }
  catch (e) { console.error('FAIL ' + name + ': ' + e.message); process.exitCode = 1; }
}

// 1. 完整字段：原样保留
run('normalizeDetail 完整字段', () => {
  const raw = {
    title: '温汤温泉', slogan: '骑完山路最舒服的一站',
    intro: '富硒温泉，适合返程前泡一泡。', highlights: ['富硒水质', '露天池'],
    stayTime: '1~2小时', bestTime: '傍晚', tips: '带泳衣'
  };
  const d = normalizeDetail(raw, { name: '温汤温泉', desc: '富硒温泉' });
  assert.strictEqual(d.title, '温汤温泉');
  assert.strictEqual(d.slogan, '骑完山路最舒服的一站');
  assert.strictEqual(d.intro, '富硒温泉，适合返程前泡一泡。');
  assert.deepStrictEqual(d.highlights, ['富硒水质', '露天池']);
  assert.strictEqual(d.stayTime, '1~2小时');
  assert.strictEqual(d.bestTime, '傍晚');
  assert.strictEqual(d.tips, '带泳衣');
});

// 2. 空对象：title 用 name，intro 用 desc 兜底，其余空
run('normalizeDetail 空对象逐字段降级', () => {
  const d = normalizeDetail({}, { name: '明月山', desc: '登山栈道是核心体验' });
  assert.strictEqual(d.title, '明月山');
  assert.strictEqual(d.intro, '登山栈道是核心体验');
  assert.strictEqual(d.slogan, '');
  assert.deepStrictEqual(d.highlights, []);
  assert.strictEqual(d.stayTime, '');
  assert.strictEqual(d.tips, '');
});

// 3. highlights 非数组 → []
run('normalizeDetail highlights 非数组', () => {
  const d = normalizeDetail({ highlights: '不是数组' }, { name: 'x', desc: '' });
  assert.deepStrictEqual(d.highlights, []);
});

// 4. highlights 超 5 个 + 含非字符串/空白 → 过滤并截断到 5
run('normalizeDetail highlights 过滤截断', () => {
  const d = normalizeDetail(
    { highlights: ['a', 'b', '  ', 3, 'c', 'd', 'e', 'f'] },
    { name: 'x', desc: '' }
  );
  assert.deepStrictEqual(d.highlights, ['a', 'b', 'c', 'd', 'e']);
});

// 5. buildUserPayload：kind 映射成中文类型标签
run('buildUserPayload kind 映射', () => {
  const payload = JSON.parse(buildUserPayload({ name: '某馆子', kind: 'food', desc: '', destName: '明月山', originName: '新余' }));
  assert.strictEqual(payload['类型'], '美食');
  assert.strictEqual(payload['地点'], '某馆子');
  assert.strictEqual(payload['所在路线目的地'], '明月山');
});

// 6. buildUserPayload：未知 kind 默认「景点」
run('buildUserPayload 未知 kind 默认景点', () => {
  const payload = JSON.parse(buildUserPayload({ name: 'x', kind: undefined, desc: '', destName: '', originName: '' }));
  assert.strictEqual(payload['类型'], '景点');
});

// 7. system prompt 要求输出规定字段
run('buildSystemPrompt 含关键字段名', () => {
  const p = buildSystemPrompt();
  ['intro', 'highlights', 'stayTime', 'bestTime', 'tips'].forEach((k) => {
    assert.ok(p.includes(k), '缺少字段说明: ' + k);
  });
});
