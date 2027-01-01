import type { HomeView } from '../../contracts/home.js';
import type { Session } from '../../contracts/session.js';
import { h, icon, ICONS } from '../../core/dom.js';
import { ago, celsius, milliseconds, UNKNOWN } from '../../core/format.js';
import { serverText, t } from '../../i18n/index.js';
import { sparkline } from '../../ui/chart.js';
import { section } from '../../ui/section.js';
import type { HomeContext } from './context.js';

interface Tile {
  path: string;
  label: string;
  value: string;
  detail: string;
  href: string;
  needsAttention?: boolean;
  chart?: SVGSVGElement | null;
}

function tile({ path, label, value, detail, href, needsAttention = false, chart = null }: Tile, isStale: boolean): HTMLElement {
  return h('a', { className: `glance${needsAttention ? ' is-warn' : ''}${isStale ? ' is-stale' : ''}`, attrs: { href }, dataset: { focusKey: `glance-${label}` } }, [
    h('span', { className: 'glance-head' }, [icon(path), h('span', { text: label })]),
    h('b', { className: 'glance-value', text: value }),
    h('small', { className: 'glance-detail', text: detail }),
    chart,
  ]);
}

/** Each part of the home in one number; the tile opens the page that explains it. */
export function glanceSection(view: HomeView, context: HomeContext, features: Session['features']): HTMLElement {
  const { internet, pihole, network, pi, backups, tablet, macStorage, tailscale } = view,
    isOffline = internet.state === 'offline',
    isLowOnMac = macStorage !== null && macStorage.diskFreePercent < 15,
    tiles: Array<Tile> = [
      {
        path: ICONS.link,
        label: t('Internet'),
        value: isOffline ? t('Offline') : milliseconds(internet.internetMs),
        detail: isOffline ? t('No connection') : internet.state === 'connected' ? t('Connected') : t('No reading'),
        href: '/network?view=traffic',
        needsAttention: isOffline,
      },
      {
        path: ICONS.shield,
        label: t('Ad blocking'),
        value: pihole === null ? UNKNOWN : `${pihole.percentBlocked.toFixed(0)}%`,
        detail: pihole === null ? t('No reading') : pihole.blocking === 'enabled' ? t('Blocked today') : t('Paused'),
        href: '/settings/dns',
        needsAttention: pihole?.blocking !== 'enabled',
      },
      { path: ICONS.network, label: t('Devices'), value: String(network.online), detail: t('at home now'), href: '/network' },
      {
        path: ICONS.board,
        label: 'Raspberry Pi',
        value: celsius(pi.temperatureCelsius),
        detail: pi.power.needsAttention || pi.rebootRequired ? (pi.rebootRequired ? t('Restart needed') : serverText(pi.power.label)) : t('Last 24 hours'),
        href: '/settings/raspberry',
        needsAttention: pi.power.needsAttention || (pi.temperatureCelsius ?? 0) >= 70,
        chart: sparkline(pi.temperatureHistory, t('Temperature, last 24 hours')),
      },
    ];
  if (tablet)
    tiles.push({ path: ICONS.tablet, label: t('Tablet'), value: serverText(tablet.summary), detail: t('See readings'), href: '/readings?section=tablet', needsAttention: tablet.tone === 'warn' });
  if (macStorage)
    tiles.push({
      path: ICONS.laptop,
      label: t('Mac free space'),
      value: `${macStorage.diskFreePercent}%`,
      detail: macStorage.cleanup === 'available' && macStorage.isCurrent ? t('Cleanup ready') : ago(macStorage.observedAt),
      href: '/readings?section=mac',
      needsAttention: isLowOnMac,
    });
  if (features.backups)
    tiles.push({
      path: ICONS.backup,
      label: t('Backup'),
      value: backups.latest ? ago(backups.latest.at) : t('None'),
      detail: backups.isFresh ? t('Encrypted backup') : t('Needs attention'),
      href: '/settings/backups',
      needsAttention: !backups.isFresh,
    });
  if (tailscale !== null && tailscale.length > 0)
    tiles.push({
      path: ICONS.console,
      label: 'Tailscale',
      value: t('{0} of {1}', tailscale.filter(peer => peer.online).length, tailscale.length),
      detail: t('Online'),
      href: '/readings?section=tailscale',
    });
  return section({ title: t('At a glance'), link: { label: t('All readings'), href: '/readings' } }, [
    h(
      'div',
      { className: 'glances' },
      tiles.map(item => tile(item, context.isStale))
    ),
  ]);
}
