import { useEffect, useRef, useState } from 'react';
import { errorMessage } from '../library/gateway';
import { optical, type OpticalDrive } from '../optical/gateway';
import { Icon } from '../ui/Icon';
import { LoadingIndicator } from '../ui/LoadingIndicator';
import { playback, time, type PlaybackRecord } from './gateway';
import { discResume, historyResumeSeconds } from './discResume';
import { historyTitle } from './historyTitle';
import type { HistoryEntry } from './gateway';
import { playbackSource } from './playbackSource';
import type { PlaybackController } from './usePlayback';

export function PlaybackHistory({ drives, player, onResume, visible = true }: {
  drives?: OpticalDrive[]; player: PlaybackController; onResume(): void; visible?: boolean;
}) {
  const [rows, setRows] = useState<HistoryEntry[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [showLoading, setShowLoading] = useState(false);
  const [error, setError] = useState('');
  const [checking, setChecking] = useState('');
  const generation = useRef(0);
  const current = player.snapshot;
  const loading = visible && !loaded && !error;
  useEffect(() => {
    if (!loading) { setShowLoading(false); return; }
    const timer = window.setTimeout(() => setShowLoading(true), 180);
    return () => window.clearTimeout(timer);
  }, [loading]);
  useEffect(() => {
    if (!visible) return;
    let live = true;
    playback.history(current).then(value => { if (live) { setRows(value); setLoaded(true); } })
      .catch(cause => { if (live) { setError(errorMessage(cause)); setLoaded(true); } });
    return () => { live = false; };
  }, [current?.sessionId, current?.phase, visible]);
  useEffect(() => {
    setChecking(''); setError('');
    return () => { generation.current++; };
  }, [visible]);
  async function play(row: PlaybackRecord, seconds: number) {
    const version = generation.current;
    const source = playbackSource(row.source);
    const bookmark = { sessionId: row.sessionId, seconds };
    setError('');
    try {
      let played: boolean;
      if (source.kind === 'online') {
        played = await player.startNetease(row.source.mountPoint, Number(row.source.playlist.slice('netease-song:'.length)), undefined, bookmark);
      } else if (source.kind === 'local') {
        played = await player.startLocal(row.source.mountPoint, row.source.playlist.slice('local:'.length), undefined, bookmark);
      } else if (player.active && current?.sessionId === row.sessionId) {
        played = await player.start(row.source.mountPoint, row.source.mediaToken, row.source.playlist);
      } else {
        setChecking(row.sessionId);
        const resume = discResume(row, drives ?? await optical.list());
        if (generation.current !== version) return;
        if (!resume) throw Error(`请放入「${row.source.label || row.title}」对应的光盘后重试。`);
        played = await player.start(resume.mountPoint, row.source.mediaToken, row.source.playlist, seconds, row.dvdTitle, row.durationSeconds, undefined, row.sessionId);
      }
      if (played && generation.current === version) onResume();
    } catch (cause) { if (generation.current === version) setError(errorMessage(cause)); }
    finally { if (generation.current === version) setChecking(''); }
  }
  const records = rows.map(row => row.sessionId === current?.sessionId ? { ...row, ...current } : row);
  return <div className="playback-history" aria-busy={loading}>
    <LoadingIndicator active={loading && showLoading} label="正在读取播放历史"/>
    <div className="playback-history-content" data-ready={loaded}>
      {loaded && !records.length && !error && <p className="optical-empty">暂无播放记录</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {records.map(row => {
        const source = playbackSource(row.source);
        const active = player.active && row.sessionId === current?.sessionId;
        const seconds = historyResumeSeconds(row);
        return <article className="playback-history-row" key={row.sessionId}>
          <strong>{historyTitle(row)}</strong>
          <div className="playback-history-meta"><span className="history-source"><Icon name={source.icon}/>{source.label}</span>
            <time dateTime={row.startedAt}>{new Date(row.startedAt).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}</time>
            {source.kind === 'disc' && row.dvdTitle != null && <span>标题 {row.dvdTitle}</span>}
          </div>
          <div className="playback-history-bottom">
            <span>{time(row.positionSeconds)} / {time(row.durationSeconds)} · {source.audio ? '已听' : '已看'} {time(row.watchedSeconds)}
              {row.completed ? source.audio ? ' · 听完' : ' · 看完' : row.phase === 'interrupted' ? ' · 中断' : row.phase === 'failed' ? ' · 失败' : ''}</span>
            <div className="history-actions">
              {!active && seconds > 0 && <button type="button" className="text-button" disabled={player.busy || !!checking}
                onClick={() => void play(row, 0)}>从头播放</button>}
              <button type="button" className="text-button" disabled={player.busy || !!checking} onClick={() => void play(row, seconds)}>
                {checking === row.sessionId ? '读取光驱…' : active ? '返回播放' : seconds > 0 ? '继续播放' : '重新播放'}
              </button>
            </div>
          </div>
        </article>;
      })}
    </div>
  </div>;
}
