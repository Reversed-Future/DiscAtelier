import { invoke } from '../invoke';
import { useEffect } from 'react';
import { errorMessage } from '../library/gateway';
import type { Snapshot } from './gateway';
import type { CaptionCue } from './captionTiming';
import { defaultAppearance, type CaptionAppearance } from './captionAppearance';
import type { SmartCaptions } from './concert/useConcertLyrics';
import { useLineTranslation } from './useLineTranslation';
import { usePlaybackCaption } from './ProgressiveCaption';

// Serialize paints and teardown across player mounts. Replace superseded paints
// while a native update is in flight so seeking never builds up a word queue.
type Paint = { lines: string[]; appearance: CaptionAppearance; onError?: (error: string) => void };
let next: Paint | undefined;
let painting = false;
async function paint(frame: Paint) {
  next = frame;
  if (painting) return;
  painting = true;
  try {
    while (next) {
      const { lines, appearance, onError }: Paint = next;
      next = undefined;
      try { await invoke('subtitle_overlay', { lines, appearance }); }
      catch (error) { onError?.(errorMessage(error)); }
    }
  } finally { painting = false; }
}

export function VideoCaptionOverlay({ snapshot, pages, appearance, error, notice, onError, eligible, progressive, smart, translationJob }: {
  smart?:SmartCaptions; translationJob?:string;
  snapshot: Snapshot; pages: Map<number, CaptionCue[]>; appearance: CaptionAppearance; error: string;
  notice: string; eligible: boolean; progressive: boolean; onError(message: string): void;
}) {
  const { cue, loading, time } = usePlaybackCaption(snapshot, pages, eligible, progressive);
  const verse=time===null ? undefined : smart?.at(time);
  const missing=verse && !verse.translation && translationJob ? verse.text : '';
  const nextLine=time===null ? undefined : smart?.preview(time);
  const extra=useLineTranslation(snapshot.sessionId,missing,translationJob,
    nextLine && !nextLine.translation ? nextLine.text : '');
  if (verse) return <CaptionLines source={missing && !extra ? '' : verse.text}
    translation={verse.translation || extra?.text} appearance={appearance} onError={onError}/>;
  const status = error || (loading && !smart ? '正在识别对白…' : '');
  return <CaptionLines source={cue?.text ?? ''} translation={cue?.translation}
    {...{ status, appearance, onError }} notice={cue ? '' : notice}/>;
}
export function CaptionLines({source,translation='',status='',notice='',appearance,onError}: {
  source:string; translation?:string; status?:string; notice?:string; appearance:CaptionAppearance; onError(message:string):void;
}) {
  useEffect(() => () => { void paint({ lines: [], appearance: defaultAppearance }); }, []);
  useEffect(() => {
    void paint({ lines: [source, translation, status, notice].filter(Boolean), appearance, onError });
  }, [source, translation, status, notice, appearance, onError]);
  return <div className="video-caption-band" aria-label="AI 字幕"><span>{source}</span><strong>{translation}</strong><small>{status} {notice}</small></div>;
}
