// qr.js —— genQRCode 纯逻辑：scene 校验 + getUnlimitedQRCode 参数构造 + 云存储路径。无 IO，可单测。
const QR_PAGE = 'pages/travelogue-detail/travelogue-detail';

// scene 最大 32 字符，且 getUnlimitedQRCode 只接受有限字符集；云数据库 _id 安全，这里只校验非空与长度。
function validScene(id) {
  return typeof id === 'string' && id.length > 0 && id.length <= 32;
}

// 构造 getUnlimitedQRCode 参数。check_path=false：页面未发布也允许生成（开发/体验期）。
function buildQrParams(id) {
  return { scene: id, page: QR_PAGE, check_path: false, width: 280 };
}

function cloudPathFor(id) {
  return 'qrcode/' + id + '.png';
}

module.exports = { validScene, buildQrParams, cloudPathFor, QR_PAGE };
