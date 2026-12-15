import type { MusicQueueContext } from '../integrations/gateway';
import { linkedLyricSong } from '../playback/linkedLyricSong.ts';
import { albumTrackRefs } from './albumTrackRefs.ts';
import { localQueue, lyricPosition, type LocalBinding } from './localQueue.ts';

export interface LyricInfo {
  origin: 'manual' | 'sidecar' | 'embedded' | 'missing' | 'error';
  path: string | null;
}

// Use the player's queue and per-disc ordinal, including album headings and tracks without files.
export function cloudLyricPaths(context: MusicQueueContext, files: LocalBinding[]) {
  const result = new Set<string>();
  if (!context.albums.length && !context.links.length) return result;
  const queue = localQueue(files, albumTrackRefs(context.tracks, context.title, context.media), context.media);
  queue.forEach((track, index) => {
    if (!track.binding) return;
    const position = lyricPosition(queue, index);
    if (position && linkedLyricSong(context, position, track.discKey)) result.add(track.binding.path);
  });
  return result;
}

export function lyricLabel(info: LyricInfo, cloud: boolean) {
  if (info.origin === 'error') return '读取失败';
  if (info.path) return info.path.split(/[\\/]/).pop()!;
  if (info.origin === 'embedded') return '内嵌歌词';
  return cloud ? '网易云' : '未找到';
}
