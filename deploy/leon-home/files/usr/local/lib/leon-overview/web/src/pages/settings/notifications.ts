import { parseNotifications } from '../../contracts/notifications.js';
import { readNotificationsPassword } from '../../core/api.js';
import { h } from '../../core/dom.js';
import type { PageView, RouteContext } from '../../core/router.js';
import { serverText, t } from '../../i18n/index.js';
import { emptyState } from '../../ui/empty.js';
import { card, section } from '../../ui/section.js';
import { showToast } from '../../ui/toast.js';
import { hiddenPasswordRow, steps, valueRow } from '../storage/guide.js';
import { linkButton } from '../storage/linkButton.js';
import { type LiveControls, livePage } from './livePage.js';

const REFRESH_MS = 60_000;
const PASSWORD_VISIBLE_MS = 60_000;
const NTFY_APP_STORE = 'https://apps.apple.com/app/ntfy/id1625396347';

/** Step-by-step iPhone setup for LEÓN alerts through this Pi's own ntfy server. */
export function renderNotifications(context: RouteContext): PageView {
  let password: string | null = null, // in memory only, cleared after a minute and on leaving
    timer: ReturnType<typeof setTimeout> | undefined;

  function hide(controls: LiveControls): void {
    password = null;
    controls.repaint();
  }
  async function reveal(controls: LiveControls): Promise<void> {
    try {
      const result = await readNotificationsPassword(context.session.actionToken);
      if (context.signal.aborted) return;
      if ('reason' in result) {
        showToast('refused', serverText(result.reason));
        return;
      }
      password = result.password;
      clearTimeout(timer);
      timer = setTimeout(() => hide(controls), PASSWORD_VISIBLE_MS);
      controls.repaint();
    } catch {
      showToast('unverified', t('LEÓN Home did not answer'));
    }
  }

  const view = livePage({
    context,
    path: '/api/v1/notifications',
    parse: parseNotifications,
    intervalMs: REFRESH_MS,
    observedAt: () => null,
    build({ subscription }, _state, controls) {
      if (subscription === null) return [emptyState({ title: t('Not set up on this LEÓN Home'), detail: t('Ask the person who set up LEÓN Home to turn on phone alerts.') })];
      const serverRow = () => valueRow(t('Server'), subscription.server, t('Copy the server')),
        passwordRow =
          password === null
            ? hiddenPasswordRow(t('Show the alerts password'), 'show-ntfy', () => void reveal(controls))
            : valueRow(t('Password · hides after 1 minute'), password, t('Copy the password'));
      return [
        h('p', { className: 'note', text: t('Get an alert on your iPhone when something in your home needs attention. Setup takes about 5 minutes.') }),
        section({ title: t('1. Install the app') }, [card([steps([t('Install the free ntfy app from the App Store.')]), linkButton(t('Open the App Store'), NTFY_APP_STORE, 'plain', true)])]),
        section({ title: t('2. Add your user') }, [
          card([
            steps([t('Open ntfy and tap Settings.'), t('Under Users, tap Add user.'), t('Copy and paste the server, user and password below, then tap Save.')]),
            serverRow(),
            valueRow(t('User'), subscription.user, t('Copy the user')),
            passwordRow,
          ]),
        ]),
        section({ title: t('3. Subscribe to the alerts') }, [
          card([
            steps([t('Go back to the main screen and tap +.'), t('Paste the topic name below.'), t('Turn on “Use another server” and paste the server below.'), t('Tap Subscribe.')]),
            valueRow(t('Topic name'), subscription.topic, t('Copy the topic name')),
            serverRow(),
          ]),
        ]),
        section({ title: t('4. Allow notifications') }, [
          card([
            steps([t('When the iPhone asks, tap Allow.'), t('Keep Tailscale turned on, like for this panel. Alerts only arrive while it is on.')]),
            h('p', { className: 'note', text: t('Keep the password private. It can only read alerts; it cannot change anything.') }),
          ]),
        ]),
      ];
    },
  });
  return {
    element: view.element,
    dispose() {
      clearTimeout(timer);
      password = null;
      view.dispose?.();
    },
  };
}
