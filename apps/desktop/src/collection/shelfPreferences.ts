import { statuses, type LibraryQuery } from '../library/types';

export interface ShelfDefaults { categoryId: string; tags: string[]; status: string | null }
const preferenceKey = 'discatelier.shelfDefaults.v1';
export function shelfDefaults(): ShelfDefaults {
  const initial = { categoryId: 'music', tags: [], status: null };
  try {
    const stored = JSON.parse(localStorage.getItem(preferenceKey) ?? 'null');
    if (!stored || typeof stored !== 'object') return initial;
    return {
      categoryId: stored.categoryId === 'video' ? 'video' : 'music',
      status: statuses.some(item => item.id === stored.status) ? stored.status : null,
      tags: Array.isArray(stored.tags) ? [...new Set<string>(stored.tags.filter((tag: unknown) => typeof tag === 'string' && tag.length > 0))] : [],
    };
  } catch { return initial; }
}
export function saveShelfDefaults(value: ShelfDefaults) {
  localStorage.setItem(preferenceKey, JSON.stringify(value));
}
export function shelfKey(query: LibraryQuery) {
  return JSON.stringify([query.categoryId, query.status, query.query, [...(query.tags ?? [])].sort(), query.artist ?? '']);
}

export function replaceShelfTag(tags: string[], original: string | null, replacement: string | null) {
  if (!original || !tags.includes(original)) return tags;
  return [...new Set(tags.flatMap(tag => tag === original ? (replacement ? [replacement] : []) : [tag]))];
}
