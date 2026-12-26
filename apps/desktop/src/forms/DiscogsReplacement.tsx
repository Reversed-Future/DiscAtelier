import { useEffect, useState } from 'react';
import type { EditionDraft } from '../library/types';
import { discogs, type EditionContent, type ImportPreview, type ReleaseSource } from '../metadata/gateway';
import { DiscogsBrowser } from '../metadata/DiscogsBrowser';
import { IntegrationSettings } from '../integrations/IntegrationSettings';
import { DiscogsSettings } from '../metadata/DiscogsSettings';
import { Modal } from '../ui/Modal';

export interface DiscogsDraft { preview: ImportPreview; content: EditionContent }

export function DiscogsReplacement({ provider, editionId, edition, onApply, onClose }: {
  provider: ReleaseSource; editionId?: string; edition: EditionDraft;
  onApply(value: DiscogsDraft): void; onClose(): void;
}) {
  const [settings, setSettings] = useState(false), [configured, setConfigured] = useState(false), [busy, setBusy] = useState(false);
  useEffect(() => { if (settings && provider === 'Discogs') void discogs.configured().then(setConfigured).catch(() => {}); }, [settings, provider]);
  return <><DiscogsBrowser provider={provider} categoryId={edition.categoryId} replacing={!!editionId}
    initialQuery={[edition.title.trim(), edition.creator.trim()].filter(Boolean).join(' ')} onClose={onClose} onSettings={() => setSettings(true)}
    onSelect={(preview, release) => {
      if (editionId && preview.existing && preview.existing.editionId !== editionId) {
        throw new Error('这个发行已关联另一版本，请选择其他发行。');
      }
      onApply({ preview, content: {
        genres: release.genres, styles: release.styles, tracks: release.tracklist, credits: release.extraartists,
        companies: release.companies, notes: release.notes, detailsLoaded: true,
      } });
    }}/>
  {settings && <Modal title={provider + " 设置"} onClose={() => setSettings(false)} busy={busy} className="catalog-settings">
    {provider === 'MusicBrainz' ? <IntegrationSettings kind="musicbrainz" onBusy={setBusy}/> : <DiscogsSettings configured={configured} onConfigured={setConfigured} onBusy={setBusy}/>}
  </Modal>}</>;
}
