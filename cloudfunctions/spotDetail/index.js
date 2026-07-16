// cloudfunctions/spotDetail/index.js —— 推荐点种草详情（功能1增强）
// 单点按需生成：DeepSeek Flash 出 JSON → 归一化 → 返回。缓存由前端负责。
const { askDetail } = require('./deepseek.js');
const { normalizeDetail } = require('./detail.js');

exports.main = async (event) => {
  const { name, kind, desc, destName, originName } = event || {};
  if (!name) return { ok: false, msg: '缺少地点名' };
  try {
    const raw = await askDetail({ name, kind, desc, destName, originName });
    if (!raw) return { ok: false, msg: 'AI 未返回介绍' };
    return { ok: true, detail: normalizeDetail(raw, { name, desc }) };
  } catch (e) {
    console.error('[spotDetail] 出错', e);
    return { ok: false, msg: e.message };
  }
};
