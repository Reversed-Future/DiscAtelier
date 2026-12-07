import { useEffect, useRef, useState } from 'react';
import { Channel, invoke } from '../invoke';
import { open } from '@tauri-apps/plugin-dialog';
import { errorMessage } from '../library/gateway';
import { ModelDownloadProgress, type ModelProgress } from '../settings/ModelDownloadProgress';
import { LoadingIndicator } from '../ui/LoadingIndicator';
import { EnhancementControls } from './EnhancementControls';
import { useEnhancement, useMetrics } from './useEnhancement';

import { PerformanceReport, type Report } from './PerformanceReport';
import type { Result } from './PerformanceResults';
export type EnhancementSection = 'interpolation'|'rifeModels'|'rifePerformance';


export function EnhancementSettings({section}:{section:EnhancementSection}) {
  const editor=useEnhancement();
  const { data, error, refresh, setError }=editor;
  const [progress,setProgress]=useState<ModelProgress>();
  const [operation,setOperation]=useState('');
  const [result,setResult]=useState<Report>();
  const [stopping,setStopping]=useState(false);
  const [stopped,setStopped]=useState(false);
  const currentTest=useRef<number | null>(null);
  const cancelled=useRef<number | null>(null);
  useEffect(()=>()=> {
    const runId=currentTest.current;
    currentTest.current=null;
    if(runId!==null) void invoke('enhancement_stop_benchmark',{runId}).catch(()=>{});
  },[]);
  async function stopTest() {
    const runId=currentTest.current;
    if(runId===null || stopping) return;
    cancelled.current=runId;
    setStopping(true);
    try { await invoke('enhancement_stop_benchmark',{runId}); }
    catch(cause) {
      if(currentTest.current===runId) {
        cancelled.current=null;
        setStopping(false);
        setError(errorMessage(cause));
      }
    }
  }
  const metrics=useMetrics(section==='rifePerformance');
  const [confirm,setConfirm]=useState(false);
  async function run(action:'import'|'restore'|'uninstall'|'download'|'benchmark') {
    if (operation || currentTest.current!==null) return;
    setError('');setOperation(action);setConfirm(false);
    try {
      if (action==='restore') {
        await invoke('enhancement_import',{folder:null});
      } else if (action==='import') {
        const folder=await open({directory:true,multiple:false,title:'选择 RIFE v4.6 模型目录'});
        if(!folder) return;
        await invoke('enhancement_import',{folder});
      } else if(action==='download') {
        const channel=new Channel<ModelProgress>();
        channel.onmessage=setProgress;
        await invoke('enhancement_download',{progress:channel});
      } else if(action==='benchmark') {
        const runId=Date.now();
        currentTest.current=runId;
        setStopped(false);
        const rows=await invoke<Result[] | null>('enhancement_benchmark',{runId});
        if(currentTest.current!==runId) return;
        if(rows && cancelled.current!==runId) {
          setResult({rows,runId,seconds:Math.round((Date.now()-runId)/1000)});
        } else setStopped(true);
        return;
      } else await invoke('enhancement_uninstall');
      await refresh();
    } catch(cause) {setError(errorMessage(cause));}
    finally {
      currentTest.current=null;
      setStopping(false);
      setProgress(undefined);
      setOperation('');
    }
  }
  const testing=operation==='benchmark';
  return <section className="enhancement-settings">
    {(section !== 'rifePerformance' || data?.externalVlc) && <p className="setting-hint">
      {data?.externalVlc ? '外置 VLC 不支持 AI 插帧。可在播放时一键切换，或在「播放器与光驱 → 播放器路径」中清空 VLC 路径。' : 'AI 插帧仅支持内置 VLC。'}
    </p>}
    {section==='interpolation' && <>
      <p className="setting-intro">支持 1920×1080、2048×1080 和 2560×1440 的逐行 SDR 视频，片源最高 30 FPS。推理最高支持 2K（1440p），不会超过片源尺寸。</p>
      {data && (!data.runtime || !data.installed) && <p className="setting-hint">
        {!data.runtime?'缺少匹配的 NCNN Vulkan 组件，请重新安装完整版本。':'请在「模型管理」中安装 RIFE v4.6。'}</p>}
      <EnhancementControls editor={editor}/>
    </>}
    {section==='rifeModels' && <>
      <p className="setting-intro">RIFE v4.6 随应用安装，插帧默认关闭。卸载后仍可离线恢复内置模型。</p>
      <div className="setting-row"><span>NCNN Vulkan</span><span>{data ? data.runtime?'已安装':'未安装':'检查中'}</span></div>
      <div className="setting-row"><span>RIFE v4.6 · 10.1 MiB</span>
        <div className="enhancement-model-actions">
          <LoadingIndicator active={!data && !error || !!operation && !progress}/>
          {operation==='download' ? <button className="text-button" onClick={()=>void invoke('enhancement_cancel')}>取消下载</button> :
          data?.installed ? <>
            <span>{confirm?'确定卸载模型？':'已安装'}</span>
            {confirm && <button type="button" className="text-button" onClick={()=>setConfirm(false)}>取消</button>}
            <button className="text-button" disabled={!!operation} onClick={()=>confirm?void run('uninstall'):setConfirm(true)}>{confirm?'确认卸载':'卸载'}</button>
          </>:<>
            <button className="text-button" disabled={!!operation || !data} onClick={()=>void run('import')}>本地导入</button>
            {data?.canRestore
              ? <button className="text-button" disabled={!!operation} onClick={()=>void run('restore')}>恢复内置模型</button>
              : <button className="text-button" disabled={!!operation || !data} onClick={()=>void run('download')}>从 GitHub 下载</button>}
          </>}
        </div>
      </div>
      {progress && <ModelDownloadProgress progress={progress}/>}
      <p className="setting-hint">本地导入请选择包含 flownet.param 和 flownet.bin 的文件夹。更改后重新打开视频生效。</p>
    </>}
    <div hidden={section!=='rifePerformance'}>
      <p className="setting-intro">用 1080p 和 2K（2560×1440）的 24 FPS 画面测试 42 组配置。约需 1～2 分钟，测试期间请停止播放。</p>
      <div className="setting-row"><span>RIFE v4.6 · Vulkan</span>
        <div className="enhancement-model-actions">
          <span role="status">{testing ? stopping?'正在停止…':'测试中…' : stopped?'已停止':result?'用时 '+result.seconds+' 秒':''}</span>
          <span className="benchmark-spinner"><LoadingIndicator active={testing}/></span>
          <button type="button" className="text-button" disabled={testing?stopping:!!operation || !data?.installed || !data.runtime}
            onClick={()=>testing?void stopTest():void run('benchmark')}>{testing?'停止测试':result?'重新测试':'开始测试'}</button>
        </div>
      </div>
      {result && <PerformanceReport result={result} busy={testing} change={editor.change}/>}
      <div className="setting-row"><span>当前会话</span><span>{metrics.label}</span></div>
      {metrics.phase===2 && <p className="setting-hint">最近推理 {metrics.ms.toFixed(1)} ms · 已生成 {metrics.generated} 帧 · 超时 {metrics.missed} 帧 · 保护跳过 {metrics.protectedPairs} 对</p>}
    </div>
    {error && <p className="form-error" role="alert">{error}</p>}
  </section>;
}
