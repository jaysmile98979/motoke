// pages/travelogue-create/travelogue-create.js —— 从路线生成游记
const { callFunction } = require('../../utils/cloud.js');
const app = getApp();

Page({
  data: {
    routeBrief: null,     // { distance, duration, waypoints:[{name,desc}], aiComment }
    destName: '',
    originName: '',
    stopCount: 0,
    photos: [],           // [{ tempPath, caption }]  选图后本地临时路径 + 用户配的标签
    feeling: '',
    generating: false
  },

  onLoad() {
    const src = app.globalData.travelogueSource;
    if (!src) {
      wx.showModal({ title: '缺少路线信息', content: '请从收藏或路线详情页进入', showCancel: false,
        success: () => wx.navigateBack() });
      return;
    }
    app.globalData.travelogueSource = null; // 取出即清，避免下次误用
    const rb = src.routeBrief || {};
    this.setData({
      routeBrief: rb, destName: src.destName || '', originName: src.originName || '',
      stopCount: (rb.waypoints || []).length
    });
  },

  // 选照片：多选，追加到已选列表（总数上限 9）
  choosePhotos() {
    const remain = 9 - this.data.photos.length;
    if (remain <= 0) { wx.showToast({ title: '最多 9 张', icon: 'none' }); return; }
    wx.chooseMedia({
      count: remain, mediaType: ['image'], sourceType: ['album', 'camera'],
      success: (res) => {
        const added = res.tempFiles.map((f) => ({ tempPath: f.tempFilePath, caption: '' }));
        this.setData({ photos: this.data.photos.concat(added) });
      }
    });
  },

  // 删除某张已选照片
  removePhoto(e) {
    const i = Number(e.currentTarget.dataset.index);
    const photos = this.data.photos.slice();
    photos.splice(i, 1);
    this.setData({ photos });
  },

  // 输入某张照片的标签
  onCaptionInput(e) {
    const i = Number(e.currentTarget.dataset.index);
    const photos = this.data.photos.slice();
    photos[i].caption = e.detail.value;
    this.setData({ photos });
  },

  onFeelingInput(e) { this.setData({ feeling: e.detail.value }); },

  // 点「AI 生成游记」
  async onGenerate() {
    if (this.data.generating) return;
    const hasPhoto = this.data.photos.length > 0;
    const hasFeeling = !!this.data.feeling.trim();
    if (!hasPhoto && !hasFeeling) {
      wx.showToast({ title: '至少加一张照片或写一句感受', icon: 'none' });
      return;
    }
    this.setData({ generating: true });
    wx.showLoading({ title: '正在生成游记…', mask: true });
    try {
      const uploaded = await this.uploadPhotos();   // [{fileID, caption}]
      const res = await callFunction('genTravelogue', {
        destName: this.data.destName, originName: this.data.originName,
        routeBrief: this.data.routeBrief,
        photoCaptions: uploaded.map((p) => p.caption).filter(Boolean),
        feeling: this.data.feeling.trim()
      });
      const db = wx.cloud.database();
      const addRes = await db.collection('travelogues').add({
        data: {
          title: res.title, content: res.content,
          destName: this.data.destName, originName: this.data.originName,
          routeBrief: this.data.routeBrief,
          photos: uploaded,
          createdAt: db.serverDate()
        }
      });
      wx.hideLoading();
      this.setData({ generating: false });
      wx.redirectTo({ url: `/pages/travelogue-detail/travelogue-detail?id=${addRes._id}` });
    } catch (e) {
      console.error('[travelogue-create] 生成失败', e);
      wx.hideLoading();
      this.setData({ generating: false });
      wx.showToast({ title: '生成失败，请重试', icon: 'none' });
    }
  },

  // 逐张上传到云存储；已上传成功的缓存到 this._uploaded，重试不重传
  async uploadPhotos() {
    if (!this.data.photos.length) return [];
    if (!this._uploaded) this._uploaded = {};
    const out = [];
    for (const p of this.data.photos) {
      if (this._uploaded[p.tempPath]) { out.push({ fileID: this._uploaded[p.tempPath], caption: p.caption }); continue; }
      const ext = (p.tempPath.match(/\.(\w+)$/) || [null, 'jpg'])[1];
      const cloudPath = `travelogue/${Date.now()}-${Math.floor(Math.random() * 1e6)}.${ext}`;
      const r = await wx.cloud.uploadFile({ cloudPath, filePath: p.tempPath });
      this._uploaded[p.tempPath] = r.fileID;
      out.push({ fileID: r.fileID, caption: p.caption });
    }
    return out;
  }
});
