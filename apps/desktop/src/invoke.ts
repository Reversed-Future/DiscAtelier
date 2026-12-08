import { invoke as dispatch, type InvokeArgs, type InvokeOptions } from '@tauri-apps/api/core';
import { logEvent } from './logging.ts';
import type { Snapshot } from './playback/gateway';
import type { OpticalDrive } from './optical/gateway';
export { Channel, convertFileSrc, isTauri } from '@tauri-apps/api/core';

const reported = new WeakSet<object>();
export const wasReported = (value: unknown) => !!value && typeof value === 'object' && reported.has(value);
const failures = new Map<string,number>();
const operations = /_(?:start|start_local|save|check|create|update|update_edition|backup|delete|restore|search|download|import|install|export|probe|bind|unbind|eject|play|send|switch_vlc|benchmark|relocate|purge_deleted)$/;
let sequence = 0;
let lastPhase = '';
let lastRife = -1;
let lastDriveErrors = '';

function observe(command:string, value:unknown) {
  if (command === 'playback_snapshot') {
    const snapshot = value as Snapshot | null;
    if (!snapshot) { lastPhase = ''; return; }
    const key = [snapshot.sessionId,snapshot.phase,snapshot.error].join('|');
    if (key === lastPhase) return;
    lastPhase = key;
    const source = snapshot.source.mediaToken;
    const kind = source === 'local-video' || source === 'local-audio' ? source :
      snapshot.source.playlist.startsWith('netease-song:') ? 'netease' : 'disc';
    logEvent(snapshot.error || snapshot.phase==='failed'?'error':'info','playback',
      kind+' · '+snapshot.phase+' · '+Math.floor(snapshot.positionSeconds)+'s',snapshot.error || '');
  } else if (command === 'optical_list') {
    const errors = (value as OpticalDrive[]).map(drive => drive.error).filter(Boolean).join(' · ');
    if (errors === lastDriveErrors) return;
    lastDriveErrors = errors;
    logEvent(errors ? 'warn' : 'info', command, errors || '光驱读取已恢复');
  } else if (command === 'enhancement_metrics') {
    const phase = (value as {values:number[]}).values[0] & 255;
    if (phase === lastRife) return;
    lastRife = phase;
    logEvent(phase===4?'error':'info','enhancement',['未运行','加载模型','正在插帧','原帧直通','推理组件不可用'][phase] || '未知状态');
  }
}

// Observe the operation boundary only. Never serialize arguments, results or provider payloads.
export async function invoke<T>(command:string, args?:InvokeArgs, options?:InvokeOptions):Promise<T> {
  if (command === 'log_write' || command === 'logs_info') return dispatch<T>(command,args,options);
  const start = performance.now();
  const action = command === 'playback_control' ? (args as {control?:{action?:string}})?.control?.action : undefined;
  const label = action && /^[a-z]+$/.test(action) ? command+'.'+action : command;
  const trace = operations.test(command) || !!action && action !== 'volume';
  const id = trace ? ' #'+(++sequence) : '';
  if (trace) logEvent('info',label,'开始'+id);
  try {
    const result = await dispatch<T>(command,args,options);
    const elapsed = Math.round(performance.now()-start);
    if (trace || elapsed >= 5000 || command === 'subtitle_translate' || command === 'subtitle_text_translation') logEvent('info',label,'完成'+id+' · '+elapsed+' ms');
    if (failures.delete(label)) logEvent('info',label,'已恢复');
    try { observe(command,result); } catch { /* telemetry cannot affect a successful command */ }
    return result;
  } catch (cause) {
    if (cause && typeof cause==='object') reported.add(cause);
    const {code,message} = (cause ?? {}) as {code?:unknown;message?:unknown};
    const now = performance.now();
    if (trace || now - (failures.get(label) ?? -Infinity) > 10000) {
      failures.set(label,now);
      const reason = typeof message==='string'?message:typeof cause==='string'?cause:'命令未完成';
      logEvent('error',label,'失败'+id+' · '+Math.round(now-start)+' ms · '+(typeof code==='string'?code:'IPC')+' · '+reason);
    }
    throw cause;
  }
}
