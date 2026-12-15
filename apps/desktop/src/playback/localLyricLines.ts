import { cueSeconds, readLrc, type LyricLine } from './lyrics.ts';
import type { LyricOrder } from './lyricOrder.ts';
import { lyricRoles } from './lyricOrderDetection.ts';

export function localLyricLines(text: string, preference: LyricOrder = 'auto') {
  const { timed, plain, offsetMs } = readLrc(text);
  const groups: { seconds: number; parts: string[] }[] = [];
  // Group before applying a negative offset, which can clamp distinct times to zero.
  for (const { seconds, text } of timed) {
    if (groups.at(-1)?.seconds !== seconds) groups.push({ seconds, parts: [] });
    const parts = groups[groups.length - 1].parts;
    if (text) parts.push(text);
  }
  const rolesFor = lyricRoles(groups.map(group => group.parts), preference);
  const lines: LyricLine[] = [];
  for (const group of groups) {
    const seconds = cueSeconds(group.seconds, offsetMs);
    const { parts } = group;
    const roles = rolesFor(parts);
    if (!roles) {
      for (const text of new Set(parts.length ? parts : [''])) lines.push({ seconds, text, translation: '', romanization: '' });
      continue;
    }
    const text = parts[roles.indexOf('o')];
    const translation = parts[roles.indexOf('t')] || '';
    const romanization = parts[roles.indexOf('r')] || '';
    lines.push({ seconds, text, translation: translation === text ? '' : translation,
      romanization: romanization === text || romanization === translation ? '' : romanization });
  }
  return { lines, plain };
}
