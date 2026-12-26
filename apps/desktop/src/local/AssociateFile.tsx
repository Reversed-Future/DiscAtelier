import { useState } from 'react';
import { errorMessage } from '../library/gateway';
import { Modal } from '../ui/Modal';
import { Select } from '../ui/Select';
import type { LocalBinding } from './localQueue';
import type { TrackTitle } from './match';
import { discText, trackOption } from './positionLabels';

export function assignPosition(file: LocalBinding, album: string, video: boolean, number: number | null, title: string, disc: string | null) {
  const medium = !video && number ? disc : null;
  const position = number ? `第 ${number} ${video ? '章' : '轨'}` : '';
  return {
    ...file, episode: video ? number : null, track: video ? null : number, disc: medium,
    label: [album, discText(medium), position, number && title].filter(Boolean).join(' · '),
  };
}

export function AssociateFile({ file, album, video, tracks, onClose, onSave }: {
  file: LocalBinding; album: string; video: boolean; tracks: TrackTitle[];
  onClose(): void; onSave(value: LocalBinding): Promise<void>;
}) {
  const [choice, setChoice] = useState('');
  const [manual, setManual] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const title = video ? '关联章节' : '关联歌曲';
  const track = choice ? tracks[Number(choice)] : null;
  const number = tracks.length ? track?.number : Number(manual);
  const valid = !!number && Number.isInteger(number) && number > 0 && number <= 9999;
  const associated = !!(video ? file.episode : file.track);
  async function save(close: (after: () => void) => Promise<void>, clear = false) {
    if (busy || (!clear && !valid)) return;
    setBusy(true); setError('');
    try {
      await onSave(assignPosition(file, album, video, clear ? null : number!, track?.title || '', track?.disc || null));
      await close(onClose);
    } catch (cause) { setBusy(false); setError(errorMessage(cause)); }
  }
  return <Modal title={title} hasChanges={() => !!(choice || manual)} onClose={onClose} busy={busy} className="local-associate">
    {close => <>
      <p className="setting-hint" title={file.path}>{file.path.split(/[\\/]/).pop()}</p>
      {tracks.length ? <Select label={title} value={choice} disabled={busy} onChange={setChoice}
        options={[{id:'', label:video ? '选择收藏中的章节' : '选择收藏中的歌曲'}, ...tracks.map(trackOption)]}/> :
        <label>{video ? '章节号' : '轨号'}<input type="number" min="1" max="9999" value={manual} disabled={busy}
          onChange={event => setManual(event.target.value)}/></label>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="settings-actions">
        {associated && <button className="text-button" disabled={busy} onClick={() => void save(close, true)}>解除关联</button>}
        <button className="text-button" disabled={busy} onClick={() => void close()}>取消</button>
        <button className="solid-button" disabled={busy || !valid} onClick={() => void save(close)}>保存关联</button>
      </div>
    </>}
  </Modal>;
}
