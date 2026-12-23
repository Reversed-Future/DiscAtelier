import { useEffect, useState } from 'react';
import { library, errorMessage } from '../library/gateway';
import { statuses } from '../library/types';
import { ShelfTagChoices } from '../collection/ShelfTagFilter';
import { saveShelfDefaults, shelfDefaults, type ShelfDefaults } from '../collection/shelfPreferences';
import { Select } from '../ui/Select';

export function ShelfStartupSettings() {
  const [value, setValue] = useState(shelfDefaults);
  const [options, setOptions] = useState<string[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    setOptions([]);
    void library.list({ categoryId: value.categoryId, query: '', status: null })
      .then(data => { if (live) setOptions(data.tagOptions ?? []); })
      .catch(cause => { if (live) setError(errorMessage(cause)); });
    return () => { live = false; };
  }, [value.categoryId]);
  function save(next: ShelfDefaults) {
    try { saveShelfDefaults(next); setValue(next); setError(''); }
    catch (cause) { setError(errorMessage(cause)); }
  }
  return <section className="shelf-defaults" aria-label="启动时显示">
    <h4>启动时显示</h4>
    <label>收藏分区<Select label="开屏默认分区" value={value.categoryId}
      options={[{ id: 'music', label: '音乐' }, { id: 'video', label: '影像' }, { id: 'game', label: '游戏' }]}
      onChange={categoryId => save({ ...value, categoryId, tags: [] })}/></label>
    <label>购入状态<Select label="开屏默认购入状态" value={value.status ?? ''} options={[{ id: '', label: '全部状态' }, ...statuses]}
      onChange={status => save({ ...value, status: status || null })}/></label>
    <div className="startup-tags"><h5>自定义标签</h5>
      <ShelfTagChoices options={options} value={value.tags} onChange={tags => save({ ...value, tags })}/>
    </div>
    {error && <p className="form-error" role="alert">{error}</p>}
  </section>;
}
