import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '../../invoke';
import { sameDraft } from '../../ui/draftChanges';
import { errorMessage } from '../../library/gateway';
import { fullFrame, validQuad, type Quad } from './corners';
import { createSurface, type Surface } from './displayMask';
import type { DisplayEdit } from './maskGeometry';

type Input = { corners:Quad|null; ratio:number };
let transfer: Promise<void> | undefined;
const original=fullFrame();

export function useDisplayPhoto(url:string,edit?:DisplayEdit) {
  const [input,setInput]=useState<Input>();
  const [correct,setCorrect]=useState(edit?.correct??true);
  const [ai,setAI]=useState(edit?.ai??false);
  const [corners,mark]=useState<Quad>(edit && validQuad(edit.corners)?edit.corners:original);
  const [dimensions,setDimensions]=useState({width:edit?.width??'',height:edit?.height??''});
  const {width,height}=dimensions;
  const ratio=Number(width)/Number(height);
  const measured=correct && !!(width || height);
  const valid=!measured || (Number(width)>0 && Number(height)>0 && ratio>=.02 && ratio<=50);
  const aspect=measured && valid ? ratio : undefined;
  const [dragging,drag]=useState(false);
  const liveCanvas=useRef<HTMLCanvasElement>(null);
  const [live,setLive]=useState(false);
  const [model,installed]=useState<boolean>();
  const [downloading,downloadingNow]=useState(false);
  const [error,setError]=useState('');
  const worker=useRef<Worker|null>(null);
  const generation=useRef(0);
  const inferred=useRef<{rgb:string;task:Promise<string>}|undefined>(undefined);
  const touched=useRef(!!edit);
  const baseline=useRef({ correct, ai, corners, dimensions });
  const geometry=correct ? corners : original;
  const request=useMemo(()=>({input,ai,correct,geometry,aspect,valid}),[input,ai,correct,geometry,aspect,valid]);
  const [result,setResult]=useState<{request:typeof request;surface:Surface}>();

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
        if(!edit) {
          baseline.current.corners = data.corners || original;
          mark(baseline.current.corners);
        }
      }
    };
    instance.postMessage({task:'load',url});
    const check=transfer?.then(()=>true) ?? invoke<boolean>('accessory_model_ready');
    check.then(ready=>{if(active)installed(ready);},()=>{if(active)installed(false);});
    return ()=>{active=false;instance.terminate();worker.current=null;generation.current++;};
  },[url,edit]);

  useEffect(()=>{
    if(input && !input.corners && model && !touched.current){
      baseline.current.correct = false;
      baseline.current.ai = true;
      setCorrect(false);setAI(true);
    }
  },[input,model]);

  useEffect(()=>{
    const instance=worker.current;
    const id=++generation.current;
    if(!instance || !input) return;
    setError('');
    if(!valid || (ai && !model)){setLive(false);return;}
    instance.onmessage=async ({data})=>{
      if(id!==generation.current || data.id!==id) return;
      try {
        if(data.task==='error') throw Error(data.message);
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
        let alpha:string|undefined;
        if(ai){
          const rgb:string=data.rgb;
          if(inferred.current?.rgb!==rgb){
            const task=invoke<string>('accessory_mask',{rgb});
            inferred.current={rgb,task};
            task.catch(()=>{if(inferred.current?.task===task) inferred.current=undefined;});
          }
          alpha=await inferred.current.task;
        }
        if(id!==generation.current) return;
        setResult({request,surface:createSurface(data.img,geometry,alpha)});
        setLive(false);
      } catch(cause){
        if(id===generation.current){setLive(false);setError(errorMessage(cause));}
      }
    };
    // Retain the last finished mask during a drag. Only run inference on release.
    if(dragging && ai) return;
    const frame=requestAnimationFrame(()=>instance.postMessage({
      task:'render',id,aspect,corners:geometry,fast:dragging,ai,
    }));
    return ()=>{cancelAnimationFrame(frame);generation.current++;};
  },[request,model,dragging]);

  async function download() {
    downloadingNow(true);setError('');
    try {
      transfer ??= invoke<void>('accessory_model_download').finally(()=>{transfer=undefined;});
      await transfer;
      installed(true);
    } catch(cause){setError(errorMessage(cause));}
    finally {downloadingNow(false);}
  }
  const ready=!!result && result.request===request && !dragging && valid && !error && !live;
  return {dimensions,setDimensions,valid,input,corners,drag,dragging,live,liveCanvas,
    hasChanges: () => !sameDraft(baseline.current, { correct, ai, corners, dimensions }),
    correct,ai,mark:(q:Quad)=>{touched.current=true;mark(q);},
    toggleCorrection:()=>{touched.current=true;drag(false);setCorrect(v=>!v);},
    toggleAI:()=>{touched.current=true;drag(false);setAI(v=>!v);},
    downloading,download,model,error,result,ready};
}
