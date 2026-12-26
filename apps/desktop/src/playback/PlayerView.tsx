import { EnhancementQuick } from '../enhancement/EnhancementControls';
import { previewEnhancement } from '../enhancement/preview';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { PlaybackControls } from './PlaybackControls';
import type { PlaybackController } from './usePlayback';
import { playback } from './gateway';
import { useVideoSurface } from './useVideoSurface';
import { usePlayerChrome } from './usePlayerChrome';
import { useNativeVideoKeys } from './useNativeVideoKeys';
import { editingText } from './useSpacePause';
import { useVideoSeek } from './useVideoSeek';
import { PlayerEpisodes } from './PlayerEpisodes';
import { usePlayerEpisodes } from './usePlayerEpisodes';
import type { MenuDirection } from './gateway';
import { errorMessage } from '../library/gateway';
import { Icon } from '../ui/Icon';
import { LoadingVisual } from '../ui/LoadingIndicator';
import { useFadePresence } from '../ui/useFadePresence';
import { playerExitDuration } from './usePlayerClose';
import { DiscSubtitlePanel } from './DiscSubtitlePanel';
import { VideoCaptionOverlay } from './VideoCaptionOverlay';
import { useVideoSubtitles } from './useVideoSubtitles';
import { AnimatePresence } from 'motion/react';
import { SwitchPane } from '../ui/SwitchPane';
import { useVideoAutoplay } from './useVideoAutoplay';
import { ConcertPanel, type Timeline } from './concert/ConcertPanel';
import { useConcertLyrics } from './concert/useConcertLyrics';
import { concertKey } from './concert/timeline';

export function PlayerView({ player }: { player: PlaybackController }) {
  const [fullscreen, setFullscreen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [error, setError] = useState('');
  const [enhancing,setEnhancing] = useState(false);
  const [episodesOpen, setEpisodesOpen] = useState(false);
  const [concertOpen,setConcertOpen] = useState(false);
  const [timeline,setTimeline] = useState<Timeline>();
  const [mode,setMode] = useState<{session:string; value:string}>();
  const session = player.snapshot?.sessionId ?? '';
  const onMode = useCallback((value:string)=>setMode({session,value}),[session]);
  const [subtitlePanel,setSubtitlePanel]=useState(false);
  const [, refreshCaptions] = useState(0);
  const localVideo = player.snapshot?.source.mediaToken === 'local-video';
  const captionsOn = localVideo && player.active && !closing && !!player.subtitleMemory?.localAI;
  const episodes = usePlayerEpisodes(player.snapshot?.source);
  const confirming = player.confirmation.title !== null;
  const auto = useVideoAutoplay(player, episodes, closing || confirming);
  const controls = auto.held ? { ...player, active: true, busy: false, snapshot: auto.held } : player;
  const heading = controls.snapshot?.title || '内置播放器';
  const canEpisodes = episodes.items.length > 1;
  const episodesExpanded = episodesOpen && canEpisodes;
  const canEnhance = previewEnhancement && localVideo && controls.active && !closing;
  const enhancementOpen = canEnhance && enhancing;
  const video = controls.active && !closing ? controls.snapshot : null;
  const timelineKey = video ? concertKey(video) : '';
  const concertRows = timeline?.key === timelineKey ? timeline.rows : undefined;
  const smart = useConcertLyrics(video, timelineKey, player.subtitleMemory?.smart ? concertRows : undefined);
  const subtitles = useVideoSubtitles(player.snapshot, captionsOn, smart);
  const expanded = episodesExpanded || subtitlePanel || enhancementOpen || (concertOpen && !!video);
  const quick = useRef<HTMLDivElement>(null);
  function toggleEnhancement() {
    setConcertOpen(false);
    setEpisodesOpen(false);
    setSubtitlePanel(false);
    setEnhancing(value => !value);
  }
  const back = useRef<HTMLButtonElement>(null);
  const live = useRef({ player, fullscreen, closing, episodesOpen: expanded });
  live.current = { player, fullscreen, closing, episodesOpen: expanded };
  // Keep the fullscreen footer in place until the notice finishes fading out.
  const chrome = usePlayerChrome(fullscreen, expanded || auto.notice.mounted, !!player.snapshot?.paused);
  const seek = useVideoSeek(player, closing || confirming);
  const seekStep = useRef(seek.step);
  seekStep.current = seek.step;
  const menu = player.snapshot?.source.playlist === 'dvd-menu' || player.snapshot?.source.playlist === 'bd-menu';
  // The native picture is above WebView2. Only hide it while the media clock
  // is parked for pre-generation. Ordinary network buffering keeps its frame.
  const preloading = !auto.switching && canEnhance && player.snapshot?.phase === 'buffering' && player.snapshot.paused;
  const preload = useFadePresence<HTMLSpanElement>(preloading);
  const covered = canEnhance && (preloading || preload.mounted);
  const { surface, header, footer, error: surfaceError } = useVideoSurface(controls.active && !closing && !confirming && !covered, fullscreen, chrome.visible, menu, expanded, player.snapshot?.sessionId);
  useLayoutEffect(() => {
    const host = footer.current;
    const panel = host?.querySelector<HTMLElement>('.disc-subtitle-panel');
    if (!host || !panel) return;
    const measure = () => host.style.setProperty('--subtitle-height', panel.offsetHeight + 'px');
    let frame=0;
    const observer = new ResizeObserver(()=>{
      if (!frame) frame=requestAnimationFrame(()=>{frame=0; measure();});
    });
    observer.observe(panel);
    measure();
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [player.active, closing, player.snapshot?.sessionId, footer]);
  useLayoutEffect(() => {
    const area = quick.current;
    if (!area || !canEnhance) return;
    const measure = () => footer.current?.style.setProperty('--enhancement-height', area.scrollHeight + 'px');
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    measure();
    return () => observer.disconnect();
  }, [canEnhance, footer]);
  useEffect(() => { if (!canEnhance) setEnhancing(false); }, [canEnhance]);
  useEffect(() => { if (!canEpisodes) setEpisodesOpen(false); }, [canEpisodes]);
  useEffect(() => { if (!controls.active) setEpisodesOpen(false); }, [controls.active]);
  const closeEpisodes = useCallback(() => {
    const focus = document.querySelector('.concert-toggle[aria-expanded="true"]') ? '.concert-toggle'
      : document.querySelector('.caption-toggle[aria-expanded="true"]') ? '.caption-toggle'
      : document.querySelector('.enhancement-toggle[aria-pressed="true"]') ? '.enhancement-toggle' : '.playback-episodes-toggle';
    setEnhancing(false);
    setConcertOpen(false);
    setEpisodesOpen(false);
    setSubtitlePanel(false);
    requestAnimationFrame(() => {
      if (!live.current.episodesOpen) document.querySelector<HTMLElement>(focus)?.focus({preventScroll:true});
    });
  }, []);
  function goBack() {
    if (live.current.episodesOpen) { closeEpisodes(); return; }
    if (live.current.fullscreen) { void toggleFullscreen(); return; }
    void close();
  }
  const playEpisode = useCallback((index: number, transportSession?: string) => {
    const item = episodes.items[index];
    if (!item?.path || index === episodes.currentIndex) return;
    void live.current.player.startLocal(item.copyId, item.path, transportSession);
  }, [episodes.items, episodes.currentIndex]);
  function navigate(key: string) {
    const directions: Record<string, MenuDirection> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'activate' };
    const current = live.current.player;
    const playlist = current.snapshot?.source.playlist;
    if ((playlist !== 'dvd-menu' && playlist !== 'bd-menu') || !directions[key]) return false;
    void current.control({ action: 'menu', direction: directions[key] });
    return true;
  }
  useNativeVideoKeys(menu && player.active && !closing && !confirming, key => {
    // The native sampler also sees WebView keystrokes, including text input.
    if (document.hasFocus()) return;
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      chrome.wake();
      if (!seek.step(key)) navigate(key);
      return;
    }
    if (key === ' ') {
      const paused = !!live.current.player.snapshot?.paused;
      // Resuming from a hidden paused state should not pop the controls open.
      if (!paused) chrome.wake();
      void live.current.player.control({ action: 'pause', paused: !paused });
      return;
    }
    chrome.wake();
    if (key === 'Escape') {
      goBack();
    } else if (key === 'f') void toggleFullscreen();
    else navigate(key);
  });
  const changingFullscreen = useRef(false);
  async function toggleFullscreen() {
    if (changingFullscreen.current || live.current.closing) return;
    changingFullscreen.current = true;
    const target = !live.current.fullscreen;
    try {
      await playback.fullscreen(target);
      live.current.fullscreen = target;
      setFullscreen(target);
      if (menu) surface.current?.focus();
    }
    catch (cause) { setError(errorMessage(cause)); }
    finally { changingFullscreen.current = false; }
  }
  async function close(stop = false) {
    const current = live.current;
    if (current.closing || current.player.busy || changingFullscreen.current) return;
    setEpisodesOpen(false);
    if (current.player.subtitleMemory) current.player.subtitleMemory.leaving = !stop;
    setClosing(true);
    if (stop || current.player.snapshot?.phase === 'loading') {
      if (!await current.player.control({ action: 'stop' })) { setClosing(false); return; }
    } else if (current.player.active && !current.player.snapshot?.paused) {
      if (!await current.player.control({ action: 'pause', paused: true })) { setClosing(false); return; }
    }
    try {
      await new Promise(resolve => setTimeout(resolve, playerExitDuration()));
      await playback.viewport({ x: 0, y: 0, width: 0, height: 0, visible: false });
      if (current.fullscreen) await playback.fullscreen(false);
      current.player.hide();
    } catch (cause) { setError(errorMessage(cause)); setClosing(false); }
  }
  useEffect(() => {
    if (!menu || !player.active || confirming) return;
    // The native VLC surface sits above the DOM; give it keyboard focus so the
    // menu key sampler can receive arrows/Enter without an extra click.
    const timer = window.setTimeout(() => { void playback.focusVideo().catch(() => {}); }, 150);
    return () => window.clearTimeout(timer);
  }, [menu, player.active, confirming]);
  useEffect(() => {
    if (menu) surface.current?.focus(); else back.current?.focus();
    const shortcuts = (event: KeyboardEvent) => {
      const { player: current } = live.current;
      if (!current.active || live.current.closing || current.confirmation.title !== null ||
          event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || editingText(event)) return;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        if (document.querySelector('.playback-seek:active')) return;
        if (!seekStep.current(event.key) && !navigate(event.key)) return;
      } else if (previewEnhancement && event.code === 'KeyI' && current.snapshot?.source.mediaToken === 'local-video') {
        if (!event.repeat) toggleEnhancement();
      } else if (event.key === 'f') {
        if (!event.repeat) void toggleFullscreen();
      } else return;
      event.preventDefault();
      event.stopPropagation();
    };
    const keyboard = (event: KeyboardEvent) => {
      if (live.current.player.confirmation.title !== null || event.defaultPrevented || event.isComposing ||
          document.querySelector('[popover]:popover-open')) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        goBack();
      } else if (event.target instanceof HTMLElement && event.target.closest('.player-picture') && navigate(event.key)) {
        event.preventDefault();
      }
    };
    document.addEventListener('keydown', shortcuts, true);
    document.addEventListener('keydown', keyboard);
    return () => {
      document.removeEventListener('keydown', shortcuts, true);
      document.removeEventListener('keydown', keyboard);
    };
  }, []);
  return <section className="player-view" aria-label="内置播放器" aria-busy={closing} data-closing={closing} data-fullscreen={fullscreen} data-controls={chrome.visible} data-captions={captionsOn} data-episodes={episodesExpanded}>
    <header className="player-header" ref={header} inert={!chrome.visible} data-handoff={auto.switching}>
      <button className="text-button" ref={back} onClick={goBack} disabled={closing || player.busy}><Icon name="back"/>返回</button>
      <div className="player-heading video-heading pane-stack">
        <AnimatePresence initial={false}><SwitchPane key={heading}>{heading}</SwitchPane></AnimatePresence>
      </div>
      {player.snapshot?.playbackMode === 'makeMkvFallback' && <span className="playback-mode" title="本地解密不足，已切换到 MakeMKV 兼容 DLL">正在使用兼容模式</span>}
    </header>
    <div className="player-picture" ref={surface} tabIndex={0} aria-label="视频画面" aria-busy={preloading}>
      <LoadingVisual presence={preload} label="正在预生成插帧"/>
      {!controls.active && <span>{player.snapshot?.phase === 'failed' ? '无法播放' : '已停止'}</span>}
    </div>
    {captionsOn && !covered && player.snapshot && <VideoCaptionOverlay key={player.snapshot.sessionId} snapshot={player.snapshot}
      {...subtitles} smart={smart} onError={setError}/>}
    <footer className="player-footer video-footer" ref={footer} inert={!chrome.visible} data-expanded={expanded} data-enhancing={enhancementOpen} data-subtitles={subtitlePanel}>
      <div className="player-episodes-wrap">
        {canEnhance && player.snapshot && <div ref={quick} className="player-drawer" inert={!enhancementOpen}>
          <EnhancementQuick key={player.snapshot.sessionId} video={player.snapshot} open={enhancementOpen} onMode={onMode}/>
        </div>}
        {video && <ConcertPanel key={timelineKey} s={video} open={concertOpen} close={closeEpisodes}
          mode={canEnhance && mode?.session===video.sessionId && mode.value==='concert'} publish={setTimeline}
          seek={seconds=>{seek.cancel(); void player.control({action:'seek',seconds});}}/>}
        {controls.active && !closing && player.snapshot && <DiscSubtitlePanel key={player.snapshot.sessionId}
          s={player.snapshot} open={subtitlePanel} memory={player.subtitleMemory} localAI={captionsOn} concert={!!concertRows} smart={smart} setLocalAI={(on,automatic=false)=>{
            if (player.subtitleMemory) Object.assign(player.subtitleMemory,{localAI:on,smart:automatic});
            refreshCaptions(revision => revision + 1);
          }} onError={setError}/>}

        {canEpisodes && <PlayerEpisodes open={episodesExpanded} items={episodes.items} currentIndex={episodes.currentIndex} loading={episodes.loading}
          onSelect={playEpisode} onClose={closeEpisodes}/>}
      </div>
      <div className="player-footer-inner" inert={auto.switching}>
        <PlaybackControls player={controls} keyboardSeek={seek} onStop={() => void close(true)} extended showTitle={false} fullscreen={fullscreen} onToggleFullscreen={() => void toggleFullscreen()} onMenu={() => surface.current?.focus()}
          autoplay={auto} concertMarks={timeline?.key===timelineKey ? timeline.marks : undefined}
          subtitleButton={<><button type="button" className="player-icon-button concert-toggle" aria-label="演出歌单" title="演出歌单"
            aria-expanded={concertOpen} disabled={!video || auto.switching} onClick={()=>{
              setEnhancing(false); setEpisodesOpen(false); setSubtitlePanel(false); setConcertOpen(value=>!value);
            }}><Icon name="concert"/></button>
          <button type="button" className="player-icon-button caption-toggle" aria-expanded={subtitlePanel}
            disabled={!player.active || closing || auto.switching} onClick={() => {
              setConcertOpen(false); setEnhancing(false); setEpisodesOpen(false); setSubtitlePanel(value => !value);
            }}>字幕</button></>}
          onToggleEnhancement={canEnhance ? toggleEnhancement : undefined} enhancing={enhancementOpen}
          navigation="episode" episodesOpen={episodesExpanded} onToggleEpisodes={canEpisodes ? () => {setConcertOpen(false);setEnhancing(false);setSubtitlePanel(false);setEpisodesOpen(value => !value)} : undefined}
          onPrevious={canEpisodes ? () => playEpisode(episodes.currentIndex - 1, player.snapshot?.sessionId) : undefined}
          onNext={canEpisodes ? () => playEpisode(episodes.currentIndex + 1, player.snapshot?.sessionId) : undefined}
          canPrevious={!!episodes.items[episodes.currentIndex - 1]?.path}
          canNext={episodes.currentIndex >= 0 && !!episodes.items[episodes.currentIndex + 1]?.path}/>
        {(error || surfaceError || player.error) && <p className="form-error" role="alert">{error || surfaceError || player.error}</p>}
      </div>
    </footer>
  </section>;
}
