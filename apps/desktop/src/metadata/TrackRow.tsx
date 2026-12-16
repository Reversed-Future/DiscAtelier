import { useId, useState } from 'react';
import type { ReleaseTrack } from './gateway';
import { Credits } from './ReleaseDetails';
import { Icon } from '../ui/Icon';
import { NeteaseLogo } from '../ui/NeteaseLogo';
import { queueActions, type Enqueue } from '../playback/queueActions';
import { copyAction, setContextActions } from '../ui/contextActions';

export interface TrackPlayback { enqueue?: Enqueue; playing: boolean; busy: boolean; play(): void }

export function TrackRow({ track, playback, localPlayback, positionLabel }: { track: ReleaseTrack; playback?: TrackPlayback; localPlayback?: TrackPlayback; positionLabel?: string }) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const primary = localPlayback ?? playback;
  const primaryLabel = localPlayback ? '播放本地文件' : '网易云播放';
  const playing = localPlayback?.playing || playback?.playing;
  return <>
    <div className="track-row" data-playing={playing || undefined} onContextMenu={event => setContextActions(event, [
      ...(localPlayback && !localPlayback.busy ? [{label: '播放本地文件', run: localPlayback.play}] : []),
      ...(playback && !playback.busy ? [{label: '网易云播放', run: playback.play}] : []),
      ...queueActions(primary?.enqueue),
      ...(track.extraartists?.length ? [{label: expanded ? '收起 Credits' : '查看 Credits', run: () => setExpanded(!expanded)}] : []),
      copyAction('复制标题', track.title),
    ])}>
      <span className="track-position">{positionLabel ?? track.position}</span>
      <span className="track-heading-content"><span className="track-name">{track.title}</span>
        {!!track.extraartists?.length && <button type="button" className="track-credits-toggle" aria-label={`${track.title} 的 Credits`} aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded(v => !v)}>Credits</button>}
      </span>
      <span className="track-duration">{track.duration}</span>
      {primary && <span className="track-actions">
        <button type="button" className="track-action" disabled={primary.busy} title={primaryLabel}
          aria-label={`${primaryLabel} ${track.title}`} aria-current={primary.playing || undefined}
          onClick={primary.play}><Icon name="play"/></button>
        {localPlayback && playback && <button type="button" className="track-action netease-action"
          disabled={playback.busy} title="网易云播放" aria-label={`网易云播放 ${track.title}`}
          aria-current={playback.playing || undefined} onClick={playback.play}><NeteaseLogo/></button>}
      </span>}
    </div>
    {!!track.extraartists?.length && <div className="track-credits identifier-disclosure" id={id} data-open={expanded} inert={!expanded}><div><Credits rows={track.extraartists}/></div></div>}
  </>;
}
