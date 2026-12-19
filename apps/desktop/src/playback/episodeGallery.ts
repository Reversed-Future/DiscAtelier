import { chapterFiles } from '../local/collectionEpisodes.ts';
import type { VideoMetadata, VideoWork } from '../video/gateway';
import { mergeEpisodes, type MergedEpisodeGroup } from '../video/mergedEpisodes.ts';
import { videoWorks } from '../video/sources.ts';
import { VIDEO_EXTENSIONS, extension } from '../local/match.ts';

export interface EpisodeBinding {
  copyId: string;
  path: string;
  label: string;
  episode?: number | null;
  track?: number | null;
}

export interface PlayerEpisode {
  key: string;
  copyId: string;
  path: string | null;
  number: number | null;
  badge: string;
  title: string;
  meta: string;
  stillUrl: string;
  groupLabel: string;
}

export const normalizePath = (path: string) => path.replace(/\\/g, '/').toLowerCase();

function episodeNumber(binding: EpisodeBinding) {
  return binding.episode !== null && binding.episode !== undefined && Number.isFinite(binding.episode)
    ? binding.episode
    : null;
}

/** Saved labels look like `作品名 · 第 3 章 · 分集标题`; keep the most specific part. */
export function localEpisodeTitle(binding: EpisodeBinding) {
  const detail = binding.label.split(' · ').slice(1).join(' · ');
  const stripped = detail.replace(/^第\s*\d+\s*[章轨集](?:\s*·\s*)?/, '').trim();
  if (stripped) return stripped;
  if (detail) return detail;
  const name = binding.path.split(/[\\/]/).pop() || binding.path;
  return name.replace(/\.[^.]+$/, '') || binding.label;
}

export function videoBindingsForCopy(bindings: EpisodeBinding[], copyId: string) {
  const seen = new Set<string>();
  return bindings
    .filter(binding => binding.copyId === copyId && (binding.episode ?? 0) > 0 && VIDEO_EXTENSIONS.has(extension(binding.path)))
    .filter(binding => {
      const key = normalizePath(binding.path);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((left, right) =>
      (episodeNumber(left) ?? Number.MAX_SAFE_INTEGER) - (episodeNumber(right) ?? Number.MAX_SAFE_INTEGER)
      || left.label.localeCompare(right.label, 'zh-CN')
      || left.path.localeCompare(right.path));
}

function workForGroup(group: MergedEpisodeGroup, works: VideoWork[]) {
  const [source, externalId] = group.key.split(':');
  return works.find(work => work.source === source && String(work.externalId) === externalId) || null;
}

function stillFor(row: { imageUrl?: string } | null, work: VideoWork | null) {
  if (row?.imageUrl) return row.imageUrl;
  const images = work?.images || [];
  const backdrop = images.find(image => image.kind === 'backdrop' && image.previewUrl)
    || images.find(image => image.kind === 'backdrop' && image.url);
  return backdrop?.previewUrl || backdrop?.url || work?.posterUrl || '';
}

export function buildPlayerEpisodes(metadata: VideoMetadata | null, bindings: EpisodeBinding[], currentPath: string): PlayerEpisode[] {
  const works = videoWorks(metadata);
  const groups = mergeEpisodes(works, metadata?.chapterLinks);
  const current = bindings.find(file => normalizePath(file.path) === normalizePath(currentPath));
  if (!current?.episode) return [];
  if (!groups.length) {
    // A manually numbered collection has no provider data. Never invent a
    // chapter from a file name, and show only one copy of each episode.
    const numbered = new Map<number, EpisodeBinding>();
    for (const file of bindings) {
      if (file.episode && (!numbered.has(file.episode) || file === current)) numbered.set(file.episode, file);
    }
    return [...numbered].sort(([a], [b]) => a - b).map(([number, file]) => ({
      key: normalizePath(file.path), copyId: file.copyId, path: file.path, number,
      badge: String(number).padStart(2, '0'),
      title: file.label.includes(` · 第 ${number} 章 · `) ? localEpisodeTitle(file) : `第 ${number} 集`,
      meta: '', stillUrl: '', groupLabel: '',
    }));
  }
  const files = chapterFiles(groups, bindings, current.path);
  const group = groups.find(entry => entry.rows.some(row => files.get(row.key) === current));
  if (!group) return [];
  const work = workForGroup(group, works);
  return group.rows.map(row => {
    const path = files.get(row.key)?.path ?? null;
    return {
      key: row.key, copyId: current.copyId, path,
      number: row.number && Number.isFinite(Number(row.number)) ? Number(row.number) : null,
      badge: row.number.padStart(2, '0'),
      title: row.title || row.originalTitle || `第 ${row.number} 集`,
      meta: [!path && '未关联', group.label, row.airDate, row.duration].filter(Boolean).join(' · '),
      stillUrl: stillFor(row, work), groupLabel: group.label,
    };
  });
}

export function currentEpisodeIndex(items: PlayerEpisode[], currentPath: string) {
  const key = normalizePath(currentPath);
  return items.findIndex(item => item.path && normalizePath(item.path) === key);
}
