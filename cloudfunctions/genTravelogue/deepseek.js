// deepseek.js —— 调 DeepSeek 拿游记全文原始 JSON（IO 层）
const { httpPostJson } = require('./http.js');
const { DEEPSEEK_KEY, DEEPSEEK_BASE, DEEPSEEK_MODEL } = require('./config.js');
const { buildSystemPrompt, buildUserPayload } = require('./travelogue.js');

// 返回解析后的原始对象；失败/超时/无内容返回 null（由 index 决定降级）
async function askArticle(ctx) {
  // 诊断日志：key 是否配置（脱敏）。云函数里 DeepSeek 失败时先看这行。
  if (!DEEPSEEK_KEY) console.error('[genTravelogue deepseek] DEEPSEEK_KEY 未配置！请在云函数环境变量中设置');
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
        // 关闭思考模式（V4 默认 thinking=enabled），加快响应
        thinking: { type: 'disabled' },
        temperature: 0.9,
        // 游记 300-600 字 + 标题，2500 基本够，提到 3000 防长文截断
        max_tokens: 3000
      },
      { Authorization: `Bearer ${DEEPSEEK_KEY}` },
      25000
    );
    const content = res.choices && res.choices[0] && res.choices[0].message.content;
    if (!content) {
      console.error('[genTravelogue deepseek] 响应无 content，原始响应:', JSON.stringify(res).slice(0, 500));
      return null;
    }
    try {
      return JSON.parse(content);
    } catch (e) {
      console.error('[genTravelogue deepseek] JSON 解析失败:', e.message, '内容前500字符:', content.slice(0, 500));
      return null;
    }
  } catch (e) {
    console.error('[genTravelogue deepseek] 调用失败', e.message);
    return null;
  }
}

module.exports = { askArticle };
