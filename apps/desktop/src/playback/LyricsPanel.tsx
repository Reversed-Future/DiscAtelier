import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, useIsPresent } from 'motion/react';
import { SwitchPane } from '../ui/SwitchPane';
import type { LyricPage } from './useLyrics';
import type { PlaybackController } from './usePlayback';
import { useWordHighlight } from './useWordHighlight';
import { useLyricClock } from './useLyricClock';
import { lyricSeekSeconds } from './lyricClock';
import { LyricOffset, useLyricOffset } from './LyricOffset';
import { useLyricAlignment } from './useLyricAlignment';
import { useLyricLayers } from './lyricPreferences';
import { copyAction, setContextActions } from '../ui/contextActions';
import '../styles/lyrics.css';

type LyricsProps = {
  player: PlaybackController; page: LyricPage; loading: boolean; retry: () => void;
};

export function LyricsPanel(props: LyricsProps) {
  return <div className="pane-stack lyrics-stack" aria-busy={props.loading}>
    <AnimatePresence initial={false}>
      <SwitchPane key={props.page.key} className="lyrics-panel">
        <LyricContent {...props}/>
      </SwitchPane>
    </AnimatePresence>
  </div>;
}

function LyricContent({ player, page, loading, retry }: LyricsProps) {
  const { parsed, caption, error, unlinked } = page;
  const resumeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [following, setFollowing] = useState(true);
  const present = useIsPresent();
  const frozen = loading || !present || !player.snapshot;
  const timing = useLyricOffset(page.offsetKey);
  const layers = useLyricLayers();
  const { cue, clock } = useLyricClock(parsed.lines, player.snapshot, frozen, timing.offsetMs);
  const index = cue?.index;
  const { list, target } = useLyricAlignment(parsed.lines, cue, following && !frozen);
  const highlight = following ? target : index;
  const words = index === undefined ? undefined : parsed.lines[index]?.words;
  useWordHighlight(list, clock, words, player.snapshot, timing.offsetMs, frozen);
  useEffect(() => () => clearTimeout(resumeTimer.current), []);
  function browse() {
    setFollowing(false);
    clearTimeout(resumeTimer.current);
    resumeTimer.current = setTimeout(() => setFollowing(true), 6000);
  }
  const canSeek = !loading && player.active && player.snapshot?.seekable && !player.busy;
  return <>
    <div className="lyrics-scroll" inert={loading} ref={list} aria-label="歌词" data-timed={parsed.lines.length > 0} data-following={following} onWheel={browse} onTouchMove={browse}>
      {error ? <p className="setting-hint" role="status">{error} <button className="text-button" onClick={retry}>重试</button></p>
        : unlinked ? <p className="setting-hint">这首歌尚未关联网易云资料</p>
        : parsed.lines.length ? <div className="lyric-rows">{parsed.lines.map((line, i) => {
          const { translation, romanization } = line;
          const seek = () => {
            if (!canSeek) return;
            const seconds = lyricSeekSeconds(line.seconds, timing.offsetMs);
            void player.control({ action: 'seek', seconds: Math.min(seconds, player.snapshot?.durationSeconds || seconds) });
          };
          return <button key={`${line.seconds}:${i}`} className="lyric-line" aria-current={index === i ? 'true' : undefined} aria-disabled={!canSeek}
            data-highlighted={highlight === i || undefined}
            onClick={seek} onContextMenu={event => setContextActions(event, [
              ...(canSeek ? [{label: '定位到这句', run: seek}] : []),
              ...(line.text ? [copyAction('复制原文', line.text)] : []),
              ...(romanization ? [copyAction('复制音译', romanization)] : []),
              ...(translation ? [copyAction('复制译文', translation)] : []),
              ...(line.text && translation ? [copyAction('复制双语歌词', line.text + '\n' + translation)] : []),
            ])}>
            {romanization && <small className="lyric-romanization" aria-hidden={!layers.romanized}><i>{romanization}</i></small>}
            <span>{line.words && (index === i || highlight === i)
              ? line.words.map((word, j) => <span className="lyric-word" key={j}>{word.text}</span>)
              : line.text || '♪'}</span>
            {translation && <small className="lyric-translation" aria-hidden={!layers.translated}><i>{translation}</i></small>}
          </button>;
        })}</div>
        : parsed.plain.length ? parsed.plain.map((line, i) => <p className="lyric-line" key={i} onContextMenu={event => setContextActions(event, [copyAction('复制歌词', line)])}>{line}</p>) : <p className="setting-hint">暂无歌词</p>}
    </div>
    <div className="lyrics-caption" inert={frozen}>
      <span>{caption}{parsed.lines.some(line => line.words) && ' · 逐字'}</span>
      {!loading && !following && <button className="text-button" onClick={() => { clearTimeout(resumeTimer.current); setFollowing(true); }}>回到当前</button>}
      {parsed.lines.some(line => line.translation) &&
        <button type="button" className="lyric-layer" aria-pressed={layers.translated} aria-label="译文" title={layers.translated ? '隐藏译文' : '显示译文'} onClick={layers.toggleTranslation}>译</button>}
      {parsed.lines.some(line => line.romanization) &&
        <button type="button" className="lyric-layer" aria-pressed={layers.romanized} aria-label="音译" title={layers.romanized ? '隐藏音译' : '显示音译'} onClick={layers.toggleRomanization}>音</button>}
      {parsed.lines.length > 0 && <LyricOffset {...timing}/>}
    </div>
  </>;
}
