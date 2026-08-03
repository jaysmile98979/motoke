// diag-deepseek.js —— 本地诊断 DeepSeek API 链路（复现 planRoute 的调用参数）
// 用法（PowerShell）：
//   $env:DEEPSEEK_KEY="sk-你的key"; node tools/diag-deepseek.js
// 需要：把腾讯云环境变量里的 DEEPSEEK_KEY 值临时粘贴到命令里（测试完关掉窗口即可，key 不离开本机）。
const https = require('https');
const { URL } = require('url');

const KEY = process.env.DEEPSEEK_KEY || '';
if (!KEY) {
  console.error('❌ 未设置 DEEPSEEK_KEY。请先执行: $env:DEEPSEEK_KEY="sk-xxx"; node tools/diag-deepseek.js');
  process.exit(1);
}

const BASE = process.env.DEEPSEEK_BASE || 'https://api.deepseek.com';
const MODEL = process.env.DEEPSEEK_MODEL || 'deepseek-v4-flash';

// 与 planRoute/buildDestPackage 相同的调用形态
const body = {
  model: MODEL,
  messages: [
    { role: 'system', content: '你是资深摩旅领队。输出 JSON：{"waypoints":[{"name":"地点名","city":"所在市或县","kind":"scenery|food|town","desc":"理由(30字内)"}],"experiences":[{"name":"地点名","desc":"理由(30字内)"}]}。最多2个。' },
    { role: 'user', content: JSON.stringify({ 目的地: '庐山', 途经区县: '九江市、庐山市' }) }
  ],
  response_format: { type: 'json_object' },
  temperature: 0.5,
  max_tokens: 2500
};

function post(urlStr, payload, headers = {}, timeoutMs = 18000) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const data = JSON.stringify(payload);
    const req = https.request({
      hostname: u.hostname,
      path: u.pathname + u.search,
      method: 'POST',
      headers: Object.assign({
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(data)
      }, headers)
    }, (res) => {
      let chunk = '';
      res.on('data', (c) => (chunk += c));
      res.on('end', () => {
        let parsed = null;
        try { parsed = JSON.parse(chunk); } catch (e) { /* 非 JSON */ }
        resolve({ statusCode: res.statusCode, body: parsed || chunk.slice(0, 500) });
      });
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`请求超时 ${timeoutMs}ms`)));
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

(async () => {
  console.log(`🔌 目标: ${BASE}/chat/completions`);
  console.log(`🧠 模型: ${MODEL}`);
  console.log(`🔑 Key: ${KEY.slice(0, 6)}...${KEY.slice(-4)} (${KEY.length} 字符)\n`);
  const t0 = Date.now();
  try {
    const res = await post(`${BASE}/chat/completions`, body, { Authorization: `Bearer ${KEY}` });
    const cost = Date.now() - t0;
    console.log(`⏱️  耗时: ${cost}ms`);
    console.log(`📡 HTTP 状态码: ${res.statusCode}\n`);

    if (res.statusCode === 200) {
      const content = res.body.choices && res.body.choices[0] && res.body.choices[0].message.content;
      if (!content) {
        console.log('⚠️  200 但无 content（JSON 模式偶发空响应）:');
        console.log(JSON.stringify(res.body).slice(0, 800));
        return;
      }
      try {
        const parsed = JSON.parse(content);
        console.log('✅ DeepSeek 链路正常！AI 返回:');
        console.log(JSON.stringify(parsed, null, 2).slice(0, 1000));
        console.log('\n👉 结论: API 没问题，问题在云函数环境变量或调用环节。');
      } catch (e) {
        console.log('⚠️  content 不是合法 JSON（可能被截断）:');
        console.log(content.slice(0, 500));
      }
    } else {
      const err = res.body && res.body.error;
      console.log('❌ DeepSeek 返回错误:');
      console.log(JSON.stringify(err || res.body, null, 2));
      console.log('\n常见原因对照:');
      console.log('  401 → API Key 无效（检查平台上的 key 是否正确/是否被删）');
      console.log('  402 → 账户余额不足（去 platform.deepseek.com 充值）');
      console.log('  422 → 请求参数错误（模型名?）');
      console.log('  429 → 限流（稍后再试）');
      console.log('  503 → 服务繁忙（稍后再试）');
    }
  } catch (e) {
    console.log(`❌ 网络/超时错误: ${e.message}`);
    console.log('👉 如果本机能上网但这里超时，可能是防火墙或代理拦截了 api.deepseek.com');
  }
})();
