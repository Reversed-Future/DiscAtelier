import { enhancedLine, readYrc, shiftCue, stampMs, type TimedText } from './lyricWords.ts';

export interface LyricLine extends TimedText { translation: string; romanization: string }
export interface Lyrics { original: string; translation: string; romanization: string; wordTimed?: string }
export function readLrc(text: string) {
  const offset = Number(/\[offset:\s*([+-]?\d+)\]/i.exec(text)?.[1] || 0);
  const offsetMs = Number.isSafeInteger(offset) ? offset : 0;
  const timed: TimedText[] = [], plain: string[] = [];
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r\n?|\n/)) {
    const line = raw.replace(/\[(?!\d+:\d{2}(?:[.:]\d{1,3})?\])[^\]]*\]/g, '').trim();
    const prefix = /^(?:\[\d+:\d{2}(?:[.:]\d{1,3})?\]\s*)+/.exec(line)?.[0];
    if (!prefix) {
      if (line) plain.push(line);
      continue;
    }
    // Adjacent leading stamps repeat the line. Stamps after text time a word.
    const starts = [...prefix.matchAll(/\[([^\]]+)\]/g)].map(m => stampMs(m[1])).filter(Number.isFinite);
    if (!starts.length) continue;
    const cue = enhancedLine(line.slice(prefix.length), starts[0]);
    for (const start of starts) timed.push(shiftCue(cue, start - starts[0]));
  }
  timed.sort((a, b) => a.seconds - b.seconds);
  return { timed, plain, offsetMs };
}
export function parseLrc(text: string) {
  const { timed, plain, offsetMs } = readLrc(text);
  return { timed: timed.map(line => shiftCue(line, offsetMs)), plain };
}

// The provider's auxiliary tracks can be rounded differently. Prefer an exact
// match and consume each cue once, even for rapid or simultaneous lines.
function matchTrack(text: string) {
  const { timed } = parseLrc(text);
  let cursor = 0;
  return (seconds: number, next?: number) => {
    while (cursor < timed.length && Math.round((seconds - timed[cursor].seconds) * 1000) >= 20) cursor++;
    const distance = (i: number) => Math.round(Math.abs(timed[i].seconds - seconds) * 1000);
    if (cursor === timed.length || distance(cursor) >= 20) return '';
    while (cursor + 1 < timed.length && distance(cursor + 1) < distance(cursor)) cursor++;
    if (next !== undefined && Math.round(Math.abs(next - timed[cursor].seconds) * 1000) < distance(cursor)) return '';
    return timed[cursor++].text;
  };
}
export function lyricLines(value: Lyrics): { lines: LyricLine[]; plain: string[] } {
  const original = parseLrc(value.original);
  const translate = matchTrack(value.translation), romanize = matchTrack(value.romanization);
  const lines = original.timed.map((line, i) => {
    const next = original.timed[i + 1]?.seconds;
    const translation = translate(line.seconds, next), romanization = romanize(line.seconds, next);
    return { ...line, translation: translation === line.text ? '' : translation,
      romanization: romanization === line.text || romanization === translation ? '' : romanization };
  });
  const words = value.wordTimed ? readYrc(value.wordTimed) : [];
  if (!words.length) return { lines, plain: original.plain };
  // Line and word tracks can have different lead-ins. Retain auxiliary
  // text for identical lyrics in occurrence order, including repeated choruses.
  const byText = new Map<string, LyricLine[]>();
  for (const line of lines) {
    if (!byText.has(line.text)) byText.set(line.text, []);
    byText.get(line.text)!.push(line);
  }
  const translated = matchTrack(value.translation), romanized = matchTrack(value.romanization);
  return { lines: words.map((line, i) => {
    const linked = byText.get(line.text)?.shift();
    const next = words[i + 1]?.seconds;
    const translation = linked?.translation || translated(line.seconds, next);
    const romanization = linked?.romanization || romanized(line.seconds, next);
    return { ...line, translation: translation === line.text ? '' : translation,
      romanization: romanization === line.text || romanization === translation ? '' : romanization };
  }), plain: [] };
}
export function activeLyric(lines: LyricLine[], seconds: number): number {
  let low = 0, high = lines.length;
  while (low < high) { const mid = (low + high) >>> 1; if (lines[mid].seconds <= seconds) low = mid + 1; else high = mid; }
  return low - 1;
}
