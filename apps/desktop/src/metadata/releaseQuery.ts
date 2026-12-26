export type SearchMode = 'barcode' | 'catalog' | 'keyword' | 'release';

export function releaseId(text: string): string | undefined {
  return /^(?:https:\/\/musicbrainz\.org\/release\/)?([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\/?$/i.exec(text.trim())?.[1];
}

export function detectMode(value: string, mb: boolean): SearchMode {
  const query = value.trim();
  if (mb && releaseId(query)) return 'release';
  if (/^\d{8,14}$/.test(query)) return 'barcode';
  if (!mb && /^\d{1,7}$/.test(query)) return 'release';
  // Short alphanumeric artist names (U2, AKB48) need full-text search.
  if (/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(query) && /[A-Za-z]/.test(query)
      && /(?:[._/-]\d|\d{4})/.test(query)) return 'catalog';
  return 'keyword';
}
