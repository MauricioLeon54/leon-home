import { parsePlugs, type Plug } from '../../contracts/plugs.js';
import { parseRoutines, type RoutinesView } from '../../contracts/routines.js';
import { apiUrl, createShortcutKey, revokeShortcutKey } from '../../core/api.js';
import { h } from '../../core/dom.js';
import { ago } from '../../core/format.js';
import { getView } from '../../core/http.js';
import type { PageView, RouteContext } from '../../core/router.js';
import { language, t } from '../../i18n/index.js';
import { button } from '../../ui/button.js';
import { confirm } from '../../ui/confirm.js';
import { card, section } from '../../ui/section.js';
import { showToast } from '../../ui/toast.js';
import { type LiveControls, livePage } from '../settings/livePage.js';
import { steps, valueRow } from '../storage/guide.js';

const REFRESH_MS = 60_000;

/** Ready-made Shortcuts: the spoken name and the three fields of the request body. */
function examples(plugs: ReadonlyArray<Plug>): Array<{ name: string; action: string; plug: string | null }> {
  const first = plugs[0]?.name ?? 'Lamp';
  return [
    { name: t('Turn on {0}', first), action: 'on', plug: first },
    { name: t('Turn off {0}', first), action: 'off', plug: first },
    { name: t('Good night'), action: 'goodnight', plug: null },
  ];
}

/** Siri, Home Screen and Action button control of the plugs through a key only Shortcuts use. */
export function renderShortcuts(context: RouteContext): PageView {
  const token = () => context.session.actionToken,
    endpoint = new URL(apiUrl('/api/v1/shortcuts/run'), globalThis.location.href).href;
  let newKey: string | null = null,
    plugs: Array<Plug> = [],
    lastControls: LiveControls | null = null;

  getView('/api/v1/plugs', parsePlugs, context.signal)
    .then(view => {
      plugs = view.plugs;
      lastControls?.repaint();
    })
    .catch(() => undefined); // the examples then use a placeholder name

  async function create(controls: LiveControls, isReplacing: boolean): Promise<void> {
    if (
      isReplacing &&
      !(await confirm({ title: t('Replace the key?'), message: t('Shortcuts that use the current key stop working until you paste the new one.'), confirmLabel: t('Replace key'), tone: 'danger' }))
    )
      return;
    try {
      // Kept before the refresh that run() makes, so the page shows it at once.
      const created = await controls.run(async () => (newKey = await createShortcutKey(token())));
      if (created === null) showToast('refused', t('Could not create the key.'));
    } catch {
      showToast('unverified', t('LEÓN Home could not be reached.'));
    }
  }
  async function revoke(controls: LiveControls): Promise<void> {
    if (!(await confirm({ title: t('Remove the key?'), message: t('Every Shortcut that uses it stops working.'), confirmLabel: t('Remove key'), tone: 'danger' }))) return;
    const result = await controls.run(async () => {
      const reply = await revokeShortcutKey(token());
      if (reply.ok) newKey = null;
      return reply;
    });
    if (result.ok) {
      showToast('applied', t('Key removed.'));
    } else showToast('refused', t('Could not save.'));
  }

  function keySection(view: RoutinesView, controls: LiveControls): HTMLElement {
    const state = view.shortcuts;
    if (newKey !== null)
      return section({ title: t('Your key') }, [
        card([valueRow(t('Key'), newKey, t('Copy the key')), h('p', { className: 'note is-warn', text: t('Copy it now and paste it in your Shortcuts. It is shown only once.') })]),
      ]);
    if (!state.hasKey)
      return section({ title: t('Your key') }, [
        h('p', { className: 'note', text: t('Shortcuts need a key. It can only switch plugs and run good night, never change settings.') }),
        h('div', { className: 'buttons' }, [button({ label: t('Create key'), variant: 'primary', onPress: () => void create(controls, false) })]),
      ]);
    const used = state.lastUsedAt === null ? t('not used yet') : t('last used {0}', ago(state.lastUsedAt));
    return section({ title: t('Your key'), meta: used }, [
      h('p', { className: 'note', text: t('A key is active. It is not shown again; if you lost it, replace it.') }),
      h('div', { className: 'buttons' }, [
        button({ label: t('Replace key'), onPress: () => void create(controls, true) }),
        button({ label: t('Remove key'), variant: 'danger', onPress: () => void revoke(controls) }),
      ]),
    ]);
  }

  function setupSection(): HTMLElement {
    const key = newKey ?? t('YOUR-KEY');
    return section({ title: t('Set up a Shortcut') }, [
      steps([
        t('Open the Shortcuts app, tap +, then Add Action, and choose Get Contents of URL.'),
        t('Paste the address below. Tap the arrow to show more and set Method to POST.'),
        t('Under Headers, add Authorization with the value below.'),
        t('Under Request Body, choose JSON and add the three text fields of one example below.'),
        t('Add the Speak Text action so Siri says the answer. Name the Shortcut with the phrase you will say.'),
        t('Keep Tailscale on, like for this panel.'),
      ]),
      card([valueRow(t('Address'), endpoint, t('Copy the address')), valueRow('Authorization', `Bearer ${key}`, t('Copy the header'))]),
    ]);
  }

  function exampleSection(): HTMLElement {
    return section({ title: t('Examples') }, [
      ...examples(plugs).map(example =>
        card([
          h('p', { className: 'row-title', text: `“${example.name}”` }),
          valueRow('action', example.action, t('Copy the action')),
          example.plug === null ? null : valueRow('plug', example.plug, t('Copy the plug name')),
          valueRow('language', language, t('Copy the language')),
        ])
      ),
      h('p', { className: 'note', text: t('Other actions: toggle switches the plug over, status only says how it is. The plug name can be written in any case and without accents.') }),
    ]);
  }

  return livePage({
    context,
    path: '/api/v1/routines',
    parse: parseRoutines,
    intervalMs: REFRESH_MS,
    observedAt: () => null,
    build(view, _state, controls) {
      lastControls = controls;
      return [keySection(view, controls), setupSection(), exampleSection()];
    },
  });
}
