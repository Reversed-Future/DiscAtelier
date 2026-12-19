import type { MergedEpisodeGroup } from '../video/mergedEpisodes';
import type { LocalBinding } from './localQueue';
import type { TrackTitle } from './match';
import { extension, VIDEO_EXTENSIONS } from './match.ts';

export function chapterOptions(groups: MergedEpisodeGroup[]): TrackTitle[] {
  let position = 0;
  return groups.flatMap(group => group.rows.map(row => {
    position++;
    const number = Number(row.number);
    const title = row.title || row.originalTitle || `第 ${row.number} 章`;
    return {
      number: Number.isInteger(number) && number > 0 && number <= 9999 ? number : position,
      position: row.number,
      title: groups.length > 1 && group.label ? `${group.label} · ${title}` : title,
      label: [group.label, row.number, title].filter(Boolean).join(' · '),
    };
  }));
}

/** A file belongs to one collection chapter. Older saves used the dropdown
 * position instead of the episode number, so accept a unique saved title too. */
export function chapterFiles(groups: MergedEpisodeGroup[], files: LocalBinding[], currentPath = '') {
  const rows = groups.flatMap(group => group.rows.map(row => ({ group, row })));
  const result = new Map<string, LocalBinding>();
  for (const file of files) {
    if (!file.episode || !VIDEO_EXTENSIONS.has(extension(file.path))) continue;
    const numbered = rows.filter(({row}) => Number(row.number) === file.episode);
    const marker = ` · 第 ${file.episode} 章 · `;
    const offset = file.label.indexOf(marker);
    const title = offset < 0 ? '' : file.label.slice(offset + marker.length);
    const named = title ? rows.filter(({group, row}) => [row.title, row.originalTitle, `第 ${row.number} 章`]
      .some(name => name && (title === name || title === `${group.label} · ${name}`))) : [];
    const exact = named.filter(ref => numbered.includes(ref));
    const matches = exact.length ? exact : named.length ? named : numbered;
    if (matches.length !== 1) continue;
    const key = matches[0].row.key;
    if (!result.has(key) || file.path === currentPath) result.set(key, file);
  }
  return result;
}
