import { useCdMetadata } from '../optical/useCdMetadata';
import { useLinkedCd } from '../optical/useLinkedCd';
import { useOpticalPresence } from '../optical/useOpticalPresence';
import type { Snapshot } from './gateway';
import { cdTitle } from './linkedLyricSong';

/** Keep disc metadata alive when the player moves between foreground and background. */
export function useCdPlayback(snapshot: Snapshot | null) {
  const source = snapshot?.source.playlist.startsWith('cd-track:') ? snapshot.source : undefined;
  const metadata = useCdMetadata(source?.mountPoint, source?.mediaToken);
  const presence = useOpticalPresence(!!source);
  const link = source && presence.find(item => item.mediaToken === source.mediaToken && item.mountPoint === source.mountPoint);
  const linked = useLinkedCd(link);
  const number = source ? Number(source.playlist.slice('cd-track:'.length)) : 0;
  const currentMetadata = metadata.tracks.find(track => track.number === number);
  const currentLink = linked.tracks[number - 1];
  const nativeTitle = snapshot?.title === `${source?.label} · 曲目 ${number}` ? null : snapshot?.title;
  const title = number ? cdTitle(number, currentMetadata?.title || nativeTitle, currentLink?.title) : undefined;
  return { metadata, linked, discKey: link?.discKey ?? null, currentMetadata, currentLink, title };
}
