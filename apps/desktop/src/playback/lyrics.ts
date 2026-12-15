export interface LyricLine { seconds: number; text: string; translation: string; romanization: string }
export interface Lyrics { original: string; translation: string; romanization: string }
export function readLrc(text: string) {
  const offsetMs = Number(/\[offset:\s*([+-]?\d+)\]/i.exec(text)?.[1] || 0);
  const timed: { seconds: number; text: string }[] = [], plain: string[] = [];
  for (const line of text.replace(/^\uFEFF/, '').split(/\r\n?|\n/)) {
    const stamps = [...line.matchAll(/\[(\d+):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
    const content = line.replace(/\[[^\]]*\]/g, '').trim();
    for (const stamp of stamps) {
      if (Number(stamp[2]) >= 60) continue;
      const seconds = Number(stamp[1]) * 60 + Number(stamp[2]) + Number(`0.${stamp[3] || 0}`);
      if (Number.isFinite(seconds)) timed.push({ seconds, text: content });
    }
    if (!stamps.length && content) plain.push(content);
  }
  timed.sort((a, b) => a.seconds - b.seconds);
  return { timed, plain, offsetMs };
}
export function parseLrc(text: string) {
  const { timed, plain, offsetMs } = readLrc(text);
  for (const line of timed) line.seconds = cueSeconds(line.seconds, offsetMs);
  return { timed, plain };
}
export function cueSeconds(seconds: number, offsetMs: number) {
  return Math.max(0, Math.round(seconds * 1000) + offsetMs) / 1000;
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
  return { lines, plain: original.plain };
}
export function activeLyric(lines: LyricLine[], seconds: number): number {
  let low = 0, high = lines.length;
  while (low < high) { const mid = (low + high) >>> 1; if (lines[mid].seconds <= seconds) low = mid + 1; else high = mid; }
  return low - 1;
}
