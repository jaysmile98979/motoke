// pages/favorites/favorites.js —— 收藏页逻辑
const app = getApp();

Page({
  data: { list: [] },

  onShow() {
    this.setData({ list: wx.getStorageSync('favorites') || [] });
  },

  onOpen(e) {
    const item = this.data.list[e.currentTarget.dataset.index];
    // 新版收藏带完整快照：直接秒开，不重跑云函数
    if (item.route && item.origin) {
      app.globalData.openingFav = { origin: item.origin, destName: item.destName, route: item.route };
      wx.navigateTo({
        url: `/pages/route-detail/route-detail?mode=fav&dest=${encodeURIComponent(item.destName)}`
      });
      return;
    }
    // 旧版收藏（无快照）：回退到重新规划
    wx.navigateTo({
      url: `/pages/route-detail/route-detail?dest=${encodeURIComponent(item.destName || item.dest)}` +
        `&originLat=${item.origin.latitude}&originLng=${item.origin.longitude}`
    });
  },

  onDelete(e) {
    const index = e.currentTarget.dataset.index;
    const list = this.data.list.slice();
    list.splice(index, 1);
    wx.setStorageSync('favorites', list);
    this.setData({ list });
  }
});
