import { useState } from 'react';
import { saveArchiveVisible, useArchiveVisible } from '../collection/archive/visibility';
import SquishSwitch from '../ui/SquishSwitch';

export function ArchiveSettings() {
  const visible = useArchiveVisible();
  const [failed, setFailed] = useState(false);
  function change(next: boolean) {
    try {
      saveArchiveVisible(next);
      setFailed(false);
    } catch { setFailed(true); }
  }

  return <section>
    <div className="setting-row">
      <label htmlFor="archive-visible">在收藏详情中显示「实体」标签页</label>
      <SquishSwitch id="archive-visible" checked={visible} onChange={change}
        width={36} height={20} radius={0} colorDuration={220}/>
    </div>
    <p className="setting-hint">在音乐和影像详情中查看碟面，记录腰封、歌词本、特典卡等附件。关闭后仍会保留已有记录和照片。</p>
    {failed && <p role="alert" className="form-error">无法保存「实体」标签页的显示设置，请重试。</p>}
  </section>;
}
