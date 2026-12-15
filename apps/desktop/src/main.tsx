import { TrayPanel } from './shell/TrayPanel';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { EqualizerWindow } from './playback/EqualizerWindow';
import { ExchangeProvider } from './exchange/ExchangeContext';
import { logError } from './logging';
import { installKeyboardFocus } from './ui/keyboardFocus';
import './styles/exchange.css';
import './video/video.css';
import './video/parts.css';
import './collection/list.css';
import './styles/shell.css';
import './styles/store.css';
import './styles/inspection.css';
import './styles/controls.css';
import './styles/desktop.css';
import './styles/models.css';
import './styles/shelf.css';
import './styles/optical.css';
import './styles/playback.css';
import './styles/catalog.css';
import './styles/settings.css';
import './styles/integrations.css';
import './styles/music-dock.css';
import './styles/window-chrome.css';

installKeyboardFocus();
// Let contextual actions and model gestures handle the event before suppressing WebView2's menu.
window.addEventListener('contextmenu', event => event.preventDefault());
window.addEventListener('error', event => {
  if (event.error || event.message) logError('window', event.error || event.message, `${event.filename || ''}:${event.lineno || 0}:${event.colno || 0}`);
});
window.addEventListener('unhandledrejection', event => logError('unhandled-rejection', event.reason));

const windowLabel = (() => {
  try { return getCurrentWindow().label; } catch { return ''; }
})();
createRoot(document.getElementById('root')!).render(
  windowLabel === 'equalizer'
    ? <EqualizerWindow/>
    : location.hash === '#tray' ? <TrayPanel/> : <ExchangeProvider><App/></ExchangeProvider>,
);
