import { useState } from 'react';
import { createPortal } from 'react-dom';
import type { LibraryCopy } from '../../library/types';
import { useStaticArtwork } from '../../library/useStaticArtwork';
import { downloadActions } from '../../library/imageExport';
import { setContextActions } from '../../ui/contextActions';
import { Modal } from '../../ui/Modal';
import { Icon } from '../../ui/Icon';
import { DiscFaceEditor } from '../../forms/DiscFaceEditor';
import { savedInput } from '../../forms/discInput';
import { library } from '../../library/gateway';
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

type Props = { item: LibraryCopy; onSaved(): Promise<void> };

function DiscThumbnail({ disc, item, onSaved }: Props & { disc: ReturnType<typeof archiveDiscs>[number] }) {
  const { url, failed, loading } = useStaticArtwork('cover', disc.assetId);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const asset = item.discAssets.find(row => row.discIndex === disc.number);
  const title = [disc.title, disc.name].filter(Boolean).join(' · ');
  const edit = () => setEditing(true);
  const actions = [
    { label: '编辑碟面', run: edit },
    ...downloadActions('disc', title + ' · ' + item.edition.title, disc),
  ];
  const status = failed ? '读取失败' : '';
  return <div className="archive-disc-slot">
    <button type="button" className="archive-disc" disabled={!url} aria-busy={loading}
      title={status ? title + ' · ' + status : title}
      aria-label={url ? '放大查看 ' + title : title + ' ' + status}
      onContextMenu={e => url && setContextActions(e, actions)} onClick={() => setOpen(true)}>
      <DiscFace url={url} status={status}/>
      <strong>{disc.title}</strong>
      {disc.name && <small>{disc.name}</small>}
    </button>
    {url && <button type="button" className="archive-disc-edit icon-button" title="编辑碟面"
      aria-label={'编辑碟面 · ' + title} onClick={edit}><Icon name="edit"/></button>}
    {open && url && createPortal(<Modal title={title} className="archive-disc-viewer" onClose={() => setOpen(false)}>
      {close => <>
        <button type="button" aria-label="收起碟面" onContextMenu={e => setContextActions(e, actions)} onClick={() => void close()}>
          <DiscFace url={url}/>
        </button>
        <button type="button" className="text-button" onClick={edit}>编辑碟面</button>
      </>}
    </Modal>, document.body)}
    {editing && asset && createPortal(<DiscFaceEditor input={savedInput(asset)} label={title}
      onCancel={() => setEditing(false)}
      persist={async face => {
        const discFaces = item.edition.media.map((_, index) => {
          if (index + 1 === disc.number) return face;
          const keep = item.discAssets.find(row => row.discIndex === index + 1);
          return keep ? { action: 'keep' as const, assetId: keep.assetId, discIndex: keep.discIndex } : null;
        });
        await library.updateEdition({
          edition: item.edition, editionId: item.editionId, expectedRevision: item.editionRevision,
          discFaces, requestId: crypto.randomUUID(), cover: { action: 'keep' }, model: { action: 'keep' },
        });
      }}
      onSave={() => { setEditing(false); setOpen(false); void onSaved(); }}/>, document.body)}
  </div>;
}

export function ArchiveDiscs({ item, onSaved }: Props) {
  const discs = archiveDiscs(item);
  if (!discs.length) return null;
  return <section className="archive-discs" aria-label="碟片">
    <strong>碟片</strong>
    <div>{discs.map(disc => <DiscThumbnail key={disc.number} disc={disc} item={item} onSaved={onSaved}/>)}</div>
  </section>;
}
