// pages/favorites/favorites.js —— 收藏页逻辑
const app = getApp();

function validCoord(p) {
  if (!p || typeof p !== 'object') return false;
  const latitude = Number(p.latitude);
  const longitude = Number(p.longitude);
  return Number.isFinite(latitude) && Number.isFinite(longitude) &&
    latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180;
}

Page({
  data: { list: [] },

  onShow() {
    this.setData({ list: wx.getStorageSync('favorites') || [] });
  },

  onOpen(e) {
    const item = this.data.list[e.currentTarget.dataset.index];
    if (!item) return;
    const destName = item.destName || item.dest || '';
    // 新版收藏带完整快照：直接秒开，不重跑云函数
    if (item.route && validCoord(item.origin)) {
      app.globalData.openingFav = { origin: item.origin, destName, route: item.route, originName: item.originName || '' };
      wx.navigateTo({
        url: `/pages/route-detail/route-detail?mode=fav&dest=${encodeURIComponent(destName)}`
      });
      return;
    }
    if (!destName || !validCoord(item.origin)) {
      wx.showModal({
        title: '收藏信息不完整',
        content: '这条旧收藏缺少路线或起点信息，请重新规划后再收藏。',
        showCancel: false
      });
      return;
    }
    // 旧版收藏（无快照）：回退到重新规划
    wx.navigateTo({
      url: `/pages/route-detail/route-detail?dest=${encodeURIComponent(destName)}` +
        `&originLat=${item.origin.latitude}&originLng=${item.origin.longitude}`
    });
  },

  onDelete(e) {
    const index = e.currentTarget.dataset.index;
    const list = this.data.list.slice();
    list.splice(index, 1);
    try { wx.setStorageSync('favorites', list); } catch (err) { /* 删除后写入失败时仍刷新界面 */ }
    this.setData({ list });
  },

  // 从收藏的路线生成游记：组装 routeBrief 存全局，跳生成页
  onWrite(e) {
    const item = this.data.list[e.currentTarget.dataset.index];
    if (!item) return;
    const route = item.route || {};
    app.globalData.travelogueSource = {
      destName: item.destName || item.dest || '',
      originName: item.originName || '',
      routeBrief: {
        distance: route.distance || item.distance || '',
        duration: route.duration || item.duration || '',
        waypoints: (route.waypoints || []).map((w) => ({ name: w.name, desc: w.desc || '' })),
        aiComment: route.aiComment || ''
      }
    };
    wx.navigateTo({ url: '/pages/travelogue-create/travelogue-create' });
  }
});
