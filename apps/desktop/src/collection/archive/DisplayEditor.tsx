import { useLayoutEffect, useRef, useState } from 'react';
import { useDraftChanges } from '../../ui/useEditorGuard';
import { createPortal } from 'react-dom';
import { AnimatePresence } from 'motion/react';
import { useStaticArtwork } from '../../library/useStaticArtwork';
import { Modal } from '../../ui/Modal';
import { DisclosureBody } from '../../ui/DisclosureBody';
import { SwitchPane } from '../../ui/SwitchPane';
import { reduced } from '../../ui/motion';
import { fullFrame } from './corners';
import { CornerSource } from './CornerSource';
import { useDisplayPhoto } from './useDisplayPhoto';
import { compose, exportDisplay } from './displayMask';
import type { DisplayEdit } from './maskGeometry';
import { MaskStage } from './MaskStage';
import { MaskTools } from './MaskTools';
import { useRetouch } from './useRetouch';
import type { Photo } from './records';
import '../../ui/segmentedPair.css';
import './display.css';

const backgrounds=['棋盘','黑色','白色'];
export function DisplayEditor({photo,edit,close,apply}:{
  photo:Photo; edit?:DisplayEdit; close():void; apply(display?:Photo,edit?:DisplayEdit):void;
}) {
  const saved=useStaticArtwork('cover',photo.assetId);
  const url=photo.dataUrl || saved.url;
  const state=useDisplayPhoto(url,edit);
  const {input,correct,ai,result,ready,model,downloading,error}=state;
  const needsModel=ai && model===false;
  const surface=result?.surface;
  const tools=useRetouch(surface,edit?.strokes);
  const {strokes,active,pending,oval}=tools;
  const [background,setBackground]=useState(0);
  const [warning,warn]=useState('');
  const subject=useRef<HTMLCanvasElement>(null);
  const preview=useRef<HTMLDivElement>(null);
  function refresh(){
    if(!surface)return;
    const src=surface.output.canvas;
    const current=preview.current?.querySelector<HTMLCanvasElement>(':scope > div:not([inert]) canvas');
    for(const canvas of [current,subject.current]){
      if(!canvas)continue;
      const ctx=canvas.getContext('2d')!;
      ctx.globalCompositeOperation='copy';
      ctx.drawImage(src,0,0);
    }
  }
  useLayoutEffect(()=>{
    warn('');
    if(surface){compose(surface,strokes);refresh();}
  },[surface,strokes,active,correct,ai,tools.warning]);

  const status=saved.failed?'原图读取失败。':error || warning || tools.warning || (
    !state.valid?'请填写相同单位的实物宽和高，或点「自动」恢复估算。':
    downloading?'正在下载并校验模型…':needsModel?'首次使用需下载 U²-Net-P（4.4 MiB），照片仅在本机处理。':
    !input?'正在识别边缘…':state.dragging?'松开鼠标后更新展示图。':
    !ready?'正在处理照片…':active && tools.tool==='ellipse' ?
    oval ? Math.round(oval.rx*2)+' × '+Math.round(oval.ry*2)+' px · 拖动边缘圆点缩放，拖动内部或按方向键移动。'
      :'拖动绘制椭圆。按住 Shift 画正圆，按住 Alt 从圆心绘制。'
    :active ? tools.polygon
    ? '点击添加顶点，点首个顶点或按 Enter 闭合，Esc 取消。'
    : '红色为已移除区域。滚轮缩放，右键拖动画面。':
    correct?'拖动四角或用方向键微调。'+(ai?'矫正后自动移除背景。':''):
    ai?'已移除背景，可用手动修整调整边缘。':strokes.length?'已应用手动修整。可以继续编辑或保存展示图。':'可开启四角矫正、AI 抠图或直接手动修整。');
  const picture=surface && <canvas width={surface.src.width} height={surface.src.height} aria-label="展示图预览"/>;
  const key=result && [result.request.ai,result.request.correct].join('-');
  function finish(dismiss:(after?:()=>void)=>Promise<void>) {
    if(!ready || !surface || pending)return;
    if(!correct && !ai && !strokes.length){void dismiss(()=>apply());return;}
    try {
      const dataUrl=exportDisplay(surface,ai || !!strokes.length);
      const recipe={correct,ai,corners:state.corners,...state.dimensions,strokes};
      void dismiss(()=>apply({assetId:null,dataUrl},recipe));
    } catch(cause){warn((cause as Error).message);}
  }
  const retouched = useDraftChanges(strokes);
  const hasChanges = () => state.hasChanges() || retouched() || pending;
  return createPortal(<Modal title="调整展示图" hasChanges={hasChanges} className="display-editor" onClose={close}>{dismiss=><>
    <div className="display-tools">
      <div className="mask-modes">
        <button type="button" className="mask-toggle" aria-pressed={correct} disabled={pending}
          onClick={()=>{tools.setActive(false);state.toggleCorrection();}}>四角矫正</button>
        <button type="button" className="mask-toggle" aria-pressed={ai} disabled={pending}
          onClick={()=>{tools.setActive(false);state.toggleAI();}}>AI 抠图</button>
        <button type="button" className="mask-toggle" aria-pressed={active} disabled={pending || (!active && !ready)}
          onClick={()=>tools.setActive(!active)}>手动修整</button>
      </div>
      <div className="display-size" inert={!correct || active || needsModel}>
        <span>实物比例</span>
        {(['width','height'] as const).map((key,i)=><label key={key}>
          {i===1 && <span>∶</span>}
          <input aria-label={i?'实物高度':'实物宽度'} inputMode="decimal" maxLength={8}
            placeholder={i?'高':'宽'} value={state.dimensions[key]}
            onChange={event=>{
              const value=event.target.value;
              if(/^\d*\.?\d*$/.test(value))state.setDimensions({...state.dimensions,[key]:value});
            }}/>
        </label>)}
        <button type="button" className="text-button" aria-pressed={!state.dimensions.width && !state.dimensions.height}
          onClick={()=>state.setDimensions({width:'',height:''})}>自动</button>
        <button type="button" className="text-button" onClick={()=>state.mark(input?.corners || fullFrame())}>重置四角</button>
      </div>
      {needsModel && <button type="button" className="text-button mask-download" disabled={downloading} onClick={()=>void state.download()}>下载模型</button>}
      <div className="mask-backgrounds" role="group" aria-label="预览背景">{backgrounds.map((name,i)=>
        <button type="button" key={name} aria-pressed={background===i} data-background={i} aria-label={name+'背景'} title={name+'背景'} onClick={()=>setBackground(i)}/>)}</div>
    </div>
    <div className="display-comparison">
      <div className="display-left pane-stack persistent-pages">
        <div inert={active}><CornerSource {...state} url={url}/></div>
        <div inert={!active}>{surface && <MaskStage surface={surface} tools={tools} refresh={refresh} subject={subject}/>}</div>
      </div>
      <div className="display-result" data-background={background} aria-busy={!ready && !needsModel && !error}>
        <div ref={preview} className="pane-stack" style={{visibility:state.live && !strokes.length?'hidden':'visible'}}>
          {reduced() ? <div>{picture}</div> : <AnimatePresence>
            {picture && <SwitchPane key={key}>{picture}</SwitchPane>}
          </AnimatePresence>}
        </div>
        <canvas hidden={!state.live || !!strokes.length} ref={state.liveCanvas} aria-label="拖动预览"/>
        {result && !ready && !state.live && <small>上次预览</small>}
      </div>
    </div>
    <DisclosureBody id="display-retouch" open={active}><MaskTools tools={tools}/></DisclosureBody>
    <div className="display-actions">
      <span role="status">{status}</span>
      <button type="button" className="text-button" disabled={!url} onClick={()=>void dismiss(()=>apply())}>使用原图</button>
      <button type="button" className="solid-button" disabled={!ready || pending} onClick={()=>finish(dismiss)}>应用展示图</button>
    </div>
  </>}</Modal>,document.body);
}
