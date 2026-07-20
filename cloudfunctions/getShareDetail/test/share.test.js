// 纯逻辑单测：node 内置 assert，零依赖。运行: node cloudfunctions/getShareDetail/test/share.test.js
const assert = require('assert');
const { assembleShareDoc } = require('../share.js');

function run(name, fn) {
  try { fn(); console.log('PASS ' + name); }
  catch (e) { console.error('FAIL ' + name + ': ' + e.message); process.exitCode = 1; }
}

const doc = {
  title: '明月山之行', content: '正文第一段\n\n第二段',
  destName: '宜春明月山', originName: '新余',
  photos: [{ fileID: 'cloud://a.jpg', caption: '日出' }, { fileID: 'cloud://b.jpg', caption: '' }]
};

// 1. 正常：photos 换成 url + caption，字段齐全
run('assembleShareDoc 正常换图', () => {
  const urlMap = { 'cloud://a.jpg': 'https://tmp/a', 'cloud://b.jpg': 'https://tmp/b' };
  const out = assembleShareDoc(doc, urlMap);
  assert.strictEqual(out.title, '明月山之行');
  assert.strictEqual(out.content, '正文第一段\n\n第二段');
  assert.strictEqual(out.destName, '宜春明月山');
  assert.strictEqual(out.originName, '新余');
  assert.deepStrictEqual(out.photos, [
    { url: 'https://tmp/a', caption: '日出' },
    { url: 'https://tmp/b', caption: '' }
  ]);
});

// 2. 部分换图失败：该图 url 为空字符串，仍保留条目（前端显示占位）
run('assembleShareDoc 部分换图失败', () => {
  const urlMap = { 'cloud://a.jpg': 'https://tmp/a' }; // b 没换出来
  const out = assembleShareDoc(doc, urlMap);
  assert.strictEqual(out.photos[0].url, 'https://tmp/a');
  assert.strictEqual(out.photos[1].url, '');
});

// 3. 无照片：photos 为空数组
run('assembleShareDoc 无照片', () => {
  const out = assembleShareDoc({ title: 't', content: 'c', destName: 'd', originName: '', photos: [] }, {});
  assert.deepStrictEqual(out.photos, []);
});

// 4. photos 字段缺失：容错为空数组
run('assembleShareDoc photos缺失', () => {
  const out = assembleShareDoc({ title: 't', content: 'c', destName: 'd' }, {});
  assert.deepStrictEqual(out.photos, []);
  assert.strictEqual(out.originName, '');
});
