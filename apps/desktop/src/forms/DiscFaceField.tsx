import { useState } from 'react';
import { MobileReceive, type MobilePayload } from '../mobile/MobileReceive';
import { errorMessage, library } from '../library/gateway';
import { useStaticArtwork } from '../library/useStaticArtwork';
import { DiscFaceEditor } from './DiscFaceEditor';
import './disc-face.css';

export function DiscFaceField({ editionId, assetId, onSaved }: {
  editionId: string;
  assetId: string | null;
  onSaved(): void;
}) {
  const [current, setCurrent] = useState(assetId);
  const [mobile, setMobile] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [editor, setEditor] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const artwork = useStaticArtwork('disc', current);

  function receive(payload: MobilePayload) {
    if (payload.kind !== 'disc') return;
    setError('');
    setMobile(false);
    setDraft(payload.image);
    setEditor(true);
  }

  async function save(dataUrl: string) {
    setBusy(true);
    setError('');
    try {
      const id = await library.setDisc(editionId, dataUrl);
      setCurrent(id);
      setEditor(false);
      setDraft(null);
      onSaved();
    } catch (cause) {
      const message = errorMessage(cause);
      setError(message);
      throw new Error(message);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!current || busy) return;
    if (!confirm('移除这张版本已保存的碟面图？播放器会回退到封面。')) return;
    setBusy(true);
    setError('');
    try {
      await library.removeDisc(editionId);
      setCurrent(null);
      onSaved();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return <>
    <div className="disc-face-field">
      <div className="disc-face-preview" data-empty={!artwork.url}>
        {artwork.url ? <img src={artwork.url} alt="当前碟面"/> : <span>NO<br/>DISC FACE</span>}
      </div>
      <div className="disc-face-body">
        <div>
          <h3>播放器碟面</h3>
          <p>手机拍下这张唱片的真实碟面，照片会回到电脑上调整圆边和色彩；封面仍保留在收藏架。</p>
        </div>
        <div className="disc-face-actions">
          <button type="button" className="text-button" disabled={busy} onClick={() => setMobile(true)}>
            {busy ? '处理中…' : current ? '重新拍碟面' : '手机拍碟面'}
          </button>
          {current && <button type="button" className="text-button" disabled={busy} onClick={() => void remove()}>移除碟面</button>}
        </div>
        {error && !editor && <p className="form-error" role="alert">{error}</p>}
      </div>
    </div>
    {mobile && <MobileReceive mode="disc" onClose={() => setMobile(false)} onReceive={receive}/>}
    {editor && draft && <DiscFaceEditor image={draft} onCancel={() => { setEditor(false); setDraft(null); setError(''); }} onSave={save}/>}
  </>;
}
