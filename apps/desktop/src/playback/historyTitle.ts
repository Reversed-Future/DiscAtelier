import type { HistoryEntry } from './gateway';
import { playbackSource } from './playbackSource.ts';

export function historyTitle(row: HistoryEntry) {
  const { kind, audio } = playbackSource(row.source);
  const collection = row.collectionTitle?.trim();
  const label = row.source.label.trim();
  const title = row.title.trim();
  if (kind === 'local') {
    if (!collection) return label || title;
    if (label.startsWith(collection + ' · ')) return label;
    return joinTitle(collection, label && label !== collection ? label : title);
  }
  if (!collection) return title || label;
  if (kind === 'online') return joinTitle(collection, title || label);
  const disc = joinTitle(collection, row.discLabel?.trim());
  return audio && title !== label ? joinTitle(disc, title) : disc;
}

function joinTitle(first: string, second?: string) {
  return second && second !== first ? first + ' · ' + second : first;
}
