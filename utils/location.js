// utils/location.js —— 定位封装
// 微信 getLocation 返回 gcj02 坐标，与高德坐标系一致，无需转换。

/**
 * 获取当前定位（gcj02 火星坐标，和高德/腾讯地图一致）
 * @returns {Promise<{latitude:number, longitude:number}>}
 */
function getLocation() {
  return new Promise((resolve, reject) => {
    wx.getLocation({
      type: 'gcj02',
      success: (res) => resolve({ latitude: res.latitude, longitude: res.longitude }),
      fail: (err) => {
        console.error('[location] 定位失败', err);
        reject(err);
      }
    });
  });
}

/**
 * 先请求授权再定位，被拒时引导去设置页开启
 */
function ensureLocation() {
  return new Promise((resolve, reject) => {
    wx.getSetting({
      success: (res) => {
        if (res.authSetting['scope.userLocation'] === false) {
          // 曾拒绝过，引导手动开启
          wx.showModal({
            title: '需要定位权限',
            content: '开启定位后才能推荐附近的目的地和规划路线',
            confirmText: '去开启',
            success: (m) => {
              if (m.confirm) {
                wx.openSetting({
                  success: (s) => {
                    if (s.authSetting['scope.userLocation']) {
                      getLocation().then(resolve).catch(reject);
                    } else {
                      reject(new Error('用户未开启定位'));
                    }
                  }
                });
              } else {
                reject(new Error('用户拒绝定位'));
              }
            }
          });
        } else {
          getLocation().then(resolve).catch(reject);
        }
      },
      fail: reject
    });
  });
}

module.exports = { getLocation, ensureLocation };
