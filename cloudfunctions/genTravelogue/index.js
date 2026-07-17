// index.js —— 游记全文生成编排
const { askArticle } = require('./deepseek.js');
const { normalizeArticle, fallbackArticle } = require('./travelogue.js');

exports.main = async (event) => {
  const ctx = {
    destName: event.destName || '',
    originName: event.originName || '',
    routeBrief: event.routeBrief || {},
    photoCaptions: Array.isArray(event.photoCaptions) ? event.photoCaptions : [],
    feeling: event.feeling || ''
  };
  try {
    const raw = await askArticle(ctx);
    const article = raw ? normalizeArticle(raw, ctx) : fallbackArticle(ctx);
    return { ok: true, title: article.title, content: article.content };
  } catch (e) {
    console.error('[genTravelogue] 出错，返回降级版', e);
    const fb = fallbackArticle(ctx);
    return { ok: true, title: fb.title, content: fb.content };
  }
};
