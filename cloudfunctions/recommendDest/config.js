// config.js —— 服务端密钥（仅云函数内使用）。密钥只从云函数环境变量读取，
// 代码里不保留任何明文兜底，避免上传时泄露。
// 环境变量：AMAP_KEY、DEEPSEK_KEY（少一个 E，也兼容 DEEPSEEK_KEY）
module.exports = {
  AMAP_KEY: process.env.AMAP_KEY || '',
  DEEPSEEK_KEY: process.env.DEEPSEEK_KEY || process.env.DEEPSEK_KEY || '',
  DEEPSEEK_BASE: process.env.DEEPSEEK_BASE || 'https://api.deepseek.com',
  DEEPSEEK_MODEL: process.env.DEEPSEEK_MODEL || 'deepseek-v4-flash',
  DEEPSEEK_PRO_MODEL: process.env.DEEPSEEK_PRO_MODEL || 'deepseek-v4-pro'
};
