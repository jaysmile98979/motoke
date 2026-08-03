// pages/plan/plan.js —— 规划页逻辑（功能1入口）
const { ensureLocation } = require('../../utils/location.js');
const app = getApp();

const HISTORY_KEY = 'dest_history';

function readHistory() {
  try {
    const raw = wx.getStorageSync(HISTORY_KEY);
    if (!Array.isArray(raw)) return [];
    return raw.filter((x) => typeof x === 'string' && x.length > 0);
  } catch (e) {
    return [];
  }
}

function writeHistory(list) {
  try { wx.setStorageSync(HISTORY_KEY, list); } catch (e) { /* 存储失败不影响规划 */ }
}

Page({
  data: {
    originName: '',
    originLoc: null,
    usingMyLocation: true,
    destName: '',
    destLoc: null,
    history: []
  },

  onLoad() {
    this.initOrigin();
    this.setData({ history: readHistory() });
  },

  onShow() {
    this.setData({ history: readHistory() });
  },

  async initOrigin() {
    try {
      const loc = await ensureLocation();
      app.globalData.location = loc;
      // usingMyLocation 标记出发地是否用的是实时定位，选点后置 false
      this.setData({ originLoc: loc, originName: '我的位置', usingMyLocation: true });
    } catch (e) {
      this.setData({ originName: '定位失败，点此重试', usingMyLocation: false });
    }
  },

  // 点出发地：弹微信地图选点，自选一个出发地；也可点“定位失败”时重试定位
  onChooseOrigin() {
    if (!this.data.originLoc && !this.data.usingMyLocation) {
      // 之前定位失败，点一下重新定位
      this.initOrigin();
      return;
    }
    wx.chooseLocation({
      success: (res) => {
        if (res.name || res.address) {
          this.setData({
            originName: res.name || res.address,
            originLoc: { latitude: res.latitude, longitude: res.longitude },
            usingMyLocation: false
          });
        }
      },
      fail: (err) => {
        if (err.errMsg && err.errMsg.indexOf('cancel') === -1) {
          wx.showToast({ title: '请在小程序后台配置地图选点权限', icon: 'none' });
        }
      }
    });
  },

  // 用微信自带地图选点选择目的地（免自建搜索，体验也好）
  onChooseDest() {
    wx.chooseLocation({
      success: (res) => {
        if (res.name || res.address) {
          this.setData({
            destName: res.name || res.address,
            destLoc: { latitude: res.latitude, longitude: res.longitude }
          });
        }
      },
      fail: (err) => {
        if (err.errMsg && err.errMsg.indexOf('cancel') === -1) {
          wx.showToast({ title: '请在小程序后台配置地图选点权限', icon: 'none' });
        }
      }
    });
  },

  onPickHistory(e) {
    this.setData({ destName: e.currentTarget.dataset.name, destLoc: null });
  },

  saveHistory(name) {
    const text = String(name || '').trim();
    if (!text || text === '[object Object]') return;
    let list = readHistory();
    list = [text, ...list.filter((x) => x !== text)].slice(0, 8);
    writeHistory(list);
  },

  onPlan() {
    if (!this.data.destName) return;
    const origin = this.data.originLoc || app.globalData.location;
    if (!origin) {
      wx.showToast({ title: '定位未完成，请稍候', icon: 'none' });
      return;
    }
    this.saveHistory(this.data.destName);

    let url = `/pages/route-detail/route-detail?dest=${encodeURIComponent(this.data.destName)}` +
      `&originLat=${origin.latitude}&originLng=${origin.longitude}` +
      `&originName=${encodeURIComponent(this.data.originName || '我的位置')}`;
    if (this.data.destLoc) {
      url += `&destLat=${this.data.destLoc.latitude}&destLng=${this.data.destLoc.longitude}`;
    }
    wx.navigateTo({ url });
  }
});
