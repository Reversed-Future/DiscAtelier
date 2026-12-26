import type { EditionSource } from '../library/types';

export function SourceBinding({ source, detached, onChange }: {
  source: EditionSource | null; detached: boolean; onChange(value: boolean): void;
}) {
  if (!source || (source.providerId !== 'discogs' && source.providerId !== 'musicbrainz')) return null;
  const provider = source.providerId === 'musicbrainz' ? 'MusicBrainz' : 'Discogs';
  return <button type="button" className="text-button source-binding" aria-label={detached ? '撤销解除' : '解除数据源绑定'}
    onClick={() => onChange(!detached)}
    title={detached ? '保存后解除绑定，保留现有资料' : provider + ' #' + source.externalId + ' · 解除绑定后保留现有资料'}>
    <span aria-hidden={detached}>解除数据源绑定</span>
    <span aria-hidden={!detached}>撤销解除</span>
    <small aria-hidden="true">{provider}</small>
  </button>;
}
