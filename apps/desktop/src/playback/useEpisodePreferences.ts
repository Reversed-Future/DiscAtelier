import { useEffect, useRef } from 'react';
import { playback, type Control, type Snapshot } from './gateway';
import type { SubtitleSession } from './useSubtitleSession';

export type Continuation = { session: string; previous: Snapshot; subtitles: SubtitleSession };

function matchingTrack<T extends { id: number; language: string; title: string }>(track: T | undefined, tracks: T[]) {
  if (!track) return;
  const same = tracks.filter(item => track.language ? item.language === track.language : item.title === track.title);
  return same.find(item => item.id === track.id) ?? (same.length === 1 ? same[0] : undefined);
}

// VLC enumerates streams after opening. Apply preferences once, against the
// new stream table, without moving subtitle cues or live jobs across episodes.
export function useEpisodePreferences(s: Snapshot | null, carry?: Continuation) {
  const applied = useRef(new Set<string>());
  useEffect(() => { applied.current.clear(); }, [s?.sessionId]);
  useEffect(() => {
    if (!s || !carry || carry.session !== s.sessionId || !['playing','paused'].includes(s.phase) || s.dvdMenu) return;
    const prev = carry.previous;
    function apply(command: Control, needed: boolean) {
      if (applied.current.has(command.action)) return;
      applied.current.add(command.action);
      if (needed) void playback.control(carry!.session, command).catch(() => {});
    }
    if (prev.rate > 0) apply({ action: 'rate', rate: prev.rate }, prev.rate !== s.rate);
    const audio = matchingTrack(prev.audioTracks.find(t => t.id === prev.selectedAudio), s.audioTracks);
    if (audio) apply({ action: 'audio', id: audio.id }, audio.id !== s.selectedAudio);
    if (!s.subtitleTracks?.length || carry.subtitles.mode === 'file') return;
    const sub = matchingTrack(prev.subtitleTracks?.find(t => t.id === prev.selectedSubtitle), s.subtitleTracks);
    const id = carry.subtitles.localAI || carry.subtitles.mode === 'listen' || prev.selectedSubtitle == null
      ? -1 : sub?.id;
    if (id != null) apply({ action: 'subtitle', id }, id !== (s.selectedSubtitle ?? -1));
  }, [s, carry]);
}
