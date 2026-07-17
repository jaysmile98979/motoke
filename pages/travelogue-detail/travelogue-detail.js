// pages/travelogue-detail/travelogue-detail.js —— 游记详情：展示 / 编辑 / 删除
Page({
  data: {
    id: '', loading: true, doc: null,
    photos: [],          // [{ url, caption }]  已换临时链接
    paragraphs: [],      // 正文按 \n\n 分段
    editing: false,
    editTitle: '', editContent: ''
  },

  onLoad(q) {
    this.setData({ id: q.id || '' });
    this.load();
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
