import { useCatalogLookup } from '../ui/useCatalogLookup';
import { LoadingButton, LoadingIndicator } from '../ui/LoadingIndicator';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Modal } from '../ui/Modal';
import { Select } from '../ui/Select';
import { errorMessage } from '../library/gateway';
import { optical } from '../optical/gateway';
import { musicbrainz } from './musicbrainz';
import { detectMode, releaseId, type SearchMode } from './releaseQuery';
import { discogs, type ReleaseSource, type ImportPreview, type MetadataRelease, type MetadataResults, type MetadataSearch } from './gateway';
import { ReleasePreview } from './ReleasePreview';
import '../ui/paneSwitch.css';
import { reduced } from '../ui/motion';
import './catalogBrowser.css';
import { SourceLink } from './SourceLink';
import { ReleaseResults } from './ReleaseResults';
import { MobileReceive } from '../mobile/MobileReceive';

export function DiscogsBrowser({ provider, categoryId, replacing, onClose, onSettings, onSelect, initialQuery = '' }: {
  provider: ReleaseSource; categoryId: string; replacing: boolean;
  onClose(): void; onSettings(): void;
  onSelect(preview: ImportPreview, release: MetadataRelease): void; initialQuery?: string;
}) {
  const mb = provider === 'MusicBrainz';
  const [drives, setDrives] = useState<{id: string; label: string}[]>([]);
  const [query, setQuery] = useState(initialQuery);
  const [mode, setMode] = useState<'auto' | SearchMode>('auto');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [submitted, setSubmitted] = useState<MetadataSearch | null>(null);
  const [results, setResults] = useState<MetadataResults | null>(null);
  const [release, setRelease] = useState<MetadataRelease | null>(null);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState('');
  const lookup = useCatalogLookup(setError);
  const busy = lookup.pending || importing;
  const [detail, setDetail] = useState(false);
  const returnToSearch = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const origin = useRef<HTMLElement | null>(null);
  const wasDetail = useRef(false);
  useLayoutEffect(() => {
    if (detail === wasDetail.current) return;
    wasDetail.current = detail;
    if (detail) returnToSearch.current?.focus({ preventScroll: true });
    else (origin.current?.isConnected ? origin.current : searchInput.current)?.focus({ preventScroll: true });
  }, [detail]);
  const expiry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const releaseExpiry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; clearTimeout(expiry.current); clearTimeout(releaseExpiry.current); };
  }, []);

  // Keep previous rows readable while waiting. A failed page turn or
  // detail fetch still belongs to the current search.
  useLayoutEffect(() => {
    if (!submitted && !lookup.pending) setResults(null);
  }, [submitted, lookup.pending]);
  function beginSearch() {
    clearTimeout(expiry.current);
    setDrives([]);
    setSubmitted(null);
  }
  function fresh(scope: 'results' | 'release') {
    if (!mounted.current) return;
    // Opening a release must not extend the lifetime of the retained search page.
    const timer = scope === 'results' ? expiry : releaseExpiry;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (scope === 'results') { setResults(null); setSubmitted(null); }
      else { setDetail(false); setRelease(null); }
      setError('资料已过期，请重新查询。');
    }, 6 * 60 * 60 * 1000);
  }
  function load(id: number | string) {
    origin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return lookup.run(key => typeof id === 'string' ? musicbrainz.release(id, key) : discogs.release(id, key), value => { setRelease(value); setDetail(true); fresh('release'); });
  }
  function search(request: MetadataSearch, kind: 'lookup' | 'page' = 'lookup') {
    return lookup.run(key => (mb ? musicbrainz : discogs).search(request, key), value => {
      setResults(value); setSubmitted(request); fresh('results');
    }, kind);
  }
  function readDisc() {
    beginSearch();
    const request = { mode: 'disc', query: '', page: 1 };
    void lookup.run(async key => {
      const rows = (await optical.list()).flatMap(drive => drive.medium?.kind === 'audioCd' && drive.medium.discId
        ? [{ id: drive.medium.discId, label: drive.mountPoint + ' · ' + drive.name }] : []);
      if (!rows.length) throw new Error('未检测到可识别的音频 CD。');
      if (rows.length > 1) return { rows, data: null };
      request.query = rows[0].id;
      return { rows, data: await musicbrainz.search(request, key) };
    }, ({rows, data}) => {
      if (!data) { setDrives(rows); return; }
      setResults(data); setSubmitted(request); fresh('results');
    });
  }
  return <><Modal title={provider} onClose={onClose} wide busy={importing} loading={false} className="metadata-browser-panel">
    <div className="metadata-toolbar">
      <button type="button" disabled={busy} className="text-button" onClick={onClose}>返回录入</button>
      <div className="pane-stack persistent-pages catalog-tools">
        <div inert={detail}>
          <button type="button" className="text-button" disabled={busy} onClick={onSettings}>设置</button>
          <div className="metadata-toolbar-actions">
            {mb && (drives.length > 1
              ? <Select label="选择光驱" value="" disabled={busy} options={[{id: '', label: '选择光驱'}, ...drives]}
                  onChange={id => { setDrives([]); if (id) void search({ mode: 'disc', query: id, page: 1 }); }}/>
              : <button type="button" className="text-button" disabled={busy} onClick={readDisc}>读取光盘</button>)}
            <button type="button" className="text-button" disabled={busy} onClick={() => setMobileOpen(true)}>手机扫条码</button>
          </div>
        </div>
        <div inert={!detail}>
          <button ref={returnToSearch} type="button" className="text-button" disabled={busy} onClick={() => {
            clearTimeout(releaseExpiry.current);
            if (reduced()) setRelease(null);
            setDetail(false); setError('');
          }}>返回搜索</button>
        </div>
      </div>
    </div>
    <div className="pane-stack persistent-pages catalog-pages">
      <div className="catalog-page" inert={detail}>
        <form className="metadata-search" onSubmit={event => {
          event.preventDefault(); if (lookup.pending) { lookup.stop(); return; } if (importing) return;
          beginSearch();
          const detected = mode === 'auto' ? detectMode(query, mb) : mode;
          if (mb && detected === 'release') {
            const id = releaseId(query);
            if (!id) { setError('请输入有效的发行 MBID 或 MusicBrainz 发行链接。'); return; }
            void load(id); return;
          }
          if (detected === 'release') {
            if (!/^[1-9]\d*$/.test(query) || !Number.isSafeInteger(Number(query))) { setError('请输入有效的发行 ID。'); return; }
            void load(Number(query));
          } else { void search({ mode: detected, query, page: 1 }); }
        }}>
          <Select label={provider + ' 搜索方式'} value={mode} options={[{ id: 'auto', label: '自动' }, { id: 'barcode', label: '条码' }, { id: 'catalog', label: '品番' }, { id: 'keyword', label: '关键词' }, { id: 'release', label: mb ? '发行 MBID' : '发行 ID' }]}
            onChange={value => setMode(value as 'auto' | SearchMode)} disabled={busy}/>
          <input ref={searchInput} aria-label={provider + ' 搜索内容'} value={query} onChange={event => setQuery(event.target.value)} disabled={busy} spellCheck={false}
            placeholder={mb ? '输入条码、品番、关键词、发行 MBID 或链接' : '输入条码、品番、关键词或发行 ID'}/>
          <button className="solid-button" disabled={!lookup.pending && !query.trim()}>{lookup.pending ? '停止' : '查询'}</button>
        </form>
        <p className="form-error" role="alert">{!detail && error}</p>
        <div className="metadata-search-body lookup-results" aria-busy={lookup.pending}>
          <LoadingIndicator active={lookup.pending} label="正在查找发行版本"/>
          <ReleaseResults results={results} busy={busy || !submitted} select={load}/>
          {results && results.pagination.pages > 1 && <div className="metadata-pagination">
              <button type="button" disabled={busy || results.pagination.page <= 1} onClick={() => submitted && void search({ ...submitted, page: results.pagination.page - 1 }, 'page')}>上一页</button>
              <span>{results.pagination.page} / {Math.max(1, results.pagination.pages)}</span>
              <button type="button" disabled={busy || results.pagination.page >= Math.min(100, results.pagination.pages)} onClick={() => submitted && void search({ ...submitted, page: results.pagination.page + 1 }, 'page')}>下一页</button>
            </div>}
        </div>
      </div>
      <div className="metadata-search-body" inert={!detail} onTransitionEnd={event => {
        if (!detail && event.target === event.currentTarget && event.propertyName === 'opacity') setRelease(null);
      }}>
        {detail && error && <p className="form-error" role="alert">{error}</p>}
        {release && <>
          <ReleasePreview key={release.id} release={release}/>
          <footer className="form-footer release-footer"><SourceLink id={release.id} button/>
            <LoadingButton type="button" className="solid-button" loading={importing} disabled={busy} onClick={async () => {
              setImporting(true); setError('');
              try { const preview = typeof release.id === 'string'
                ? await musicbrainz.prepareImport(release.id, replacing)
                : await discogs.prepareImport(release.id, categoryId, replacing); onSelect(preview, release); }
              catch (cause) { setError(errorMessage(cause)); } finally { setImporting(false); }
            }}>选择此版本</LoadingButton></footer>
        </>}
      </div>
    </div>
  </Modal>{mobileOpen && <MobileReceive mode="barcode" onClose={() => setMobileOpen(false)} onReceive={value => {
    if (value.kind === 'barcode') { setQuery(value.value); setError(''); }
  }}/>}</>;
}
