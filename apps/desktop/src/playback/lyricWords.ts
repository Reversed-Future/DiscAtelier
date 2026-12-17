export interface LyricWord { text: string; startMs: number; endMs: number }
export interface TimedText { seconds: number; text: string; words?: LyricWord[] }

export function stampMs(stamp: string) {
  const match = /^(\d+):([0-5]\d)(?:[.:](\d{1,3}))?$/.exec(stamp);
  if (!match) return NaN;
  const ms = (+match[1] * 60 + +match[2]) * 1000 + Number((match[3] || '').padEnd(3, '0'));
  return Number.isSafeInteger(ms) ? ms : NaN;
}

function timedText(start: number, words: LyricWord[]): TimedText {
  const text = words.map(w => w.text).join('').trim();
  const seconds = start / 1000;
  if (!text || words.some((w, i) => !Number.isSafeInteger(w.startMs) || !Number.isSafeInteger(w.endMs)
    || w.startMs < (words[i - 1]?.startMs ?? start) || w.endMs < w.startMs)) return { seconds, text };
  words[0].text = words[0].text.trimStart();
  words[words.length - 1].text = words[words.length - 1].text.trimEnd();
  return { seconds, text, words };
}

// An inline tag ends the previous fragment and starts the next. Without
// a closing tag the final word lights up at its onset, including the last line.
export function enhancedLine(content: string, start: number): TimedText {
  const words: LyricWord[] = [];
  let pos = 0, time = start;
  for (const tag of content.matchAll(/<(\d+:\d{2}(?:[.:]\d{1,3})?)>|\[(\d+:\d{2}(?:[.:]\d{1,3})?)\]/g)) {
    const endMs = stampMs(tag[1] ?? tag[2]);
    if (tag.index > pos) words.push({ text: content.slice(pos, tag.index), startMs: time, endMs });
    pos = tag.index + tag[0].length;
    time = endMs;
  }
  if (!pos) return { seconds: start / 1000, text: content };
  if (pos < content.length) words.push({ text: content.slice(pos), startMs: time, endMs: time });
  return timedText(start, words);
}

export function shiftCue(cue: TimedText, ms: number): TimedText {
  if (!ms) return cue;
  const seconds = Math.max(0, Math.round(cue.seconds * 1000) + ms) / 1000;
  if (!cue.words) return { seconds, text: cue.text };
  return { seconds, text: cue.text, words: cue.words.map(w =>
    ({ text: w.text, startMs: w.startMs + ms, endMs: w.endMs + ms })) };
}

// api-enhanced /lyric/new uses absolute milliseconds and explicit durations.
// Preserve rests between syllables instead of stretching a note through them.
export function readYrc(raw: string): TimedText[] {
  const lines: TimedText[] = [];
  for (const source of raw.split(/\r\n?|\n/)) {
    const line = source.trim();
    const header = /^\[(\d+),(\d+)\]/.exec(line);
    if (!header || !Number.isSafeInteger(+header[1])) continue;
    const body = line.slice(header[0].length);
    const markers = [...body.matchAll(/\((\d+),(\d+),\d+\)/g)];
    if (markers[0]?.index !== 0) continue;
    const words = markers.map((m, i) => ({
      startMs: +m[1], endMs: +m[1] + +m[2],
      text: body.slice(m.index + m[0].length, markers[i + 1]?.index),
    }));
    const cue = timedText(+header[1], words);
    if (cue.text) lines.push(cue);
  }
  return lines.some(l => l.words) ? lines.sort((a, b) => a.seconds - b.seconds) : [];
}

export function wordFill(word: LyricWord, positionMs: number, reduced: boolean) {
  if (positionMs < word.startMs) return 0;
  if (reduced || positionMs >= word.endMs) return 1;
  return (positionMs - word.startMs) / (word.endMs - word.startMs);
}
