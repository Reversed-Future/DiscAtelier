import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence } from 'motion/react';
import { SwitchPane } from '../ui/SwitchPane';
import { MobileReceive, type MobilePayload } from '../mobile/MobileReceive';
import { useStaticArtwork } from '../library/useStaticArtwork';
import type { DiscAsset, DiscFace, MediumDraft } from '../library/types';
import { downloadActions } from '../library/imageExport';
import { Icon } from '../ui/Icon';
import { draftInput, type DiscInput } from './discInput';
import '../playback/discMaterial.css';
import { openContextActions, setContextActions } from '../ui/contextActions';
import { DiscFaceEditor } from './DiscFaceEditor';
import { readPurchaseImage } from './purchase/images';
import { errorMessage } from '../library/gateway';
import { isOpticalCarrier } from '../metadata/discStructure';
import { carrierName } from '../metadata/physicalDiscs';
import './disc-face.css';

function DiscSlot({ label, name, number, face, onEdit, onCapture, onRemove, onFile, onBusy }: {
  name: string; number?: number;
  label: string; face: DiscFace | null; onEdit(): void; onCapture(): void; onRemove(): void;
  onFile(image: string): void; onBusy(value: boolean): void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  async function upload(file: File) {
    setError('');
    onBusy(true);
    try {
      const image = await readPurchaseImage(file);
      onFile(image.dataUrl);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      onBusy(false);
    }
  }
  const artwork = useStaticArtwork('cover', face?.action === 'keep' ? face.assetId : null);
  const url = face && face.action !== 'keep' ? face.dataUrl : artwork.url;
  const choose = () => input.current?.click();
  const actions = [
    ...(face ? [{ label: '编辑碟面', run: onEdit }] : []),
    { label: face ? '更换图片' : '上传碟面', run: choose },
    { label: '手机拍碟面', run: () => { setError(''); onCapture(); } },
    ...downloadActions('disc', label, face),
    ...(face ? [{ label: '移除碟面', separator: true, run: onRemove }] : []),
  ];
  const action = face ? '编辑碟面' : '上传碟面';
  return <div className="disc-face-row" onContextMenu={event => setContextActions(event, actions)}>
    <input hidden type="file" ref={input} accept="image/png,image/jpeg,image/webp" aria-label={label + ' 碟面照片'}
      onChange={event => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (file) void upload(file);
      }}/>
    <button type="button" className="disc-face-preview disc-surface has-disc-artwork" title={action}
      aria-label={action + ' · ' + label} onClick={face ? onEdit : choose}>
      <span className="disc-print">
        <AnimatePresence initial={false}>
          {url && <SwitchPane key={url} className="disc-face-thumbnail"><img src={url} draggable={false} alt=""/></SwitchPane>}
        </AnimatePresence>
      </span>
      <i className="audio-disc-material"/>
      <span className="disc-face-icon" data-empty={!face}><Icon name={face ? 'edit' : 'plus'}/></span>
    </button>
    <div className="disc-face-caption">
      {number && <span className="disc-face-number">{String(number).padStart(2, '0')}</span>}
      <strong title={label}>{name}</strong>
      <button className="icon-button" type="button" aria-haspopup="menu" aria-label={label + ' 碟面操作'}
        onClick={event => openContextActions(event.currentTarget, actions)}><Icon name="more"/></button>
    </div>
    {(error || artwork.failed) && <p className="form-error" role="alert">{error || '碟面读取失败'}</p>}
  </div>;
}

interface Slot { index: number; label: string }

export interface DiscFaceDraft {
  saved?: DiscAsset[];
  faces: (DiscFace | null)[];
  onChange(next: (DiscFace | null)[]): void;
  onBusy(value: boolean): void;
}

export function DiscFaceField({ media, index: activeIndex, saved, faces, onChange, onBusy }: DiscFaceDraft & {
  media: MediumDraft[]; index?: number;
}) {
  const [mobile, setMobile] = useState<Slot | null>(null);
  const [draft, setDraft] = useState<(Slot & { input: DiscInput }) | null>(null);
  const slots = media.flatMap((medium, index) => {
    if (!isOpticalCarrier(medium.carrierId) || (activeIndex !== undefined && index !== activeIndex)) return [];
    const name = medium.label.trim() || carrierName(medium);
    return [{ index, name, label: media.length > 1 ? `Disc ${index + 1} · ${name}` : name }];
  });

  function receive(payload: MobilePayload) {
    if (payload.kind !== 'disc' || !mobile) return;
    setDraft({ ...mobile, input: { image: payload.image } });
    setMobile(null);
  }

  function change(index: number, face: DiscFace | null) {
    onChange(faces.map((old, i) => i === index ? face : old));
    setDraft(null);
  }

  if (!slots.length) return null;
  return <>
    <div className="disc-face-list">
      {slots.map(slot => <DiscSlot key={slot.index} label={slot.label} name={slot.name}
        number={media.length > 1 ? slot.index + 1 : undefined} face={faces[slot.index]}
        onBusy={onBusy} onFile={image => setDraft({ ...slot, input: { image } })}
        onEdit={() => {
          const face = faces[slot.index];
          if (face) setDraft({ ...slot, input: draftInput(face, saved) });
        }}
        onCapture={() => setMobile(slot)} onRemove={() => change(slot.index, null)}/>)}
    </div>
    {mobile && createPortal(<MobileReceive mode="disc" onClose={() => setMobile(null)} onReceive={receive}/>, document.body)}
    {draft && createPortal(<DiscFaceEditor input={draft.input} label={draft.label} onCancel={() => setDraft(null)}
      onSave={face => change(draft.index, face)}/>, document.body)}
  </>;
}
