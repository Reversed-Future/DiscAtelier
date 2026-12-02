const recentKey = 'discatelier.recentArtists.v1';

export function recentArtists(): string[] {
  try {
    const names: unknown = JSON.parse(localStorage.getItem(recentKey) ?? '[]');
    return Array.isArray(names) ? [...new Set(names.filter((name): name is string => typeof name === 'string' && !!name))].slice(0, 5) : [];
  } catch { return []; }
}

export function rememberArtist(name: string) {
  if (!name) return;
  try { localStorage.setItem(recentKey, JSON.stringify([name, ...recentArtists().filter(item => item !== name)].slice(0, 5))); }
  catch { /* Searching still works when preferences cannot be saved. */ }
}

function searchable(name: string) {
  const normalized = name.normalize('NFKC').toLowerCase().trim();
  return normalized.replace(/[\p{P}\p{Z}\s]+/gu, '') || normalized;
}

export function artistIndex(artists: string[]) {
  return artists.map(name => ({ name, key: searchable(name) }));
}

export function artistRows(index: ReturnType<typeof artistIndex>, recent: string[], text: string) {
  const key = searchable(text);
  if (key) {
    const hits = index.filter(row => row.key.includes(key));
    const rank = (value: string) => value === key ? 0 : value.startsWith(key) ? 1 : 2;
    return hits.sort((a, b) => rank(a.key) - rank(b.key)).map(row => ({ name: row.name, group: '' }));
  }
  const available = new Set(index.map(row => row.name));
  const first = recent.filter(name => available.has(name));
  return [{ name: '', group: '' }, ...first.map(name => ({ name, group: '最近选择' })),
    ...index.filter(row => !first.includes(row.name)).map(row => ({ name: row.name, group: '歌手列表' }))];
}
