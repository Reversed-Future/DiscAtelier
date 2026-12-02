import { Fragment, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../ui/Icon';
import { artistIndex, artistRows, recentArtists, rememberArtist } from './artistSearch';
import './artistPicker.css';

export function ArtistPicker({ artists, selected, onSelect, onBack, shortcut }: {
  artists: string[]; selected: string; onSelect(name: string): void; onBack(): void; shortcut: boolean;
}) {
  const [text, setText] = useState('');
  const [recent] = useState(recentArtists);
  const [highlight, setHighlight] = useState(0);
  const [limit, setLimit] = useState(60);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  const index = useMemo(() => artistIndex(artists), [artists]);
  const rows = useMemo(() => artistRows(index, recent, text), [index, recent, text]);
  const active = Math.min(highlight, rows.length - 1);
  const visibleCount = Math.max(limit, active + 1);
  const listHeight = Math.min(320, 36 * (artists.length + 1) + (artists.length ? 26 : 0) + (recent.length ? 26 : 0));

  useLayoutEffect(() => { input.current?.focus({ preventScroll: true }); }, []);
  useLayoutEffect(() => {
    list.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active, text]);

  function search(value: string) { setText(value); setHighlight(0); setLimit(60); if (list.current) list.current.scrollTop = 0; }
  function select(name: string) { rememberArtist(name); onSelect(name); }

  return <section className="artist-picker" aria-label="选择歌手" onKeyDown={event => {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onBack(); }
  }}>
    <header><button type="button" className="icon-button" aria-label={shortcut ? '关闭歌手选择' : '返回更多菜单'} onClick={onBack}><Icon name={shortcut ? 'close' : 'back'}/></button><h3>选择歌手</h3></header>
    <div className="artist-search"><Icon name="search"/>
      <input ref={input} autoComplete="off" spellCheck={false} role="combobox" aria-label="搜索歌手" placeholder="搜索歌手"
        aria-controls={id} aria-autocomplete="list" aria-expanded="true" aria-activedescendant={active >= 0 ? id + '-' + active : undefined}
        value={text} onChange={e => search(e.target.value)} onKeyDown={e => {
          if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setHighlight(Math.max(0, Math.min(rows.length - 1, active + (e.key === 'ArrowDown' ? 1 : -1))));
          } else if (e.key === 'Enter' && !e.repeat) {
            e.preventDefault();
            if (active >= 0) select(rows[active].name);
          }
        }}/>
      {text && <button type="button" aria-label="清除歌手搜索" onClick={() => { search(''); input.current?.focus(); }}><Icon name="close"/></button>}
    </div>
    <div className="artist-results">
    <div ref={list} id={id} role="listbox" aria-label="歌手" className="artist-list" data-long-scroll style={{ height: listHeight }}
      onScroll={event => {
        const el = event.currentTarget;
        if (visibleCount < rows.length && el.scrollTop + el.clientHeight >= el.scrollHeight - 80) setLimit(visibleCount + 60);
      }}>
      {rows.slice(0, visibleCount).map(({ name, group }, i) => <Fragment key={name}>
        {group && group !== rows[i - 1]?.group && <div className="artist-group" role="presentation">{group}</div>}
        <button type="button" role="option" id={id + '-' + i} tabIndex={-1} aria-posinset={i + 1} aria-setsize={rows.length} aria-selected={name === selected} data-active={i === active}
          onMouseDown={e => e.preventDefault()} onClick={() => select(name)}><span>{name || '全部歌手'}</span>{name === selected && <span aria-hidden="true">✓</span>}</button>
      </Fragment>)}
    </div>
    {!rows.length && <p className="artist-empty" role="status">没有找到匹配的歌手</p>}
    </div>
  </section>;
}
