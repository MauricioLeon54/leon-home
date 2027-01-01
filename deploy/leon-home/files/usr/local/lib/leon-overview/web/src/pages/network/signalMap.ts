import { parseSignalMap, type SignalMapView, type Spot } from '../../contracts/signalMap.js';
import { postSignalPoint, removeSignalPoints } from '../../core/api.js';
import { h } from '../../core/dom.js';
import type { PageView, RouteContext } from '../../core/router.js';
import { t } from '../../i18n/index.js';
import { button } from '../../ui/button.js';
import { confirm } from '../../ui/confirm.js';
import { emptyState } from '../../ui/empty.js';
import { reading, readingGrid } from '../../ui/reading.js';
import { card, section } from '../../ui/section.js';
import { createSegmented } from '../../ui/segmented.js';
import { showToast } from '../../ui/toast.js';
import { type LiveControls, livePage } from '../settings/livePage.js';
import { createLivePhones } from './livePhones.js';
import { createPlanCanvas, roomAt } from './planCanvas.js';
import { signalText } from './wifi.js';

const REFRESH_MS = 5000;
/** The router monitor reads signal every 15 s, so three fresh readings take about 45 s. */
const READINGS = 3;
const GIVE_UP_MS = 90_000;
const PHONE_KEY = 'leon-signal-phone';

type Mode = 'signal' | 'phones';
interface Measurement {
  startedMs: number;
  lastObservedAt: number;
  readings: Array<number>;
}

function savedPhone(): string {
  try {
    return localStorage.getItem(PHONE_KEY) ?? '';
  } catch {
    return '';
  }
}
function rememberPhone(address: string): void {
  try {
    localStorage.setItem(PHONE_KEY, address);
  } catch {
    /* Private browsing: the choice lasts until the page closes. */
  }
}

/** Walk the home with a phone: tap where you stand, and the router's own signal readings colour the floor. */
export function renderSignalMap(context: RouteContext): PageView {
  const token = context.session.actionToken;
  let latest: SignalMapView | null = null,
    controls: LiveControls | null = null,
    spot: Spot | null = null,
    phone = savedPhone(),
    measurement: Measurement | null = null,
    isSaving = false,
    hasFailed = false,
    isDisposed = false,
    deviceKey = '',
    mode: Mode = 'signal',
    wakeLock: WakeLockSentinel | null = null;

  const canvas = createPlanCanvas(next => {
      if (measurement || isSaving || mode === 'phones') return;
      spot = next;
      update();
    }),
    select = h('select', {
      className: 'time-input signal-phone',
      on: {
        change() {
          phone = select.value;
          rememberPhone(phone);
          update();
        },
      },
    }),
    status = h('p', { className: 'note', attrs: { role: 'status' } }),
    measureButton = button({ label: t('Measure here'), variant: 'primary', onPress: () => (measurement ? stop() : start()) }),
    undoButton = button({ label: t('Undo last'), onPress: () => void remove(latest?.points.at(-1)?.at ?? null) }),
    clearButton = button({ label: t('Clear map'), onPress: () => void clear() }),
    summary = h('div'),
    phones = createLivePhones(() => update()),
    modes = createSegmented<Mode>({
      label: t('Map shows'),
      options: [
        { value: 'signal', label: t('Signal') },
        { value: 'phones', label: t('Live phones') },
      ],
      value: mode,
      onChange(next) {
        mode = next;
        if (measurement) stop();
        else update();
      },
    }),
    signalParts = h('div', {}, [
      h('div', { className: 'signal-scale', attrs: { 'aria-hidden': 'true' } }, [h('span', { text: t('Weak') }), h('i'), h('span', { text: t('Strong') })]),
      section({ title: t('Measure') }, [
        card([h('label', { className: 'time-field' }, [t('Phone you are carrying'), select]), status, h('div', { className: 'speaker-actions' }, [measureButton, undoButton, clearButton])]),
      ]),
      section({ title: t('Summary') }, [
        card([
          summary,
          h('p', {
            className: 'note',
            text: t(
              'Numbers are measured by the router. Colours between them are estimates, and grey floor has no reading nearby. Signal shifts by a few dB with people, doors and how you hold the phone.'
            ),
          }),
        ]),
      ]),
    ]),
    root = h('div', { className: 'signal-map', dataset: { focusKey: 'signal-map' } }, [
      h('div', { className: 'signal-modes' }, [modes.element]),
      h('div', { className: 'signal-stage' }, [canvas.element]),
      signalParts,
      phones.element,
    ]);

  function keepAwake(): void {
    // Best effort: without it the phone may lock before the third reading, and the page says so.
    if (!('wakeLock' in navigator)) return;
    navigator.wakeLock.request('screen').then(
      lock => {
        if (measurement && !isDisposed) wakeLock = lock;
        else void lock.release();
      },
      () => undefined
    );
  }
  function stop(): void {
    measurement = null;
    void wakeLock?.release();
    wakeLock = null;
    if (!isDisposed) update();
  }
  function start(): void {
    if (!latest || !spot) return;
    measurement = { startedMs: Date.now(), lastObservedAt: latest.router.observedAt ?? 0, readings: [] };
    keepAwake();
    update();
  }

  /** Count each router reading once; save the median after the third. */
  function collect(view: SignalMapView): void {
    if (!measurement) return;
    const { router } = view,
      device = router.devices.find(item => item.address === phone);
    if (router.status === 'current' && router.observedAt !== null && router.observedAt > measurement.lastObservedAt) {
      measurement.lastObservedAt = router.observedAt;
      if (device) measurement.readings.push(device.signalDbm);
    }
    if (measurement.readings.length >= READINGS) void save(measurement.readings);
    else if (Date.now() - measurement.startedMs > GIVE_UP_MS) {
      stop();
      showToast('refused', t('The router did not report this phone. Check that it is on the home Wi-Fi and keep the screen on.'));
    }
  }
  async function write(work: () => ReturnType<typeof removeSignalPoints>): Promise<boolean> {
    isSaving = true;
    update();
    let isSaved = false;
    try {
      isSaved = (await work()).outcome === 'saved';
    } catch {
      /* Reported below; the next refresh shows what the Pi kept. */
    }
    isSaving = false;
    if (!isSaved) showToast('unverified', t('The Pi did not confirm. Check the map before trying again.'));
    if (!isDisposed) await controls?.run(() => Promise.resolve());
    return isSaved;
  }
  async function save(readings: ReadonlyArray<number>): Promise<void> {
    const sorted = [...readings].sort((a, b) => a - b),
      dbm = sorted[Math.floor(sorted.length / 2)],
      low = sorted[0],
      high = sorted.at(-1),
      at = spot;
    stop();
    if (dbm === undefined || low === undefined || high === undefined || !at) return;
    if (await write(() => postSignalPoint({ ...at, dbm, low, high }, token))) showToast('applied', t('Saved: {0}. Move to the next spot.', signalText(dbm)));
  }
  async function remove(at: number | null): Promise<void> {
    if (at !== null) await write(() => removeSignalPoints(at, token));
  }
  async function clear(): Promise<void> {
    const isConfirmed = await confirm({ title: t('Clear map'), message: t('Every measured spot is removed. The floor plan stays.'), confirmLabel: t('Clear map'), tone: 'danger' });
    if (isConfirmed) await write(() => removeSignalPoints(null, token));
  }

  function statusText(view: SignalMapView): string {
    if (hasFailed) return t('LEÓN Home is not answering. Check Tailscale on this phone.');
    if (view.router.status !== 'current') return t('No current router reading. Unlock the router in Network first.');
    if (measurement) return t('Stand still and keep the screen on: reading {0} of {1}. About 45 seconds in total.', measurement.readings.length + 1, READINGS);
    if (phone === '') return t('Choose the phone you are carrying.');
    const device = view.router.devices.find(item => item.address === phone);
    if (!device) return t('The router does not see this phone on Wi-Fi now.');
    const now = t('Signal now: {0}.', signalText(device.signalDbm));
    return `${now} ${spot && view.plan ? t('Spot chosen: {0}. Stand there and measure.', roomAt(view.plan, spot)?.name ?? '') : t('Tap the floor where you are standing. Drag sideways to turn the map.')}`;
  }
  function updatePhones(view: SignalMapView): void {
    // Rebuilt only when the choices change: a rebuild would close the picker while it is open.
    const key = JSON.stringify([phone, view.router.devices.map(({ address, name }) => [address, name])]);
    if (key === deviceKey) return;
    deviceKey = key;
    const isKnown = view.router.devices.some(device => device.address === phone);
    select.replaceChildren(
      h('option', { text: t('Choose a phone'), attrs: { value: '' } }),
      ...view.router.devices.map(({ address, name }) => h('option', { text: name === address ? address : `${name} · ${address}`, attrs: { value: address } })),
      ...(isKnown || phone === '' ? [] : [h('option', { text: phone, attrs: { value: phone } })])
    );
    select.value = phone;
  }
  function update(): void {
    const view = latest;
    if (!view?.plan) return;
    const { points } = view,
      levels = points.map(point => point.dbm),
      strongest = levels.length ? Math.max(...levels) : null,
      weakest = points.reduce<(typeof points)[number] | null>((low, point) => (low === null || point.dbm < low.dbm ? point : low), null),
      weakestRoom = weakest ? roomAt(view.plan, weakest)?.name : undefined,
      isBusy = measurement !== null || isSaving,
      isReady = !hasFailed && view.router.status === 'current' && view.router.devices.some(device => device.address === phone);
    const lit = phones.update(view);
    signalParts.hidden = mode !== 'signal';
    phones.element.hidden = mode !== 'phones';
    canvas.show({ plan: view.plan, points, spot, phones: mode === 'phones' ? lit : null });
    canvas.element.setAttribute('aria-label', t('3D floor plan with {0} measured spots. Use the arrow keys to move the chosen spot.', points.length));
    updatePhones(view);
    select.disabled = isBusy;
    const message = statusText(view);
    if (status.textContent !== message) status.textContent = message;
    measureButton.textContent = measurement ? t('Stop') : t('Measure here');
    measureButton.disabled = isSaving || (!measurement && (!spot || !isReady));
    undoButton.disabled = clearButton.disabled = isBusy || points.length === 0;
    summary.replaceChildren(
      readingGrid(
        [
          reading({ label: t('Spots'), value: String(points.length), state: { kind: 'current' } }),
          reading({ label: t('Strongest'), value: strongest === null ? null : `${strongest} dBm`, state: { kind: 'current' } }),
          reading({ label: weakestRoom === undefined ? t('Weakest') : t('Weakest, {0}', weakestRoom), value: weakest ? `${weakest.dbm} dBm` : null, state: { kind: 'current' } }),
        ],
        3
      )
    );
  }

  const page = livePage<SignalMapView>({
    context,
    path: '/api/v1/signal-map',
    parse: parseSignalMap,
    intervalMs: REFRESH_MS,
    // The same root node stays attached across refreshes, so a drag or an open picker is never interrupted.
    reuseReadOnlyDOM: () => true,
    observedAt: view => view.router.observedAt,
    build(view, state, live) {
      latest = view;
      controls = live;
      hasFailed = state.hasFailed;
      if (!view.plan) return [emptyState({ title: t('No floor plan yet'), detail: t('Install home-plan.json on the Pi to use this page.') })];
      collect(view);
      update();
      return [root];
    },
  });
  return {
    element: page.element,
    dispose() {
      isDisposed = true;
      stop();
      canvas.dispose();
      page.dispose?.();
    },
  };
}
