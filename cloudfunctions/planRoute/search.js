// search.js —— 智谱 Web Search API 封装（联网搜攻略，补 DeepSeek 的时效性）
// 文档：POST https://open.bigmodel.cn/api/paas/v4/web_search
// 没配 ZHIPU_KEY 时整体降级：返回空串，规划退回“知识库+高德”两源，不报错。
const { httpPostJson } = require('./http.js');
const { ZHIPU_KEY } = require('./config.js');

const ENDPOINT = 'https://open.bigmodel.cn/api/paas/v4/web_search';

/**
 * 发一条联网搜索，返回精简后的结果文本（喂给大模型当参考资料）。
 * @param {string} query 搜索词（≤70字）
 * @param {object} opts { recency, count }
 * @returns {Promise<Array<{title,content,link,date}>>} 失败返回 []
 */
async function searchOne(query, opts = {}) {
  if (!ZHIPU_KEY) return [];
  try {
    const res = await httpPostJson(
      ENDPOINT,
      {
        search_query: String(query).slice(0, 70),
        search_engine: 'search_pro',            // 高阶版，质量优先
        search_intent: false,                   // 直接搜，省一次意图识别
        count: opts.count || 10,
        search_recency_filter: opts.recency || 'noLimit',
        content_size: 'medium'
      },
      { Authorization: `Bearer ${ZHIPU_KEY}` },
      8000
    );
    const list = (res && res.search_result) || [];
    return list.map((r) => ({
      title: r.title || '',
      content: r.content || '',
      link: r.link || '',
      date: r.publish_date || ''
    }));
  } catch (e) {
    console.error('[zhipu-search] 失败:', query, e.message);
    return [];
  }
}

/**
 * 针对目的地并发发多条搜索，把结果压成一段“攻略参考资料”文本。
 * 只在目的地级别调用一次（3 条路线共用），控制成本。
 * @param {string} destName 目的地名
 * @param {string} originCity 出发城市（可空）
 * @returns {Promise<string>} 汇总文本；无 key 或全失败时返回 ''
 */
async function gatherGuide(destName, originCity) {
  if (!ZHIPU_KEY) return '';
  const from = originCity ? `${originCity}到` : '';
  const queries = [
    { q: `${from}${destName} 摩旅攻略 必去景点 美食 温泉 演出`, recency: 'noLimit' },
    { q: `${destName} 近期节庆活动 民俗`, recency: 'oneMonth' }
  ];

  const groups = await Promise.all(queries.map((item) => searchOne(item.q, { recency: item.recency, count: 4 })));

  // 压成紧凑文本：每条只留标题 + 摘要前 90 字 + 日期，控制 token 和响应时间
  const lines = [];
  groups.forEach((list, gi) => {
    const label = ['【攻略/景点/美食】', '【近期活动】'][gi];
    list.slice(0, 4).forEach((r) => {
      const snippet = (r.content || '').replace(/\s+/g, ' ').slice(0, 90);
      if (snippet) lines.push(`${label}${r.title ? r.title + '：' : ''}${snippet}${r.date ? `(${r.date})` : ''}`);
    });
  });
  return lines.join('\n').slice(0, 1800);   // 上限，避免 prompt 过长
}

module.exports = { searchOne, gatherGuide };
