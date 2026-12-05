import { useId, useRef, useState, type Ref } from 'react';
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'motion/react';
import { ExistingEditionTags } from './ExistingEditionTags';
import './editionTags.css';

const tagMotion = { duration: 0.22, ease: [0.23, 1, 0.32, 1] as const };

function EditionTagChip({ tag, ref, onRemove }: { tag: string; ref?: Ref<HTMLSpanElement>; onRemove(): void }) {
  const present = useIsPresent();
  const reducedMotion = useReducedMotion();
  return <motion.span ref={ref} layout={reducedMotion ? false : 'position'} transition={tagMotion}
    className="edition-tag-chip" inert={!present}>
    <motion.i className="edition-tag-fill" aria-hidden="true"
      initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} exit={{ scaleX: 0 }}
      transition={reducedMotion ? { duration: 0 } : tagMotion}/>
    <span>{tag}</span>
    <button type="button" aria-label={`移除标签「${tag}」`} onClick={onRemove}>×</button>
  </motion.span>;
}

export function EditionTagField({ tags, onChange }: { tags: string[]; onChange(tags: string[]): void }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const reducedMotion = useReducedMotion();
  const [draft, setDraft] = useState('');
  const [feedback, setFeedback] = useState('');

  function addTag(tag: string) {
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
      onChange([...tags, tag]);
      setFeedback('');
    }
    return true;
  }

  function removeTag(tag: string) {
    onChange(tags.filter(item => item !== tag));
    setFeedback('');
  }

  return <div className="edition-tag-field">
    <label htmlFor={id}>自定义标签</label>
    <div className="edition-tag-box" onClick={event => {
      if (event.target === event.currentTarget) input.current?.focus();
    }}>
      <AnimatePresence initial={false} mode="popLayout">
        {tags.map(tag => <EditionTagChip key={tag} tag={tag} onRemove={() => {
          removeTag(tag);
          input.current?.focus();
        }}/>)}
      </AnimatePresence>
      <motion.input layout={reducedMotion ? false : 'position'} transition={tagMotion}
        id={id} ref={input} aria-label="自定义标签" placeholder="输入标签，按回车添加" autoComplete="off"
        value={draft} aria-describedby={feedback ? id + '-feedback' : undefined}
        onChange={event => { setDraft(event.target.value); setFeedback(''); }}
        onKeyDown={event => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          event.preventDefault();
          if (event.repeat) return;
          const tag = draft.trim();
          if (!tag || addTag(tag)) setDraft('');
        }}/>
    </div>
    <ExistingEditionTags selected={tags} onToggle={tag => {
      if (tags.includes(tag)) removeTag(tag);
      else addTag(tag);
    }}/>
    {feedback && <small id={id + '-feedback'} role="status">{feedback}</small>}
  </div>;
}
