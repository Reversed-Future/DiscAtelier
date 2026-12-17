import { projection, type Point, type Quad } from './corners.ts';

export type Stroke = {
  restore:boolean; polygon:boolean; outside?:boolean; size:number;
  opacity:number; feather:number; points:Point[];
};
export type DisplayEdit = {
  correct:boolean; ai:boolean; corners:Quad; width:string; height:string; strokes:Stroke[];
};

// Keep paths in original-photo coordinates so toggling or changing perspective
// does not move a repair to a different part of the object.
export function mapping(quad:Quad) {
  const [a,b,c,d,e,f,g,h]=projection(quad);
  const clamp=(x:number)=>Math.max(0,Math.min(1,x));
  const area=Math.abs(quad.reduce((s,p,i)=>{
    const q=quad[(i+1)%4];
    return s+p.x*q.y-p.y*q.x;
  },0))/2;
  return {
    scale: Math.sqrt(area),
    original({x,y}:Point) {
      const den=g*x+h*y+1;
      return {x:clamp((a*x+b*y+c)/den), y:clamp((d*x+e*y+f)/den)};
    },
    view({x,y}:Point) {
      const m=a-x*g,n=b-x*h,p=d-y*g,q=e-y*h;
      const den=m*q-n*p;
      return {x:((x-c)*q-(y-f)*n)/den,y:((y-f)*m-(x-c)*p)/den};
    }
  };
}

export function withinLimit(strokes:Stroke[]) {
  return strokes.length<=2048 && strokes.reduce((sum,s)=>sum+s.points.length,0)<=100000;
}
