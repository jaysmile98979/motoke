// index.js —— genQRCode：生成带游记id的小程序码，存云存储返回 fileID。已存在则复用。
const cloud = require('wx-server-sdk');
const { validScene, buildQrParams, cloudPathFor } = require('./qr.js');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

exports.main = async (event) => {
  const id = event && event.id;
  if (!validScene(id)) return { ok: false, msg: 'id 非法或过长' };
  const cloudPath = cloudPathFor(id);
  try {
    // uploadFile 用固定 cloudPath（qrcode/<id>.png），重复调用覆盖同一文件，天然幂等，无需先查存在。
    const res = await cloud.openapi.wxacode.getUnlimitedQRCode(buildQrParams(id));
    // res.buffer 是码图 buffer
    const up = await cloud.uploadFile({ cloudPath, fileContent: res.buffer });
    return { ok: true, fileID: up.fileID };
  } catch (e) {
    console.error('[genQRCode] 生成失败（多为小程序未发布）', e.errCode, e.errMsg || e.message);
    return { ok: false, msg: '小程序码生成失败（需小程序正式发布后可用）' };
  }
};
