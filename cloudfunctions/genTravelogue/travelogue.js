// travelogue.js —— 纯逻辑：游记 prompt 构造 + AI 输出归一化 + 降级。无 IO，可单测。

function buildSystemPrompt() {
  return '你是一位热爱摩旅的骑行者，正在把刚结束的一趟旅程写成一篇游记。' +
    '要求：用第一人称、有画面感和真情实感；按「出发 → 沿途走走停停 → 抵达目的地」的时间线叙事；' +
    '把用户给的照片标签自然嵌进对应段落；融入用户的整体感受；不要写成路线说明书或流水账。' +
    '输出 JSON：{"title":"游记标题(15字内,有味道)","content":"正文,分段,段落之间用\\n\\n分隔,约300-600字"}。';
}

function asArray(v) { return Array.isArray(v) ? v : []; }

function buildUserPayload(ctx) {
  const rb = (ctx && ctx.routeBrief) || {};
  const wps = asArray(rb.waypoints).map((w) => w && w.name ? (w.desc ? `${w.name}(${w.desc})` : w.name) : '').filter(Boolean);
  const payload = {
    出发地: (ctx && ctx.originName) || '',
    目的地: (ctx && ctx.destName) || '',
    里程: rb.distance || '',
    用时: rb.duration || '',
    沿途停靠点: wps,
    原路线点评: rb.aiComment || '',
    照片标签: asArray(ctx && ctx.photoCaptions).filter(Boolean),
    整体感受: (ctx && ctx.feeling) || ''
  };
  return JSON.stringify(payload);
}

// 把 AI 原始对象归一化成 { title, content }；缺字段就降级，不返回空。
function normalizeArticle(raw, ctx) {
  const dest = (ctx && ctx.destName) || '这趟旅程';
  const obj = raw && typeof raw === 'object' ? raw : {};
  const title = (typeof obj.title === 'string' && obj.title.trim()) ? obj.title.trim() : `${dest} 之行`;
  let content = (typeof obj.content === 'string' && obj.content.trim()) ? obj.content.trim() : '';
  if (!content) content = fallbackArticle(ctx).content;
  return { title, content };
}

// AI 全失败时的基础版：用路线骨架 + 感受拼几段，保证非空。
function fallbackArticle(ctx) {
  const c = ctx || {};
  const rb = c.routeBrief || {};
  const dest = c.destName || '目的地';
  const origin = c.originName ? `从${c.originName}出发，` : '';
  const wps = asArray(rb.waypoints).map((w) => w && w.name).filter(Boolean);
  const paras = [];
  paras.push(`${origin}这趟骑行的终点是${dest}${rb.distance ? `，全程约${rb.distance}` : ''}。`);
  if (wps.length) paras.push(`路上依次经过了${wps.join('、')}，走走停停，慢慢感受沿途的风景。`);
  if (rb.aiComment) paras.push(rb.aiComment);
  if (c.feeling) paras.push(c.feeling);
  paras.push('一趟说走就走的摩旅，记录在此。');
  return { title: `${dest} 之行`, content: paras.join('\n\n') };
}

module.exports = { buildSystemPrompt, buildUserPayload, normalizeArticle, fallbackArticle };
