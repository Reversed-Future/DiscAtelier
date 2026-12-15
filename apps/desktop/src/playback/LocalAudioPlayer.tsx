import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { invoke } from '../invoke';
import { usePlaybackCopy } from './usePlaybackCopy';
import type { EditionContent } from '../metadata/gateway';
import { errorMessage, library } from '../library/gateway';
import { PlaybackDisc } from './PlaybackDisc';
import { albumTrackRefs, type AlbumTrackRef } from '../local/albumTrackRefs';
import { localQueue, lyricPosition, type LocalBinding } from '../local/localQueue';
import { Icon } from '../ui/Icon';
import { PlaybackControls } from './PlaybackControls';
import { usePlaybackLayer } from './usePlaybackLayer';
import type { PlaybackController } from './usePlayback';
import { useAudioDiscBrowser } from './useAudioDiscBrowser';
import { AudioContentTabs } from './AudioContentTabs';
import { QueueHistoryPages } from './QueueHistoryPages';
import { QueueTrackButton } from './QueueTrackButton';
import { useLinkedLyricSong } from './useLinkedLyricSong';
import { useSystemMediaSource } from './useSystemMediaSource';
import { usePlayerClose } from './usePlayerClose';
import { useSpacePause } from './useSpacePause';

export function LocalAudioPlayer({ player }: { player: PlaybackController }) {
  useSpacePause(player, player.open);
  const [bindings, setBindings] = useState<LocalBinding[]>([]);
  const [bindingsFor, setBindingsFor] = useState('');
  const [content, setContent] = useState<EditionContent | null>(null);
  const [contentReady, setContentReady] = useState(false);
  const [error, setError] = useState('');
  const spinning = player.active && !player.snapshot?.paused;
  const [dockOpen, setDockOpen] = useState(false);
  const dockRoot = useRef<HTMLDivElement>(null);
  const [repeat, setRepeat] = useState<'list' | 'one'>(() => localStorage.getItem('discatelier.local-repeat') === 'one' ? 'one' : 'list');
  useEffect(() => {
    if (!dockOpen || player.confirmation.title !== null) return;
    const pointer = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('.app-context-menu')) return;
      if (!dockRoot.current?.contains(event.target as Node)) setDockOpen(false);
    };
    document.addEventListener('pointerdown', pointer, true);
    return () => document.removeEventListener('pointerdown', pointer, true);
  }, [dockOpen, player.confirmation.title]);
  const { closing, close: closePlayer, stop } = usePlayerClose(player);
  const host = usePlaybackLayer();
  const advanced = useRef('');
  const source = player.snapshot?.source;
  const copyId = source?.mountPoint || '';
  const { copy, pending } = usePlaybackCopy('id', copyId);
  useEffect(() => { localStorage.setItem('discatelier.local-repeat', repeat); }, [repeat]);
  useEffect(() => {
    if (!copyId) return;
    let active = true;
    const load = () => {
      void invoke<LocalBinding[]>('local_files_get').then(values => {
        if (active) setBindings(values.filter(binding => binding.copyId === copyId));
      }).catch(cause => { if (active) { setBindings([]); setError(errorMessage(cause)); } })
        .finally(() => { if (active) setBindingsFor(copyId); });
    };
    load();
    window.addEventListener('local-files-changed', load);
    return () => { active = false; window.removeEventListener('local-files-changed', load); };
  }, [copyId]);

  useEffect(() => {
    setContentReady(false);
    if (pending) return;
    if (!copy?.editionId) { setContent(null); setContentReady(true); return; }
    let active = true;
    void library.content(copy.editionId).then(value => {
      if (active) { setContent(value); setContentReady(true); }
    }).catch(() => {
      if (active) { setContent(null); setContentReady(true); }
    });
    return () => { active = false; };
  }, [pending, copy?.editionId, copy?.editionRevision]);

  // The album's own track list defines order. Folder track numbers only help
  // associate a file; they never reorder the queue or append a second album.
  const albumTracks = useMemo<AlbumTrackRef[]>(() => {
    if (!content?.tracks.length) return [];
    return albumTrackRefs(content.tracks, copy?.edition.title || '', copy?.edition.media || 0);
  }, [content, copy?.edition.title, copy?.edition.media]);

  const tracksReady = !pending && contentReady && bindingsFor === copyId;
  const tracks = useMemo(() => tracksReady ? localQueue(bindings, albumTracks, copy?.edition.media) : [],
    [bindings, albumTracks, tracksReady, copy]);
  const current = tracks.findIndex(item => !!item.binding && `local:${item.binding.path}` === source?.playlist);
  const currentTitle = current >= 0 ? tracks[current].title : undefined;
  const browser = useAudioDiscBrowser(copyId, tracks.map(track => track.disc), tracks[current]?.disc);
  const currentTrack = tracks[current];
  const discOrdinal = lyricPosition(tracks, current);
  const lyric = useLinkedLyricSong(copy?.editionId, discOrdinal, currentTrack?.discKey);

  function playable(from: number, direction: 1 | -1, wrap = false) {
    let index = from + direction;
    while (index >= 0 && index < tracks.length) {
      if (tracks[index].binding) return index;
      index += direction;
    }
    if (!wrap) return -1;
    const start = direction > 0 ? 0 : tracks.length - 1;
    const end = direction > 0 ? tracks.length : -1;
    for (let at = start; at !== end; at += direction) if (tracks[at].binding) return at;
    return -1;
  }
  function play(index: number, transportSession?: string) {
    const item = tracks[index];
    if (item?.binding) void player.startLocal(copyId, item.binding.path, transportSession);
  }
  function step(direction: 1 | -1) {
    const index = playable(current, direction);
    if (index >= 0) play(index, player.snapshot?.sessionId);
  }
  const canPrevious = playable(current, -1) >= 0;
  const canNext = playable(current, 1) >= 0;

  useEffect(() => {
    const snapshot = player.snapshot;
    if (!snapshot || snapshot.phase !== 'ended' || advanced.current === snapshot.sessionId) return;
    advanced.current = snapshot.sessionId;
    const next = repeat === 'one' ? (tracks[current]?.binding ? current : -1) : playable(current, 1, true);
    if (next >= 0) play(next, snapshot.sessionId);
  }, [player.snapshot?.phase, player.snapshot?.sessionId, current, tracks, copyId, player, repeat]);

  useSystemMediaSource(player, { repeat, setRepeat, title: currentTitle || player.snapshot?.title || '', artist: copy?.edition.creator || '', album: copy?.edition.title || '', coverAssetId: copy?.coverAssetId || undefined, previous: canPrevious ? () => step(-1) : undefined, next: canNext ? () => step(1) : undefined });

  if (!player.snapshot || source?.mediaToken !== 'local-audio') return null;

  const dock = !player.open && createPortal(<div className="music-dock local-music-dock" ref={dockRoot}>
    {dockOpen && <div className="music-dock-scrim" aria-hidden="true" onPointerDown={() => setDockOpen(false)}/>}
    <section className="music-dock-panel" id="local-queue" role="region" aria-label="本地播放列表" data-open={dockOpen} inert={!dockOpen}>
      <header className="music-dock-heading"><h3>播放列表</h3><div className="local-dock-heading-actions">
        <button className="icon-button" aria-label="打开播放界面" title="打开播放界面" onClick={() => { setDockOpen(false); player.show(); }}><Icon name="disc"/></button>
        <button className="icon-button" aria-label="收起播放列表" onClick={() => setDockOpen(false)}><Icon name="close"/></button>
      </div></header>
      <QueueHistoryPages player={player} open={dockOpen} close={() => setDockOpen(false)} defaultHistory={false}>
      <div className="local-dock-album"><strong>{copy?.edition.title || '本地音乐'}</strong><span>{copy?.edition.creator}</span></div>
      <div className="music-queue-scroll">
        {tracks.map((item, index) => <QueueTrackButton key={item.order} dock number={item.number || index + 1}
          current={index === current} title={item.title} onPlay={item.binding ? () => play(index) : undefined}/>)}
        {!tracks.length && tracksReady && <p className="setting-hint">这个收藏还没有本地曲目</p>}
      </div>
      </QueueHistoryPages>
      <footer className="music-dock-footer">
        <PlaybackControls player={player} showTitle={false} showVolume showEqualizer volumeLayout="vertical"
          onPrevious={() => step(-1)} onNext={() => step(1)}
          canPrevious={canPrevious} canNext={canNext}
          repeat={repeat} onRepeat={() => setRepeat(value => value === 'list' ? 'one' : 'list')}/>
        {(error || player.error) && <p className="form-error" role="alert">{error || player.error}</p>}
      </footer>
    </section>
    <button className="music-dock-trigger" aria-label={`播放列表 · ${currentTitle || '本地音乐'}`} aria-expanded={dockOpen} aria-controls="local-queue" onClick={() => setDockOpen(!dockOpen)}>
      <Icon name="list"/><span className="music-dock-indicator" data-playing={player.active && !player.snapshot?.paused}/>
    </button>
  </div>, host);

  if (!player.open) return dock;

  return <section className="player-view audio-player" aria-label="本地音乐播放器" aria-busy={closing} data-closing={closing} data-enter="soft">
    <header className="player-header"><button className="text-button" onClick={closePlayer} disabled={closing || player.busy}><Icon name="back"/>返回</button></header>
    <div className="audio-body">
      <PlaybackDisc copy={copy} pending={!tracksReady} discKey={currentTrack?.discKey ?? currentTrack?.disc} spinning={spinning}/>
      <div className="audio-cd-content">
        <div className="local-audio-meta">
          <h2>{copy?.edition.title || '本地音乐'}</h2>
          <p>{copy?.edition.creator}</p>
        </div>
        <AudioContentTabs player={player} {...lyric} discPicker={browser.picker} discKey={browser.key}><div className="audio-track-list" aria-label="本地曲目">{tracks.map((item, index) => browser.includes(item.disc) &&
          <QueueTrackButton key={item.order} number={item.number || index + 1} title={item.title}
            current={index === current} onPlay={item.binding ? () => play(index) : undefined}/>)}
        </div>
        <div className="cd-metadata-status">{!tracks.length && tracksReady && '这个收藏还没有本地曲目'}</div></AudioContentTabs>
      </div>
    </div>
    <footer className="player-footer">
      <PlaybackControls player={player} onStop={stop} title={currentTitle} showVolume showEqualizer volumeLayout="vertical"
        onPrevious={() => step(-1)} onNext={() => step(1)}
        canPrevious={canPrevious} canNext={canNext}
        repeat={repeat} onRepeat={() => setRepeat(value => value === 'list' ? 'one' : 'list')}/>
      {(error || player.error) && <p className="form-error" role="alert">{error || player.error}</p>}
    </footer>
  </section>;
}
