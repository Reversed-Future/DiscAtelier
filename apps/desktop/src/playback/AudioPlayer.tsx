import { useEffect, useRef, useState } from 'react';
import { optical, type CdTrack } from '../optical/gateway';
import { errorMessage } from '../library/gateway';
import { PlaybackControls } from './PlaybackControls';
import { time } from './gateway';
import type { PlaybackController } from './usePlayback';
import { Icon } from '../ui/Icon';
import { useStaticArtwork } from '../library/useStaticArtwork';
import { usePlayerClose } from './usePlayerClose';
import { AudioContentTabs } from './AudioContentTabs';
import { QueueTrackButton } from './QueueTrackButton';
import { cdTitle } from './linkedLyricSong';
import { useSystemMediaSource } from './useSystemMediaSource';
import { useSpacePause } from './useSpacePause';

export function AudioPlayer({ player }: { player: PlaybackController }) {
  useSpacePause(player, player.open);
  const [tracks, setTracks] = useState<CdTrack[]>([]);
  const [error, setError] = useState('');
  const spinning = player.active && !player.snapshot?.paused;
  const { closing, close, stop } = usePlayerClose(player);
  const source = player.snapshot?.source;
  const { metadata, linked, currentMetadata, currentLink, title: currentTitle } = player.cd;
  const { copy: linkedCopy, tracks: linkedTracks, resolving } = linked;
  const artwork = useStaticArtwork('cover', linkedCopy?.coverAssetId || null);
  const discAssetId = linkedCopy?.discAssets?.[0]?.assetId ?? linkedCopy?.discAssetId ?? null;
  const discArtwork = useStaticArtwork('disc', discAssetId);
  const display = discArtwork.url ? discArtwork : artwork;
  const displayId = discArtwork.url ? discAssetId : linkedCopy?.coverAssetId;
  const usingDisc = !!discArtwork.url;
  const [artworkLoaded, setArtworkLoaded] = useState('');
  const [imageReady, setImageReady] = useState('');
  const artworkImage = useRef<HTMLImageElement>(null);
  const artworkStarted = useRef(0);
  const coverLoading = !!displayId && !display.failed && (!display.url || artworkLoaded !== display.url);
  useEffect(() => {
    artworkStarted.current = performance.now();
    setImageReady('');
    setArtworkLoaded('');
  }, [display.url]);
  useEffect(() => {
    const image = artworkImage.current;
    if (display.url && image?.complete && image.naturalWidth > 0) setImageReady(display.url);
  }, [display.url]);
  useEffect(() => {
    if (!display.url || imageReady !== display.url) return;
    const remaining = Math.max(0, 360 - (performance.now() - artworkStarted.current));
    const timer = setTimeout(() => setArtworkLoaded(display.url), remaining);
    return () => clearTimeout(timer);
  }, [display.url, imageReady]);
  useEffect(() => {
    let active = true;
    setTracks([]); setError('');
    void optical.list().then(drives => {
      if (active) setTracks(drives.find(d => d.mountPoint === source?.mountPoint && d.medium?.token === source.mediaToken)?.medium?.tracks || []);
    }).catch(cause => { if (active) setError(errorMessage(cause)); });
    return () => { active = false; };
  }, [source?.mountPoint, source?.mediaToken]);
  const current = tracks.findIndex(t => `cd-track:${t.number}` === source?.playlist);
  function play(index: number, transportSession?: string) {
    if (source && tracks[index]) void player.start(source.mountPoint, source.mediaToken, `cd-track:${tracks[index].number}`, 0, null, null, transportSession);
  }
  useSystemMediaSource(player, { title: currentTitle || '', artist: currentMetadata?.artist || linkedCopy?.edition.creator || '', album: currentMetadata?.album || linkedCopy?.edition.title || '', coverAssetId: linkedCopy?.coverAssetId || undefined, previous: current > 0 ? () => play(current - 1, player.snapshot?.sessionId) : undefined, next: current >= 0 && current < tracks.length - 1 ? () => play(current + 1, player.snapshot?.sessionId) : undefined });
  if (!player.open) return null;
  return <section className="player-view audio-player" aria-label="CD 播放器" aria-busy={closing} data-closing={closing} data-enter="soft">
    <header className="player-header"><button className="text-button" onClick={() => void close()} disabled={closing || player.busy}><Icon name="back"/>返回</button></header>
    <div className="audio-body">
      <div className={`audio-disc${display.url ? ' has-artwork' : ''}${usingDisc ? ' has-disc-artwork' : ''}${coverLoading ? ' is-loading' : ''}${spinning ? ' is-spinning' : ''}`} aria-hidden="true">
        {display.url && <img ref={artworkImage} className="audio-disc-artwork" src={display.url} alt="" draggable={false}
          data-loaded={artworkLoaded === display.url} onLoad={() => setImageReady(display.url)}/>}
        <i className="audio-disc-laser"/><i className="audio-disc-hub"/><span/>
      </div>
      <div className="audio-cd-content">
      <div className="local-audio-meta">
        <h2>{currentMetadata?.album || linkedCopy?.edition.title || '未知专辑'}</h2>
        <p>{currentMetadata?.artist || linkedCopy?.edition.creator}</p>
        {(currentMetadata?.date || currentMetadata?.genre) && <p>{[currentMetadata?.date, currentMetadata?.genre].filter(Boolean).join(' · ')}</p>}
      </div>
      <AudioContentTabs player={player} songId={currentLink?.songId ?? null} resolving={resolving}><div className="audio-track-list" aria-label="光盘曲目">{tracks.map((track, index) =>
        <QueueTrackButton key={track.number} number={track.number} current={index === current}
          title={cdTitle(track.number, metadata.tracks.find(item => item.number === track.number)?.title, linkedTracks[track.number - 1]?.title)}
          duration={time(track.durationSeconds)} onPlay={() => play(index)}/>)}
      </div>
      <div className="cd-metadata-status"><span>{tracks[current]?.number || 0} / {currentMetadata?.trackTotal || tracks.length} 首</span>{metadata.loading ? <span role="status">正在识别曲目资料…</span> : <button className="text-button" onClick={metadata.refresh}>重新识别</button>}
        {metadata.error && <span role="status">{metadata.error} 仍可按曲号播放。</span>}</div></AudioContentTabs>
      </div>
    </div>
    <footer className="player-footer">
      <PlaybackControls player={player} onStop={stop} title={currentTitle} showVolume showEqualizer volumeLayout="vertical"
        onPrevious={() => play(current - 1, player.snapshot?.sessionId)} onNext={() => play(current + 1, player.snapshot?.sessionId)}
        canPrevious={current > 0} canNext={current >= 0 && current < tracks.length - 1}/>
      {(error || player.error) && <p className="form-error" role="alert">{error || player.error}</p>}
    </footer>
  </section>;
}
