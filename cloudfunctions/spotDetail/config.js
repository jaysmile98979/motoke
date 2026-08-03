// config.js — 服务端密钥（仅云函数内使用）。只从环境变量读，代码里不留明文。
// 环境变量在 [腾讯云控制台 → 云开发 → 云函数 spotDetail → 函数配置 → 环境变量] 配置：
//   DEEPSEEK_KEY
module.exports = {
  // 兼容历史拼写 DEEPSEK_KEY；新配置统一使用 DEEPSEEK_KEY。
  DEEPSEEK_KEY: process.env.DEEPSEEK_KEY || process.env.DEEPSEK_KEY || '',
  DEEPSEEK_BASE: process.env.DEEPSEEK_BASE || 'https://api.deepseek.com',
  DEEPSEEK_MODEL: process.env.DEEPSEEK_MODEL || 'deepseek-v4-flash'
};
