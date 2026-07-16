// http.js —— 极简 HTTPS 请求封装（用 Node 内置 https，无需 npm 依赖）
const https = require('https');
const { URL } = require('url');

function httpGet(urlStr, timeoutMs = 7000) {
  return new Promise((resolve, reject) => {
    const req = https.get(urlStr, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        try { resolve(JSON.parse(data)); }
        catch (e) { reject(new Error('返回非JSON: ' + data.slice(0, 200))); }
      });
    });
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`请求超时 ${timeoutMs}ms`));
    });
    req.on('error', reject);
  });
}

function httpPostJson(urlStr, body, headers = {}, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const payload = JSON.stringify(body);
    const req = https.request({
      hostname: u.hostname,
      path: u.pathname + u.search,
      method: 'POST',
      headers: Object.assign({
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload)
      }, headers)
    }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        try { resolve(JSON.parse(data)); }
        catch (e) { reject(new Error('返回非JSON: ' + data.slice(0, 200))); }
      });
    });
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`请求超时 ${timeoutMs}ms`));
    });
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

module.exports = { httpGet, httpPostJson };
