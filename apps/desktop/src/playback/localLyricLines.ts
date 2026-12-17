import { shiftCue, type TimedText } from './lyricWords.ts';
import { readLrc, type LyricLine } from './lyrics.ts';
import type { LyricOrder } from './lyricOrder.ts';
import { lyricRoles } from './lyricOrderDetection.ts';

export function localLyricLines(text: string, preference: LyricOrder = 'auto') {
  const { timed, plain, offsetMs } = readLrc(text);
  const groups: { seconds: number; parts: string[]; cues: TimedText[] }[] = [];
  // Group before applying a negative offset, which can clamp distinct times to zero.
  for (const cue of timed) {
    const { seconds, text } = cue;
    if (groups.at(-1)?.seconds !== seconds) groups.push({ seconds, parts: [], cues: [] });
    const group = groups[groups.length - 1];
    if (text) { group.parts.push(text); group.cues.push(cue); }
  }
  const rolesFor = lyricRoles(groups.map(group => group.parts), preference);
  const lines: LyricLine[] = [];
  for (const group of groups) {
    const { parts, cues } = group;
    const roles = rolesFor(parts);
    if (!roles) {
      const unique = new Map<string, TimedText>();
      for (const cue of cues) if (!unique.has(cue.text) || cue.words) unique.set(cue.text, cue);
      if (!cues.length) unique.set('', { seconds: group.seconds, text: '' });
      for (const cue of unique.values()) lines.push({ ...shiftCue(cue, offsetMs), translation: '', romanization: '' });
      continue;
    }
    const original = shiftCue(cues[roles.indexOf('o')], offsetMs);
    const { text } = original;
    const translation = parts[roles.indexOf('t')] || '';
    const romanization = parts[roles.indexOf('r')] || '';
    lines.push({ ...original, translation: translation === text ? '' : translation,
      romanization: romanization === text || romanization === translation ? '' : romanization });
  }
  return { lines, plain };
}
