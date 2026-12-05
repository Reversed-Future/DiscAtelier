import type { TagMatchMode } from '../library/types';
import '../ui/segmentedPair.css';
import './shelfFilters.css';

export function ShelfTagFilter({ options, value, onChange, mode, onModeChange, appearance = 'menu' }: {
  mode: TagMatchMode; onModeChange(mode: TagMatchMode): void;
  options: string[]; value: string[]; onChange(tags: string[]): void; appearance?: 'menu' | 'setting';
}) {
  const tags = [...new Set([...options, ...value])];
  const showMode = value.length >= 2;
  const choices = (<>
    <div className="shelf-tag-options" role="group" aria-label="自定义标签筛选">
      <button type="button" aria-pressed={!value.length} onClick={() => onChange([])}>全部标签</button>
      {tags.map(tag => <button type="button" key={tag} aria-pressed={value.includes(tag)}
        onClick={() => onChange(value.includes(tag) ? value.filter(item => item !== tag) : [...value, tag])}>{tag}</button>)}
    </div>
    <div className="settings-disclosure tag-match-disclosure" data-open={showMode} inert={!showMode} aria-hidden={!showMode}>
      <div><div className="segmented-pair" role="group" aria-label="标签匹配方式">
        <button type="button" aria-pressed={mode === 'any'} onClick={() => onModeChange('any')}>匹配任一</button>
        <button type="button" aria-pressed={mode === 'all'} onClick={() => onModeChange('all')}>全部匹配</button>
      </div></div>
    </div>
  </>);
  if (appearance === 'setting') {
    return <div className="startup-tags">
      <h5>自定义标签</h5>
      {choices}
    </div>;
  }
  const selection = value.length === 0 ? '全部标签' : value.length === 1 ? value[0] : '已选 ' + value.length + ' 项';
  return <details className="shelf-tag-filter">
    <summary><span>自定义标签</span><strong>{selection}</strong></summary>
    {choices}
  </details>;
}
