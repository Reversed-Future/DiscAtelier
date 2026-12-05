import '../ui/paneSwitch.css';
import { usePaneChange } from '../ui/usePaneChange';
import { VideoGallery } from './VideoGallery';
import { workKey, workSourceName } from './sources';
import { VideoChapters } from './VideoChapters';
import { workTitles } from './titles';
import { useRef, useState } from 'react';
import { Modal } from '../ui/Modal';
import { Select } from '../ui/Select';
import { useCatalogLookup } from '../ui/useCatalogLookup';
import { LoadingIndicator } from '../ui/LoadingIndicator';
import { video, posterUrl, type VideoSource, type VideoWork } from './gateway';
import { WorkCard } from './WorkCard';
export function WorkPicker({ initialQuery, existingWorks = [], onPick, onClose }: { initialQuery: string; existingWorks?: VideoWork[]; onPick(work: VideoWork): void; onClose(): void }) {
  const [source, setSource] = useState<VideoSource>('bangumi'), [query, setQuery] = useState(initialQuery);
  const [result, setResult] = useState<Awaited<ReturnType<typeof video.search>> | null>(null), [selected, setSelected] = useState<VideoWork | null>(null);
  const [error, setError] = useState('');
  const lookup = useCatalogLookup(setError);
  const busy = lookup.pending;
  const searched = useRef({ source, query });
  const [previewTab, setPreviewTab] = useState('info');
  const resultBody = usePaneChange<HTMLDivElement>(selected ? workKey(selected) : result);
  async function search(page?: number) {
    const request = page === undefined ? { source, query } : searched.current;
    if (!request.query.trim()) return;
    await lookup.run(id => video.search(request.source, request.query, page ?? 1, id), pageResult => {
      setResult(pageResult); searched.current = request; setSelected(null);
    }, page === undefined ? 'lookup' : 'page');
  }
  function openWork(work: VideoWork) {
    return lookup.run(id => video.work(work.source, work.externalId, id), next => {
      const previous = existingWorks.find(saved => workKey(saved) === workKey(next));
      setSelected({...next, chapters: previous?.chapters ?? next.chapters, images: previous?.images ?? next.images});
      setPreviewTab('info');
    });
  }
  return <Modal title="查找作品" onClose={onClose} wide className="video-browser-panel">
    <div className="video-browser">
      {!selected ? <><div className="video-search"><Select label="作品来源" value={source} options={[{ id: 'bangumi', label: 'Bangumi' }, { id: 'tmdbMovie', label: 'TMDB 电影' }, { id: 'tmdbTv', label: 'TMDB 剧集' }]} disabled={busy} onChange={s => { setSource(s as VideoSource); setResult(null); }}/>
        <input aria-label="作品名称或链接" value={query} disabled={busy} placeholder="作品名，或粘贴 TMDB / Bangumi 链接" onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void search(); } }}/>
        <button type="button" className="solid-button" disabled={!busy && !query.trim()} onClick={() => busy ? lookup.stop() : void search()}>{busy ? '停止' : '查询'}</button></div>
        <div ref={resultBody} className="video-results lookup-results" aria-busy={busy}>
          <LoadingIndicator active={busy} label="正在查找作品"/>
          {(!busy || lookup.paging) && result?.items.map(w => <button type="button" className="video-result" disabled={busy} key={`${w.source}:${w.externalId}`} onClick={() => void openWork(w)}>{posterUrl(w) && <img src={posterUrl(w)} alt="" loading="lazy" referrerPolicy="no-referrer"/>}<span><strong>{workTitles(w).title}</strong><small>{[workTitles(w).subtitle, w.premiereDate].filter(Boolean).join(' · ')}</small><small>{w.summary.slice(0, 160)}</small></span></button>)}
        {!busy && result && !result.items.length && <p className="form-note">未找到作品。可更换原名搜索，或返回手动填写实体资料。</p>}
        </div>
        {result && <div className="video-pagination"><button type="button" disabled={busy || result.page <= 1} onClick={() => void search(result.page - 1)}>上一页</button><span>{result.page}</span><button type="button" disabled={busy || !result.hasMore} onClick={() => void search(result.page + 1)}>下一页</button></div>}</>
      : <><button type="button" className="text-button" onClick={() => setSelected(null)}>返回结果</button>
        <nav className="disc-tabs" aria-label="作品预览"><button type="button" aria-selected={previewTab === 'info'} onClick={() => setPreviewTab('info')}>资料</button><button type="button" aria-selected={previewTab === 'chapters'} onClick={() => setPreviewTab('chapters')}>章节</button><button type="button" aria-selected={previewTab === 'gallery'} onClick={() => setPreviewTab('gallery')}>图库</button></nav>
        <div ref={resultBody} className="video-results pane-stack persistent-pages">
          <div inert={previewTab !== 'info'}><WorkCard work={selected}/></div>
          <div inert={previewTab !== 'chapters'}><VideoChapters key={workKey(selected)} work={selected} enabled={previewTab === 'chapters'} onChange={chapters => setSelected(current => current ? {...current, chapters} : current)}/></div>
          <div inert={previewTab !== 'gallery'}><VideoGallery key={workKey(selected)} work={selected} enabled={previewTab === 'gallery'} onChange={images => setSelected(current => current ? {...current, images} : current)}/></div>
        </div>
        <p className="form-note">{existingWorks.length ? `${existingWorks.some(w => workKey(w) === workKey(selected)) ? '更新' : '追加'} ${workSourceName(selected)} 的作品资料；其他来源、实体资料和收藏封面保留。` : '这是作品资料；实体发行和本版收录需单独核对。'} 核对后加入编辑草稿，保存版本才会生效。</p>
        <footer className="form-footer"><button type="button" className="solid-button" onClick={() => onPick(selected)}>{existingWorks.length ? '确认合并 · 暂不保存' : '使用此作品 · 暂不保存'}</button></footer></>}
      {error && <p className="form-error" role="alert">{error}</p>}
    </div>
  </Modal>;
}
