import { captionAt, type CaptionCue } from './captionTiming';
import { blockAt, WINDOW } from './subtitleWindow';
import { useSubtitleClock } from './useSubtitleClock';
import type { Snapshot } from './gateway';

// Use the same playback sample for page selection and the visible text.
export function usePlaybackCaption(snapshot: Snapshot, pages: Map<number, CaptionCue[]>, eligible: boolean, progressive: boolean) {
  const time = useSubtitleClock(snapshot, eligible);
  if (!eligible || time === null) return { time:null, cue: undefined, loading: false };
  const block = blockAt(time);
  const rows = pages.get(block);
  return {
    time, cue: rows && captionAt(rows, pages.get(block - WINDOW), time, progressive),
    loading: !rows,
  };
}
