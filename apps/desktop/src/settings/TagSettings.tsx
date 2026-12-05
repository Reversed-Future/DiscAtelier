import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'motion/react';
import { errorMessage, library } from '../library/gateway';
import { LoadingIndicator } from '../ui/LoadingIndicator';
import { TagMatchControl } from '../collection/ShelfTagFilter';
import { saveShelfDefaults, shelfDefaults } from '../collection/shelfPreferences';
import type { TagMatchMode } from '../library/types';
import './tagSettings.css';

type Edit = { tag: string; mode: 'rename' | 'remove' };
type Change = (original: string | null, replacement: string | null) => void;

function TagRow({ tag, mode, busy, onEdit, onSave }: {
  tag: string; mode?: Edit['mode']; busy: boolean; onEdit(edit: Edit | null): void; onSave: Change;
}) {
  const [draft, setDraft] = useState(tag);
  const present = useIsPresent();
  const reduced = useReducedMotion();
  const trigger = useRef<HTMLButtonElement>(null);
  function cancel() {
    onEdit(null);
    requestAnimationFrame(() => trigger.current?.focus());
  }
  return <motion.li inert={!present} initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }}
    exit={{ height: 0, opacity: 0 }} transition={{ type: 'tween', duration: reduced ? 0 : .17, ease: [.23, 1, .32, 1] }}>
    <div className="managed-tag">
      {mode === 'rename' ? <form onSubmit={e => { e.preventDefault(); if (draft.trim() !== tag && draft.trim()) onSave(tag, draft.trim()); }}>
        <input aria-label="新的标签名称" autoFocus onFocus={e => e.target.select()} value={draft} disabled={busy}
          onChange={e => setDraft(e.target.value)} onKeyDown={e => { if (e.nativeEvent.isComposing) return; if (e.key === 'Escape') { e.stopPropagation(); cancel(); } }}/>
        <button className="text-button" disabled={busy || !draft.trim() || draft.trim() === tag}>保存</button>
        <button className="text-button" type="button" disabled={busy} onClick={cancel}>取消</button>
      </form> : <>
        <span>{tag}</span>
        {mode === 'remove' ? <>
          <small>从收藏中移除此标签？</small>
          <button className="text-button" disabled={busy} onClick={() => onSave(tag, null)}>确认删除</button>
          <button className="text-button" disabled={busy} autoFocus onClick={cancel}>取消</button>
        </> : <>
          <button ref={trigger} className="text-button" disabled={busy} onClick={() => { setDraft(tag); onEdit({ tag, mode: 'rename' }); }}>重命名</button>
          <button className="text-button" disabled={busy} onClick={() => onEdit({ tag, mode: 'remove' })}>删除</button>
        </>}
      </>}
    </div>
  </motion.li>;
}

export function TagSettings({ onBusy, onChanged, onModeChange }: {
  onBusy(busy: boolean): void; onChanged: Change; onModeChange(mode: TagMatchMode): void;
}) {
  const reduced = useReducedMotion();
  const [tags, setTags] = useState<string[] | null>(null);
  const [name, setName] = useState('');
  const [edit, setEdit] = useState<Edit | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [mode, setMode] = useState(() => shelfDefaults().tagMatchMode);
  const [preferenceError, setPreferenceError] = useState('');
  function saveMode(tagMatchMode: TagMatchMode) {
    try {
      saveShelfDefaults({ ...shelfDefaults(), tagMatchMode });
      setMode(tagMatchMode);
      onModeChange(tagMatchMode);
      setPreferenceError('');
    } catch (cause) { setPreferenceError(errorMessage(cause)); }
  }
  useEffect(() => {
    let live = true;
    library.availableTags().then(result => { if (live) setTags(result); })
      .catch(cause => { if (live) setError(errorMessage(cause)); });
    return () => { live = false; };
  }, [reload]);
  async function save(original: string | null, replacement: string | null) {
    if (pending.current) return;
    pending.current = true; setBusy(true); onBusy(true); setError('');
    try {
      const result = await library.manageTag(original, replacement);
      setTags(result); setEdit(null);
      if (!original) setName('');
      onChanged(original, replacement);
      requestAnimationFrame(() => input.current?.focus());
    } catch (cause) { setError(errorMessage(cause)); }
    finally { pending.current = false; setBusy(false); onBusy(false); }
  }
  return <section className="tag-management" aria-label="管理自定义标签">
    <div className="tag-management-mode"><span>多标签默认匹配方式</span>
      <TagMatchControl label="多标签默认匹配方式" mode={mode} onModeChange={saveMode}/>
    </div>
    {preferenceError && <p className="form-error" role="alert">{preferenceError}</p>}
    <form onSubmit={e => { e.preventDefault(); if (name.trim()) void save(null, name.trim()); }}>
      <div className="tag-name-entry">
        <input ref={input} aria-label="新标签名称" placeholder="新标签名称" value={name} disabled={busy || !tags} onChange={e => setName(e.target.value)}/>
        <LoadingIndicator active={busy || (!tags && !error)}/>
      </div>
      <button className="solid-button" disabled={busy || !tags || !name.trim()}>添加标签</button>
    </form>
    <div aria-live="polite">
      {error && <p className="form-error" role="alert">{error} <button className="text-button" onClick={() => { setError(''); setReload(n => n + 1); }}>刷新标签</button></p>}
    </div>
    <div className="managed-tag-list">
      <AnimatePresence initial={false}>{tags?.length === 0 && <motion.p className="setting-hint" role="status"
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduced ? 0 : .15 }}>
        还没有自定义标签
      </motion.p>}</AnimatePresence>
      <ul>
        <AnimatePresence initial={false}>
          {tags?.map(tag => <TagRow key={tag} tag={tag} mode={edit?.tag === tag ? edit.mode : undefined}
            busy={busy} onEdit={setEdit} onSave={save}/>)}
        </AnimatePresence>
      </ul>
    </div>
  </section>;
}
