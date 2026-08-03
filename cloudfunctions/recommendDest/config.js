// config.js —— 服务端密钥（仅云函数内使用）。密钥只从云函数环境变量读取，
// 代码里不保留任何明文兜底，避免上传时泄露。
// 环境变量：AMAP_KEY、DEEPSEEK_KEY
module.exports = {
  AMAP_KEY: process.env.AMAP_KEY || '',
  // 兼容历史拼写 DEEPSEK_KEY；新配置统一使用 DEEPSEEK_KEY。
  DEEPSEEK_KEY: process.env.DEEPSEEK_KEY || process.env.DEEPSEK_KEY || '',
  DEEPSEEK_BASE: process.env.DEEPSEEK_BASE || 'https://api.deepseek.com',
  DEEPSEEK_MODEL: process.env.DEEPSEEK_MODEL || 'deepseek-v4-flash',
  DEEPSEEK_PRO_MODEL: process.env.DEEPSEEK_PRO_MODEL || 'deepseek-v4-pro'
};
