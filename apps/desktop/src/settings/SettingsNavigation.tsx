import { useId, useRef, useState, type Ref } from 'react';
import { AnimatePresence, LayoutGroup, motion, useIsPresent, useReducedMotion } from 'motion/react';
import { SwitchPane } from '../ui/SwitchPane';
import { Icon } from '../ui/Icon';
import { findSettings, settingsGroups, type SectionId, type SettingsPage } from './settingsDirectory';

interface Props {
  page: SettingsPage;
  busy: boolean;
  onSelect(section: SectionId): void;
}

function SettingsSearchResult({ label, group, disabled, select, ref }: {
  label: string; group: string; disabled: boolean; select(): void; ref?: Ref<HTMLButtonElement>;
}) {
  const present = useIsPresent();
  const reduced = useReducedMotion();
  return <motion.button ref={ref} type="button" className="settings-result" layout="position"
    inert={!present} disabled={disabled} onClick={select} initial={{ opacity: 0 }} animate={{ opacity: 1 }}
    exit={{ opacity: 0 }} transition={{ duration: reduced ? 0 : .14 }}>
    <span>{label}</span>{label !== group && <small>{group}</small>}
  </motion.button>;
}

export function SettingsNavigation({ page, busy, onSelect }: Props) {
  const groupId = useId();
  const reduced = useReducedMotion();
  const [query, setQuery] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const filtering = Boolean(query.trim());
  const results = filtering ? findSettings(query) : [];
  function select(id: SectionId) {
    setQuery('');
    onSelect(id);
  }
  return <nav className="settings-nav" aria-label="设置分类">
    <div className="settings-search">
      <Icon name="search"/>
      <input aria-label="搜索设置" placeholder="搜索设置" ref={search} value={query} disabled={busy}
        onChange={event => setQuery(event.target.value)} onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter' && results.length) {
            event.preventDefault(); select(results[0].section.id);
          } else if (event.key === 'Escape' && query) {
            event.preventDefault(); event.stopPropagation(); setQuery('');
          }
        }}/>
      {query && <button aria-label="清除搜索" type="button" disabled={busy} onClick={() => { setQuery(''); search.current?.focus(); }}><Icon name="close"/></button>}
    </div>
    <div className="settings-directory-stack pane-stack"><AnimatePresence initial={false}>
      <SwitchPane key={filtering ? 'results' : 'directory'} className="settings-directory">
      {filtering ? <>
        <p className="settings-group-label" role="status">{results.length ? '搜索结果' : '没有找到相关设置'}</p>
        <div className="settings-result-list"><AnimatePresence initial={false} mode="popLayout">
        {results.map(({ page: found, section }) => <SettingsSearchResult key={section.id} label={section.label}
          group={found.label} disabled={busy} select={() => select(section.id)}/>)}
        </AnimatePresence></div>
      </> : <LayoutGroup id={groupId}>{settingsGroups.map(group => <div className="settings-group" key={group.label}>
        <p className="settings-group-label">{group.label}</p>
        {group.pages.map(item => <button type="button" className="settings-page-link" key={item.id}
          aria-current={page.id === item.id ? 'page' : undefined} disabled={busy}
          onClick={() => { if (page.id !== item.id) select(item.sections[0].id); }}>
          {page.id === item.id && <motion.span aria-hidden="true" className="settings-current-highlight" layoutId="current-page"
            transition={{ duration: reduced ? 0 : .19, ease: [0.23, 1, 0.32, 1] }}/>}
          <Icon name={item.icon}/>{item.label}
        </button>)}
      </div>)}</LayoutGroup>}
      </SwitchPane>
    </AnimatePresence></div>
  </nav>;
}

export function SettingsTabs({ page, section, busy, onSelect }: Props & { section: SectionId }) {
  if (page.sections.length === 1) return null;
  return <div className="music-settings-tabs settings-tabs" role="tablist" aria-label={page.label}>
    {page.sections.map((item, index) => <button type="button" role="tab" key={item.id} id={`settings-tab-${item.id}`}
      aria-controls="settings-section" aria-selected={section === item.id} tabIndex={section === item.id ? 0 : -1}
      disabled={busy} onClick={() => onSelect(item.id)} onKeyDown={event => {
        const count = page.sections.length;
        const next = { ArrowLeft: (index + count - 1) % count, ArrowRight: (index + 1) % count, Home: 0, End: count - 1 }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        const id = page.sections[next].id;
        onSelect(id); document.getElementById(`settings-tab-${id}`)?.focus();
      }}>{item.label}</button>)}
  </div>;
}
