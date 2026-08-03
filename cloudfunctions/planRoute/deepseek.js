// deepseek.js —— DeepSeek 调用封装（OpenAI 兼容接口）
const { httpPostJson } = require('./http.js');
const { DEEPSEEK_KEY, DEEPSEEK_BASE, DEEPSEEK_MODEL } = require('./config.js');

// 最近一次失败原因（脱敏，仅诊断用）。planRoute 组装返回时读它，前端可直接展示。
let lastFailReason = '';

function getLastFailReason() { return lastFailReason; }
function setLastFailReason(reason) { lastFailReason = reason; }

function fail(reason) {
  lastFailReason = reason;
  console.error('[deepseek] ' + reason);
  return null;
}

/**
 * 调 DeepSeek chat，要求返回 JSON。
 * @param {string} system 系统提示
 * @param {string} user 用户内容
 * @returns {Promise<object>} 解析后的 JSON 对象；失败返回 null
 */
async function askJson(system, user) {
  // 诊断：key 是否配置（脱敏）。云函数里 DeepSeek 失败时先看这行。
  if (!DEEPSEEK_KEY) return fail('DEEPSEEK_KEY 未配置（云函数环境变量）');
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
        // 关闭思考模式：V4 默认 thinking=enabled 且 effort=high，复杂 prompt 思考过程可长达 30s+ 导致超时；
        // 本项目是结构化 JSON 输出，不需要推理，关闭后直接生成，速度提升数倍。
        thinking: { type: 'disabled' },
        temperature: 0.5,
        // 8 waypoints + 6 experiences + 4 food + 4 events 的中文 JSON 可达 3000+ tokens，
        // 2500 会截断导致 JSON.parse 失败（官方文档明确警告过），提到 4000。
        max_tokens: 4000
      },
      { Authorization: `Bearer ${DEEPSEEK_KEY}` },
      30000
    );
    const content = res.choices && res.choices[0] && res.choices[0].message.content;
    if (!content) {
      // 2xx 但无 choices：通常是 json_object 模式偶发返回空 content，或响应结构异常。打日志暴露。
      console.error('[deepseek] 响应无 content，原始响应:', JSON.stringify(res).slice(0, 500));
      return fail('DeepSeek 返回空响应');
    }
    try {
      const parsed = JSON.parse(content);
      // 诊断日志：打印返回摘要（顶层字段 + 各数组长度），便于判断模型是否按 schema 输出
      console.log('[deepseek] 返回成功，顶层字段:', Object.keys(parsed).join(','),
        'waypoints:', Array.isArray(parsed.waypoints) ? parsed.waypoints.length : '缺',
        'experiences:', Array.isArray(parsed.experiences) ? parsed.experiences.length : '缺',
        'food:', Array.isArray(parsed.food) ? parsed.food.length : '缺',
        'events:', Array.isArray(parsed.events) ? parsed.events.length : '缺',
        'comment:', typeof parsed.comment === 'string' && parsed.comment ? '有' : '无');
      return parsed;
    } catch (e) {
      // JSON 截断/格式错误：打印内容头部，便于判断是否 max_tokens 不够
      console.error('[deepseek] JSON 解析失败:', e.message, '内容前500字符:', content.slice(0, 500));
      return fail('DeepSeek 返回内容解析失败');
    }
  } catch (e) {
    // http.js 已把非 2xx 转成 "HTTP 401: ..." 形式的错误，超时为 "请求超时 xxxms"
    return fail('DeepSeek 调用失败: ' + e.message.slice(0, 120));
  }
}

module.exports = { askJson, getLastFailReason, setLastFailReason };
