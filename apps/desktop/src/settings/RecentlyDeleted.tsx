import { LoadingIndicator } from '../ui/LoadingIndicator';
import { useEffect, useRef, useState } from 'react';
import { library, errorMessage } from '../library/gateway';
import type { DeletedCollection } from '../library/types';
import './recentlyDeleted.css';

const date = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });

export function RecentlyDeleted({ onBusy, onRecovered }: { onBusy(value: boolean): void; onRecovered(): void }) {
  const [items, setItems] = useState<DeletedCollection[] | null>(null);
  const [confirmation, setConfirmation] = useState<DeletedCollection[]>([]);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const pending = useRef(false);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    library.recentlyDeleted().then(rows => {
      if (!active) return;
      setItems(rows);
      if (rows.length) {
        const earliest = rows.reduce((a, b) => Math.min(a, b.expiresAt), Infinity);
        timer = setTimeout(() => setRevision(v => v + 1), Math.min(2147483647, Math.max(250, earliest * 1000 - Date.now() + 250)));
      }
    }).catch(cause => { if (active) setError(errorMessage(cause)); });
    return () => { active = false; clearTimeout(timer); };
  }, [revision]);

  async function change(restore: DeletedCollection | null) {
    if (pending.current || (!restore && !confirmation.length)) return;
    pending.current = true;
    setBusy(true); onBusy(true); setError(''); setNotice('');
    try {
      if (restore) {
        await library.restoreDeleted(restore.deletionId);
        onRecovered();
        setNotice(`已恢复「${restore.title}」`);
      } else {
        await library.purgeDeleted(confirmation.map(row => row.deletionId));
        setNotice('已永久删除所选收藏');
      }
    } catch (cause) { setError(errorMessage(cause)); }
    finally {
      setConfirmation([]); setRevision(v => v + 1);
      pending.current = false; setBusy(false); onBusy(false);
    }
  }

  return <div className="trash-settings">
    <div className="setting-row"><p className="setting-hint">删除的收藏保留 30 天，到期后自动清理。 <LoadingIndicator active={items === null && !error} label="正在读取最近删除的收藏"/></p>
      {!!items?.length && <button type="button" className="text-button" disabled={busy || !!confirmation.length} onClick={() => setConfirmation(items)}>清空最近删除</button>}
    </div>
    {confirmation.length > 0 && <div className="trash-confirm" role="group" aria-label="确认永久删除">
      <p>{confirmation.length === 1 ? `永久删除「${confirmation[0].title}」？` : `永久删除这 ${confirmation.length} 套收藏？`} 清理后只能从之前的整库备份恢复。</p>
      <div><button type="button" className="text-button" disabled={busy} autoFocus onClick={() => setConfirmation([])}>取消</button>
        <button type="button" className="solid-button" disabled={busy} onClick={() => void change(null)}>确认永久删除</button></div>
    </div>}
    {items?.map(row => <div className="trash-row" key={row.deletionId}>
      <div><div className="trash-title"><strong>{row.title}</strong><span>{row.categoryLabel}</span></div>
        {[row.editionLabel, row.acquiredAt, row.storageLocation].filter(Boolean).length > 0 && <small>{[row.editionLabel, row.acquiredAt, row.storageLocation].filter(Boolean).join(' · ')}</small>}
        <small>删除于 {date.format(row.deletedAt * 1000)} · 将于 {date.format(row.expiresAt * 1000)} 清理</small>
      </div>
      <div className="trash-actions"><button type="button" className="text-button" disabled={busy || !!confirmation.length} onClick={() => void change(row)}>恢复</button>
        <button type="button" className="text-button" disabled={busy || !!confirmation.length} onClick={() => setConfirmation([row])}>永久删除</button></div>
    </div>)}
    {items?.length === 0 && <p className="setting-hint">暂无最近删除的收藏</p>}
    {items === null && !error && <p className="setting-hint">正在读取…</p>}
    {notice && <p className="setting-hint" role="status">{notice}</p>}
    {error && <p className="form-error" role="alert">{error} <button className="text-button" onClick={() => { setError(''); setRevision(v => v + 1); }}>刷新</button></p>}
  </div>;
}
