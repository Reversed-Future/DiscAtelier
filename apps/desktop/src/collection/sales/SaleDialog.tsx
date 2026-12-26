import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { currencies, type CopyDraft } from '../../library/types';
import { formatPrice, parsePrice, priceInput } from '../../library/money';
import { errorMessage } from '../../library/gateway';
import { Modal } from '../../ui/Modal';
import { useDraftChanges } from '../../ui/useEditorGuard';
import { dateValue } from '../../ui/calendar';
import { DatePicker } from '../../ui/DatePicker';
import { Select } from '../../ui/Select';
import { LoadingButton } from '../../ui/LoadingIndicator';
import './sales.css';

export function SaleDialog({ title, copy, undo, draft, purchaseAmount, onClose, onSave }: {
  title: string; copy: CopyDraft; undo?: boolean; draft?: boolean; purchaseAmount?: string;
  onClose(): void; onSave(next: CopyDraft): Promise<void>;
}) {
  const [date, setDate] = useState(() => copy.sale?.soldAt ?? dateValue(new Date()));
  const [currency, setCurrency] = useState(copy.sale?.currency ?? copy.currency);
  const [amount, setAmount] = useState(() => priceInput(copy.sale?.amountMinor ?? null, currency));
  const [platform, setPlatform] = useState(copy.sale?.platform ?? '');
  const [notes, setNotes] = useState(copy.sale?.notes ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const heading = undo ? '撤销已出' : copy.sale ? '编辑出手记录' : '标记为已出';
  const hasChanges = useDraftChanges({ date, currency, amount, platform, notes });
  async function save(close: (after: () => void) => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setError(''); setBusy(true);
    try {
      const { sale: _previous, ...purchase } = copy;
      if (undo) await onSave({ ...purchase, status: 'owned' });
      else {
        if (!date) throw Error('请选择出手日期');
        if (date < copy.acquiredAt) throw Error('出手日期不能早于购入日期');
        await onSave({ ...purchase, status: 'sold', sale: {
          soldAt: date, currency, amountMinor: parsePrice(amount, currency), platform: platform.trim(), notes: notes.trim(),
        } });
      }
      await close(onClose);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : errorMessage(cause));
      pending.current = false; setBusy(false);
    }
  }
  return createPortal(<Modal title={heading} hasChanges={hasChanges} onClose={onClose} busy={busy} className="sale-dialog">
    {close => <form onSubmit={event => { event.preventDefault(); event.stopPropagation(); void save(close); }}>
      <h3>{title}</h3>
      <p className="sale-hint">购入价格　{purchaseAmount === undefined ? formatPrice(copy.amountMinor, copy.currency)
        : purchaseAmount.trim() ? copy.currency + ' ' + purchaseAmount : '未填写'}</p>
      {undo ? <p className="sale-hint">将这套收藏恢复为「已购入」，并移除本次出手记录。原购入信息、照片和附件都会保留。</p> : <>
        <div className="form-row">
          <div className="date-field"><span>出手日期</span><DatePicker label="出手日期" value={date} onChange={setDate}/></div>
          <label>出手平台<input aria-label="出手平台" maxLength={200} value={platform} placeholder="选填" onChange={e => setPlatform(e.target.value)}/></label>
        </div>
        <div className="form-row">
          <label>出手价格<input aria-label="出手价格" inputMode="decimal" value={amount} placeholder="未知留空，赠送填 0" onChange={e => setAmount(e.target.value)}/></label>
          <label>币种<Select label="出手币种" value={currency} options={currencies} onChange={setCurrency}/></label>
        </div>
        <label>备注<textarea aria-label="出手备注" rows={2} maxLength={4000} value={notes} onChange={e => setNotes(e.target.value)}/></label>
      </>}
      {error && <p role="alert" className="form-error">{error}</p>}
      <div className="form-footer"><button className="text-button" type="button" disabled={busy} onClick={() => void close()}>取消</button>
        <LoadingButton type="submit" loading={busy} className="solid-button">{draft ? '确认' : undo ? '恢复为已购入' : copy.sale ? '保存更改' : '确认已出'}</LoadingButton>
      </div>
    </form>}
  </Modal>, document.body);
}
