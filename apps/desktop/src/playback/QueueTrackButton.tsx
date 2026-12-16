import { Icon } from '../ui/Icon';
import type { AudioSource } from './mixedQueue';
import { queueActions, type Enqueue } from './queueActions';
import { copyAction, setContextActions } from '../ui/contextActions';

interface Props {
  number: number;
  title: string;
  duration?: string;
  source?: AudioSource;
  current: boolean;
  dock?: boolean;
  enqueue?: Enqueue;
  onPlay?: () => void;
}

export function QueueTrackButton({number, title, duration, source, current, dock, onPlay, enqueue}: Props) {
  const sourceLabel = source === 'local' ? '本地音频' : '网易云音乐';
  const className = [dock && 'music-queue-track', !onPlay && 'is-unavailable'].filter(Boolean).join(' ');
  return <button type="button" className={className} aria-current={current || undefined}
    aria-disabled={!onPlay || undefined} tabIndex={onPlay ? undefined : -1} onClick={onPlay}
    onContextMenu={event => setContextActions(event, [
      ...(onPlay ? [{label: '播放这首', run: onPlay}] : []),
      ...queueActions(enqueue),
      copyAction('复制曲名', title),
    ])}>
    <span>{String(number).padStart(2, '0')}</span><strong>{title}</strong>
    {source && <span className="queue-source" role="img" title={sourceLabel} aria-label={sourceLabel}>
      <Icon name={source === 'local' ? 'musicFile' : 'cloudMusic'}/>
    </span>}
    {duration && <time>{duration}</time>}
  </button>;
}
