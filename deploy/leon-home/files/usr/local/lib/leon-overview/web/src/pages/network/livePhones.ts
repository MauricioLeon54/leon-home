import type { Plan, SignalMapView, SignalPoint, Spot } from '../../contracts/signalMap.js';
import { h } from '../../core/dom.js';
import { t } from '../../i18n/index.js';
import { list, type ListRow } from '../../ui/list.js';
import { section } from '../../ui/section.js';
import { likeness, PHONE_COLORS, type PhoneReading, roomAt } from './planCanvas.js';

const STORAGE_KEY = 'leon-live-phones';
/** The median of the last readings (15 s apart) ignores a single odd one. */
const SMOOTHING = 3;
const NEAR_M = 1.2;
const MAX_PLACES = 4;

/** The nearest named furniture, or the room: how a person would say where the spot is. */
function placeName(plan: Plan, spot: Spot): string {
  let nearest = { name: roomAt(plan, spot)?.name ?? '', distance: NEAR_M };
  for (const item of plan.items) {
    if (item.name === '' || roomAt(plan, item)?.zone !== roomAt(plan, spot)?.zone) continue;
    const distance = Math.hypot(Math.max(item.x - spot.x, 0, spot.x - item.x - item.width), Math.max(item.y - spot.y, 0, spot.y - item.y - item.length));
    if (distance < nearest.distance) nearest = { name: item.name, distance };
  }
  return nearest.name;
}
/** Measured places whose signal cannot be told apart from this one, best match first. */
export function likelyPlaces(plan: Plan, points: ReadonlyArray<SignalPoint>, dbm: number): Array<string> {
  const matches = points.filter(point => likeness(point.dbm, dbm) > 0).sort((a, b) => Math.abs(a.dbm - dbm) - Math.abs(b.dbm - dbm));
  return [...new Set(matches.map(point => placeName(plan, point)))].slice(0, MAX_PLACES);
}

export interface LivePhones {
  element: HTMLElement;
  /** Take in a new view; returns what the plan should light up. */
  update(view: SignalMapView): Array<PhoneReading>;
}

/** Choose up to three phones; each lights the places where its signal fits what was measured. */
export function createLivePhones(onChange: () => void): LivePhones {
  const recent = new Map<string, Array<number>>(),
    element = h('div');
  let chosen = stored(),
    lastObservedAt = 0,
    painted = '';

  function stored(): Array<string> {
    try {
      return (localStorage.getItem(STORAGE_KEY) ?? '').split(',').filter(Boolean).slice(0, PHONE_COLORS.length);
    } catch {
      return [];
    }
  }
  function toggle(address: string): void {
    chosen = chosen.includes(address) ? chosen.filter(item => item !== address) : [...chosen, address].slice(-PHONE_COLORS.length);
    try {
      localStorage.setItem(STORAGE_KEY, chosen.join(','));
    } catch {
      /* Private browsing: the choice lasts until the page closes. */
    }
    onChange();
  }
  function collect({ router }: SignalMapView): void {
    if (router.status !== 'current') recent.clear();
    if (router.status !== 'current' || router.observedAt === null || router.observedAt <= lastObservedAt) return;
    lastObservedAt = router.observedAt;
    const present = new Set(router.devices.map(device => device.address));
    for (const address of recent.keys()) if (!present.has(address)) recent.delete(address);
    for (const { address, signalDbm } of router.devices) recent.set(address, [...(recent.get(address) ?? []), signalDbm].slice(-SMOOTHING));
  }
  function median(address: string): number | null {
    const sorted = [...(recent.get(address) ?? [])].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)] ?? null;
  }
  function detail(view: SignalMapView, address: string): string {
    const dbm = median(address);
    if (dbm === null || !view.plan) return t('Not on Wi-Fi now');
    if (!chosen.includes(address)) return `${dbm} dBm`;
    const places = likelyPlaces(view.plan, view.points, dbm);
    return places.length ? t('{0} dBm · could be near: {1}', dbm, places.join(', ')) : t('{0} dBm · no measured spot has this signal', dbm);
  }
  return {
    element,
    update(view) {
      collect(view);
      const missing = chosen.filter(address => !view.router.devices.some(device => device.address === address)).map(address => ({ address, name: address })),
        rows = [...view.router.devices, ...missing].map(({ address, name }) => ({ address, name, detail: detail(view, address), index: chosen.indexOf(address) })),
        key = JSON.stringify(rows);
      // Rebuilt only on change, so a focused row keeps its focus between readings.
      if (key !== painted) {
        painted = key;
        element.replaceChildren(
          section({ title: t('Devices on the map'), meta: t('Up to {0}', PHONE_COLORS.length) }, [
            list(
              rows.map((item): ListRow => ({
                kind: 'action',
                title: item.name,
                detail: item.detail,
                value: item.index >= 0 ? t('Shown') : t('Show'),
                accessories: item.index >= 0 ? [h('i', { className: `phone-key is-${PHONE_COLORS[item.index] ?? 'text'}`, attrs: { 'aria-hidden': 'true' } })] : [],
                onSelect: () => toggle(item.address),
              }))
            ),
            h('p', {
              className: 'note',
              text: t(
                'Lit floor is every place where the signal fits, not a position: one router knows how strong a phone is, not its direction. It works best with the phone used for measuring. Tell people at home before you show their phones.'
              ),
            }),
          ])
        );
      }
      return chosen.flatMap((address, index) => {
        const dbm = median(address),
          color = PHONE_COLORS[index];
        return dbm === null || !color ? [] : [{ color, dbm }];
      });
    },
  };
}
