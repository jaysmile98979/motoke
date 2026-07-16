// deepseek.js —— DeepSeek 调用封装（OpenAI 兼容接口）
const { httpPostJson } = require('./http.js');
const { DEEPSEEK_KEY, DEEPSEEK_BASE, DEEPSEEK_MODEL } = require('./config.js');

async function askJson(system, user) {
  try {
    const res = await httpPostJson(
      `${DEEPSEEK_BASE}/chat/completions`,
      {
        model: DEEPSEEK_MODEL,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user }
        ],
        response_format: { type: 'json_object' },
        temperature: 0.8,
        max_tokens: 1200
      },
      { Authorization: `Bearer ${DEEPSEEK_KEY}` },
      16000
    );
    const content = res.choices && res.choices[0] && res.choices[0].message.content;
    if (!content) return null;
    return JSON.parse(content);
  } catch (e) {
    console.error('[deepseek] 调用失败', e.message);
    return null;
  }
}

module.exports = { askJson };
