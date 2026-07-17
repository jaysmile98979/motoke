// pages/travelogues/travelogues.js —— 游记列表（tab）
// 「仅创建者可读写」权限下，前端 get() 自动只返回当前用户的记录。
const COVER_GRADIENTS = [
  'linear-gradient(135deg,#3a9e6e,#2c7a54)',
  'linear-gradient(135deg,#e8862e,#c76a17)',
  'linear-gradient(135deg,#9b59b6,#7d3f97)',
  'linear-gradient(135deg,#3a7bd5,#2b5fa3)',
  'linear-gradient(135deg,#e94560,#b62f47)'
];
// 按目的地名稳定选一个渐变，无照片时当占位封面
function gradientFor(name) {
  let h = 0;
  for (let i = 0; i < (name || '').length; i++) h = (h + name.charCodeAt(i)) % COVER_GRADIENTS.length;
  return COVER_GRADIENTS[h];
}
function fmtDate(d) {
  const t = d instanceof Date ? d : new Date(d);
  if (isNaN(t.getTime())) return '';
  return `${t.getFullYear()}.${t.getMonth() + 1}.${t.getDate()}`;
}

Page({
  data: { list: [], loading: true },

  onShow() { this.load(); },
  onPullDownRefresh() { this.load(() => wx.stopPullDownRefresh()); },

  async load(done) {
    try {
      const db = wx.cloud.database();
      const res = await db.collection('travelogues').orderBy('createdAt', 'desc').get();
      // 收集第一张照片的 fileID 批量换临时链接
      const firstIds = res.data.map((t) => (t.photos && t.photos[0] && t.photos[0].fileID) || '').filter(Boolean);
      let urlMap = {};
      if (firstIds.length) {
        const u = await wx.cloud.getTempFileURL({ fileList: firstIds });
        u.fileList.forEach((f) => { if (f.status === 0) urlMap[f.fileID] = f.tempFileURL; });
      }
      const list = res.data.map((t) => {
        const firstId = t.photos && t.photos[0] && t.photos[0].fileID;
        return {
          _id: t._id, title: t.title, destName: t.destName,
          date: fmtDate(t.createdAt),
          cover: firstId ? (urlMap[firstId] || '') : '',
          gradient: gradientFor(t.destName)
        };
      });
      this.setData({ list, loading: false });
    } catch (e) {
      console.error('[travelogues] 加载失败', e);
      this.setData({ loading: false });
    }
    if (done) done();
  },

  onOpen(e) {
    wx.navigateTo({ url: `/pages/travelogue-detail/travelogue-detail?id=${e.currentTarget.dataset.id}` });
  }
});
