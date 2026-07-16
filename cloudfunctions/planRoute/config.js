// config.js — 服务端密钥（仅云函数内使用）。密钥只从云函数环境变量读取，
// 代码里不再保留任何明文兜底，避免上传时泄露。
// 环境变量在 [腾讯云控制台 → 云开发 → 云函数 planRoute → 函数配置 → 环境变量] 配置：
//   AMAP_KEY、DEEPSEK_KEY（注意少一个 E）、ZHIPU_KEY
module.exports = {
  AMAP_KEY: process.env.AMAP_KEY || '',
  // 兼容两种拼写：控制台里填的是 DEEPSEK_KEY（少一个 E）
  DEEPSEEK_KEY: process.env.DEEPSEEK_KEY || process.env.DEEPSEK_KEY || '',
  DEEPSEEK_BASE: process.env.DEEPSEEK_BASE || 'https://api.deepseek.com',
  // 默认 flash：本项目 AI 场景重表达/常识/稳定 JSON，不需要深度推理，flash 更快更省更不易超时。
  DEEPSEEK_MODEL: process.env.DEEPSEEK_MODEL || 'deepseek-v4-flash',
  // 2.0「深度攻略模式」预留：需要时手动切 Pro，当前不调用。
  DEEPSEEK_PRO_MODEL: process.env.DEEPSEEK_PRO_MODEL || 'deepseek-v4-pro',
  // 智谱 Web Search（联网搜攻略）。没配则联网源自动降级、不报错。
  ZHIPU_KEY: process.env.ZHIPU_KEY || ''
};
