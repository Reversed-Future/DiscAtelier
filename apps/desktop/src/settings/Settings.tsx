import { EnhancementSettings, type EnhancementSection } from '../enhancement/EnhancementSettings';
import { useRef, useState } from 'react';
import { AnimatePresence } from 'motion/react';
import { SwitchPane } from '../ui/SwitchPane';
import { WindowSettings } from '../shell/WindowSettings';
import { VideoSettings } from '../video/VideoSettings';
import { Modal } from '../ui/Modal';
import { useSettingsTransition } from './useSettingsTransition';
import { MusicOutputSettings } from './MusicOutputSettings';
import { PlaybackSettings } from '../optical/PlaybackSettings';
import { IntegrationSettings } from '../integrations/IntegrationSettings';
import { ExchangeSettings } from '../exchange/ExchangeSettings';
import { EqualizerSettings } from '../playback/EqualizerSettings';
import { IgdbSettings } from '../game/IgdbSettings';
import { GameSettings } from './GameSettings';
import { ArchiveSettings } from './ArchiveSettings';
import { TagSettings } from './TagSettings';
import type { TagMatchMode } from '../library/types';
import { RecentlyDeleted } from './RecentlyDeleted';
import { DataSettings } from './DataSettings';
import { MusicSettings } from './MusicSettings';
import { AboutSettings } from './AboutSettings';
import { SubtitleSettings, type SubtitleSection } from './SubtitleSettings';
import { SettingsNavigation, SettingsTabs } from './SettingsNavigation';
import { settingsPages, type SectionId } from './settingsDirectory';

const entryPoints = { home: 'backups', discogs: 'discogs', about: 'app', audio: 'equalizer' } as const;

export function Settings({ initialPage, libraryAvailable, onRestore, onRecovered, onTagChanged, onTagMatchModeChange, onClose }: {
  onTagMatchModeChange(mode: TagMatchMode): void;
  initialPage: keyof typeof entryPoints; libraryAvailable: boolean; onRestore(): void; onRecovered(): void; onTagChanged(original: string | null, replacement: string | null): void; onClose(): void;
}) {
  const [section, setSection] = useState<SectionId>(entryPoints[initialPage]);
  const [enhancementSection,setEnhancementSection] = useState<EnhancementSection>();
  const [subtitleSection, setSubtitleSection] = useState<SubtitleSection>();
  const [igdbVisited,setIgdbVisited] = useState(false);
  const [outputVisited, setOutputVisited] = useState(false);
  const [assistantVisited, setAssistantVisited] = useState(false);
  const [busy, setBusy] = useState(false);
  const page = settingsPages.find(item => item.sections.some(tab => tab.id === section))!;
  const showTabs = page.sections.length > 1 || page.sections[0].label !== page.label;
  const content = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const switchPane = useSettingsTransition(content, section);
  function navigate(id: SectionId) {
    if (busy || id === section) return;
    switchPane(id);
    if (id === 'igdb') setIgdbVisited(true);
    if (id === 'musicOutput') setOutputVisited(true);
    if (id === 'assistant') setAssistantVisited(true);
    if (id === 'appearance' || id === 'speech' || id === 'models') setSubtitleSection(id);
    if (id === 'interpolation' || id === 'rifeModels' || id === 'rifePerformance') setEnhancementSection(id);
    setSection(id);
  }

  function controls() {
    switch (section) {
      case 'gameImages': return <GameSettings/>;
      case 'archives': return <ArchiveSettings/>;
      case 'tags': return <TagSettings onBusy={setBusy} onChanged={onTagChanged} onModeChange={onTagMatchModeChange}/>;
      case 'trash': return <RecentlyDeleted onBusy={setBusy} onRecovered={onRecovered}/>;
      case 'window': return <WindowSettings/>;
      case 'backups': case 'logs': return <DataSettings section={section} libraryAvailable={libraryAvailable} onRestore={onRestore} onBusy={setBusy}/>;
      case 'discogs': case 'musicbrainz': case 'netease': return <MusicSettings section={section} onBusy={setBusy}/>;
      case 'tmdb': case 'bangumi': return <VideoSettings section={section} onBusy={setBusy}/>;
      case 'today': case 'ratesApi': return <ExchangeSettings section={section} onBusy={setBusy}/>;
      case 'mediaKeys': case 'bluray': case 'engines': return <PlaybackSettings section={section} onBusy={setBusy}/>;
      case 'equalizer': return <EqualizerSettings/>;
      case 'app': case 'credits': return <AboutSettings section={section} onBusy={setBusy}/>;
      case 'igdb': case 'musicOutput': case 'assistant': case 'appearance': case 'speech': case 'models': return null;
    }
  }
  return <Modal title="设置" onClose={onClose} busy={busy} className="settings-panel">
    <div className="settings-layout">
      <SettingsNavigation page={page} busy={busy} onSelect={id => { navigate(id); heading.current?.focus(); }}/>
      <div className="settings-workspace">
        <header className="settings-page-heading">
          <h3 ref={heading} tabIndex={-1} id="settings-page-title">{page.label}</h3>
        </header>
        <div className="settings-viewport">
          <AnimatePresence initial={false}>
            {showTabs && <SwitchPane key="tabs" className="settings-tab-strip">
              <SettingsTabs page={page} section={section} busy={busy} onSelect={navigate}/>
            </SwitchPane>}
          </AnimatePresence>
          <div ref={content} id="settings-section" className="settings-content" data-long-scroll
            role={showTabs ? 'tabpanel' : 'region'}
            aria-labelledby={showTabs ? `settings-tab-${section}` : 'settings-page-title'}>
            {controls()}
            {igdbVisited && <div hidden={section !== 'igdb'}><IgdbSettings onBusy={setBusy}/></div>}
            {outputVisited && <div hidden={section !== 'musicOutput'}><MusicOutputSettings onBusy={setBusy}/></div>}
            {assistantVisited && <div hidden={section !== 'assistant'}>
              <IntegrationSettings kind="assistant" onBusy={setBusy}/>
            </div>}
            {enhancementSection && <div hidden={page.id !== 'enhancement'}>
              <EnhancementSettings section={enhancementSection}/>
            </div>}
            {subtitleSection && <div hidden={page.id !== 'subtitles'}>
              <SubtitleSettings section={subtitleSection} onAssistant={() => navigate('assistant')} onBusy={setBusy}/>
            </div>}
          </div>
        </div>
      </div>
    </div>
  </Modal>;
}
