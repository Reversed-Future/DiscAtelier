import { useState } from 'react';
import { createPortal } from 'react-dom';
import type { LibraryCopy } from '../../library/types';
import { useStaticArtwork } from '../../library/useStaticArtwork';
import { Modal } from '../../ui/Modal';
import { archiveDiscs } from './discs';
import '../../playback/discMaterial.css';
import './archiveDiscs.css';

function DiscFace({ url, status }: { url: string; status?: string }) {
  return <span className="archive-disc-face disc-surface has-disc-artwork" aria-hidden="true">
    <span className="disc-print">{url && <img src={url} alt="" draggable={false}/>}</span>
    <i className="audio-disc-material"/>
    {status && <span className="archive-disc-status">{status}</span>}
  </span>;
}

function DiscThumbnail({ disc }: { disc: ReturnType<typeof archiveDiscs>[number] }) {
  const { url, failed, loading } = useStaticArtwork('cover', disc.assetId);
  const [open, setOpen] = useState(false);
  const title = [disc.title, disc.name].filter(Boolean).join(' · ');
  const status = failed ? '读取失败' : '';
  return <>
    <button type="button" className="archive-disc" disabled={!url} aria-busy={loading}
      title={status ? title + ' · ' + status : title}
      aria-label={url ? '放大查看 ' + title : title + ' ' + status}
      onClick={() => setOpen(true)}>
      <DiscFace url={url} status={status}/>
      <strong>{disc.title}</strong>
      {disc.name && <small>{disc.name}</small>}
    </button>
    {open && url && createPortal(<Modal title={title} className="archive-disc-viewer" onClose={() => setOpen(false)}>
      {close => <button type="button" aria-label="收起碟面" onClick={() => void close()}>
        <DiscFace url={url}/>
      </button>}
    </Modal>, document.body)}
  </>;
}

export function ArchiveDiscs({ item }: { item: LibraryCopy }) {
  const discs = archiveDiscs(item);
  if (!discs.length) return null;
  return <section className="archive-discs" aria-label="碟片">
    <strong>碟片</strong>
    <div>{discs.map(disc => <DiscThumbnail key={disc.number} disc={disc}/>)}</div>
  </section>;
}
