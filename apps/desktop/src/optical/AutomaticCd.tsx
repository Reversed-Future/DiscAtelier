import { useEffect, useRef, useState } from 'react';
import { errorMessage } from '../library/gateway';
import { collectionDisc } from '../playback/collectionDiscGateway';
import { Icon } from '../ui/Icon';
import { Modal } from '../ui/Modal';
import { excludedTitleMatches, notifyOpticalBinding } from './cdAssociation';
import { matchCd, type CdChoice, type CdEdition } from './cdMatch';
import { optical, type OpticalMedium } from './gateway';
import { useCdMetadata } from './useCdMetadata';
import '../playback/cdDiscSwitch.css';

interface Props {
  mount: string; medium: OpticalMedium; linkedId?: string; interactive: boolean; playing: boolean;
}

// Mounted once per inserted TOC and collection binding. Neither the drive
// panel nor moving playback to the background should start another write.
export function AutomaticCd(props: Props) {
  const { medium, linkedId } = props;
  const [editions, setEditions] = useState<CdEdition[]>([]);
  useEffect(() => {
    let live = true;
    void optical.cdCatalog(medium.token).then(rows => {
      if (live) setEditions(rows);
    }).catch(() => { /* The drive panel still supports manual association. */ });
    return () => { live = false; };
  }, [medium.token, linkedId]);
  return editions.length ? <IdentifyCd {...props} editions={editions}/> : null;
}

function IdentifyCd({ mount, medium, linkedId, interactive, playing, editions }: Props & { editions: CdEdition[] }) {
  const metadata = useCdMetadata(mount, medium.token);
  const [choices, setChoices] = useState<CdChoice[]>([]);
  const [error, setError] = useState('');
  const [search, setSearch] = useState(false);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const started = useRef(false);
  const writing = useRef(false);

  async function save(choice: CdChoice, close?: () => Promise<void>) {
    if (writing.current || excludedTitleMatches.has(medium.token)) return;
    writing.current = true;
    setBusy(true);
    setError('');
    try {
      const { copyId, revision } = choice.edition;
      await collectionDisc.assign(copyId, choice.key, mount, medium.token, medium.playlists[0],
        { revision, linked: !!linkedId });
      await close?.();
      notifyOpticalBinding();
    } catch (cause) {
      if (!close) setChoices([choice]);
      setError(errorMessage(cause));
      writing.current = false;
      setBusy(false);
    }
  }

  useEffect(() => {
    if (started.current || metadata.loading || excludedTitleMatches.has(medium.token)) return;
    started.current = true;
    const result = matchCd(editions, medium.tracks, metadata.tracks, linkedId);
    if (result.automatic) {
      void save(result.automatic);
    } else {
      setSearch(result.search);
      setChoices(result.choices);
    }
  }, [metadata.loading, metadata.tracks, editions, medium, linkedId]);

  if (!interactive || (search && !playing) || !choices.length || excludedTitleMatches.has(medium.token)) return null;
  const oneCopy = choices.every(c => c.edition.copyId === choices[0].edition.copyId);
  const term = query.trim().toLowerCase();
  const visible = !term ? choices : choices.filter(({ edition, name }) =>
    edition.catalogNumber.includes(query.trim()) || [edition.title, edition.creator, edition.editionLabel, name]
      .some(value => value.toLowerCase().includes(term)));
  return <Modal className="cd-disc-switch" title="选择当前 CD" busy={busy} onClose={() => setChoices([])}>
    {close => <>
      {choices.length > 6 && <input className="cd-match-search" aria-label="搜索收藏" placeholder="搜索收藏"
        value={query} onChange={event => setQuery(event.target.value)}/>}
      <div className="cd-switch-list" role="group" aria-label="对应碟片">
        {!visible.length && <p className="setting-hint">没有匹配的收藏</p>}
        {visible.map(choice => {
          const { edition, key, rows, number } = choice;
          const label = oneCopy && linkedId ? choice.name : [edition.title, edition.creator, edition.editionLabel, edition.catalogNumber].filter(Boolean).join(' · ');
          const detail = label && label !== 'CD' ? label : rows[0]?.title || edition.title;
          return <button type="button" key={JSON.stringify([edition.copyId, key])} disabled={busy}
            onClick={() => void save(choice, close)}>
            <Icon name="disc"/><strong>Disc {number} · {detail}</strong>
            <small>{rows.length ? `${rows.length} 首` : ''}</small>
          </button>;
        })}
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
    </>}
  </Modal>;
}
