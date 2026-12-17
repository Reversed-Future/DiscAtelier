import { detectCorners, rectify, type Quad } from './corners';

type Request = { task:'load'; url:string } | { task:'render'; corners:Quad; aspect?:number; fast:boolean; id:number }
  | { task:'mask'; alpha:string; id:number };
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
    const ctx=canvas(320,320);
    ctx.drawImage(image,0,0,320,320);
    const data=ctx.getImageData(0,0,320,320).data;
    let rgb='';
    for(let i=0;i<data.length;i+=4) rgb+=String.fromCharCode(data[i],data[i+1],data[i+2]);
    self.postMessage({task:'loaded',corners,rgb:btoa(rgb),ratio:image.width/image.height});
  } finally {image.close();}
}

function maskedImage(alpha:string) {
  const {width:w,height:h}=source;
  const small=canvas(320,320), mask=small.createImageData(320,320), bytes=atob(alpha);
  if(bytes.length!==320*320) throw Error('抠图结果不完整。');
  for(let i=0;i<bytes.length;i++) mask.data[4*i+3]=bytes.charCodeAt(i);
  small.putImageData(mask,0,0);
  const ctx=canvas(w,h);
  ctx.imageSmoothingQuality='high';
  ctx.drawImage(small.canvas,0,0,w,h);
  const pixels=ctx.getImageData(0,0,w,h).data;
  let left=w,top=h,right=0,bottom=0;
  for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
    const i=(y*w+x)*4;
    const opacity=Math.min(1,Math.max(0,(pixels[i+3]-12)/230));
    pixels[i+3]=source.data[i+3]*opacity;
    pixels[i]=source.data[i];pixels[i+1]=source.data[i+1];pixels[i+2]=source.data[i+2];
    if(pixels[i+3]<32) continue;
    left=Math.min(left,x);right=Math.max(right,x);
    top=Math.min(top,y);bottom=Math.max(bottom,y);
  }
  if(left>=right || top>=bottom) throw Error('未找到主体，请尝试四角矫正。');
  ctx.putImageData(new ImageData(pixels,w,h),0,0);
  const pad=Math.ceil(Math.max(w,h)*.008);
  left=Math.max(0,left-pad);top=Math.max(0,top-pad);
  const width=Math.min(w,right+pad+1)-left,height=Math.min(h,bottom+pad+1)-top;
  const scale=Math.min(1,1600/Math.max(width,height));
  const out=canvas(Math.max(1,Math.round(width*scale)),Math.max(1,Math.round(height*scale)));
  out.drawImage(ctx.canvas,left,top,width,height,0,0,out.canvas.width,out.canvas.height);
  return out.canvas;
}

self.onmessage=async ({data}:MessageEvent<Request>)=>{
  try {
    if(data.task==='load') return await load(data.url);
    let output:OffscreenCanvas;
    if(data.task==='render'){
      const img=rectify(source,data.corners,data.fast?420:1600,data.aspect);
      if(data.fast) {
        self.postMessage({task:'live',id:data.id,img},{transfer:[img.data.buffer]});
        return;
      }
      const ctx=canvas(img.width,img.height);
      ctx.putImageData(img,0,0);
      output=ctx.canvas;
    } else output=maskedImage(data.alpha);
    const blob=await output.convertToBlob({type:'image/png'});
    self.postMessage({task:'ready',id:data.id,url:await new Promise<string>((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(String(reader.result));
      reader.onerror=()=>reject(Error('展示图编码失败。'));
      reader.readAsDataURL(blob);
    })});
  } catch(cause) {
    self.postMessage({task:'error',id:'id' in data?data.id:undefined,message:cause instanceof Error?cause.message:'展示图生成失败。'});
  }
};
