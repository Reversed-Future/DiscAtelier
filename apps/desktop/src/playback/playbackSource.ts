import type { Source } from './gateway';

export function playbackSource(source: Source) {
  if (source.playlist.startsWith('netease-song:')) return { kind: 'online', label: '网易云音乐', icon: 'cloudMusic', audio: true } as const;
  if (source.mediaToken === 'local-audio') return { kind: 'local', label: '本地音频', icon: 'musicFile', audio: true } as const;
  if (source.mediaToken === 'local-video') return { kind: 'local', label: '本地视频', icon: 'videoFile', audio: false } as const;
  if (source.playlist.startsWith('cd-track:')) return { kind: 'disc', label: 'CD', icon: 'disc', audio: true } as const;
  if (source.playlist === 'dvd-menu') return { kind: 'disc', label: 'DVD', icon: 'dvd', audio: false } as const;
  if (source.playlist === 'bd-menu' || source.playlist.endsWith('.mpls')) return { kind: 'disc', label: '蓝光', icon: 'bluray', audio: false } as const;
  return { kind: 'disc', label: '光盘', icon: 'disc', audio: false } as const;
}
