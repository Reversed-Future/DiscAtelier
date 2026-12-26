import { useEffect, useState } from 'react';
import { Select } from '../ui/Select';
import { Icon } from '../ui/Icon';
import SquishSwitch from '../ui/SquishSwitch';
import { LoadingIndicator } from '../ui/LoadingIndicator';
import type { Snapshot } from '../playback/gateway';
import { fixedTargets, useEnhancement, useMetrics, type Options } from './useEnhancement';
import './enhancement.css';

const switchStyle = { width:36, height:20, radius:0, trackColor:'#27272a', trackOnColor:'#f5f5f5', colorDuration:220 };
export function sourceLabel(rate:number|null) {
  return rate && rate>0 ? String(Number(rate.toFixed(3))) : '—';
}
const modes = [{ id:'auto',label:'自动' },{ id:'animation',label:'动画' },{ id:'live',label:'真人' },{ id:'concert',label:'演唱会' }];
const factors = [...[2,3,4].map(n => ({id:String(n),label:n+' 倍'})), ...fixedTargets.map(n=>({id:String(n),label:n+' FPS'}))];
const qualities = [{id:'1440',label:'2K · 1440p'},{id:'1080',label:'高清 · 1080p'},
  {id:'900',label:'均衡 · 900p'},{id:'720',label:'性能 · 720p'}];
type Field = 'enabled'|'adaptive'|'duplicates'|'cuts'|'hold'|'flash';
type Editor = ReturnType<typeof useEnhancement>;

export function EnhancementControls({ editor, compact = false }: { editor:Editor; compact?:boolean }) {
  const [advanced,setAdvanced] = useState(false);
  const { data, change } = editor;
  if (!data) return <LoadingIndicator active={!editor.error} label="正在检查插帧组件"/>;
  const prefs = data.preferences;
  const toggle = (key:Field,label:string) => <div className="setting-row">
    <span>{label}</span><SquishSwitch ariaLabel={label} checked={prefs[key]} disabled={key==='enabled' && !prefs.enabled && (!data.runtime || !data.installed)}
      {...switchStyle} onChange={on => change({[key]:on})}/>
  </div>;
  const choice = (key:keyof Pick<Options,'height'|'factor'|'mode'>, label:string, options:typeof modes) =>
    <div className="setting-row"><span>{label}</span><Select className="enhancement-select" label={label} value={String(prefs[key])} options={options} fitContent
      onChange={value=>change({[key]:key==='mode'?value:Number(value)})}/></div>;
  return <>
    {toggle('enabled','AI 插帧')}
    {choice('mode','内容模式',modes)}
    {choice('factor','目标帧率',factors)}
    {choice('height','画质偏好',qualities)}
    {!compact && toggle('adaptive','自动调整性能')}
      <button type="button" className="text-button enhancement-advanced" aria-expanded={advanced} onClick={()=>setAdvanced(v=>!v)}>
        {compact?'更多设置':'高级设置'}<Icon name="chevronRight"/>
      </button>
      <div className="enhancement-fold" data-open={advanced} inert={!advanced}><div>
        {compact && toggle('adaptive','自动调整性能')}
        {toggle('cuts','场景切换保护')}{toggle('duplicates','重复帧检测')}
        {toggle('hold','动画停帧保护')}{toggle('flash','演唱会闪光保护')}
      </div></div>
  </>;
}

export function EnhancementQuick({ video, open, onMode }: {video:Snapshot; open:boolean; onMode?:(mode:string)=>void}) {
  const editor = useEnhancement(video);
  const mode = editor.data?.preferences.mode;
  useEffect(()=>{if (mode) onMode?.(mode);},[mode,onMode]);
  const stats = useMetrics(open, video.sessionId);
  const data = editor.data;
  const preparing = video.phase === 'buffering' && video.paused;
  return <div className="enhancement-quick" inert={!open} data-open={open}>
    <div className="enhancement-choices" inert={editor.switching}><EnhancementControls editor={editor} compact/></div>
    <div className="enhancement-summary">
      <div className="enhancement-readout">
        <span role="status">{editor.error || (editor.switching ? '正在切换并恢复进度…' : data?.externalVlc ? '外置 VLC 不支持 AI 插帧' : preparing ? '正在预生成插帧' : data && !data.runtime ? '插帧组件不可用，请重新安装完整版本' :
        data && !data.installed ? '请在设置 → 影像增强中安装模型' : !data?.preferences.enabled ? '原帧播放' : stats.label)}</span>
        {data?.externalVlc && <button type="button" className="text-button engine-switch" disabled={editor.switching || !video.seekable || video.seeking}
          title="将默认播放器改为内置 VLC，并从当前进度继续" onClick={()=>void editor.switchEngine()}>
          <LoadingIndicator active={editor.switching}/>切换到内置 VLC</button>}
        <span className="enhancement-source" title="视频轨标称帧率">原帧率 {sourceLabel(stats.sourceFps)} FPS</span>
        <span className="enhancement-fps" title="最近一秒视频输出帧率">
          实时 {preparing ? '—' : video.paused ? '0.0' : video.phase === 'playing' && !video.seeking ? stats.fps?.toFixed(1) ?? '—' : '—'} FPS
        </span>
      </div>
      {data && <div className="enhancement-remember" title="开启后下次沿用。关闭后仅本次保留，下次使用全局设置。">
        <SquishSwitch {...switchStyle} label="记住此作品的设置" checked={data.remembered}
          onChange={remember=>editor.change({},remember)}/>
      </div>}
    </div>
  </div>;
}
