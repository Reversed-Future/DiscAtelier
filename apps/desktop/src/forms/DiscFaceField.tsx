import { useState } from 'react';
import { MobileReceive, type MobilePayload } from '../mobile/MobileReceive';
import { errorMessage, library } from '../library/gateway';
import { useStaticArtwork } from '../library/useStaticArtwork';
import type { DiscAsset, MediumDraft } from '../library/types';
import { DiscFaceEditor } from './DiscFaceEditor';
import './disc-face.css';

function DiscSlot({ index, label, assetId, busy, onCapture, onRemove }: {
  index: number;
  label: string;
  assetId: string | null;
  busy: boolean;
  onCapture(): void;
  onRemove(): void;
}) {
  const artwork = useStaticArtwork('disc', assetId);
  return <div className="disc-face-row">
    <div className="disc-face-preview" data-empty={!artwork.url}>
      {artwork.url ? <img src={artwork.url} alt={`CD ${index + 1} 碟面`}/> : <span>NO<br/>DISC FACE</span>}
    </div>
    <div className="disc-face-body">
      <h3>{label} 碟面</h3>
      <p>{artwork.url ? '已保存。重新拍摄会替换这张 CD 的碟面。' : '手机拍下这张 CD 的真实碟面，回到电脑上调整。'}</p>
      <div className="disc-face-actions">
        <button type="button" className="text-button" disabled={busy} onClick={onCapture}>
          {busy ? '处理中…' : assetId ? '重新拍碟面' : '手机拍碟面'}
        </button>
        {assetId && <button type="button" className="text-button" disabled={busy} onClick={onRemove}>移除碟面</button>}
      </div>
    </div>
  </div>;
}

export function DiscFaceField({ editionId, media, assets, onChanged }: {
  editionId: string;
  media: MediumDraft[];
  assets: DiscAsset[];
  onChanged?(assets: DiscAsset[]): void;
}) {
  const [current, setCurrent] = useState(assets);
  const [mobileIndex, setMobileIndex] = useState<number | null>(null);
  const [draft, setDraft] = useState<{ discIndex: number; label: string; image: string } | null>(null);
  const [busyIndex, setBusyIndex] = useState<number | null>(null);
  const [error, setError] = useState('');
  const slots = media.map((medium, index) => ({ medium, discIndex: index + 1 })).filter(slot => slot.medium.carrierId === 'cd')
    .map((slot, cdIndex) => ({ ...slot, cdNumber: cdIndex + 1 }));
  const assetFor = (discIndex: number) => current.find(asset => asset.discIndex === discIndex)?.assetId || null;

  function receive(payload: MobilePayload) {
    if (payload.kind !== 'disc' || mobileIndex === null) return;
    const slot = slots.find(item => item.discIndex === mobileIndex);
    setError('');
    setMobileIndex(null);
    if (!slot) return;
    setDraft({ discIndex: mobileIndex, label: slot.medium.label || `CD ${slot.cdNumber}`, image: payload.image });
  }

  async function save(dataUrl: string) {
    if (!draft) return;
    const discIndex = draft.discIndex;
    setBusyIndex(discIndex);
    setError('');
    try {
      const id = await library.setDisc(editionId, discIndex, dataUrl);
      const next = [...current.filter(row => row.discIndex !== discIndex), { discIndex, assetId: id }]
        .sort((left, right) => left.discIndex - right.discIndex);
      setCurrent(next);
      onChanged?.(next);
      setDraft(null);
    } catch (cause) {
      const message = errorMessage(cause);
      setError(message);
      throw new Error(message);
    } finally {
      setBusyIndex(null);
    }
  }

  async function remove(discIndex: number) {
    if (busyIndex !== null) return;
    if (!confirm('移除这张 CD 已保存的碟面图？播放器会回退到专辑封面。')) return;
    setBusyIndex(discIndex);
    setError('');
    try {
      await library.removeDisc(editionId, discIndex);
      const next = current.filter(row => row.discIndex !== discIndex);
      setCurrent(next);
      onChanged?.(next);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusyIndex(null);
    }
  }

  if (!slots.length) return <p className="disc-face-empty">这张版本没有 CD 载体，不需要上传碟面。</p>;

  return <>
    <div className="disc-face-list">
      {slots.map(slot => <DiscSlot key={slot.discIndex}
        index={slot.discIndex}
        label={slot.medium.label || `CD ${slot.discIndex + 1}`}
        assetId={assetFor(slot.discIndex)}
        busy={busyIndex === slot.discIndex}
        onCapture={() => { setError(''); setMobileIndex(slot.discIndex); }}
        onRemove={() => void remove(slot.discIndex)}/>)}
    </div>
    {error && !draft && <p className="form-error" role="alert">{error}</p>}
    {mobileIndex !== null && <MobileReceive mode="disc" onClose={() => setMobileIndex(null)} onReceive={receive}/>}
    {draft && <DiscFaceEditor image={draft.image} label={draft.label}
      onCancel={() => { setDraft(null); setError(''); }} onSave={save}/>}
  </>;
}
