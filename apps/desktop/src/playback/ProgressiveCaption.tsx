import { useMemo } from 'react';
import { captionSteps, type CaptionCue } from './captionTiming';

const emptyCue: CaptionCue = { start: 0, end: 0, marks: [], text: '' };
export function useProgressiveCaption(position: number, cue: CaptionCue = emptyCue) {
  const steps = useMemo(() => captionSteps(cue), [cue]);
  if (position < cue.start || position >= cue.end) return ['', ''] as const;
  let sourceEnd = 0, translationEnd = 0;
  for (const step of steps) {
    if (step.at > position) break;
    sourceEnd = Math.max(sourceEnd, step.sourceEnd);
    translationEnd = Math.max(translationEnd, step.translationEnd);
  }
  return [cue.text.slice(0, sourceEnd).trimEnd(), cue.translation?.slice(0, translationEnd).trimEnd() || ''] as const;
}
