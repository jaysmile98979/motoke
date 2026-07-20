// share.js —— getShareDetail 纯逻辑：把游记 doc + fileID→url 映射组装成访客可渲染结构。无 IO，可单测。
function assembleShareDoc(doc, urlMap) {
  const d = doc && typeof doc === 'object' ? doc : {};
  const map = urlMap && typeof urlMap === 'object' ? urlMap : {};
  const photos = Array.isArray(d.photos) ? d.photos.map((p) => ({
    url: (p && p.fileID && map[p.fileID]) || '',
    caption: (p && p.caption) || ''
  })) : [];
  return {
    title: d.title || '',
    content: d.content || '',
    destName: d.destName || '',
    originName: d.originName || '',
    photos
  };
}

module.exports = { assembleShareDoc };
