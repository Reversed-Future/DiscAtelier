import { useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence } from 'motion/react';
import { SwitchPane } from '../ui/SwitchPane';
import { MobileReceive, type MobilePayload } from '../mobile/MobileReceive';
import { useStaticArtwork } from '../library/useStaticArtwork';
import type { DiscFace, MediumDraft } from '../library/types';
import { DiscFaceEditor } from './DiscFaceEditor';
import './disc-face.css';

function DiscSlot({ label, face, onCapture, onRemove }: {
  label: string; face: DiscFace | null; onCapture(): void; onRemove(): void;
}) {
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
      <p>{face ? '播放时显示碟面，收藏架保留封面。' : '手机拍摄，在电脑上调整碟面。'}</p>
      <div className="disc-face-actions">
        <button type="button" className="text-button" onClick={onCapture}>{face ? '重新拍碟面' : '手机拍碟面'}</button>
        {face && <button type="button" className="text-button" onClick={onRemove}>移除碟面</button>}
      </div>
    </div>
  </div>;
}

interface Slot { index: number; label: string }

export function DiscFaceField({ media, faces, onChange }: {
  media: MediumDraft[]; faces: (DiscFace | null)[]; onChange(next: (DiscFace | null)[]): void;
}) {
  const [mobile, setMobile] = useState<Slot | null>(null);
  const [draft, setDraft] = useState<(Slot & { image: string }) | null>(null);
  const slots = media.map((medium, index) => ({ medium, index })).filter(row => row.medium.carrierId === 'cd')
    .map(({ medium, index }, cd) => ({ index, label: medium.label || `CD ${cd + 1}` }));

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
        onCapture={() => setMobile(slot)} onRemove={() => change(slot.index, null)}/>)}
    </div>
    {mobile && createPortal(<MobileReceive mode="disc" onClose={() => setMobile(null)} onReceive={receive}/>, document.body)}
    {draft && createPortal(<DiscFaceEditor image={draft.image} label={draft.label} onCancel={() => setDraft(null)}
      onSave={dataUrl => change(draft.index, { action: 'replace', dataUrl })}/>, document.body)}
  </>;
}
