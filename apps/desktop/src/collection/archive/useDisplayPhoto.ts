import { useEffect, useRef, useState } from 'react';
import { invoke } from '../../invoke';
import { errorMessage } from '../../library/gateway';
import { fullFrame, type Quad } from './corners';

type Input = { corners:Quad|null; ratio:number; rgb:string };
type Mode = 'corners'|'ai';
let transfer: Promise<void> | undefined;

export function useDisplayPhoto(url:string) {
  const [input,setInput]=useState<Input>();
  const [mode,select]=useState<Mode>('corners');
  const [corners,mark]=useState<Quad>(fullFrame);
  const [dimensions,setDimensions]=useState({width:'',height:''});
  const {width,height}=dimensions;
  const ratio=Number(width)/Number(height);
  const measured=mode==='corners' && !!(width || height);
  const valid=!measured || (Number(width)>0 && Number(height)>0 && ratio>=.02 && ratio<=50);
  const aspect=measured && valid ? ratio : undefined;
  const [dragging,drag]=useState(false);
  const liveCanvas=useRef<HTMLCanvasElement>(null);
  const [live,setLive]=useState(false);
  const [model,installed]=useState<boolean>();
  const [downloading,downloadingNow]=useState(false);
  const [result,setResult]=useState<{url:string; mode:Mode; corners:Quad; aspect?:number}>();
  const [error,setError]=useState('');
  const worker=useRef<Worker|null>(null);
  const generation=useRef(0);
  const inferred=useRef<Promise<string>|null>(null);
  const manual=useRef(false);
  const pendingCorners=useRef(corners);
  const frame=useRef<number|null>(null);
  const fullCorners=dragging ? null : corners;
  const needsModel=mode==='ai' ? model : undefined;

  useEffect(()=>{
    if(!url) return;
    let active=true;
    const instance=new Worker(new URL('./display.worker.ts',import.meta.url),{type:'module'});
    worker.current=instance;
    instance.onerror=()=>setError('展示图处理无法启动，请使用原图。');
    instance.onmessage=({data})=>{
      if(data.task==='error') return setError(data.message);
      if(data.task==='loaded'){
        setInput(data);
        mark(data.corners || fullFrame());
      }
    };
    instance.postMessage({task:'load',url});
    const check=transfer?.then(()=>true) ?? invoke<boolean>('accessory_model_ready');
    check.then(ready=>{if(active)installed(ready);},()=>{if(active)installed(false);});
    return ()=>{active=false;instance.terminate();worker.current=null;generation.current++;};
  },[url]);

  useEffect(()=>{
    if(input && !input.corners && model && !manual.current) select('ai');
  },[input,model]);

  useEffect(()=>{
    const instance=worker.current;
    if(!instance || !input || !valid) return;
    const id=++generation.current;
    setError('');
    if(mode==='ai' && !needsModel) return;
    const fail=(cause:unknown)=>{if(id===generation.current)setError(errorMessage(cause));};
    instance.onmessage=async ({data})=>{
      if(id!==generation.current || data.id!==id) return;
      if(data.task==='error'){setError(data.message);return;}
      if(data.task==='live'){
        const canvas=liveCanvas.current;
        if(canvas){
          canvas.width=data.img.width;
          canvas.height=data.img.height;
          canvas.getContext('2d')?.putImageData(data.img,0,0);
          setLive(true);
        }
        return;
      }
      const image=new Image();
      image.src=data.url;
      try {
        await image.decode();
        if(id===generation.current && fullCorners){
          setResult({url:data.url,mode,aspect,corners:fullCorners});
          setLive(false);
        }
      } catch(cause){fail(cause);}
    };
    if(mode==='ai'){
      inferred.current ??= invoke<string>('accessory_mask',{rgb:input.rgb}).catch(e=>{inferred.current=null;throw e;});
      void inferred.current.then(alpha=>{
        if(id===generation.current) instance.postMessage({task:'mask',id,alpha});
      },fail);
    } else if(fullCorners) {
      instance.postMessage({task:'render',id,aspect,corners:fullCorners,fast:false});
    }
    return ()=>{generation.current++;};
  },[input,mode,needsModel,fullCorners,aspect,valid]);

  // Coalesce pointer samples, but keep the same generation for the entire drag.
  useEffect(()=>{
    pendingCorners.current=corners;
    if(!valid || !dragging || mode!=='corners' || frame.current!==null) return;
    const id=generation.current;
    frame.current=requestAnimationFrame(()=>{
      frame.current=null;
      if(id===generation.current)worker.current?.postMessage({task:'render',id,aspect,corners:pendingCorners.current,fast:true});
    });
  },[dragging,corners,mode,aspect,valid]);

  async function download() {
    downloadingNow(true);setError('');
    try {
      transfer ??= invoke<void>('accessory_model_download').finally(()=>{transfer=undefined;});
      await transfer;
      installed(true);
    } catch(cause){setError(errorMessage(cause));}
    finally {downloadingNow(false);}
  }
  const ready=result && result.mode===mode && !dragging &&
    (mode==='ai' || (result.corners===corners && result.aspect===aspect)) && valid && !error;
  return {dimensions,setDimensions,valid,input,corners,mark,drag,mode,live,liveCanvas,choose:(value:Mode)=>{
    manual.current=true;
    drag(false);setLive(false);select(value);
  },
    downloading,download,model,error,result,ready};
}
