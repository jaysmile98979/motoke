// utils/cloud.js —— 云函数调用统一封装
// 所有对高德/DeepSeek 的请求都通过云函数进行，key 只存在服务端。

/**
 * 调用云函数
 * @param {string} name 云函数名
 * @param {object} data 传入参数
 * @returns {Promise<any>} 云函数 result 字段
 */
function callFunction(name, data = {}) {
  return new Promise((resolve, reject) => {
    wx.cloud.callFunction({
      name,
      data,
      success: (res) => {
        if (res.result && res.result.ok === false) {
          reject(new Error(res.result.msg || '云函数返回错误'));
        } else {
          resolve(res.result);
        }
      },
      fail: (err) => {
        console.error(`[cloud] ${name} 调用失败`, err);
        reject(err);
      }
    });
  });
}

module.exports = { callFunction };
