import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence } from 'motion/react';
import { SwitchPane } from '../ui/SwitchPane';
import { MobileReceive, type MobilePayload } from '../mobile/MobileReceive';
import { useStaticArtwork } from '../library/useStaticArtwork';
import type { DiscFace, MediumDraft } from '../library/types';
import { DiscFaceEditor } from './DiscFaceEditor';
import { readPurchaseImage } from './purchase/images';
import { errorMessage } from '../library/gateway';
import { isOpticalCarrier } from '../metadata/discStructure';
import { carrierName } from '../metadata/physicalDiscs';
import './disc-face.css';

function DiscSlot({ label, face, onCapture, onRemove, onFile, onBusy }: {
  label: string; face: DiscFace | null; onCapture(): void; onRemove(): void;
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
  const url = face?.action === 'replace' ? face.dataUrl : artwork.url;
  return <div className="disc-face-row">
    <div className="disc-face-preview">
      <AnimatePresence initial={false}>
        {url && <SwitchPane key="image" className="disc-face-thumbnail"><img src={url} alt={label + ' 碟面'}/></SwitchPane>}
      </AnimatePresence>
    </div>
    <div className="disc-face-body">
      <h3>{label} 碟面</h3>
      <p>{face ? '碟面随版本保存，收藏封面不变。' : '选择印刷面照片，点选内外圈进行矫正。'}</p>
      <div className="disc-face-actions">
        <input hidden type="file" ref={input} accept="image/png,image/jpeg,image/webp" aria-label={label + ' 碟面照片'}
          onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void upload(file);
          }}/>
        <button type="button" className="text-button" onClick={() => input.current?.click()}>{face ? '更换图片' : '上传碟面'}</button>
        <button type="button" className="text-button" onClick={() => { setError(''); onCapture(); }}>{face ? '重新拍碟面' : '手机拍碟面'}</button>
        {face && <button type="button" className="text-button" onClick={onRemove}>移除碟面</button>}
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
    </div>
  </div>;
}

interface Slot { index: number; label: string }

export interface DiscFaceDraft {
  faces: (DiscFace | null)[];
  onChange(next: (DiscFace | null)[]): void;
  onBusy(value: boolean): void;
}

export function DiscFaceField({ media, index: activeIndex, faces, onChange, onBusy }: DiscFaceDraft & {
  media: MediumDraft[]; index?: number;
}) {
  const [mobile, setMobile] = useState<Slot | null>(null);
  const [draft, setDraft] = useState<(Slot & { image: string }) | null>(null);
  const slots = media.flatMap((medium, index) => {
    if (!isOpticalCarrier(medium.carrierId) || (activeIndex !== undefined && index !== activeIndex)) return [];
    const name = medium.label.trim() || carrierName(medium);
    return [{ index, label: media.length > 1 ? `Disc ${index + 1} · ${name}` : name }];
  });

  function receive(payload: MobilePayload) {
    if (payload.kind !== 'disc' || !mobile) return;
    setDraft({ ...mobile, image: payload.image });
    setMobile(null);
  }

  function change(index: number, face: DiscFace | null) {
    onChange(faces.map((old, i) => i === index ? face : old));
    setDraft(null);
  }

  if (!slots.length) return null;
  return <>
    <div className="disc-face-list">
      {slots.map(slot => <DiscSlot key={slot.index} label={slot.label} face={faces[slot.index]}
        onBusy={onBusy} onFile={image => setDraft({ ...slot, image })}
        onCapture={() => setMobile(slot)} onRemove={() => change(slot.index, null)}/>)}
    </div>
    {mobile && createPortal(<MobileReceive mode="disc" onClose={() => setMobile(null)} onReceive={receive}/>, document.body)}
    {draft && createPortal(<DiscFaceEditor image={draft.image} label={draft.label} onCancel={() => setDraft(null)}
      onSave={dataUrl => change(draft.index, { action: 'replace', dataUrl })}/>, document.body)}
  </>;
}
