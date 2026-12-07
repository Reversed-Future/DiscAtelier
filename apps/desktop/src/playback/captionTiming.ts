export interface CaptionMark { index: number; start: number; end: number }
export interface CaptionCue { start: number; end: number; text: string; marks: CaptionMark[]; translation?: string }

const minimumReadingTime = 0.45;

// Only the first valid onset controls the line. Later tokens never change
// the displayed text, even when a translation arrives mid-sentence.
function onset(cue: CaptionCue) {
  const first = cue.marks[0]?.start;
  return first >= cue.start && first < cue.end ? first : cue.start;
}

export function captionAt(rows: CaptionCue[], previous: CaptionCue[] | undefined, time: number, progressive = false) {
  let line = previous?.at(-1);
  for (const row of rows) {
    if (onset(row) > time) break;
    line = row;
  }
  if (!line) return;
  const start = onset(line);
  // A very short line can use the following silence until the next voice.
  if (time < start || time >= line.end + minimumReadingTime) return;
  if (!progressive || !line.marks.length) {
    return time < Math.max(line.end, start + minimumReadingTime) ? line : undefined;
  }
  const steps = phrases(line);
  if (time >= Math.max(line.end, steps[steps.length - 1].at + minimumReadingTime)) return;
  const next = steps.find(step => step.at > time);
  return next ? { ...line, text: line.text.slice(0, next.index).trimEnd() } : line;
}

const words = new Intl.Segmenter(undefined, { granularity: 'word' });
const punctuation = /[，。！？、；：,.!?;:…]/u;
const cache = new WeakMap<CaptionCue, {at: number; index: number}[]>();

// Experimental mode groups words only at measured onsets. Never split a
// translated sentence or stretch text across a guessed speaking interval.
function phrases(line: CaptionCue) {
  const existing = cache.get(line);
  if (existing) return existing;
  const { text, marks, end } = line;
  let at = onset(line), owner = 0, previousEnd = 0;
  const steps = [{at, index: 0}];
  for (const word of words.segment(text)) {
    if (!word.isWordLike) continue;
    while (marks[owner + 1]?.index <= word.index) owner++;
    const mark = marks[owner];
    if (mark.start >= end) break;
    const elapsed = mark.start - at;
    const pause = owner > 0 && mark.start - marks[owner - 1].end >= 0.32;
    const clause = punctuation.test(text.slice(previousEnd, word.index));
    previousEnd = word.index + word.segment.length;
    const interval = pause ? 0.35 : clause ? 0.45 : 0.75;
    if (elapsed < interval || (!pause && end - mark.start < minimumReadingTime)) continue;
    at = mark.start;
    steps.push({at, index: word.index});
  }
  cache.set(line, steps);
  return steps;
}
