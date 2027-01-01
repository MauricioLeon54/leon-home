import type { Session } from '../../contracts/session.js';
import { h, icon, ICONS } from '../../core/dom.js';
import { t } from '../../i18n/index.js';

/** What people open the app for, one tap from Home. Only what this node has. */
export function shortcutsSection(features: Session['features']): HTMLElement | null {
  const tiles = [
    features.plugs ? { label: t('Plugs'), href: '/plugs', path: ICONS.plug } : null,
    features.plugs && features.routines ? { label: t('Routines'), href: '/plugs/routines', path: ICONS.moon } : null,
    features.speakers ? { label: t('Speakers'), href: '/speakers', path: ICONS.speaker } : null,
    features.storage ? { label: t('Movies'), href: '/storage/movies', path: ICONS.film } : null,
    features.storage ? { label: t('Files'), href: '/storage/files', path: ICONS.folder } : null,
  ].filter(tile => tile !== null);
  if (tiles.length === 0) return null;
  return h(
    'nav',
    { className: 'shortcuts', attrs: { 'aria-label': t('Shortcuts') } },
    tiles.map(tile => h('a', { className: 'shortcut', attrs: { href: tile.href } }, [icon(tile.path), h('span', { text: tile.label })]))
  );
}
