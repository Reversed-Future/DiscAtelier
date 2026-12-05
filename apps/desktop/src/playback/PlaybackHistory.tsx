import { useEffect, useState } from 'react';
import { errorMessage } from '../library/gateway';
import type { OpticalDrive } from '../optical/gateway';
import { playback, time, type PlaybackRecord } from './gateway';
import { discResume } from './discResume';
import type { PlaybackController } from './usePlayback';

export function PlaybackHistory({ drives, player, onResume }: { drives: OpticalDrive[]; player: PlaybackController; onResume(): void }) {
  const [rows, setRows] = useState<PlaybackRecord[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    playback.history().then(value => { if (active) { setRows(value); setLoaded(true); } })
      .catch(cause => { if (active) setError(errorMessage(cause)); });
    return () => { active = false; };
  }, [player.snapshot?.phase]);
  return <div className="playback-history">
    {!loaded && !error && <p role="status" className="setting-hint">正在读取播放历史…</p>}
    {loaded && !rows.length && <p className="optical-empty">暂无记录</p>}
    {rows.map(row => {
      const cd = row.source.playlist.startsWith('cd-track:');
      const online = row.source.playlist.startsWith('netease-song:');
      const menuLabel = row.source.playlist === 'bd-menu' ? '蓝光' : row.source.playlist === 'dvd-menu' ? 'DVD' : '';
      const label = menuLabel && row.dvdTitle !== null ? `${menuLabel} · 标题 ${row.dvdTitle}` : menuLabel;
      const resume = discResume(row, drives);
      return <article className="playback-history-row" key={row.sessionId}>
        <strong>{row.title}</strong>
        <div className="playback-history-meta"><time dateTime={row.startedAt}>{new Date(row.startedAt).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}</time><span>{online ? '网易云' : label || row.source.playlist}</span></div>
        <div className="playback-history-bottom">
          <span>{time(row.positionSeconds)} / {time(row.durationSeconds)} · {cd || online ? '已听' : '已看'} {time(row.watchedSeconds)}
            {row.completed ? cd || online ? ' · 听完' : ' · 看完' : row.phase === 'interrupted' ? ' · 中断' : row.phase === 'failed' ? ' · 失败' : ''}</span>
          {online && !player.active && <button className="text-button" disabled={player.busy} onClick={async () => {
            const id = Number(row.source.playlist.slice('netease-song:'.length));
            if (Number.isSafeInteger(id) && id > 0 && await player.startNetease(row.source.mountPoint, id)) { player.musicQueue.setOpen(true); onResume(); }
          }}>重新播放</button>}
          {resume && !player.active && <button className="text-button" disabled={player.busy} onClick={async () => {
            if (await player.start(resume.mountPoint, row.source.mediaToken, row.source.playlist, resume.seconds, row.dvdTitle, true, row.durationSeconds)) onResume();
          }}>继续播放</button>}
        </div>
      </article>;
    })}
    {error && <p className="form-error" role="alert">{error}</p>}
  </div>;
}
