// deepseek.js —— 调 DeepSeek 拿游记全文原始 JSON（IO 层）
const { httpPostJson } = require('./http.js');
const { DEEPSEEK_KEY, DEEPSEEK_BASE, DEEPSEEK_MODEL } = require('./config.js');
const { buildSystemPrompt, buildUserPayload } = require('./travelogue.js');

// 返回解析后的原始对象；失败/超时/无内容返回 null（由 index 决定降级）
async function askArticle(ctx) {
  try {
    const res = await httpPostJson(
      `${DEEPSEEK_BASE}/chat/completions`,
      {
        model: DEEPSEEK_MODEL,
        messages: [
          { role: 'system', content: buildSystemPrompt() },
          { role: 'user', content: buildUserPayload(ctx) }
        ],
        response_format: { type: 'json_object' },
        temperature: 0.9,
        max_tokens: 2000
      },
      { Authorization: `Bearer ${DEEPSEEK_KEY}` },
      20000
    );
    const content = res.choices && res.choices[0] && res.choices[0].message.content;
    if (!content) return null;
    return JSON.parse(content);
  } catch (e) {
    console.error('[genTravelogue deepseek] 调用失败', e.message);
    return null;
  }
}

module.exports = { askArticle };
