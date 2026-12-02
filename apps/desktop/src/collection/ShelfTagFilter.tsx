import './shelfFilters.css';

export function ShelfTagFilter({ options, value, onChange, appearance = 'menu' }: {
  options: string[]; value: string[]; onChange(tags: string[]): void; appearance?: 'menu' | 'setting';
}) {
  const tags = [...new Set([...options, ...value])];
  const choices = (
    <div className="shelf-tag-options" role="group" aria-label="自定义标签筛选">
      <button type="button" aria-pressed={!value.length} onClick={() => onChange([])}>全部标签</button>
      {tags.map(tag => <button type="button" key={tag} aria-pressed={value.includes(tag)}
        onClick={() => onChange(value.includes(tag) ? value.filter(item => item !== tag) : [...value, tag])}>{tag}</button>)}
    </div>
  );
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
