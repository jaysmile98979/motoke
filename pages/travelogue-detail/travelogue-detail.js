// pages/travelogue-detail/travelogue-detail.js —— 游记详情：展示 / 编辑 / 删除
Page({
  data: {
    id: '', loading: true, doc: null,
    photos: [],          // [{ url, caption }]  已换临时链接
    paragraphs: [],      // 正文按 \n\n 分段
    editing: false,
    editTitle: '', editContent: '',
    isVisitor: false,    // true=从分享/扫码进入（访客态，隐藏编辑删除）
    posterShow: false,   // 海报预览弹层
    posterImg: ''        // 生成的海报临时路径
  },

  onLoad(q) {
    // 三种进入：1) scene（扫小程序码，访客）2) id+from=share（好友转发，访客）3) 仅 id（作者自己）
    const fromShare = q.from === 'share';
    const scene = q.scene ? decodeURIComponent(q.scene) : '';
    const id = scene || q.id || '';
    const isVisitor = !!(scene || fromShare);
    this.setData({ id, isVisitor });
    if (isVisitor) this.loadAsVisitor();
    else this.load();
  },

  async load() {
    try {
      const db = wx.cloud.database();
      const res = await db.collection('travelogues').doc(this.data.id).get();
      const doc = res.data;
      let photos = [];
      const ids = (doc.photos || []).map((p) => p.fileID).filter(Boolean);
      if (ids.length) {
        const u = await wx.cloud.getTempFileURL({ fileList: ids });
        const map = {};
        u.fileList.forEach((f) => { if (f.status === 0) map[f.fileID] = f.tempFileURL; });
        photos = (doc.photos || []).map((p) => ({ url: map[p.fileID] || '', caption: p.caption || '' }));
      }
      // content 按 \n\n 分段给 wxml 渲染
      const paragraphs = (doc.content || '').split(/\n\n+/).filter((s) => s.trim());
      this.setData({ doc, photos, paragraphs, loading: false,
        editTitle: doc.title, editContent: doc.content });
    } catch (e) {
      console.error('[travelogue-detail] 加载失败', e);
      this.setData({ loading: false });
      wx.showToast({ title: '加载失败', icon: 'none' });
    }
  },

  // 访客态：调云函数拿完整游记（含照片链接），不走数据库直读（照片换链接需管理员权限）
  async loadAsVisitor() {
    try {
      const res = await wx.cloud.callFunction({ name: 'getShareDetail', data: { id: this.data.id } });
      const r = res.result;
      if (!r || !r.ok) {
        this.setData({ loading: false });
        wx.showModal({ title: '打不开', content: (r && r.msg) || '这篇游记不存在或已被作者删除', showCancel: false });
        return;
      }
      const doc = r.doc;
      const paragraphs = (doc.content || '').split(/\n\n+/).filter((s) => s.trim());
      const photos = (doc.photos || []).map((p) => ({ url: p.url || '', caption: p.caption || '' }));
      this.setData({ doc, photos, paragraphs, loading: false });
    } catch (e) {
      console.error('[travelogue-detail] 访客加载失败', e);
      this.setData({ loading: false });
      wx.showToast({ title: '加载失败', icon: 'none' });
    }
  },

  // 转发给好友/群：卡片带 id&from=share，好友点开走访客态
  onShareAppMessage() {
    return {
      title: (this.data.doc && this.data.doc.title) || '我的摩旅游记',
      path: '/pages/travelogue-detail/travelogue-detail?id=' + this.data.id + '&from=share',
      imageUrl: (this.data.photos[0] && this.data.photos[0].url) || ''
    };
  },

  startEdit() { this.setData({ editing: true }); },
  cancelEdit() { this.setData({ editing: false, editTitle: this.data.doc.title, editContent: this.data.doc.content }); },
  onTitleInput(e) { this.setData({ editTitle: e.detail.value }); },
  onContentInput(e) { this.setData({ editContent: e.detail.value }); },

  async saveEdit() {
    const title = this.data.editTitle.trim();
    const content = this.data.editContent.trim();
    if (!title || !content) { wx.showToast({ title: '标题和正文不能为空', icon: 'none' }); return; }
    try {
      const db = wx.cloud.database();
      await db.collection('travelogues').doc(this.data.id).update({ data: { title, content } });
      const doc = Object.assign({}, this.data.doc, { title, content });
      const paragraphs = content.split(/\n\n+/).filter((s) => s.trim());
      this.setData({ doc, paragraphs, editing: false });
      wx.showToast({ title: '已保存', icon: 'success' });
    } catch (e) {
      console.error('[travelogue-detail] 保存失败', e);
      wx.showToast({ title: '保存失败', icon: 'none' });
    }
  },

  onDelete() {
    wx.showModal({
      title: '删除游记', content: '删除后无法恢复，确定吗？',
      success: async (r) => {
        if (!r.confirm) return;
        try {
          const db = wx.cloud.database();
          // 先删云存储照片，再删数据库记录
          const ids = (this.data.doc.photos || []).map((p) => p.fileID).filter(Boolean);
          if (ids.length) { try { await wx.cloud.deleteFile({ fileList: ids }); } catch (e) { /* 图删失败不阻断删记录 */ } }
          await db.collection('travelogues').doc(this.data.id).remove();
          wx.showToast({ title: '已删除', icon: 'success' });
          setTimeout(() => wx.navigateBack(), 500);
        } catch (e) {
          console.error('[travelogue-detail] 删除失败', e);
          wx.showToast({ title: '删除失败', icon: 'none' });
        }
      }
    });
  }
});
