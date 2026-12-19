import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CollectionMenuPages } from './CollectionMenuPages';
import { ArtistPicker } from '../collection/ArtistPicker';
import { ShelfTagFilter } from '../collection/ShelfTagFilter';
import { shelfDefaults } from '../collection/shelfPreferences';
import { statuses, type LibraryQuery, type LibrarySnapshot } from '../library/types';
import { formatPrice } from '../library/money';
import { SaleSummary } from '../collection/sales/SaleSummary';
import { ConvertedTotal } from '../exchange/ConvertedPrice';
import { Icon } from './Icon';

export type ToolsPage = 'menu' | 'artists' | 'artistShortcut';

export function CollectionMenu({ page, onPage, query, snapshot, organize, onQuery, onOrganize, onOptical, onSettings }: {
  page: ToolsPage; onPage(page: ToolsPage): void;
  query: LibraryQuery; snapshot: LibrarySnapshot | null; organize: boolean;
  onQuery(value: LibraryQuery): void; onOrganize(): void; onOptical(): void; onSettings(): void;
}) {
  const artists = useMemo(() => [...new Set([...(snapshot?.artistOptions ?? []), ...(query.artist ? [query.artist] : [])])], [snapshot?.artistOptions, query.artist]);
  const [opening, setOpening] = useState(0);
  const artistButton = useRef<HTMLButtonElement>(null);
  const returning = useRef(false);
  const menu = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (page !== 'menu') menu.current?.querySelector<HTMLInputElement>('.artist-search input')?.focus({ preventScroll: true });
    if (page === 'menu' && returning.current) { returning.current = false; artistButton.current?.focus(); }
  }, [page]);
  function choose(action: () => void) { menu.current?.hidePopover(); action(); }
  function changeTags(tags: string[]) {
    onQuery({ ...query, tags, tagMatchMode: shelfDefaults().tagMatchMode });
  }
  function back() {
    if (page === 'artistShortcut') { menu.current?.hidePopover(); return; }
    returning.current = true;
    onPage('menu');
  }
  return <div id="tools-popover" popover="auto" ref={menu} data-tools-page={page}
    onBeforeToggle={event => { if (event.newState === 'open') setOpening(value => value + 1); }}
    onToggle={event => {
    if (event.newState === 'open') {
      if (page === 'menu') menu.current?.querySelector<HTMLButtonElement>('.collection-menu-main button')?.focus();
      else menu.current?.querySelector<HTMLInputElement>('.artist-search input')?.focus();
    }
  }}>
    <CollectionMenuPages key={opening} showArtist={page !== 'menu'} artist={<ArtistPicker artists={artists} selected={query.artist ?? ''} shortcut={page === 'artistShortcut'} onBack={back}
      onSelect={artist => choose(() => {
        onQuery({ ...query, artist });
        if (page === 'artists' || !artist) document.getElementById('tools-toggle')?.focus();
      })}/>}>
    <div className="menu-filter" aria-label="收藏范围">
      <span aria-hidden="true" style={{ transform: 'translateX(' + ((statuses.findIndex(item => item.id === query.status) + 1) * 100) + '%)' }}/>
      {[{ id: 'all', label: '全部' }, ...statuses].map(item => <button key={item.id} aria-pressed={(query.status || 'all') === item.id}
        onClick={() => choose(() => onQuery({ ...query, status: item.id === 'all' ? null : item.id }))}>{item.label}</button>)}
    </div>
    <div className="shelf-filter-controls">
      <ShelfTagFilter options={snapshot?.tagOptions ?? []} value={query.tags ?? []} onChange={changeTags}/>
      {query.categoryId === 'music' && <button ref={artistButton} type="button" className="collection-menu-row shelf-artist-filter" aria-label="按歌手展示" onClick={() => onPage('artists')}>
        <Icon name="artist"/><span>歌手</span><strong>{query.artist || '全部歌手'}</strong><Icon name="chevronRight"/></button>}
    </div>
    <button className="collection-menu-row" onClick={() => choose(onOrganize)}><Icon name="list"/><span>{organize ? '返回陈列' : '整理收藏'}</span><Icon name="chevronRight"/></button>
    <button className="collection-menu-row" onClick={() => choose(onOptical)}><Icon name="disc"/><span>光驱</span><Icon name="chevronRight"/></button>
    <button className="collection-menu-row" onClick={() => choose(onSettings)}><Icon name="settings"/><span>设置</span><Icon name="chevronRight"/></button>
    <div className="menu-summary" aria-label="收藏统计">
      {query.status === 'sold' && snapshot ? <SaleSummary snapshot={snapshot}/> : <>
      <div><span>{snapshot?.copies.filter(item => !item.copy.sale).length || 0} 套</span><span>{snapshot?.mediumCount || 0} 张</span></div>
      <div>{Object.entries(snapshot?.amounts || {}).map(([currency, amount]) => <span key={currency}>{formatPrice(amount, currency)}</span>)}</div>
      <ConvertedTotal snapshot={snapshot}/>
      {!!snapshot?.unpricedCount && <small>{snapshot.unpricedCount} 套未填价格</small>}
      </>}
    </div></CollectionMenuPages>
  </div>;
}
