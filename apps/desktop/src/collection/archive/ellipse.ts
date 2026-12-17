import type {Point} from './corners';
import type {Stroke} from './maskGeometry';

export type Oval={x:number;y:number;rx:number;ry:number};
type Bounds={width:number;height:number};
type Handle={x:number;y:number};
type Grip='draw'|'move'|Handle;
export type Gesture={start:Point;previous:Oval|null;grip:Grip};
export type OvalAction='erase'|'outside'|'restore';
const clamp=(x:number,lo:number,hi:number)=>Math.max(lo,Math.min(x,hi));
const handles:Handle[]=[{x:-1,y:0},{x:1,y:0},{x:0,y:-1},{x:0,y:1}];

// All drag and keyboard calculations use image pixels, including on portrait photos.
export function moveOval(o:Oval,dx:number,dy:number,{width,height}:Bounds):Oval {
  return {...o,x:clamp(o.x+dx,o.rx,width-o.rx),y:clamp(o.y+dy,o.ry,height-o.ry)};
}

export function hitOval(o:Oval|null,p:Point,unit:number):Grip {
  if(!o) return 'draw';
  const dx=p.x-o.x,dy=p.y-o.y;
  for(const h of handles){
    const radius=Math.min(10*unit,(h.x?o.rx:o.ry)*.65);
    if(Math.hypot(dx-h.x*o.rx,dy-h.y*o.ry)<=radius) return h;
  }
  return Math.hypot(dx/o.rx,dy/o.ry)<=1?'move':'draw';
}

export function dragOval({start,previous:o,grip}:Gesture,p:Point,bounds:Bounds,circle:boolean,center:boolean):Oval|null {
  const {width:w,height:h}=bounds;
  const dx=p.x-start.x,dy=p.y-start.y;
  if(o && grip==='move') return moveOval(o,dx,dy,bounds);
  if(o && typeof grip!=='string'){
    const maxX=Math.min(o.x,w-o.x),maxY=Math.min(o.y,h-o.y);
    const radius=grip.x?o.rx+dx*grip.x:o.ry+dy*grip.y;
    if(circle){
      const r=clamp(radius,.5,Math.min(maxX,maxY));
      return {...o,rx:r,ry:r};
    }
    return {...o,rx:grip.x?clamp(radius,.5,maxX):o.rx,ry:grip.y?clamp(radius,.5,maxY):o.ry};
  }
  const xMax=center?Math.min(start.x,w-start.x):dx<0?start.x:w-start.x;
  const yMax=center?Math.min(start.y,h-start.y):dy<0?start.y:h-start.y;
  const side=Math.min(Math.max(Math.abs(dx),Math.abs(dy)),xMax,yMax);
  const rx=(circle?side:Math.min(Math.abs(dx),xMax))/(center?1:2);
  const ry=(circle?side:Math.min(Math.abs(dy),yMax))/(center?1:2);
  if(rx<.5 || ry<.5)return null;
  return {x:start.x+(center?0:dx<0?-rx:rx),y:start.y+(center?0:dy<0?-ry:ry),rx,ry};
}

// After a perspective change an ellipse cannot be replayed from just two corners.
// Map the whole boundary back to the original, keeping chord error below 0.1 px.
export function ovalStroke(o:Oval,action:OvalAction,src:Bounds,original:(p:Point)=>Point,
  opacity:number,feather:number):Stroke {
  const count=4*Math.ceil(Math.max(8,Math.PI/Math.acos(1-.1/Math.max(o.rx,o.ry))/4));
  const points=Array.from({length:count},(_,i)=>{
    const a=2*Math.PI*i/count;
    return original({x:(o.x+o.rx*Math.cos(a))/src.width,y:(o.y+o.ry*Math.sin(a))/src.height});
  });
  return {restore:action==='restore',outside:action==='outside',polygon:true,size:.04,opacity,feather,points};
}

export function drawOval(ctx:CanvasRenderingContext2D,o:Oval,unit:number) {
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(o.x,o.y,o.rx,o.ry,0,0,Math.PI*2);
  ctx.lineWidth=3*unit;ctx.strokeStyle='#111b';ctx.stroke();
  ctx.lineWidth=1.35*unit;ctx.strokeStyle='white';ctx.stroke();
  ctx.fillStyle='white';ctx.strokeStyle='#121212';
  for(const h of handles){
    ctx.beginPath();
    ctx.arc(o.x+h.x*o.rx,o.y+h.y*o.ry,Math.min(4.5*unit,(h.x?o.rx:o.ry)*.5),0,2*Math.PI);
    ctx.fill();ctx.stroke();
  }
  ctx.restore();
}
