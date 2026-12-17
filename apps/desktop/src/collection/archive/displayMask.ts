import type { Quad } from './corners';
import { mapping, type Stroke } from './maskGeometry';

function layer(width:number,height:number) {
  const canvas=document.createElement('canvas');
  canvas.width=width;canvas.height=height;
  return canvas.getContext('2d')!;
}
type Layer=CanvasRenderingContext2D;
export function createSurface(image:ImageData,quad:Quad,alpha?:string) {
  const {width:w,height:h}=image;
  const src=layer(w,h),base=layer(w,h);
  src.putImageData(image,0,0);
  if(alpha){
    const small=layer(320,320), mask=small.createImageData(320,320), bytes=atob(alpha);
    if(bytes.length!==320*320) throw Error('抠图结果不完整。');
    for(let i=0;i<bytes.length;i++) mask.data[4*i+3]=(bytes.charCodeAt(i)-12)*255/230;
    small.putImageData(mask,0,0);
    base.imageSmoothingQuality='high';
    base.drawImage(small.canvas,0,0,w,h);
  } else base.fillRect(0,0,w,h);
  return {src:src.canvas,base:base.canvas,map:mapping(quad),mask:layer(w,h),output:layer(w,h),committed:undefined as Stroke[]|undefined};
}
export type Surface=ReturnType<typeof createSurface>;

export function paint(ctx:Layer,map:Surface['map'],stroke:Stroke) {
  const {width,height}=ctx.canvas;
  const size=stroke.size*Math.max(width,height)/map.scale;
  ctx.save();
  ctx.globalCompositeOperation=stroke.restore?'source-over':'destination-out';
  ctx.globalAlpha=stroke.opacity/100;
  ctx.lineCap=ctx.lineJoin='round';
  ctx.lineWidth=size;
  if(stroke.feather) ctx.filter='blur('+Math.min(24,size*stroke.feather/400)+'px)';
  ctx.beginPath();
  for(const point of stroke.points){
    const {x,y}=map.view(point);
    ctx.lineTo(x*width,y*height);
  }
  if(stroke.polygon && stroke.outside){
    // Extend past the canvas so feathering only softens the selection boundary.
    ctx.closePath();
    ctx.rect(-100,-100,width+200,height+200);
    ctx.fill('evenodd');
  } else if(stroke.polygon) ctx.fill();
  else if(stroke.points.length===1){
    const {x,y}=map.view(stroke.points[0]);
    ctx.beginPath();
    ctx.arc(x*width,y*height,size/2,0,Math.PI*2);
    ctx.fill();
  } else ctx.stroke();
  ctx.restore();
}

function copy(ctx:Layer,image:HTMLCanvasElement) {
  ctx.globalCompositeOperation='copy';
  ctx.drawImage(image,0,0);
  ctx.globalCompositeOperation='source-over';
}

// Reuse committed mask during pointer moves. A translucent stroke is applied
// just once, regardless of the number of pointer events in its path.
export function compose(surface:Surface,strokes:Stroke[],draft?:Stroke) {
  const {mask,base,map,output,src}=surface;
  if(surface.committed!==strokes){
    const prev=surface.committed;
    const append=prev && prev.length+1===strokes.length && prev.every((s,i)=>strokes[i]===s);
    if(append) paint(mask,map,strokes[strokes.length-1]);
    else {
      copy(mask,base);
      for(const stroke of strokes) paint(mask,map,stroke);
    }
    surface.committed=strokes;
  }
  copy(output,mask.canvas);
  if(draft) paint(output,map,draft);
  output.globalCompositeOperation='source-in';
  output.drawImage(src,0,0);
  output.globalCompositeOperation='source-over';
}

export function exportDisplay(surface:Surface,trim:boolean) {
  const {output}=surface;
  const {width:w,height:h}=output.canvas;
  if(!trim) return output.canvas.toDataURL();
  const data=output.getImageData(0,0,w,h).data;
  let left=w,top=h,right=-1,bottom=-1;
  for(let y=0;y<h;y++) for(let x=0;x<w;x++){
    if(!data[(y*w+x)*4+3]) continue;
    left=Math.min(left,x);right=Math.max(right,x);
    top=Math.min(top,y);bottom=Math.max(bottom,y);
  }
  if(left>right) throw Error('画面已全部透明，请恢复部分主体。');
  const pad=Math.ceil(Math.max(w,h)*.008);
  left=Math.max(0,left-pad);top=Math.max(0,top-pad);
  const out=layer(Math.min(w,right+1+pad)-left,Math.min(h,bottom+1+pad)-top);
  out.drawImage(output.canvas,-left,-top);
  return out.canvas.toDataURL();
}
