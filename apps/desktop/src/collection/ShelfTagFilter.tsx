import type { TagMatchMode } from '../library/types';
import { Icon } from '../ui/Icon';
import '../ui/segmentedPair.css';
import './shelfFilters.css';

interface TagChoicesProps { options: string[]; value: string[]; onChange(tags: string[]): void }
interface MatchModeProps { mode: TagMatchMode; onModeChange(mode: TagMatchMode): void }

export function ShelfTagChoices({ options, value, onChange }: TagChoicesProps) {
  const tags = [...new Set([...options, ...value])];
  return <div className="shelf-tag-options" role="group" aria-label="自定义标签筛选">
    <button type="button" aria-pressed={!value.length} onClick={() => onChange([])}>全部标签</button>
    {tags.map(tag => <button type="button" key={tag} aria-pressed={value.includes(tag)}
      onClick={() => onChange(value.includes(tag) ? value.filter(item => item !== tag) : [...value, tag])}>{tag}</button>)}
  </div>;
}

export function TagMatchControl({ mode, onModeChange, label = '标签匹配方式' }: MatchModeProps & { label?: string }) {
  return <div className="segmented-pair" role="group" aria-label={label}>
    <button type="button" aria-pressed={mode === 'any'} onClick={() => onModeChange('any')}>匹配任一</button>
    <button type="button" aria-pressed={mode === 'all'} onClick={() => onModeChange('all')}>全部匹配</button>
  </div>;
}

export function ShelfTagFilter({ options, value, onChange }: TagChoicesProps) {
  const selection = value.length === 0 ? '全部标签' : value.length === 1 ? value[0] : '已选 ' + value.length + ' 项';
  return <details className="shelf-tag-filter">
    <summary className="collection-menu-row"><Icon name="tag"/><span>自定义标签</span><strong>{selection}</strong><Icon name="chevronRight"/></summary>
    <ShelfTagChoices options={options} value={value} onChange={onChange}/>
  </details>;
}
