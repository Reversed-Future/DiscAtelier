import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence } from 'motion/react';
import { SwitchPane } from '../ui/SwitchPane';
import { Icon } from '../ui/Icon';
import { LoadingIndicator } from '../ui/LoadingIndicator';
import { settings, type LogInfo } from './gateway';
import '../ui/segmentedPair.css';
import './logs.css';

export function logEntries(text:string) {
  return text.split(/\r?\n(?=\d{4}-\d{2}-\d{2}T)/).flatMap(entry=>{
    const match = /^\d{4}-(\d\d-\d\d)T(\d\d:\d\d:\d\d)\S* \[(\w+)\] \[([^\]]+)\] ([\s\S]*)/.exec(entry);
    if (!match) return entry.trim() ? [{time:'',level:'INFO',scope:'',message:entry}] : [];
    const [,day,time,level,scope,message] = match;
    return [{time:day+' '+time,level,scope,message}];
  }).reverse();
}

export function LogViewer({logs,onRead}:{logs:LogInfo|null;onRead(value:LogInfo):void}) {
  const [query,setQuery] = useState('');
  const [issues,setIssues] = useState(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState(false);
  const ticket = useRef(0);
  const search = useRef<HTMLInputElement>(null);
  const refresh = useCallback(async()=>{
    const id = ++ticket.current;
    setBusy(true);
    try {
      const result = await settings.logsInfo();
      if (ticket.current===id) { onRead(result); setError(false); }
    } catch { if (ticket.current===id) setError(true); }
    finally { if (ticket.current===id) setBusy(false); }
  },[onRead]);
  useEffect(()=>{void refresh();return ()=>{ticket.current++;};},[refresh]);
  const key = query.trim().toLowerCase();
  const rows = logEntries(logs?.recent || '').filter(row=>(!issues || ['ERROR','WARN'].includes(row.level))
    && [row.scope,row.message,row.time,row.level].some(value=>value.toLowerCase().includes(key)));
  return <div className="log-viewer">
    <div className="log-tools">
      <div className="segmented-pair" aria-label="日志级别" role="group">
        <button type="button" aria-pressed={!issues} onClick={()=>setIssues(false)}>全部</button>
        <button type="button" aria-pressed={issues} onClick={()=>setIssues(true)}>异常</button>
      </div>
      <div className="settings-search">
        <Icon name="search"/>
        <input ref={search} placeholder="搜索日志" aria-label="搜索日志" value={query}
          onChange={event=>setQuery(event.target.value)}
          onKeyDown={event=>{if(event.key==='Escape' && query){event.stopPropagation();setQuery('');}}}/>
        {query && <button type="button" aria-label="清除搜索" onClick={()=>{setQuery('');search.current?.focus();}}><Icon name="close"/></button>}
      </div>
      <button type="button" className="text-button" disabled={busy} onClick={()=>void refresh()}><LoadingIndicator active={busy}/>刷新</button>
    </div>
    {error && <p role="alert">日志读取失败，请重试。</p>}
    <div className="log-results">
      <AnimatePresence initial={false}>
        <SwitchPane key={String(issues)+key} className="log-list" role="region" aria-label="最近日志" tabIndex={0}>
          {rows.map((row,index)=><div className="log-entry" key={row.time+row.scope+index} data-level={row.level}>
            <time>{row.time}</time><span>{row.level==='ERROR'?'错误':row.level==='WARN'?'警告':'信息'}</span>
            <div><strong>{row.scope}</strong><div>{row.message}</div></div>
          </div>)}
          {!rows.length && <p className="setting-hint">{busy?'正在读取日志…':query || issues?'没有匹配的日志':'暂无日志'}</p>}
        </SwitchPane>
      </AnimatePresence>
    </div>
  </div>;
}
