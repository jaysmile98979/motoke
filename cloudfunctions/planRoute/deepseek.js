// deepseek.js —— DeepSeek 调用封装（OpenAI 兼容接口）
const { httpPostJson } = require('./http.js');
const { DEEPSEEK_KEY, DEEPSEEK_BASE, DEEPSEEK_MODEL } = require('./config.js');

/**
 * 调 DeepSeek chat，要求返回 JSON。
 * @param {string} system 系统提示
 * @param {string} user 用户内容
 * @returns {Promise<object>} 解析后的 JSON 对象；失败返回 null
 */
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
        temperature: 0.5,
        max_tokens: 1800
      },
      { Authorization: `Bearer ${DEEPSEEK_KEY}` },
      18000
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
