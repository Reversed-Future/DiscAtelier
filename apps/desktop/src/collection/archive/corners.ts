export type Point = { x: number; y: number };
export type Quad = [Point, Point, Point, Point];
export const fullFrame = (): Quad => [{x:0,y:0},{x:1,y:0},{x:1,y:1},{x:0,y:1}];
const cross = (a:Point,b:Point,c:Point) => (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
export function validQuad(points: Quad) {
  return points.every((p,i) => p.x>=0 && p.x<=1 && p.y>=0 && p.y<=1 &&
    cross(p,points[(i+1)%4],points[(i+2)%4]) > .001);
}

// Fit the dominant connected silhouette, excluding isolated background detail.
function silhouette(mask: Uint8Array, width:number) {
  const queue = new Int32Array(mask.length);
  let largest:number[] = [];
  for (let i=0;i<mask.length;i++) {
    if (!mask[i]) continue;
    let count = 1;
    mask[i]=0;
    queue[0]=i;
    for (let j=0;j<count;j++) {
      const pos=queue[j];
      for (const next of [pos-width,pos+width,pos-1,pos+1]) {
        if (!mask[next] || Math.abs(next%width-pos%width)>1) continue;
        queue[count++]=next;
        mask[next]=0;
      }
    }
    if (count>largest.length) largest=Array.from(queue.subarray(0,count));
  }
  return largest;
}

function hull(points:Point[]) {
  function half(list:Point[]) {
    const stack: Point[]=[];
    for(const p of list) {
      while(stack.length>=2 && cross(stack[stack.length-2],stack[stack.length-1],p)<=0) stack.pop();
      stack.push(p);
    }
    stack.pop();
    return stack;
  }
  points.sort((a,b)=>a.x-b.x || a.y-b.y);
  const outline=half(points).concat(half(points.reverse()));
  const hullArea=outline.reduce((sum,p,i)=>{
    const q=outline[(i+1)%outline.length];
    return sum+p.x*q.y-p.y*q.x;
  },0);
  // Collapse the least significant triangles first, preserving sharp corners.
  while(outline.length>4) {
    let min=Infinity, index=0;
    outline.forEach((p,i)=>{
      const area=cross(outline[(i+outline.length-1)%outline.length],p,outline[(i+1)%outline.length]);
      if(area<min){min=area;index=i;}
    });
    outline.splice(index,1);
  }
  // Reject circular and irregular silhouettes whose extremities would be cropped.
  if(outline.length!==4) return [];
  const [a,b,c,d]=outline;
  return cross(a,b,c)+cross(a,c,d)>=.91*hullArea ? outline : [];
}

export function detectCorners({width:w,height:h,data}: Pick<ImageData,'width'|'height'|'data'>): Quad | null {
  const border:number[]=[];
  for (let x=0;x<w;x++) border.push(x,(h-1)*w+x);
  for (let y=0;y<h;y++) border.push(y*w,(y+1)*w-1);
  const bg=[0,1,2].map(c=>border.map(i=>data[4*i+c]).sort((a,b)=>a-b)[border.length>>1]);
  const distance=(i:number)=>Math.max(...bg.map((v,c)=>Math.abs(v-data[4*i+c])));
  const noise=border.map(distance).sort((a,b)=>a-b)[Math.floor(border.length*.85)];
  const threshold=Math.min(85,Math.max(22,noise*1.6));
  const mask=new Uint8Array(w*h);
  for(let i=0;i<w*h;i++) if(data[i*4+3]>100 && distance(i)>threshold) mask[i]=1;
  const area=silhouette(mask,w);
  if(area.length<w*h*.045 || area.length>w*h*.97) return null;
  const left=new Int32Array(h).fill(w),right=new Int32Array(h).fill(-1);
  for(const pos of area) {
    const x=pos%w,y=Math.floor(pos/w);
    left[y]=Math.min(left[y],x);right[y]=Math.max(right[y],x);
  }
  const boundary:Point[]=[];
  for(let y=0;y<h;y++) if(right[y]>=0) boundary.push({x:left[y],y},{x:right[y],y});
  const corners=hull(boundary);
  if(corners.length!==4) return null;
  const [a,b,c,d]=corners;
  const fill=area.length*2/(cross(a,b,c)+cross(a,c,d));
  if(fill<.68 || fill>1.18) return null;
  const first=corners.reduce((best,p,i)=>p.x+p.y<corners[best].x+corners[best].y?i:best,0);
  const quad=corners.map((_,i)=>{
    const p=corners[(i+first)%4];
    return {x:(p.x+.5)/w,y:(p.y+.5)/h};
  }) as Quad;
  return validQuad(quad) ? quad : null;
}

// Inverse projective mapping from the unit square to the four marked corners.
export function projection([a,b,c,d]: Quad) {
  const dx=b.x-c.x,dy=b.y-c.y,ex=d.x-c.x,ey=d.y-c.y;
  const sx=a.x-b.x+c.x-d.x,sy=a.y-b.y+c.y-d.y;
  const det=dx*ey-ex*dy;
  const g=(sx*ey-ex*sy)/det,h=(dx*sy-sx*dy)/det;
  return [b.x*(g+1)-a.x,d.x*(h+1)-a.x,a.x,b.y*(g+1)-a.y,d.y*(h+1)-a.y,a.y,g,h];
}

// A centred pinhole camera maps the two orthogonal sides of a rectangle
// to the first two columns of its homography. Recover their 3D lengths.
// A single vanishing point cannot determine focal length, so use a bounded
// estimate for that case. Measured dimensions always take precedence.
export function estimatedAspect(points:Quad, w:number, h:number) {
  const [a,b,,d,e,,g,k]=projection(points);
  const ux=(a-.5*g)*w, uy=(d-.5*g)*h;
  const vx=(b-.5*k)*w, vy=(e-.5*k)*h;
  const diagonal=Math.hypot(w,h);
  // Fade out the estimate as the vanishing points become ill-conditioned.
  // Tiny adjustments of a nearly parallel edge must not flip the aspect.
  const product=g*k;
  const f2=product ? -(ux*vx+uy*vy)/product : 0;
  const relative=Math.sqrt(Math.max(0,f2))/diagonal;
  const confidence=Math.max(0,Math.min(1,Math.abs(product)/.004,
    (relative-.35)/.15,(2-relative)/.4));
  const f=diagonal*(1+confidence*(relative-1));
  return Math.hypot(ux,uy,g*f)/Math.hypot(vx,vy,k*f);
}

export function rectify(source: ImageData, points: Quad, limit:number, aspect?:number) {
  if (!validQuad(points)) throw Error('请按顺序调整四个角。');
  const {width:w,height:h,data}=source;
  const length=(a:Point,b:Point)=>Math.hypot((a.x-b.x)*w,(a.y-b.y)*h);
  const [tl,tr,br,bl]=points;
  const width=(length(tl,tr)+length(bl,br))/2,height=(length(tl,bl)+length(tr,br))/2;
  const ratio=aspect ?? estimatedAspect(points,w,h);
  const longest=Math.min(limit,Math.max(width,height));
  const out=new ImageData(Math.max(1,Math.round(longest*Math.min(1,ratio))),
    Math.max(1,Math.round(longest*Math.min(1,1/ratio))));
  const [a,b,c,d,e,f,g,k]=projection(points);
  for(let y=0;y<out.height;y++) for(let x=0;x<out.width;x++){
    const u=(x+.5)/out.width,v=(y+.5)/out.height,den=g*u+k*v+1;
    const sx=Math.max(0,Math.min(w-1,(a*u+b*v+c)*w/den-.5));
    const sy=Math.max(0,Math.min(h-1,(d*u+e*v+f)*h/den-.5));
    const ix=Math.floor(sx),iy=Math.floor(sy),fx=sx-ix,fy=sy-iy;
    const p=(iy*w+ix)*4,q=p+(ix+1<w?4:0),r=iy+1<h?w*4:0;
    for(let channel=0;channel<4;channel++){
      out.data[(y*out.width+x)*4+channel]=
        (data[p+channel]*(1-fx)+data[q+channel]*fx)*(1-fy)+
        (data[p+r+channel]*(1-fx)+data[q+r+channel]*fx)*fy;
    }
  }
  return out;
}
