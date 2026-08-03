// pages/travelogue-detail/travelogue-detail.js —— 游记详情：展示 / 编辑 / 删除
Page({
  data: {
    id: '', loading: true, doc: null,
    photos: [],          // [{ url, caption }]  已换临时链接
    paragraphs: [],      // 正文按 \n\n 分段
    editing: false,
    editTitle: '', editContent: '',   // 编辑态输入框绑定值（受控）；实时值也存 this._editXxx
    isVisitor: false,    // true=从分享/扫码进入（访客态，隐藏编辑删除）
    posterBusy: false,   // 正在生成海报（此时才渲染离屏 canvas，平时不渲染以免挡输入焦点）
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

  noop() {},
  closePoster() { this.setData({ posterShow: false }); },

  // 生成海报：封面明信片（首图/渐变 + 标题 + 目的地 + 小程序码/占位 + 扫码提示）
  async onMakePoster() {
    wx.showLoading({ title: '生成海报中…', mask: true });
    // 先渲染离屏 canvas（平时不渲染，避免挡住编辑态输入焦点），等一帧确保节点就绪
    this.setData({ posterBusy: true });
    await new Promise((r) => setTimeout(r, 50));
    try {
      // 1. 取小程序码（失败→noQR 占位降级）
      let qrPath = '';
      try {
        const qr = await wx.cloud.callFunction({ name: 'genQRCode', data: { id: this.data.id } });
        if (qr.result && qr.result.ok) {
          const u = await wx.cloud.getTempFileURL({ fileList: [qr.result.fileID] });
          const url = u.fileList[0] && u.fileList[0].status === 0 ? u.fileList[0].tempFileURL : '';
          if (url) qrPath = await this.downloadImage(url);
        }
      } catch (e) { /* 未发布等：noQR 降级 */ }

      // 2. 首图（有则下载，无则画渐变）
      let coverPath = '';
      if (this.data.photos[0] && this.data.photos[0].url) {
        try { coverPath = await this.downloadImage(this.data.photos[0].url); } catch (e) { coverPath = ''; }
      }

      // 3. 画
      const img = await this.drawPoster({ coverPath, qrPath });
      wx.hideLoading();
      this.setData({ posterShow: true, posterImg: img });
    } catch (e) {
      console.error('[poster] 生成失败', e);
      wx.hideLoading();
      wx.showToast({ title: '海报生成失败，请重试', icon: 'none' });
    } finally {
      // 画完撤掉离屏 canvas（预览用的是导出的图片，不再需要 canvas 常驻）
      this.setData({ posterBusy: false });
    }
  },

  // 下载网络图为本地临时路径（canvas 只能画本地图）
  downloadImage(url) {
    return new Promise((resolve, reject) => {
      wx.getImageInfo({ src: url, success: (r) => resolve(r.path), fail: reject });
    });
  },

  // canvas 2D 绘制海报，返回临时文件路径
  drawPoster({ coverPath, qrPath }) {
    const W = 750, H = 1100;
    const doc = this.data.doc || {};
    const self = this;
    return new Promise((resolve, reject) => {
      const q = wx.createSelectorQuery().in(this);
      q.select('#posterCanvas').fields({ node: true, size: true }).exec((res) => {
        if (!res[0] || !res[0].node) { reject(new Error('canvas 未就绪')); return; }
        const canvas = res[0].node;
        const dpr = (wx.getSystemInfoSync().pixelRatio) || 2;
        canvas.width = W * dpr;
        canvas.height = H * dpr;
        const ctx = canvas.getContext('2d');
        ctx.scale(dpr, dpr);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, W, H);

        function finishText() {
          ctx.fillStyle = '#8a8a8e';
          ctx.font = '26px sans-serif';
          ctx.fillText('扫码看完整游记 · 摩旅', 40, H - 60);
          wx.canvasToTempFilePath({ canvas, success: (r) => resolve(r.tempFilePath), fail: reject });
        }
        function drawQrPlaceholder(qx, qy, qrSize) {
          ctx.fillStyle = '#f0f0f2';
          ctx.fillRect(qx, qy, qrSize, qrSize);
          ctx.fillStyle = '#b0b0b5';
          ctx.font = '20px sans-serif';
          ctx.fillText('小程序发布后', qx + 20, qy + 70);
          ctx.fillText('显示扫码', qx + 36, qy + 100);
        }
        function drawRest() {
          ctx.fillStyle = '#1a1a2e';
          ctx.font = 'bold 40px sans-serif';
          ctx.fillText(self._ellipsis(ctx, doc.title || '我的摩旅', 640), 40, 620);
          ctx.fillStyle = '#8a8a8e';
          ctx.font = '26px sans-serif';
          ctx.fillText('📍 ' + (doc.destName || ''), 40, 675);
          const qrSize = 160, qx = W - qrSize - 40, qy = H - qrSize - 90;
          if (qrPath) {
            const qi = canvas.createImage();
            qi.onload = () => { ctx.drawImage(qi, qx, qy, qrSize, qrSize); finishText(); };
            qi.onerror = () => { drawQrPlaceholder(qx, qy, qrSize); finishText(); };
            qi.src = qrPath;
          } else {
            drawQrPlaceholder(qx, qy, qrSize);
            finishText();
          }
        }

        if (coverPath) {
          const ci = canvas.createImage();
          ci.onload = () => {
            const tw = 750, th = 560;
            const scale = Math.max(tw / ci.width, th / ci.height);
            const dw = ci.width * scale, dh = ci.height * scale;
            ctx.save();
            ctx.beginPath(); ctx.rect(0, 0, tw, th); ctx.clip();
            ctx.drawImage(ci, (tw - dw) / 2, (th - dh) / 2, dw, dh);
            ctx.restore();
            drawRest();
          };
          ci.onerror = () => { self._drawGradientCover(ctx, doc); drawRest(); };
          ci.src = coverPath;
        } else {
          self._drawGradientCover(ctx, doc);
          drawRest();
        }
      });
    });
  },

  // 无照片时的渐变封面
  _drawGradientCover(ctx, doc) {
    const g = ctx.createLinearGradient(0, 0, 750, 560);
    g.addColorStop(0, '#3a7bd5'); g.addColorStop(1, '#3a9e6e');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 750, 560);
    ctx.fillStyle = 'rgba(255,255,255,0.95)';
    ctx.font = 'bold 56px sans-serif';
    ctx.fillText(doc.destName || '摩旅', 40, 300);
  },

  // 文字超宽截断加省略号
  _ellipsis(ctx, text, maxWidth) {
    let t = text;
    while (t.length && ctx.measureText(t).width > maxWidth) t = t.slice(0, -1);
    return t.length < text.length ? t.slice(0, -1) + '…' : t;
  },

  // 保存海报到相册
  onSavePoster() {
    if (!this.data.posterImg) return;
    wx.saveImageToPhotosAlbum({
      filePath: this.data.posterImg,
      success: () => wx.showToast({ title: '已保存到相册', icon: 'success' }),
      fail: (e) => {
        if (/auth|deny/i.test(e.errMsg || '')) {
          wx.showModal({
            title: '需要相册权限', content: '请在设置里开启保存到相册', confirmText: '去设置',
            success: (m) => { if (m.confirm) wx.openSetting(); }
          });
        } else {
          wx.showToast({ title: '保存失败', icon: 'none' });
        }
      }
    });
  },

  startEdit() {
    this._editTitle = this.data.doc.title;
    this._editContent = this.data.doc.content;
    // 进入编辑态时一次性同步初始值（wx:if 切换创建 textarea 时 value 取这里的最新值）
    this.setData({ editing: true, editTitle: this.data.doc.title, editContent: this.data.doc.content });
  },
  cancelEdit() { this.setData({ editing: false }); },
  onTitleInput(e) {
    this._editTitle = e.detail.value;
    this.setData({ editTitle: e.detail.value });
  },
  onContentInput(e) {
    this._editContent = e.detail.value;
    // 受控同步：textarea 的 value 与 data.editContent 保持一致，避免框架用旧值回写覆盖输入
    this.setData({ editContent: e.detail.value });
  },

  async saveEdit() {
    const title = (this._editTitle || '').trim();
    const content = (this._editContent || '').trim();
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
