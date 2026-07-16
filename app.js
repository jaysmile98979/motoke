// app.js —— 小程序入口，负责云开发初始化
App({
  globalData: {
    // 用户当前定位，定位成功后写入，页面间共享
    location: null,
    // 云环境 ID：在微信开发者工具「云开发」控制台创建环境后，把环境 ID 填这里
    cloudEnv: 'cloud1-d4ge4l5of4b405ab3'
  },

  onLaunch() {
    if (!wx.cloud) {
      console.error('当前基础库版本过低，请使用 2.2.3 以上的基础库');
      return;
    }
    wx.cloud.init({
      env: this.globalData.cloudEnv,
      traceUser: true
    });
  }
});
