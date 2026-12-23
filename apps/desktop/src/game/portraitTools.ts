import { invoke } from '../invoke';
import { fullFrame } from '../collection/archive/corners';
import { compose, createSurface } from '../collection/archive/displayMask';
import { characterImage } from './characterImage';

export type Framing = {x:number;y:number;zoom:number};
export const center:Framing = {x:0,y:0,zoom:1};

export async function droppedImage(paths:string[]) {
  if (paths.length !== 1) throw Error('请一次拖入一张立绘');
  const url = await invoke<string>('character_drop_image',{path:paths[0]});
  const bytes = await (await fetch(url)).blob();
  return characterImage(new File([bytes],'立绘',{type:bytes.type}));
}

async function source(url:string) {
  const img = new Image();
  img.src = url.startsWith('https://') ? await invoke<string>('video_cover',{url}) : url;
  await img.decode();
  return img;
}
function surface(w:number,h:number) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1,Math.round(w));
  canvas.height = Math.max(1,Math.round(h));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw Error('无法处理立绘');
  ctx.imageSmoothingQuality = 'high';
  return ctx;
}

export async function cutout(url:string) {
  const img = await source(url);
  const scale = Math.min(1,960/Math.max(img.width,img.height));
  const full = surface(img.width*scale,img.height*scale);
  const {width,height} = full.canvas;
  full.drawImage(img,0,0,width,height);
  const mini = surface(320,320);
  mini.drawImage(full.canvas,0,0,320,320);
  const data = mini.getImageData(0,0,320,320).data;
  let bytes = '';
  for (let i=0;i<data.length;i+=4) bytes+=String.fromCharCode(data[i],data[i+1],data[i+2]);
  const alpha = await invoke<string>('accessory_mask',{rgb:btoa(bytes)});
  const layers = createSurface(full.getImageData(0,0,width,height),fullFrame(),alpha);
  compose(layers,[]);
  return encode(layers.output);
}

function encode(ctx:CanvasRenderingContext2D) {
  const data = ctx.getImageData(0,0,ctx.canvas.width,ctx.canvas.height).data;
  if (!data.some((v,i)=>i%4 === 3 && v > 0)) throw Error('未保留可见内容，请重新调整');
  const image = ctx.canvas.toDataURL('image/webp',.94);
  if (!image.startsWith('data:image/webp;base64,') || image.length>2*1024*1024) throw Error('请缩小立绘后重试');
  return image;
}

// Match the preview's 3:4 viewport, object-fit:contain and fractional pan exactly.
export async function crop(url:string,frame:Framing) {
  const image = await source(url);
  const ctx = surface(720,960);
  const factor = Math.min(720/image.width,960/image.height)*frame.zoom;
  const w = image.width*factor, h = image.height*factor;
  ctx.drawImage(image,(720-w)/2+frame.x*720,(960-h)/2+frame.y*960,w,h);
  return encode(ctx);
}
