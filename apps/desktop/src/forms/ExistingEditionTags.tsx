import { useEffect, useMemo, useState } from 'react';
import { EditionTagChoices } from './EditionTagChoices';
import { errorMessage, library } from '../library/gateway';

export function ExistingEditionTags({ selected, onToggle }: {
  selected: string[]; onToggle(tag: string): void;
}) {
  const [options, setOptions] = useState<string[] | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState('');

  useEffect(() => {
    let active = true;
    library.availableTags()
      .then(tags => { if (active) setOptions(tags); })
      .catch(cause => { if (active) setError(errorMessage(cause)); });
    return () => { active = false; };
  }, [attempt]);

  const query = search.trim().toLowerCase();
  const visible = useMemo(() => (options ?? []).filter(tag => tag.toLowerCase().includes(query)), [options, query]);

  if (error) return <div className="edition-tag-note" role="status">{error}
    <button type="button" className="text-button" onClick={() => { setError(''); setAttempt(attempt + 1); }}>重试</button>
  </div>;
  if (!options?.length) return <small className="edition-tag-note" role="status">
    {options ? '收藏库里还没有标签' : '正在读取标签…'}
  </small>;
  return <div className="edition-tag-picker">
    {options.length > 12 && <input aria-label="筛选已有标签" placeholder="筛选已有标签" value={search}
      onChange={event => setSearch(event.target.value)}
      onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) event.preventDefault(); }}/>}
    {visible.length
      ? <EditionTagChoices options={visible} selected={selected} onToggle={onToggle}/>
      : <small className="edition-tag-note" role="status">没有匹配的标签</small>}
  </div>;
}
