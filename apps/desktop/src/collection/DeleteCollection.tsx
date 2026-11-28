import { LoadingButton } from '../ui/LoadingIndicator';
import { useRef, useState } from 'react';
import type { LibraryCopy } from '../library/types';
import { library, errorMessage } from '../library/gateway';
import { Modal } from '../ui/Modal';

export function DeleteCollection({ item, onClose, onDeleted }: { item: LibraryCopy; onClose(): void; onDeleted(): Promise<void> }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const pending = useRef(false);
  async function remove() {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError('');
    try {
      await library.delete({ requestId: crypto.randomUUID(), id: item.id, expectedRevision: item.revision });
      await onDeleted(); onClose();
    } catch (cause) { setError(errorMessage(cause)); }
    finally { pending.current = false; setBusy(false); }
  }
  return <Modal title="删除收藏" onClose={onClose} busy={busy} className="confirm-dialog">
    <div className="confirm-copy"><h3>{item.edition.title}</h3>
      <p>这套收藏将移至「设置 → 收藏数据 → 最近删除」，30 天内可以恢复。</p>
      {error && <p className="form-error" role="alert">{error}</p>}
    </div>
    <div className="confirm-actions"><button className="text-button" disabled={busy} autoFocus onClick={onClose}>取消</button><LoadingButton className="solid-button" loading={busy} onClick={() => void remove()}>移至最近删除</LoadingButton></div>
  </Modal>;
}
