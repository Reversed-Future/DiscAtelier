import { CornerSource } from './CornerSource';
import { createPortal } from 'react-dom';
import { useStaticArtwork } from '../../library/useStaticArtwork';
import { AnimatePresence } from 'motion/react';
import { reduced } from '../../ui/motion';
import { SwitchPane } from '../../ui/SwitchPane';
import { Modal } from '../../ui/Modal';
import { fullFrame } from './corners';
import { useDisplayPhoto } from './useDisplayPhoto';
import type { Photo } from './records';
import '../../ui/segmentedPair.css';
import './display.css';

export function DisplayEditor({photo,close,apply}:{
  photo:Photo; close():void; apply(display?:Photo):void;
}) {
  const saved=useStaticArtwork('cover',photo.assetId);
  const url=photo.dataUrl || saved.url;
  const state=useDisplayPhoto(url);
  const {input,mode,result,ready,model,downloading,error}=state;
  const automatic=mode==='ai';
  const needsModel=automatic && model===false;
  const status=saved.failed?'原图读取失败。':error || (automatic
    ? downloading?'正在下载并校验模型…':needsModel?'首次使用需下载 U²-Net-P（4.4 MiB），照片仅在本机处理。':
      ready?'已移除背景，请检查主体边缘。':'正在本机识别主体…'
    : !state.valid?'请填写实物宽和高，使用相同单位，或点「自动」恢复估算。':!input?'正在识别边缘…':input.corners?'已识别四角，拖动圆点或用方向键微调。':'未识别到完整四边，请拖动圆点或选择 AI 抠图。');
  const preview=result ? <img src={result.url} alt="展示图预览" draggable={false}/> : <span>展示图预览</span>;
  return createPortal(<Modal title="调整展示图" className="display-editor" onClose={close}>{dismiss=><>
    <div className="display-tools">
      <div className="segmented-pair">
        <button type="button" aria-pressed={!automatic} onClick={()=>state.choose('corners')}>四角矫正</button>
        <button type="button" aria-pressed={automatic} onClick={()=>state.choose('ai')}>AI 抠图</button>
      </div>
      {!automatic && <div className="display-size">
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
      </div>}
      {!automatic && <button type="button" className="text-button" onClick={()=>state.mark(input?.corners || fullFrame())}>重置四角</button>}
      {needsModel && <button type="button" className="text-button" disabled={downloading} onClick={()=>void state.download()}>下载模型</button>}
    </div>
    <div className="display-comparison">
      <CornerSource {...state} url={url}/>
      <div className="display-result" aria-busy={!ready && !needsModel && !error}>
        <div className="pane-stack" style={{visibility:state.live?'hidden':'visible'}}>
          {reduced() ? <div>{preview}</div> : <AnimatePresence>
            <SwitchPane key={result?.mode || 'pending'}>{preview}</SwitchPane>
          </AnimatePresence>}
        </div>
        <canvas hidden={!state.live} ref={state.liveCanvas} aria-label="拖动预览"/>
        {result && result.mode!==mode && <small>上次预览</small>}
      </div>
    </div>
    <div className="display-actions">
      <span role="status">{status}</span>
      <button type="button" className="text-button" disabled={!url} onClick={()=>void dismiss(()=>apply())}>使用原图</button>
      <button type="button" className="solid-button" disabled={!ready} onClick={()=>void dismiss(()=>apply({assetId:null,dataUrl:result!.url}))}>应用展示图</button>
    </div>
  </>}</Modal>,document.body);
}
