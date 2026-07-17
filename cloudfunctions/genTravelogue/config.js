// config.js — 服务端密钥（仅云函数内使用）。只从环境变量读，代码里不留明文。
// 环境变量在 [云开发 → 云函数 genTravelogue → 环境变量] 配置：DEEPSEK_KEY（少一个 E，也兼容 DEEPSEEK_KEY）
module.exports = {
  DEEPSEEK_KEY: process.env.DEEPSEEK_KEY || process.env.DEEPSEK_KEY || '',
  DEEPSEEK_BASE: process.env.DEEPSEEK_BASE || 'https://api.deepseek.com',
  DEEPSEEK_MODEL: process.env.DEEPSEEK_MODEL || 'deepseek-v4-flash'
};
