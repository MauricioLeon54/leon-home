import { parsePlugs, type Plug } from '../../contracts/plugs.js';
import type { Session } from '../../contracts/session.js';
import { postPlugSwitch } from '../../core/api.js';
import { h, icon, ICONS } from '../../core/dom.js';
import { getView } from '../../core/http.js';
import { poll } from '../../core/poll.js';
import { t } from '../../i18n/index.js';
import { section } from '../../ui/section.js';
import { showToast } from '../../ui/toast.js';

const REFRESH_MS = 15_000;
export interface HomeControls {
  element: HTMLElement | null;
  stop: () => void;
}

function linkTile(path: string, label: string, detail: string, href: string): HTMLElement {
  return h('a', { className: 'tile-control', attrs: { href } }, [
    h('span', { className: 'tile-control-icon' }, [icon(path)]),
    h('span', { className: 'tile-control-body' }, [h('b', { text: label }), h('small', { text: detail })]),
  ]);
}

/** One plug as a tile: lit while it is on, and a tap switches it. Only a reading from the plug moves it. */
function plugTile(plug: Plug, session: Session, onSwitched: () => void): { element: HTMLButtonElement; update: (next: Plug) => void } {
  const state = h('small'),
    element = h('button', { className: 'tile-control', attrs: { type: 'button' } }, [
      h('span', { className: 'tile-control-icon' }, [icon(ICONS.plug)]),
      h('span', { className: 'tile-control-body' }, [h('b', { text: plug.name }), state]),
    ]);
  let current = plug,
    isPending = false;
  function paint(): void {
    const { on } = current;
    element.disabled = on === null;
    element.setAttribute('aria-pressed', String(on === true));
    element.setAttribute('aria-busy', String(isPending));
    state.textContent = isPending ? t('Switching…') : on === null ? t('No answer') : on ? t('On') : t('Off');
  }
  element.addEventListener('click', () => {
    if (isPending || current.on === null) return;
    const requested = !current.on;
    isPending = true;
    paint();
    postPlugSwitch({ plug: plug.id, on: requested }, session.actionToken)
      .then(({ outcome }) => {
        if (outcome === 'applied') current = { ...current, on: requested };
        else showToast(outcome === 'unverified' ? 'unverified' : 'refused', t('{0} did not confirm the change', plug.name));
      })
      .catch(() => showToast('unverified', t('LEÓN Home could not be reached.')))
      .finally(() => {
        isPending = false;
        paint();
        onSwitched();
      });
  });
  paint();
  return {
    element,
    update(next) {
      current = next;
      if (!isPending) paint();
    },
  };
}

/** What people open the app for: switch a plug, run a routine, speak at home. Only what this node has. */
export function createControls(session: Session): HomeControls {
  const { features } = session,
    links = [
      features.plugs && features.routines ? linkTile(ICONS.moon, t('Routines'), t('Good night and away'), '/plugs/routines') : null,
      features.speakers ? linkTile(ICONS.speaker, t('Speakers'), t('Say something at home'), '/speakers') : null,
    ].filter(tile => tile !== null);
  if (!features.plugs && links.length === 0) return { element: null, stop() {} };
  const grid = h('div', { className: 'controls' }, links),
    firstLink = links[0] ?? null,
    element = section({ title: t('Controls'), ...(features.plugs ? { link: { label: t('Plugs and schedules'), href: '/plugs' } } : {}) }, [grid]);
  if (!features.plugs) return { element, stop() {} };
  const tiles = new Map<string, ReturnType<typeof plugTile>>();
  const poller = poll({
    intervalMs: REFRESH_MS,
    load: signal => getView('/api/v1/plugs', parsePlugs, signal),
    onData(view) {
      for (const plug of view.plugs) {
        const tile = tiles.get(plug.id);
        if (tile) tile.update(plug);
        else {
          const added = plugTile(plug, session, () => void poller.refreshAfterPending());
          tiles.set(plug.id, added);
          grid.insertBefore(added.element, firstLink);
        }
      }
      for (const [id, tile] of tiles)
        if (!view.plugs.some(plug => plug.id === id)) {
          tile.element.remove();
          tiles.delete(id);
        }
    },
    onFailure() {
      // An old reading is not a state to act on.
      for (const tile of tiles.values()) tile.element.disabled = true;
    },
  });
  return { element, stop: () => poller.stop() };
}
