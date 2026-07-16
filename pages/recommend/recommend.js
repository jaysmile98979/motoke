// pages/recommend/recommend.js —— 发现页逻辑（功能2：天气+位置智能推荐）
const { callFunction } = require('../../utils/cloud.js');
const { ensureLocation } = require('../../utils/location.js');
const app = getApp();

Page({
  data: {
    loading: true,
    weather: null,
    cityName: '',
    ridingTip: '',
    recommends: []
  },

  onLoad() {
    this.loadAll();
  },

  onPullDownRefresh() {
    this.loadAll(true).then(() => wx.stopPullDownRefresh());
  },

  onRefresh() {
    this.loadAll(true);
  },

  // 主流程：定位 → 天气 → AI 推荐
  async loadAll(force = false) {
    this.setData({ loading: true });
    try {
      const loc = await ensureLocation();
      app.globalData.location = loc;

      // 云函数一次性返回天气 + 推荐（内部串联高德天气与 DeepSeek）
      const res = await callFunction('recommendDest', {
        latitude: loc.latitude,
        longitude: loc.longitude,
        refresh: force
      });

      this.setData({
        weather: res.weather || null,
        cityName: res.cityName || '',
        ridingTip: res.ridingTip || '',
        recommends: res.recommends || [],
        loading: false
      });
    } catch (err) {
      console.error(err);
      this.setData({ loading: false });
      wx.showToast({ title: '加载失败，请重试', icon: 'none' });
    }
  },

  // 点击某个推荐目的地 → 跳到路线详情页
  onPickDest(e) {
    const item = this.data.recommends[e.currentTarget.dataset.index];
    const loc = app.globalData.location;
    wx.navigateTo({
      url: `/pages/route-detail/route-detail?dest=${encodeURIComponent(item.name)}` +
        `&originLat=${loc.latitude}&originLng=${loc.longitude}`
    });
  }
});
