import { type DeviceDay, type HomeDay, parseHomeDay, type Period } from '../../contracts/homeDay.js';
import { h } from '../../core/dom.js';
import { clock } from '../../core/format.js';
import type { PageView, RouteContext } from '../../core/router.js';
import { t } from '../../i18n/index.js';
import { dayStrip, type StripBar } from '../../ui/dayStrip.js';
import { emptyState } from '../../ui/empty.js';
import { card, section } from '../../ui/section.js';
import { livePage } from '../settings/livePage.js';

const REFRESH_MS = 60_000;
/** Average over ten minutes. Background sync stays far below; video, calls and downloads go above. */
const BUSY_MBPS = 0.5;
const [FLOOR_DBM, CEILING_DBM] = [-85, -35];
const NIGHT_ENDS_HOUR = 6;

type Connected = Exclude<Period, null | 'away'>;
const isConnected = (period: Period): period is Connected => period !== null && period !== 'away';
const isBusy = (period: Connected): boolean => (period.mbps ?? 0) >= BUSY_MBPS;
const share = (dbm: number): number => Math.min(1, Math.max(0, (dbm - FLOOR_DBM) / (CEILING_DBM - FLOOR_DBM)));

function duration(periods: number, binSeconds: number): string {
  const total = Math.round((periods * binSeconds) / 60);
  return total < 60 ? t('{0} min', total) : t('{0} h {1} min', Math.floor(total / 60), total % 60);
}
function row(name: string, detail: string, strip: SVGSVGElement): HTMLElement {
  return h('div', { className: 'day-row' }, [h('div', { className: 'day-row-head' }, [h('b', { text: name }), h('span', { text: detail })]), strip]);
}
function axis(day: HomeDay): HTMLElement {
  const end = day.start + day.binSeconds * 144;
  return h(
    'div',
    { className: 'axis', attrs: { 'aria-hidden': 'true' } },
    [0, 1, 2, 3, 4].map(step => h('span', { text: step === 4 ? t('Now') : clock(day.start + ((end - day.start) * step) / 4) }))
  );
}

function timelineRow(device: DeviceDay, day: HomeDay): HTMLElement {
  const connected = device.periods.filter(isConnected),
    busy = connected.filter(isBusy).length,
    detail = t('Connected {0} · busy {1}', duration(connected.length, day.binSeconds), duration(busy, day.binSeconds)),
    bars = device.periods.map((period): StripBar | null =>
      period === null ? null : period === 'away' ? { from: 0, to: 0.08, tone: 'away' } : isBusy(period) ? { from: 0, to: 1, tone: 'busy' } : { from: 0, to: 0.45, tone: 'quiet' }
    );
  return row(device.name, detail, dayStrip(bars, `${device.name}: ${detail}`));
}

/** Average spread inside each period, by night (0:00–6:00) or the rest of the day; null without readings. */
export function averageSwing(device: DeviceDay, day: HomeDay, isNight: boolean): number | null {
  const spreads = device.periods.flatMap((period, index) => {
    if (!isConnected(period) || period.low === null || period.high === null) return [];
    const isNightPeriod = new Date((day.start + index * day.binSeconds) * 1000).getHours() < NIGHT_ENDS_HOUR;
    return isNightPeriod === isNight ? [period.high - period.low] : [];
  });
  return spreads.length === 0 ? null : spreads.reduce((sum, spread) => sum + spread, 0) / spreads.length;
}
function signalRow(device: DeviceDay, day: HomeDay): HTMLElement {
  const swing = (isNight: boolean): string => {
      const value = averageSwing(device, day, isNight);
      return value === null ? '—' : `${value.toFixed(1)} dB`;
    },
    detail = t('Swing: night {0}, day {1}', swing(true), swing(false)),
    bars = device.periods.map((period): StripBar | null =>
      isConnected(period) && period.low !== null && period.high !== null ? { from: share(period.low), to: share(period.high), tone: 'quiet' } : null
    );
  return row(device.name, detail, dayStrip(bars, `${device.name}: ${detail}`, 'tall'));
}

/** The router's last 24 hours: connection and traffic per device, then how much each signal moved. */
export function renderHomeDay(context: RouteContext): PageView {
  return livePage<HomeDay>({
    context,
    path: '/api/v1/home-day',
    parse: parseHomeDay,
    intervalMs: REFRESH_MS,
    observedAt: () => null,
    build(day) {
      if (day.devices.length === 0) return [emptyState({ title: t('Nothing recorded yet'), detail: t('The Pi starts recording now. The first period appears within a minute.') })];
      const byActivity = [...day.devices].sort((a, b) => b.periods.filter(isConnected).length - a.periods.filter(isConnected).length),
        withSignal = byActivity.filter(device => device.periods.some(period => isConnected(period) && period.dbm !== null));
      return [
        section({ title: t('Devices'), meta: t('Last 24 hours') }, [
          card([
            ...byActivity.map(device => timelineRow(device, day)),
            axis(day),
            h('p', {
              className: 'note',
              text: t('Tall bars: busy, 0.5 Mbps or more on average. Short bars: connected but quiet. Empty: no router reading. A sleeping phone can drop off Wi-Fi without leaving home.'),
            }),
          ]),
        ]),
        withSignal.length === 0
          ? null
          : section({ title: t('Signal diary') }, [
              card([
                ...withSignal.map(device => signalRow(device, day)),
                axis(day),
                h('p', {
                  className: 'note',
                  text: t(
                    'Each bar runs from the weakest to the strongest reading in 10 minutes; higher is stronger. Swing is the average height of the bars. Devices that never move are the interesting ones: a calmer night may mean fewer people walking around, but doors, traffic and neighbours also change it.'
                  ),
                }),
              ]),
            ]),
      ];
    },
  });
}
