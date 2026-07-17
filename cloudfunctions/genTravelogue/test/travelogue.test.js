// 纯逻辑单测：node 内置 assert，零依赖。运行: node cloudfunctions/genTravelogue/test/travelogue.test.js
const assert = require('assert');
const { buildSystemPrompt, buildUserPayload, normalizeArticle, fallbackArticle } = require('../travelogue.js');

function run(name, fn) {
  try { fn(); console.log('PASS ' + name); }
  catch (e) { console.error('FAIL ' + name + ': ' + e.message); process.exitCode = 1; }
}

const ctx = {
  destName: '宜春明月山', originName: '新余',
  routeBrief: { distance: '84.6 公里', duration: '2小时', waypoints: [{ name: '温汤镇', desc: '温泉小镇' }], aiComment: '山水温泉线' },
  photoCaptions: ['明月山日出', '路边的粉'],
  feeling: '山路弯道过瘾'
};

// 1. system prompt 含第一人称与时间线要求
run('buildSystemPrompt 含关键要求', () => {
  const p = buildSystemPrompt();
  assert.ok(p.includes('第一人称') && p.includes('title') && p.includes('content'));
});

// 2. user payload 带入目的地/出发地/沿途点/标签/感受
run('buildUserPayload 带全信息', () => {
  const s = buildUserPayload(ctx);
  assert.ok(s.includes('宜春明月山') && s.includes('新余') && s.includes('温汤镇')
    && s.includes('明月山日出') && s.includes('山路弯道过瘾'));
});

// 3. 空标签空感受也能构造 payload，不抛
run('buildUserPayload 空标签空感受', () => {
  const s = buildUserPayload({ destName: '喀什', originName: '', routeBrief: {}, photoCaptions: [], feeling: '' });
  assert.ok(typeof s === 'string' && s.includes('喀什'));
});

// 4. normalizeArticle：完整对象原样取用
run('normalizeArticle 完整字段', () => {
  const a = normalizeArticle({ title: '明月山之旅', content: '正文第一段\n\n第二段' }, ctx);
  assert.strictEqual(a.title, '明月山之旅');
  assert.ok(a.content.includes('第二段'));
});

// 5. normalizeArticle：title 缺失用「{destName} 之行」
run('normalizeArticle title 缺失降级', () => {
  const a = normalizeArticle({ content: '有正文' }, ctx);
  assert.strictEqual(a.title, '宜春明月山 之行');
});

// 6. normalizeArticle：content 缺失用兜底模板（含目的地或沿途点）
run('normalizeArticle content 缺失降级', () => {
  const a = normalizeArticle({ title: '标题' }, ctx);
  assert.ok(a.content && a.content.length > 0 && (a.content.includes('宜春明月山') || a.content.includes('温汤镇')));
});

// 7. fallbackArticle：AI 全失败时的基础版，title/content 都非空
run('fallbackArticle 基础版非空', () => {
  const a = fallbackArticle(ctx);
  assert.ok(a.title && a.title.includes('宜春明月山'));
  assert.ok(a.content && a.content.length > 10);
});

// 8. fallbackArticle：把感受融进正文
run('fallbackArticle 含感受', () => {
  const a = fallbackArticle(ctx);
  assert.ok(a.content.includes('山路弯道过瘾'));
});
