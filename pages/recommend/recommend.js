// pages/recommend/recommend.js —— 发现页逻辑（功能2：可选中心 + 距离区间智能推荐）
const { callFunction } = require('../../utils/cloud.js');
const { ensureLocation } = require('../../utils/location.js');
const app = getApp();

const CENTER_KEY = 'recommend_center';
const RADIUS_KEY = 'recommend_radius_km';
const RADIUS_OPTIONS = [
  { value: 20, label: '0-20km' },
  { value: 50, label: '20-50km' },
  { value: 100, label: '50-100km' },
  { value: 200, label: '100-200km' },
  { value: 400, label: '200-400km' }
];
const DEFAULT_RADIUS_KM = 50;

function validCoord(p) {
  if (!p || typeof p !== 'object') return false;
  const latitude = Number(p.latitude);
  const longitude = Number(p.longitude);
  return Number.isFinite(latitude) && Number.isFinite(longitude) &&
    latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180;
}

function readStorage(key, fallback) {
  try {
    const v = wx.getStorageSync(key);
    return v || fallback;
  } catch (e) {
    return fallback;
  }
}

function writeStorage(key, value) {
  try { wx.setStorageSync(key, value); } catch (e) { /* 本地存储失败不影响推荐 */ }
}

function normalizeRadius(v) {
  const n = Number(v);
  return RADIUS_OPTIONS.some((item) => item.value === n) ? n : DEFAULT_RADIUS_KM;
}

function radiusLabelOf(v) {
  const n = normalizeRadius(v);
  const item = RADIUS_OPTIONS.find((opt) => opt.value === n);
  return item ? item.label : '20-50km';
}

Page({
  data: {
    loading: false,
    weather: null,
    cityName: '',
    center: null,
    centerIsCurrent: false,
    centerDisplayName: '',
    radiusOptions: RADIUS_OPTIONS,
    radiusKm: DEFAULT_RADIUS_KM,
    radiusLabel: radiusLabelOf(DEFAULT_RADIUS_KM),
    ridingTip: '',
    recommends: []
  },

  onLoad() {
    const radiusKm = normalizeRadius(readStorage(RADIUS_KEY, DEFAULT_RADIUS_KM));
    const savedCenter = readStorage(CENTER_KEY, null);
    this.setData({ radiusKm, radiusLabel: radiusLabelOf(radiusKm) });

    if (savedCenter && validCoord(savedCenter) && !savedCenter.isCurrent) {
      this.setCenter(savedCenter);
      this.loadAll();
      return;
    }
    this.onUseCurrent(true);
  },

  onPullDownRefresh() {
    this.loadAll(true).finally(() => wx.stopPullDownRefresh());
  },

  onRefresh() {
    return this.loadAll(true);
  },

  setCenter(center) {
    const next = {
      name: center.name || '推荐中心',
      latitude: Number(center.latitude),
      longitude: Number(center.longitude),
      isCurrent: !!center.isCurrent
    };
    this.setData({
      center: next,
      centerIsCurrent: next.isCurrent,
      centerDisplayName: next.name
    });
    writeStorage(CENTER_KEY, next);
  },

  async onUseCurrent(auto = false) {
    if (this._loadingPromise) {
      if (!auto) wx.showToast({ title: '正在推荐，稍等一下', icon: 'none' });
      return this._loadingPromise;
    }
    this.setData({ loading: true });
    try {
      const loc = await ensureLocation();
      app.globalData.location = loc;
      this.setCenter({ name: '我的位置', latitude: loc.latitude, longitude: loc.longitude, isCurrent: true });
      return this.loadAll(true);
    } catch (err) {
      console.error('[recommend] 定位失败', err);
      this.setData({ loading: false });
      if (!auto || !this.data.center) {
        wx.showToast({ title: '定位失败，可手动选择地点', icon: 'none' });
      }
      return Promise.resolve();
    }
  },

  onChooseCenter() {
    if (this._loadingPromise) {
      wx.showToast({ title: '正在推荐，稍等一下', icon: 'none' });
      return;
    }
    wx.chooseLocation({
      success: (res) => {
        if (!res || !validCoord(res)) {
          wx.showToast({ title: '地点坐标无效', icon: 'none' });
          return;
        }
        this.setCenter({
          name: res.name || res.address || '地图选点',
          latitude: res.latitude,
          longitude: res.longitude,
          isCurrent: false
        });
        this.loadAll(true);
      },
      fail: (err) => {
        if (err.errMsg && err.errMsg.indexOf('cancel') === -1) {
          wx.showToast({ title: '地图选点不可用，请检查权限', icon: 'none' });
        }
      }
    });
  },

  onPickRadius(e) {
    const radiusKm = normalizeRadius(e.currentTarget.dataset.radius);
    if (radiusKm === this.data.radiusKm) return;
    if (this._loadingPromise) {
      wx.showToast({ title: '正在推荐，稍等一下', icon: 'none' });
      return;
    }
    this.setData({ radiusKm, radiusLabel: radiusLabelOf(radiusKm) });
    writeStorage(RADIUS_KEY, radiusKm);
    if (this.data.center) this.loadAll(true);
  },

  // 主流程：推荐中心 + 区间 → 天气 → POI候选 + AI排序
  async loadAll(force = false) {
    if (this._loadingPromise) return this._loadingPromise;
    const center = this.data.center;
    if (!center || !validCoord(center)) {
      this.setData({ loading: false, recommends: [] });
      return Promise.resolve();
    }

    this._loadingPromise = (async () => {
      this.setData({ loading: true });
      try {
        const res = await callFunction('recommendDest', {
          latitude: center.latitude,
          longitude: center.longitude,
          centerName: center.name,
          radiusKm: this.data.radiusKm,
          refresh: force
        });

        const centerDisplayName = res.centerName || center.name || res.cityName || '推荐中心';
        const radiusLabel = res.radiusLabel || radiusLabelOf(this.data.radiusKm);
        this.setData({
          weather: res.weather || null,
          cityName: res.cityName || '',
          centerDisplayName,
          radiusLabel,
          ridingTip: res.ridingTip || '',
          recommends: res.recommends || [],
          loading: false
        });
      } catch (err) {
        console.error(err);
        this.setData({ loading: false });
        wx.showToast({ title: '加载失败，请重试', icon: 'none' });
      }
    })().finally(() => {
      this._loadingPromise = null;
    });
    return this._loadingPromise;
  },

  // 点击某个推荐目的地 → 用当前推荐中心作为路线起点
  onPickDest(e) {
    const item = this.data.recommends[e.currentTarget.dataset.index];
    const center = this.data.center;
    if (!item || !center) {
      wx.showToast({ title: '推荐信息缺失，请刷新重试', icon: 'none' });
      return;
    }
    let url = `/pages/route-detail/route-detail?dest=${encodeURIComponent(item.name)}` +
      `&originLat=${center.latitude}&originLng=${center.longitude}` +
      `&originName=${encodeURIComponent(this.data.centerDisplayName || center.name || '推荐中心')}`;
    if (validCoord(item)) {
      url += `&destLat=${item.latitude}&destLng=${item.longitude}`;
    }
    wx.navigateTo({ url });
  }
});
