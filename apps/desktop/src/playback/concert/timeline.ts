import type { Snapshot } from '../gateway';
import type { SegmentMark } from '../../optical/bluraySegments';

export interface Cue { title: string; start: number | null; songId?: number; detected?: boolean; unnamed?:boolean; mc?:boolean; untitled?:boolean }
export interface Hit { id: number; title: string; samples?: import('./alignment').Sample[] }
export interface Sheet { enabled?: boolean; online?: boolean; singing?: boolean; cues?: Cue[] }

export function concertKey(s: Snapshot) {
  const { mediaToken, mountPoint, playlist } = s.source;
  return 'concert.v1.' + JSON.stringify([mediaToken, mediaToken === 'local-video' ? mountPoint : '', playlist,
    s.dvdTitle, playlist === 'bd-menu' ? Math.round(s.durationSeconds || 0) : null]);
}

function numberedSet(rows: string[]) {
  return rows.length > 1 && rows.every((line,i) =>
    Number(/^(\d+)[.、]\s+\S/.exec(line)?.[1]) === i+1);
}

function timedLine(line: string) {
  const match = /^(\[)?(?:(\d+):)?(\d+):(\d{2}(?:\.\d{1,3})?)(?:(\])|\s+|$)/.exec(line);
  if (!match || !!match[1] !== !!match[5]) return null;
  const [, , hours, minutes, seconds] = match;
  const start = Number(hours || 0) * 3600 + Number(minutes) * 60 + Number(seconds);
  return {
    title: line.slice(match[0].length).trim(),
    start,
    valid: Number.isFinite(start) && (!hours || Number(minutes) < 60) && Number(seconds) < 60,
  };
}

export function retimeLine(text: string, point: number, position: number) {
  const start = text.slice(0,point).lastIndexOf('\n') + 1;
  const end = text.indexOf('\n',point);
  const line = text.slice(start,end < 0 ? undefined : end);
  const prefix = numberedSet(text.split(/\r?\n/).map(t=>t.trim()).filter(Boolean))
    ? /^\s*\d+[.、]\s+/.exec(line)?.[0] ?? '' : '';
  const content = line.slice(prefix.length).trim();
  const replacement = prefix + stamp(position) + ' ' + (timedLine(content)?.title ?? content);
  return { text:text.slice(0,start) + replacement + (end < 0 ? '' : text.slice(end)), caret:start+replacement.length };
}

export function parseSet(text: string, duration: number): Cue[] {
  let last = -1;
  const rows = text.split(/\r?\n/).map(t => t.trim()).filter(Boolean);
  if (!rows.length || rows.length > 500) throw Error('请填写 1 至 500 行曲目。');
  const numbered = numberedSet(rows);
  return rows.map((line, index) => {
    if (numbered) line = line.replace(/^\d+[.、]\s+/,'');
    const match = timedLine(line);
    if (!match?.title && /^\[?\d+[:：]/.test(line)) throw Error('第 ' + (index + 1) + ' 行时间格式有误。');
    const title = match ? match.title : line;
    if (title.length > 250) throw Error('第 ' + (index + 1) + ' 行太长。');
    if (!match) return { title, start: null };
    const seconds = match.start;
    if (!match.valid || seconds <= last || (duration > 0 && seconds >= duration)) {
      throw Error('请检查第 ' + (index + 1) + ' 行时间，须递增且在片长内。');
    }
    last = seconds;
    return { title, start: seconds };
  });
}

export function stamp(t: number) {
  const ms = Math.round(t * 1000);
  return [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60]
    .map(n => String(n).padStart(2, '0')).join(':') + (ms % 1000 ? '.' + String(ms % 1000).padStart(3, '0') : '');
}

export function textFor(rows: Cue[]) {
  return rows.map(row => (row.start === null ? '' : stamp(row.start) + ' ') + row.title).join('\n');
}

// The text editor only exposes titles and millisecond timestamps. Never
// transfer recognition data by line index after an insertion or deletion.
export function editedSet(text: string, duration: number, original: Cue[]): Cue[] {
  const key = (row: Cue) => JSON.stringify([row.start === null ? null : stamp(row.start), row.title]);
  const previous = new Map<string, Cue | null>();
  for (const row of original) {
    const id = key(row);
    previous.set(id, previous.has(id) ? null : row);
  }
  return parseSet(text,duration).map(row => previous.get(key(row)) ?? row);
}

export function atTime(rows: Cue[], seconds: number) {
  for (let i = rows.length - 1; i >= 0; i--) if (rows[i].start !== null && rows[i].start! <= seconds) return i;
  return -1;
}

export function segments(rows: Cue[], duration: number): SegmentMark[] {
  const timed = rows.filter((row): row is Cue & { start: number } => row.start !== null && row.start < duration);
  if (timed.length && timed[0].start > 0) timed.unshift({ start: 0, title: '开场' });
  return timed.map((row, i) => ({ label: row.title, startSeconds: row.start,
    endSeconds: timed[i+1]?.start ?? duration }));
}

export function markRow(rows: Cue[], index: number, seconds: number) {
  const t = Math.floor(seconds * 1000) / 1000;
  if (rows.some((row,i) => row.start !== null && ((i < index && row.start >= t) || (i > index && row.start <= t)))) {
    throw Error('该位置与前后曲目冲突，请在编辑中调整。');
  }
  return rows.map((row,i) => i === index ? { ...row, start:t, detected:false, unnamed:false } : row);
}

// Require two consistent windows. Never move an existing boundary or overwrite a human title.
export function recordHit(rows: Cue[], hit: Hit, first: number): Cue[] {
  const index = atTime(rows, first);
  const active = rows[index];
  if (active?.songId === hit.id || active?.title === hit.title) return rows;
  const matches = rows.flatMap((r,i) => r.start === null && (r.songId === hit.id || r.title === hit.title) ? [i] : []);
  if (matches.length === 1 && matches[0] > index &&
      !rows.slice(index+1,matches[0]).some(row=>row.start !== null)) {
    const marked = markRow(rows, matches[0], first);
    return marked.map((r,i) => i === matches[0] ? {...r, detected:true, songId:hit.id} : r);
  }
  const cue = { title: hit.title, start:first, songId:hit.id, detected:true };
  if (active?.untitled && active.detected && first-active.start! < 30) {
    return rows.map((r,i) => i===index ? {...cue,start:r.start} : r);
  }
  if (active?.unnamed && active.start !== null) {
    return rows.map((r,i) => i === index ? { ...cue, start:active.start, detected:false } : r);
  }
  if (rows.some(row => !row.detected) || rows.length >= 500 ||
      (active && (active.mc ? first <= active.start! : first - active.start! < 20))) return rows;
  return [...rows.slice(0,index+1), cue, ...rows.slice(index+1)];
}
