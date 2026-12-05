import { Modal } from '../ui/Modal';
import type { usePlaybackConfirmation } from './usePlaybackConfirmation';

export function PlaybackSwitchDialog({ confirmation }: { confirmation: ReturnType<typeof usePlaybackConfirmation> }) {
  if (confirmation.title === null) return null;
  return <Modal title="切换播放" className="confirm-dialog" onClose={() => confirmation.answer(false)}>
    {close => <>
      <div className="confirm-copy"><h3>{confirmation.title}</h3><p>停止当前播放，并播放所选内容？</p></div>
      <div className="confirm-actions">
        <button type="button" className="text-button" autoFocus onClick={() => void close()}>取消</button>
        <button type="button" className="solid-button" onClick={() => void close(() => confirmation.answer(true))}>停止并播放</button>
      </div>
    </>}
  </Modal>;
}
