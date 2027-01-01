import type { Route } from './core/router.js';
import { t } from './i18n/index.js';
import { renderHome, renderReadings } from './pages/home/index.js';
import { renderMovies } from './pages/movies/index.js';
import { renderWatch } from './pages/movies/watch.js';
import { renderDevice } from './pages/network/device.js';
import { renderHomeDay } from './pages/network/homeDay.js';
import { renderNetwork } from './pages/network/index.js';
import { renderInternetReport } from './pages/network/internetReport.js';
import { renderRadar } from './pages/network/radar.js';
import { renderSignalMap } from './pages/network/signalMap.js';
import { renderPlugs } from './pages/plugs/index.js';
import { renderRoutines } from './pages/plugs/routines.js';
import { renderShortcuts } from './pages/plugs/shortcuts.js';
import { renderAbout } from './pages/settings/about.js';
import { renderBackups } from './pages/settings/backups.js';
import { renderDns } from './pages/settings/dns.js';
import { renderSettings } from './pages/settings/index.js';
import { renderLights } from './pages/settings/lights.js';
import { renderNotifications } from './pages/settings/notifications.js';
import { renderPerformance } from './pages/settings/performance.js';
import { renderPower } from './pages/settings/power.js';
import { renderRadios } from './pages/settings/radios.js';
import { renderRaspberry } from './pages/settings/raspberry.js';
import { renderUsb } from './pages/settings/usb.js';
import { renderSpeakers } from './pages/speakers/index.js';
import { renderAutomation } from './pages/storage/automation.js';
import { renderFiles } from './pages/storage/files.js';
import { renderGuide } from './pages/storage/guide.js';
import { renderStorage } from './pages/storage/index.js';

/** Every in-app page. overview.py serves the shell for exactly these paths (APP_ROUTES). */
export const ROUTES: ReadonlyArray<Route> = [
  { pattern: '/', tab: 'home', title: t('Home'), parent: null, render: renderHome },
  { pattern: '/readings', tab: 'home', title: t('All readings'), parent: '/', render: renderReadings },
  { pattern: '/movies', tab: 'movies', title: t('Movies'), parent: null, render: renderMovies },
  { pattern: '/movies/watch', tab: 'movies', title: t('Movie'), parent: '/movies', render: renderWatch },
  { pattern: '/network', tab: 'network', title: t('Network'), parent: null, render: renderNetwork },
  { pattern: '/network/device/:id', tab: 'network', title: t('Device'), parent: '/network', render: renderDevice },
  { pattern: '/network/internet-report', tab: 'network', title: t('Monthly report'), parent: '/network', render: renderInternetReport },
  { pattern: '/network/signal-map', tab: 'network', title: t('Signal map'), parent: '/network', render: renderSignalMap },
  { pattern: '/network/home-day', tab: 'network', title: t('Home timeline'), parent: '/network', render: renderHomeDay },
  { pattern: '/network/radar', tab: 'network', title: t('Radio radar'), parent: '/network', render: renderRadar },
  { pattern: '/storage', tab: 'storage', title: t('Storage'), parent: null, render: renderStorage },
  { pattern: '/storage/files', tab: 'storage', title: t('Files'), parent: '/storage', render: renderFiles },
  { pattern: '/storage/guide', tab: 'storage', title: t('How to connect'), parent: '/storage', render: renderGuide },
  { pattern: '/storage/automation', tab: 'storage', title: t('Automation'), parent: '/storage', render: renderAutomation },
  { pattern: '/settings', tab: 'settings', title: t('Settings'), parent: null, render: renderSettings },
  { pattern: '/settings/about', tab: 'settings', title: t('About'), parent: '/settings', render: renderAbout },
  { pattern: '/settings/raspberry', tab: 'settings', title: 'Raspberry Pi', parent: '/settings', render: renderRaspberry },
  { pattern: '/settings/dns', tab: 'settings', title: t('DNS & filtering'), parent: '/settings', render: renderDns },
  { pattern: '/speakers', tab: 'home', title: t('Speakers'), parent: '/', render: renderSpeakers },
  { pattern: '/plugs', tab: 'home', title: t('Plugs'), parent: '/', render: renderPlugs },
  { pattern: '/plugs/routines', tab: 'home', title: t('Routines'), parent: '/plugs', render: renderRoutines },
  { pattern: '/plugs/shortcuts', tab: 'home', title: t('Siri & Shortcuts'), parent: '/plugs', render: renderShortcuts },
  { pattern: '/settings/backups', tab: 'settings', title: t('Backups'), parent: '/settings', render: renderBackups },
  { pattern: '/settings/notifications', tab: 'settings', title: t('Phone alerts'), parent: '/settings', render: renderNotifications },
  { pattern: '/settings/raspberry/lights', tab: 'settings', title: t('Lights'), parent: '/settings/raspberry', render: renderLights },
  { pattern: '/settings/raspberry/usb', tab: 'settings', title: 'USB', parent: '/settings/raspberry', render: renderUsb },
  { pattern: '/settings/raspberry/radios', tab: 'settings', title: t('Radios'), parent: '/settings/raspberry', render: renderRadios },
  { pattern: '/settings/raspberry/performance', tab: 'settings', title: t('Performance'), parent: '/settings/raspberry', render: renderPerformance },
  { pattern: '/settings/raspberry/power', tab: 'settings', title: t('Power & services'), parent: '/settings/raspberry', render: renderPower },
];

const NETWORK_VIEWS = new Set(['map', 'traffic', 'ports']);
/** Bookmarked server-page URLs (and their #view hashes) open the matching app page. */
export function legacyTarget(url: URL): string | null {
  if (url.pathname === '/network-map') {
    const view = url.hash.slice(1);
    return NETWORK_VIEWS.has(view) && view !== 'map' ? `/network?view=${view}` : '/network';
  }
  if (url.pathname === '/automation') return `/storage/automation${url.search}`;
  if (url.pathname === '/storage/movies') return '/movies';
  if (url.pathname === '/index.html') return '/';
  return null;
}
