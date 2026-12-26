import { useCdMetadata } from '../optical/useCdMetadata';
import { useRef, useState } from 'react';
import type { RepeatMode } from './musicQueue';
import { useLinkedCd } from '../optical/useLinkedCd';
import { usePlayingDisc } from '../optical/useOpticalPresence';
import type { Snapshot } from './gateway';
import { cdTitle } from './linkedLyricSong';

/** Keep disc metadata alive when the player moves between foreground and background. */
export function useCdPlayback(snapshot: Snapshot | null) {
  const [mode, setMode] = useState<RepeatMode>(() => {
    try {
      const saved = localStorage.getItem('discatelier.cd-repeat');
      if (saved === 'list' || saved === 'one') return saved;
    } catch { /* session only */ }
    return 'once';
  });
  const modeRef = useRef(mode);
  function setRepeat(value: RepeatMode) {
    modeRef.current = value;
    setMode(value);
    try { localStorage.setItem('discatelier.cd-repeat', value); } catch { /* session only */ }
  }
  const source = snapshot?.source.playlist.startsWith('cd-track:') ? snapshot.source : undefined;
  const metadata = useCdMetadata(source?.mountPoint, source?.mediaToken);
  const { link, pending } = usePlayingDisc(source?.mountPoint, source?.mediaToken);
  const linked = useLinkedCd(link);
  const number = source ? Number(source.playlist.slice('cd-track:'.length)) : 0;
  const currentMetadata = metadata.tracks.find(track => track.number === number);
  const currentLink = linked.tracks[number - 1];
  const nativeTitle = snapshot?.title === `${source?.label} · 曲目 ${number}` ? null : snapshot?.title;
  const title = number ? cdTitle(number, currentMetadata?.title || nativeTitle, currentLink?.title) : undefined;
  return { metadata, linked, pending, discKey: link?.discKey ?? null, currentMetadata, currentLink, title, mode, modeRef, setRepeat };
}
