// index.js —— getShareDetail：访客拿完整游记（含照片链接）
const cloud = require('wx-server-sdk');
const { assembleShareDoc } = require('./share.js');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

exports.main = async (event) => {
  const id = event && event.id;
  if (!id) return { ok: false, msg: '缺少游记 id' };
  try {
    const db = cloud.database();
    const res = await db.collection('travelogues').doc(id).get();
    const doc = res.data;
    if (!doc) return { ok: false, msg: '游记不存在或已删除' };

    // 换照片临时链接（云函数管理员权限，不受免费版云存储限制）
    const fileList = (doc.photos || []).map((p) => p.fileID).filter(Boolean);
    const urlMap = {};
    if (fileList.length) {
      const r = await cloud.getTempFileURL({ fileList });
      (r.fileList || []).forEach((f) => { if (f.status === 0) urlMap[f.fileID] = f.tempFileURL; });
    }
    return { ok: true, doc: assembleShareDoc(doc, urlMap) };
  } catch (e) {
    console.error('[getShareDetail] 出错', e);
    return { ok: false, msg: '游记不存在或已删除' };
  }
};
