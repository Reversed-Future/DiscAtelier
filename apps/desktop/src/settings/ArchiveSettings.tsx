import { useState } from 'react';
import { saveArchiveVisible, useArchiveVisible } from '../collection/archive/visibility';
import { saveIncludeSold, useIncludeSold } from '../collection/sales/visibility';
import SquishSwitch from '../ui/SquishSwitch';

export function ArchiveSettings() {
  const includeSold = useIncludeSold();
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
    <p className="setting-hint">在音乐、影像和游戏详情中查看碟面，记录腰封、歌词本、特典卡等附件。关闭后仍会保留已有记录和照片。</p>
    <div className="setting-row">
      <label htmlFor="include-sold">首页「全部」包含已出</label>
      <SquishSwitch id="include-sold" checked={includeSold} onChange={next => {
        try { saveIncludeSold(next); setFailed(false); } catch { setFailed(true); }
      }} width={36} height={20} radius={0} colorDuration={220}/>
    </div>
    <p className="setting-hint">已出的收藏可随时单独筛选，不计入当前收藏数量和花费。</p>
    {failed && <p role="alert" className="form-error">无法保存显示设置，请重试。</p>}
  </section>;
}
