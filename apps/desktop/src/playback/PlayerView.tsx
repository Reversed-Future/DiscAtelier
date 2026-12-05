import { useEffect, useRef, useState } from 'react';
import { PlaybackControls } from './PlaybackControls';
import type { PlaybackController } from './usePlayback';
import { playback } from './gateway';
import { useVideoSurface } from './useVideoSurface';
import { usePlayerChrome } from './usePlayerChrome';
import { useNativeVideoKeys } from './useNativeVideoKeys';
import { PlayerEpisodes } from './PlayerEpisodes';
import { usePlayerEpisodes } from './usePlayerEpisodes';
import type { MenuDirection } from './gateway';
import { errorMessage } from '../library/gateway';
import { Icon } from '../ui/Icon';
import { playerExitDuration } from './usePlayerClose';
import { DiscSubtitlePanel } from './DiscSubtitlePanel';
import { VideoCaptionOverlay } from './VideoCaptionOverlay';
import { useVideoSubtitles } from './useVideoSubtitles';

export function PlayerView({ player }: { player: PlaybackController }) {
  const [fullscreen, setFullscreen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [error, setError] = useState('');
  const [episodesOpen, setEpisodesOpen] = useState(false);
  const [subtitlePanel,setSubtitlePanel]=useState(false);
  const [subtitleSession, setSubtitleSession] = useState('');
  const localVideo = player.snapshot?.source.mediaToken === 'local-video';
  const captionsOn = localVideo && player.active && !closing && subtitleSession === player.snapshot?.sessionId;
  const subtitles = useVideoSubtitles(player.snapshot, captionsOn);
  const episodes = usePlayerEpisodes(player.snapshot?.source);
  const canEpisodes = episodes.items.length > 1;
  const episodesExpanded = episodesOpen && canEpisodes;
  const expanded = episodesExpanded || subtitlePanel;
  const back = useRef<HTMLButtonElement>(null);
  const live = useRef({ player, fullscreen, closing, episodesOpen: expanded });
  live.current = { player, fullscreen, closing, episodesOpen: expanded };
  const chrome = usePlayerChrome(fullscreen, expanded, !!player.snapshot?.paused);
  const confirming = player.confirmation.title !== null;
  const menu = player.snapshot?.source.playlist === 'dvd-menu' || player.snapshot?.source.playlist === 'bd-menu';
  const { surface, header, footer, error: surfaceError } = useVideoSurface(player.active && !closing && !confirming, fullscreen, chrome.visible, menu, expanded);
  useEffect(() => { if (!canEpisodes) setEpisodesOpen(false); }, [canEpisodes]);
  useEffect(() => { if (!player.active) setEpisodesOpen(false); }, [player.active]);
  function closeEpisodes() {
    setEpisodesOpen(false);
    setSubtitlePanel(false);
    requestAnimationFrame(() => document.querySelector<HTMLElement>('.playback-episodes-toggle')?.focus());
  }
  function goBack() {
    if (live.current.episodesOpen) { closeEpisodes(); return; }
    if (live.current.fullscreen) { void toggleFullscreen(); return; }
    void close();
  }
  function playEpisode(index: number, transportSession?: string) {
    const item = episodes.items[index];
    if (!item || index === episodes.currentIndex) return;
    void player.startLocal(item.copyId, item.path, transportSession);
  }
  function navigate(key: string) {
    const directions: Record<string, MenuDirection> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'activate' };
    const current = live.current.player;
    const playlist = current.snapshot?.source.playlist;
    if ((playlist !== 'dvd-menu' && playlist !== 'bd-menu') || !directions[key]) return false;
    void current.control({ action: 'menu', direction: directions[key] });
    return true;
  }
  useNativeVideoKeys(menu && player.active && !closing && !confirming, key => {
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
  async function toggleFullscreen() {
    try { await playback.fullscreen(!live.current.fullscreen); setFullscreen(value => !value); if (menu) surface.current?.focus(); }
    catch (cause) { setError(errorMessage(cause)); }
  }
  async function close(stop = false) {
    const current = live.current;
    if (current.closing || current.player.busy) return;
    setEpisodesOpen(false);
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
    const keyboard = (event: KeyboardEvent) => {
      if (live.current.player.confirmation.title !== null || event.defaultPrevented || document.querySelector('[popover]:popover-open')) return;
      const { player: current } = live.current;
      const target = event.target as HTMLElement;
      if (event.key === 'Escape') {
        event.preventDefault();
        goBack();
      } else if (!['INPUT', 'TEXTAREA'].includes(target.tagName)) {
        if (target.closest('.player-picture') && navigate(event.key)) {
          event.preventDefault();
        } else if (event.code === 'Space') {
          event.preventDefault(); void current.control({ action: 'pause', paused: !current.snapshot?.paused });
        } else if (event.key === 'f' && !event.ctrlKey && !event.altKey) {
          event.preventDefault(); void toggleFullscreen();
        }
      }
    };
    document.addEventListener('keydown', keyboard);
    return () => document.removeEventListener('keydown', keyboard);
  }, []);
  return <section className="player-view" aria-label="内置播放器" aria-busy={closing} data-closing={closing} data-fullscreen={fullscreen} data-controls={chrome.visible} data-captions={captionsOn} data-episodes={episodesExpanded}>
    <header className="player-header" ref={header} inert={!chrome.visible}>
      <button className="text-button" ref={back} onClick={goBack} disabled={closing || player.busy}><Icon name="back"/>返回</button>
      <strong className="player-heading">{player.snapshot?.title || '内置播放器'}</strong>
      <button className="text-button caption-toggle" aria-expanded={subtitlePanel} disabled={!player.active || closing}
        onClick={() => {setEpisodesOpen(false);setSubtitlePanel(v=>!v)}}>字幕</button>
      {player.snapshot?.playbackMode === 'makeMkvFallback' && <span className="playback-mode" title="本地解密不足，已切换到 MakeMKV 兼容 DLL">正在使用兼容模式</span>}
    </header>
    <div className="player-picture" ref={surface} tabIndex={0} aria-label="视频画面">
      {!player.active && <span>{player.snapshot?.phase === 'failed' ? '无法播放' : '已停止'}</span>}
    </div>
    {captionsOn && player.snapshot && <VideoCaptionOverlay key={player.snapshot.sessionId} snapshot={player.snapshot}
      cue={subtitles.cue} appearance={subtitles.appearance} onError={setError}
      status={subtitles.error || (subtitles.loading ? '正在识别对白…' : '')} notice={subtitles.cue ? '' : subtitles.notice}/>}
    <footer className="player-footer video-footer" ref={footer} inert={!chrome.visible} data-expanded={expanded}>
      <div className="player-episodes-wrap">
        {player.active && !closing && player.snapshot && <DiscSubtitlePanel key={player.snapshot.sessionId}
          s={player.snapshot} open={subtitlePanel} localAI={captionsOn} setLocalAI={on=>setSubtitleSession(on ? player.snapshot!.sessionId : '')} onError={setError}/>}

        {episodesExpanded && <PlayerEpisodes items={episodes.items} currentIndex={episodes.currentIndex} loading={episodes.loading}
          onSelect={playEpisode} onClose={closeEpisodes}/>}
      </div>
      <div className="player-footer-inner">
        <PlaybackControls player={player} onStop={() => void close(true)} extended showTitle={false} fullscreen={fullscreen} onToggleFullscreen={() => void toggleFullscreen()} onMenu={() => surface.current?.focus()}
          navigation="episode" episodesOpen={episodesExpanded} onToggleEpisodes={canEpisodes ? () => {setSubtitlePanel(false);setEpisodesOpen(value => !value)} : undefined}
          onPrevious={canEpisodes ? () => playEpisode(episodes.currentIndex - 1, player.snapshot?.sessionId) : undefined}
          onNext={canEpisodes ? () => playEpisode(episodes.currentIndex + 1, player.snapshot?.sessionId) : undefined}
          canPrevious={episodes.currentIndex > 0} canNext={episodes.currentIndex >= 0 && episodes.currentIndex < episodes.items.length - 1}/>
        {(error || surfaceError || player.error) && <p className="form-error" role="alert">{error || surfaceError || player.error}</p>}
      </div>
    </footer>
  </section>;
}
