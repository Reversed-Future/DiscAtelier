import { decodePurchaseImage } from '../forms/purchase/image-decoder';

export async function characterImage(file:File) {
  if (!['image/png','image/jpeg','image/webp'].includes(file.type)) throw Error('请选择 PNG、JPEG 或 WebP 图片');
  if (!file.size || file.size > 12*1024*1024) throw Error('单张图片不能超过 12 MB 或为空');
  const bitmap = await decodePurchaseImage(file);
  try {
    if (bitmap.width*bitmap.height > 32000000) throw Error('图片尺寸过大，请缩小后上传');
    const scale = Math.min(1,960/Math.max(bitmap.width,bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1,Math.round(bitmap.width*scale));
    canvas.height = Math.max(1,Math.round(bitmap.height*scale));
    const context = canvas.getContext('2d');
    if (!context) throw Error('无法读取立绘');
    context.drawImage(bitmap.source,0,0,canvas.width,canvas.height);
    const image = canvas.toDataURL('image/webp',.94);
    if (!image.startsWith('data:image/webp;base64,') || image.length > 2*1024*1024) throw Error('无法生成立绘，请缩小后重试');
    return image;
  } finally { bitmap.close(); }
}
