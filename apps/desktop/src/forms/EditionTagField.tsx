import { useId, useRef, useState } from 'react';
import './editionTags.css';

export function EditionTagField({ tags, onChange }: { tags: string[]; onChange(tags: string[]): void }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [lastConfirmed, setLastConfirmed] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [feedback, setFeedback] = useState('');

  function confirm() {
    const tag = draft.trim();
    if (!tag) { setDraft(''); return; }
    if (tags.includes(tag)) {
      setFeedback('这个标签已添加');
    } else {
      if (Array.from(tag).length > 64 || tag.includes('\0')) {
        setFeedback('每个标签最多 64 个字，且不能包含空字符');
        return;
      }
      if (tags.length >= 32) {
        setFeedback('每个版本最多可添加 32 个标签');
        return;
      }
      setLastConfirmed(tag);
      onChange([...tags, tag]);
      setFeedback('');
    }
    setDraft('');
  }

  return <div className="edition-tag-field">
    <label htmlFor={id}>自定义标签</label>
    <div className="edition-tag-box" onClick={event => {
      if (event.target === event.currentTarget) input.current?.focus();
    }}>
      {tags.map(tag => <span className="edition-tag-chip" key={tag} data-enter={tag === lastConfirmed || undefined}>
        <span>{tag}</span>
        <button type="button" aria-label={`移除标签「${tag}」`} onClick={() => {
          onChange(tags.filter(item => item !== tag));
          setFeedback('');
          input.current?.focus();
        }}>×</button>
      </span>)}
      <input id={id} ref={input} aria-label="自定义标签" placeholder="输入标签，按回车添加" autoComplete="off"
        value={draft} aria-describedby={feedback ? id + '-feedback' : undefined}
        onChange={event => { setDraft(event.target.value); setFeedback(''); }}
        onKeyDown={event => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          event.preventDefault();
          if (!event.repeat) confirm();
        }}/>
    </div>
    {feedback && <small id={id + '-feedback'} role="status">{feedback}</small>}
  </div>;
}
