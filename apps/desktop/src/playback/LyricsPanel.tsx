import { LoadingIndicator } from '../ui/LoadingIndicator';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence } from 'motion/react';
import { SwitchPane } from '../ui/SwitchPane';
import { useLyrics, type LyricPage } from './useLyrics';
import type { PlaybackController } from './usePlayback';
import { activeLyric } from './lyrics';
import { useLyricAlignment } from './useLyricAlignment';
import { copyAction, setContextActions } from '../ui/contextActions';
import '../styles/lyrics.css';

export function LyricsPanel({ songId, player, resolving = false }: { songId: number | null; player: PlaybackController; resolving?: boolean }) {
  const { page, loading, retry } = useLyrics(player.snapshot?.source, songId, resolving);
  return <div className="pane-stack lyrics-stack" aria-busy={loading}>
    <AnimatePresence initial={false}>
      <SwitchPane key={page?.key ?? 'loading'} className="lyrics-panel">
        {page ? <LyricContent player={player} page={page} loading={loading} retry={retry}/>
          : <span className="loading-anchor"><LoadingIndicator active label="正在读取歌词"/></span>}
      </SwitchPane>
    </AnimatePresence>
  </div>;
}

function LyricContent({ player, page, loading, retry }: {
  player: PlaybackController; page: LyricPage; loading: boolean; retry: () => void;
}) {
  const { parsed, caption, error, unlinked } = page;
  const resumeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [following, setFollowing] = useState(true);
  const position = player.snapshot?.positionSeconds || 0;
  const lastPosition = useRef(position);
  useLayoutEffect(() => { if (!loading) lastPosition.current = position; }, [position, loading]);
  const index = activeLyric(parsed.lines, loading ? lastPosition.current : position);
  const list = useLyricAlignment(parsed.lines, index, following);
  useEffect(() => () => clearTimeout(resumeTimer.current), []);
  function browse() {
    setFollowing(false);
    clearTimeout(resumeTimer.current);
    resumeTimer.current = setTimeout(() => setFollowing(true), 6000);
  }
  const canSeek = !loading && player.active && player.snapshot?.seekable && !player.busy;
  return <>
    <div className="lyrics-scroll" inert={loading} ref={list} aria-label="歌词" data-timed={parsed.lines.length > 0} onWheel={browse} onTouchMove={browse}>
      {error ? <p className="setting-hint" role="status">{error} <button className="text-button" onClick={retry}>重试</button></p>
        : unlinked ? <p className="setting-hint">这首歌尚未关联网易云资料</p>
        : parsed.lines.length ? parsed.lines.map((line, i) => {
          const translation = line.translation !== line.text ? line.translation : '';
          const seek = () => { if (canSeek) void player.control({ action: 'seek', seconds: line.seconds }); };
          return <button key={`${line.seconds}:${i}`} className="lyric-line" aria-current={index === i ? 'true' : undefined} aria-disabled={!canSeek}
            onClick={seek} onContextMenu={event => setContextActions(event, [
              ...(canSeek ? [{label: '定位到这句', run: seek}] : []),
              ...(line.text ? [copyAction('复制原文', line.text)] : []),
              ...(translation ? [copyAction('复制译文', translation)] : []),
              ...(line.text && translation ? [copyAction('复制双语歌词', line.text + '\n' + translation)] : []),
            ])}><span>{line.text || '♪'}</span>{translation && <small>{translation}</small>}</button>;
        })
        : parsed.plain.length ? parsed.plain.map((line, i) => <p className="lyric-line" key={i} onContextMenu={event => setContextActions(event, [copyAction('复制歌词', line)])}>{line}</p>) : <p className="setting-hint">暂无歌词</p>}
    </div>
    <div className="lyrics-caption"><span className="loading-anchor">{caption}<LoadingIndicator active={loading} label="正在读取歌词"/></span>{!loading && !following && <button className="text-button" onClick={() => { clearTimeout(resumeTimer.current); setFollowing(true); }}>回到当前</button>}</div>
  </>;
}
