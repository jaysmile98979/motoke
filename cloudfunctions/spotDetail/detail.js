// detail.js —— spotDetail 纯逻辑：prompt 构造 + 字段归一化。无 IO，可单测。
const KIND_LABEL = { food: '美食', gas: '加油站', town: '古镇', scenery: '景点' };

// 给 DeepSeek 的系统指令：摩旅视角种草，输出固定 JSON 结构
function buildSystemPrompt() {
  return '你是骑行中国多年的资深摩旅领队，熟悉各地人文自然景观与地道美食。' +
    '用户正骑摩托车在一条路线上，会经过或到达某个点，想快速判断这个点值不值得停下来玩。' +
    '请针对这一个具体地点，用摩旅视角写一段有画面感、能种草的介绍，别写百科腔。' +
    '输出 JSON：' +
    '{"title":"地点名",' +
    '"slogan":"一句话钩子(15字内)",' +
    '"intro":"为什么值得去、到那看什么、适合怎么玩(120~200字，摩旅视角)",' +
    '"highlights":["看点标签(4-8字)","最多5个"],' +
    '"stayTime":"建议停留时长(如30分钟/1~2小时/半天)",' +
    '"bestTime":"适合什么时间去(如清晨/傍晚/返程前)",' +
    '"tips":"一条实用小提醒(30字内，没有就空字符串)"}。' +
    '只写真实存在的信息，不确定的不要编造。';
}

// 把点的上下文压成 user 内容
function buildUserPayload(ctx) {
  return JSON.stringify({
    地点: ctx.name || '',
    类型: KIND_LABEL[ctx.kind] || '景点',
    已有理由: ctx.desc || '',
    所在路线目的地: ctx.destName || '',
    出发地: ctx.originName || ''
  });
}

// 把 AI 返回的原始对象归一化成前端可直接渲染的 detail；逐字段降级。
function normalizeDetail(raw, ctx) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const c = ctx || {};
  const highlights = Array.isArray(r.highlights)
    ? r.highlights.filter((x) => typeof x === 'string' && x.trim()).slice(0, 5)
    : [];
  const str = (v) => (typeof v === 'string' && v.trim() ? v : '');
  return {
    title: str(r.title) || c.name || '',
    slogan: str(r.slogan),
    intro: str(r.intro) || c.desc || '',
    highlights,
    stayTime: str(r.stayTime),
    bestTime: str(r.bestTime),
    tips: str(r.tips)
  };
}

module.exports = { KIND_LABEL, buildSystemPrompt, buildUserPayload, normalizeDetail };
