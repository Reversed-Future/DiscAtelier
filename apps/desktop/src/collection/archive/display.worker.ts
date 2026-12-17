import { detectCorners, rectify, type Quad } from './corners';

type Request = { task:'load'; url:string }
  | { task:'render'; corners:Quad; aspect?:number; fast:boolean; ai:boolean; id:number };
let source:ImageData;

function canvas(w:number,h:number) {
  const context=new OffscreenCanvas(w,h).getContext('2d',{willReadFrequently:true});
  if(!context) throw Error('无法创建展示图。');
  return context;
}
function scaled(image:ImageBitmap,limit:number) {
  const scale=Math.min(limit/Math.max(image.width,image.height),1);
  const w=Math.max(1,Math.round(image.width*scale)),h=Math.max(1,Math.round(image.height*scale));
  const ctx=canvas(w,h);
  ctx.drawImage(image,0,0,w,h);
  return ctx.getImageData(0,0,w,h);
}
async function load(url:string) {
  const image=await createImageBitmap(await (await fetch(url)).blob());
  try {
    source=scaled(image,2048);
    const corners=detectCorners(scaled(image,460));
    self.postMessage({task:'loaded',corners,ratio:image.width/image.height});
  } finally {image.close();}
}

// Segmentation and manual painting must share the same uncropped coordinate system.
function modelInput(image:ImageData) {
  const full=canvas(image.width,image.height);
  full.putImageData(image,0,0);
  const ctx=canvas(320,320);
  ctx.drawImage(full.canvas,0,0,320,320);
  const data=ctx.getImageData(0,0,320,320).data;
  let rgb='';
  for(let i=0;i<data.length;i+=4) rgb+=String.fromCharCode(data[i],data[i+1],data[i+2]);
  return btoa(rgb);
}

self.onmessage=async ({data}:MessageEvent<Request>)=>{
  try {
    if(data.task==='load') return await load(data.url);
    const img=rectify(source,data.corners,data.fast?420:1600,data.aspect);
    const rgb=data.ai && !data.fast ? modelInput(img) : undefined;
    self.postMessage({task:data.fast?'live':'ready',id:data.id,img,rgb},{transfer:[img.data.buffer]});
  } catch(cause) {
    self.postMessage({task:'error',id:'id' in data?data.id:undefined,message:cause instanceof Error?cause.message:'展示图生成失败。'});
  }
};
