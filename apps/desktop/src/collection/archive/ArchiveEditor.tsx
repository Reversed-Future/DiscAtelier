import { useState } from 'react';
import { sameDraft } from '../../ui/draftChanges';
import { createPortal } from 'react-dom';
import { errorMessage } from '../../library/gateway';
import { Modal } from '../../ui/Modal';
import { DisclosureBody } from '../../ui/DisclosureBody';
import { ArchiveFields, ArchiveOptions } from './ArchiveFields';
import { PhotoInput } from './ArchivePhotos';
import { validate, type Entry } from './records';

export function ArchiveEditor({ initial, existing, draft, title, customNames, onSave, onClose }: {
  initial: Entry; existing: boolean; draft?: boolean; title: string; customNames: string[]; onClose(): void; onSave(row: Entry, remove: boolean): Promise<void>;
}) {
  const [row,setRow] = useState(initial);
  const [reading,setReading] = useState(false);
  const [saving,setSaving] = useState(false);
  const [error,setError] = useState('');
  const [confirm,setConfirm] = useState(false);
  const [more,setMore] = useState(false);
  const { record } = row.details;
  const busy = reading || saving;
  function updateDetails(details: Entry['details']) {
    setRow({...row, details});
    setError('');
  }
  async function submit(remove: boolean, close: (after: () => void) => Promise<void>) {
    if (busy) return;
    const issue = !remove && validate(row);
    if (issue) {
      setError(issue);
      return;
    }
    setSaving(true); setError('');
    try { await onSave(row,remove); await close(onClose); }
    catch (cause) { setError(errorMessage(cause)); setConfirm(false); }
    finally { setSaving(false); }
  }
  return createPortal(<Modal title={title} hasChanges={() => !sameDraft(initial, row)} onClose={onClose} className="archive-editor" busy={busy}>{close =>
    <form onSubmit={e=>{e.preventDefault(); e.stopPropagation(); if (!confirm) void submit(false,close);}}>
      <div className="archive-editor-scroll">
        <fieldset disabled={busy || confirm}>
          <ArchiveFields a={record} customNames={customNames}
            change={patch => updateDetails({...row.details, record: {...record, ...patch}})}/>
          <PhotoInput photos={row.photos} display={row.display} edit={row.details.displayEdit} disabled={busy || confirm} onReading={setReading} change={(photos,display,displayEdit)=>setRow(current=>({...current,photos,display,details:{...current.details,displayEdit}}))}/>
          <button type="button" className="archive-more" aria-expanded={more} aria-controls="archive-options"
            onClick={() => setMore(value => !value)}>
            更多选项
            {record.kind !== 'custom' && record.name && <small>{record.name}</small>}
          </button>
          <DisclosureBody id="archive-options" open={more}>
            <ArchiveOptions details={row.details} change={updateDetails}/>
          </DisclosureBody>
        </fieldset>
      </div>
      <div className="archive-editor-footer">
        {error && <p className="form-error" role="alert">{error}</p>}
        <DisclosureBody id="archive-unshare" open={!draft && existing && initial.details.record.shared && !row.details.record.shared && !confirm}>
          <p>保存后将从同版本共用清单移除此项。每套已填写的记录会保留。</p>
        </DisclosureBody>
        <DisclosureBody id="archive-delete" open={confirm}><p>确定移除这件附件及其照片？{!draft && initial.details.record.shared && '同时移出共用清单，其他套已保存的记录仍然保留。'}</p></DisclosureBody>
        <div className="archive-bar">
          {existing && !confirm && <button type="button" className="text-button" disabled={busy} onClick={()=>setConfirm(true)}>移除附件</button>}
          <div><button type="button" className="text-button" disabled={busy} onClick={()=>confirm ? setConfirm(false) : void close()}>取消</button>
            {confirm ? <button key="remove" type="button" className="solid-button" disabled={busy} onClick={()=>void submit(true,close)}>确认移除</button>
              : <button key="save" className="solid-button" disabled={busy} type="submit">保存附件</button>}</div>
        </div>
      </div>
    </form>}
  </Modal>,document.body);
}
