import { type HomeView, parseHome } from '../../contracts/home.js';
import { h } from '../../core/dom.js';
import { getView, HttpError } from '../../core/http.js';
import { enter } from '../../core/motion.js';
import { poll, STALE_AFTER_MS } from '../../core/poll.js';
import type { PageView, RouteContext } from '../../core/router.js';
import { t } from '../../i18n/index.js';
import { createBanner } from '../../ui/banner.js';
import { emptyState } from '../../ui/empty.js';
import { skeleton } from '../../ui/skeleton.js';
import type { SwitchOutcome } from '../../ui/switch.js';
import { type HomeContext } from './context.js';
import { createControls } from './controls.js';
import { pauseDns, setDnsBlocking } from './dnsActions.js';
import { type HomeSections, homeSections, readingSections } from './layout.js';
import { resumeSection } from './resume.js';
import { approveCleanup } from './storage.js';

const REFRESH_MS = 30_000;

interface HomeState {
  view: HomeView | null;
  isStale: boolean;
  isDevicesExpanded: boolean;
  isPiHoleBusy: boolean;
  isStorageBusy: boolean;
}

/** The Home tab: the state of the home, then the controls, then what was being watched. */
export function renderHome(context: RouteContext): PageView {
  const controls = createControls(context.session),
    page = homePage(context, homeSections, [controls.element, resumeSection()]);
  return {
    element: page.element,
    dispose() {
      controls.stop();
      page.dispose?.();
    },
  };
}
export const renderReadings = (context: RouteContext): PageView => homePage(context, readingSections, []);

/** Polls the view model, keeps the last good reading, and rebuilds without losing UI state. */
function homePage(context: RouteContext, sections: HomeSections, fixed: ReadonlyArray<HTMLElement | null>): PageView {
  const banner = createBanner(),
    content = h('div', { className: 'home' }, [skeleton(4)]),
    // Sections with their own state stand between the status and the numbers and are never rebuilt.
    live = h('div', { className: 'home-live' }, fixed),
    hasLive = live.childElementCount > 0,
    element = h('div', { className: 'page' }, [banner.element, content]),
    state: HomeState = { view: null, isStale: false, isDevicesExpanded: false, isPiHoleBusy: false, isStorageBusy: false };

  function paint(children: ReadonlyArray<HTMLElement>): void {
    const active = document.activeElement,
      focusKey = active instanceof HTMLElement && content.contains(active) ? active.dataset.focusKey : undefined;
    const isFirst = content.querySelector('.skeleton') !== null;
    if (hasLive && live.parentElement === content) {
      // Replacing around the live part keeps its focus and pending switches.
      for (const child of [...content.children]) if (child !== live) child.remove();
      live.before(...children.slice(0, 1));
      live.after(...children.slice(1));
    } else content.replaceChildren(...(hasLive ? [...children.slice(0, 1), live, ...children.slice(1)] : children));
    if (isFirst) {
      enter(content);
      showLinkedSection();
    }
    if (focusKey !== undefined && focusKey !== '') content.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(focusKey)}"]`)?.focus({ preventScroll: true });
  }
  function showLinkedSection(): void {
    const name = context.query.get('section');
    if (name !== null) content.querySelector(`[data-section="${CSS.escape(name)}"]`)?.scrollIntoView();
  }
  function build(): void {
    if (!state.view) return;
    const homeContext: HomeContext = { isStale: state.isStale, observedAt: state.view.observedAt };
    paint(
      sections(
        state.view,
        homeContext,
        {
          pihole: {
            isBusy: state.isPiHoleBusy,
            onPause: seconds => void runDnsAction(() => pauseDns(seconds, context.session.actionToken)),
            setBlocking: enabled => runDnsAction(() => setDnsBlocking(enabled, context.session.actionToken)),
          },
          storage: {
            isBusy: state.isStorageBusy,
            onConfirm(planId, totalBytes) {
              if (state.isStorageBusy) return;
              state.isStorageBusy = true;
              build();
              void approveCleanup(planId, totalBytes, context.session.actionToken)
                .then(() => poller.refreshAfterPending())
                .finally(() => {
                  state.isStorageBusy = false;
                  build();
                });
            },
          },
          network: {
            isExpanded: state.isDevicesExpanded,
            onToggle() {
              state.isDevicesExpanded = !state.isDevicesExpanded;
              build();
            },
          },
        },
        context.session.features
      )
    );
  }
  async function runDnsAction(request: () => Promise<SwitchOutcome>): Promise<SwitchOutcome> {
    if (state.isPiHoleBusy) return 'cancelled';
    state.isPiHoleBusy = true;
    build();
    try {
      const outcome = await request();
      await poller.refreshAfterPending();
      return outcome;
    } finally {
      state.isPiHoleBusy = false;
      build();
    }
  }

  const poller = poll({
    intervalMs: REFRESH_MS,
    load: signal => getView('/api/v1/home', parseHome, signal),
    onData(view) {
      state.view = view;
      state.isStale = false;
      banner.hide();
      build();
    },
    onFailure(error, lastSuccessMs) {
      if (!state.view || lastSuccessMs === null) {
        const isForbidden = error instanceof HttpError && error.kind === 'forbidden';
        paint([
          emptyState({
            title: isForbidden ? t('Not signed in') : t('LEÓN Home is not answering'),
            detail: isForbidden ? t('Open this page from a device signed in to your Tailscale account.') : t('Check that this phone is connected to Tailscale. It will try again shortly.'),
          }),
        ]);
        return;
      }
      const ageMs = Date.now() - lastSuccessMs;
      state.isStale = true;
      if (ageMs > STALE_AFTER_MS) banner.show(t('LEÓN Home is not answering. These readings are from {0} min ago.', Math.max(1, Math.round(ageMs / 60_000))));
      build();
    },
  });
  return { element, dispose: () => poller.stop() };
}
