import { type Neighbour, parseRadar, type RadarScan, type RadarView } from '../../contracts/radar.js';
import { h } from '../../core/dom.js';
import { clock } from '../../core/format.js';
import type { PageView, RouteContext } from '../../core/router.js';
import { t } from '../../i18n/index.js';
import { dayStrip, type StripBar } from '../../ui/dayStrip.js';
import { emptyState } from '../../ui/empty.js';
import { list } from '../../ui/list.js';
import { reading, readingGrid } from '../../ui/reading.js';
import { card, section } from '../../ui/section.js';
import { livePage } from '../settings/livePage.js';

const REFRESH_MS = 60_000;
const SHOWN = 15;
/** The only 2.4 GHz channels that do not overlap each other. */
const CLEAR_CHANNELS = [1, 6, 11] as const;
/** 80 MHz groups of 5 GHz, by first and last channel. */
const GROUPS = [
  [36, 48],
  [52, 64],
  [100, 112],
  [116, 128],
  [132, 144],
  [149, 161],
] as const;

interface Lane {
  label: string;
  networks: Array<Neighbour>;
  /** Total received power, so one strong neighbour weighs more than many faint ones. */
  power: number;
}
function lane(label: string, networks: Array<Neighbour>): Lane {
  return { label, networks, power: networks.reduce((sum, { dbm }) => sum + 10 ** (dbm / 10), 0) };
}
/** Neighbours that reach each 2.4 GHz channel choice (a 20 MHz signal spreads over four channels). */
export function lanes(networks: ReadonlyArray<Neighbour>, band: '2.4' | '5'): Array<Lane> {
  const inBand = networks.filter(network => network.band === band);
  if (band === '2.4')
    return CLEAR_CHANNELS.map(channel =>
      lane(
        t('Channel {0}', channel),
        inBand.filter(network => Math.abs(network.channel - channel) < 4)
      )
    );
  return GROUPS.map(([first, last]) =>
    lane(
      t('Channels {0}–{1}', first, last),
      inBand.filter(network => network.channel >= first && network.channel <= last)
    )
  );
}
export function quietest(options: ReadonlyArray<Lane>): Lane | null {
  return options.reduce<Lane | null>((best, option) => (best === null || option.power < best.power ? option : best), null);
}

function bandSection(title: string, options: Array<Lane>): HTMLElement {
  const best = quietest(options);
  return section({ title, ...(best ? { meta: t('Quietest: {0}', best.label) } : {}) }, [
    list(
      options.map(({ label, networks }) => {
        const strongest = networks.reduce<number | null>((top, { dbm }) => (top === null || dbm > top ? dbm : top), null);
        return { kind: 'value', title: label, detail: strongest === null ? t('No neighbours heard') : t('Strongest neighbour {0} dBm', strongest), value: String(networks.length) };
      })
    ),
  ]);
}
function historyStrip(scan: RadarScan, key: 'wifi' | 'bluetooth', label: string): HTMLElement {
  const values = scan.history.map(entry => entry[key]),
    peak = Math.max(1, ...values.map(value => value ?? 0)),
    bars = values.map((value): StripBar | null => (value === null ? null : { from: 0, to: value / peak, tone: 'quiet' }));
  return h('div', { className: 'day-row' }, [
    h('div', { className: 'day-row-head' }, [h('b', { text: label }), h('span', { text: t('Most: {0}', peak) })]),
    dayStrip(bars, `${label}. ${t('Most: {0}', peak)}`, 'tall'),
  ]);
}

function content({ scan, ownNetworks }: RadarView): Array<HTMLElement> {
  if (!scan) return [emptyState({ title: t('The Pi has not listened yet'), detail: t('It listens every 30 minutes, about 30 seconds each time.') })];
  const own = new Set(ownNetworks),
    neighbours = scan.wifi?.filter(network => !own.has(network.ssid)) ?? null,
    { bluetooth } = scan;
  return [
    ...(neighbours
      ? [
          bandSection(t('Crowding on 2.4 GHz'), lanes(neighbours, '2.4')),
          bandSection(t('Crowding on 5 GHz'), lanes(neighbours, '5')),
          section({ title: t('Nearby networks'), meta: t('{0} heard', neighbours.length) }, [
            neighbours.length === 0
              ? h('p', { className: 'note', text: t('No neighbours heard') })
              : list(
                  neighbours
                    .slice(0, SHOWN)
                    .map(network => ({ kind: 'value', title: network.ssid || t('Hidden name'), detail: t('{0} GHz · channel {1}', network.band, network.channel), value: `${network.dbm} dBm` }))
                ),
            h('p', { className: 'note', text: t('Heard from the Pi’s corner, without your own networks. LEÓN never joins them and never changes your router’s channel.') }),
          ]),
        ]
      : [section({ title: 'Wi-Fi' }, [h('p', { className: 'note', text: t('The Wi-Fi radio did not answer in the last scan.') })])]),
    section({ title: 'Bluetooth' }, [
      card([
        readingGrid(
          [
            reading({ label: t('Close'), value: bluetooth ? String(bluetooth.near) : null, state: { kind: 'current' } }),
            reading({ label: t('Around'), value: bluetooth ? String(bluetooth.mid) : null, state: { kind: 'current' } }),
            reading({ label: t('Faint'), value: bluetooth ? String(bluetooth.far) : null, state: { kind: 'current' } }),
          ],
          3
        ),
        h('p', { className: 'note', text: t('Devices, not people: one person may carry several, and neighbours’ devices count too. Only counts are stored, never names or addresses.') }),
      ]),
    ]),
    section({ title: t('Last 24 hours'), meta: t('Last scan {0}', clock(scan.at)) }, [
      card([historyStrip(scan, 'wifi', t('Wi-Fi networks')), historyStrip(scan, 'bluetooth', t('Bluetooth devices'))]),
    ]),
  ];
}

/** What the Pi's own radios hear nearby: crowded Wi-Fi channels and how many Bluetooth devices. */
export function renderRadar(context: RouteContext): PageView {
  return livePage<RadarView>({ context, path: '/api/v1/radar', parse: parseRadar, intervalMs: REFRESH_MS, observedAt: view => view.scan?.at ?? null, build: content });
}
