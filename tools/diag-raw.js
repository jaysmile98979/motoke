// diag-raw.js —— 直接调 httpPostJson 看 DeepSeek 原始响应/错误
// 用法: $env:DEEPSEEK_KEY="sk-xxx"; node tools/diag-raw.js
const { httpPostJson } = require('../cloudfunctions/planRoute/http.js');
const { DEEPSEEK_KEY, DEEPSEEK_BASE, DEEPSEEK_MODEL } = require('../cloudfunctions/planRoute/config.js');

const body = {
  model: DEEPSEEK_MODEL,
  messages: [
    { role: 'system', content: '你是资深摩旅领队。输出 JSON：{"comment":"点评","waypoints":[]}。' },
    { role: 'user', content: JSON.stringify({ 目的地: '庐山', 途经区县: '九江市、庐山市' }) }
  ],
  response_format: { type: 'json_object' },
  temperature: 0.5,
  max_tokens: 4000
};

(async () => {
  console.log('KEY:', DEEPSEEK_KEY ? DEEPSEEK_KEY.slice(0, 6) + '...' : '空', '| BASE:', DEEPSEEK_BASE, '| MODEL:', DEEPSEEK_MODEL);
  const t0 = Date.now();
  try {
    const res = await httpPostJson(
      `${DEEPSEEK_BASE}/chat/completions`,
      body,
      { Authorization: `Bearer ${DEEPSEEK_KEY}` },
      30000
    );
    console.log(`✅ HTTP 成功，耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    console.log('响应摘要:', JSON.stringify(res).slice(0, 600));
  } catch (e) {
    console.log(`❌ 失败，耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    console.log('错误类型:', e.name || e.constructor.name);
    console.log('错误消息:', e.message);
    console.log('错误码:', e.code);
    console.log('完整错误:', JSON.stringify(e, Object.getOwnPropertyNames(e)).slice(0, 800));
  }
})();
