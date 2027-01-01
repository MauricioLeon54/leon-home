import type { Session } from '../../contracts/session.js';
import { h, ICONS } from '../../core/dom.js';
import type { PageView, RouteContext } from '../../core/router.js';
import { t } from '../../i18n/index.js';
import { list, type ListRow } from '../../ui/list.js';
import { section } from '../../ui/section.js';
import { languageSection } from './languageSection.js';

function row(path: string, title: string, href: string, more: { detail?: string; value?: string } = {}): ListRow {
  return { kind: 'navigation', title, href, leading: { kind: 'icon', path }, ...more };
}
const when = (isAvailable: boolean, item: ListRow): ReadonlyArray<ListRow> => (isAvailable ? [item] : []);

/** What the home does, then the node behind it, then this app. Only what this node has is listed. */
function groups({ features, version, availableVersion }: Session): { home: ReadonlyArray<ListRow>; node: ReadonlyArray<ListRow>; app: ReadonlyArray<ListRow> } {
  return {
    home: [
      ...when(features.plugs, row(ICONS.plug, t('Plugs'), '/plugs', { detail: t('Switch and schedule your Wi-Fi plugs') })),
      ...when(features.speakers, row(ICONS.speaker, t('Speakers'), '/speakers', { detail: t('Speak or send a voice message home') })),
      row(ICONS.shield, t('DNS & filtering'), '/settings/dns'),
      row(ICONS.ports, t('Router & ports'), '/network?view=ports'),
      row(ICONS.storage, t('Drives & sharing'), '/storage'),
    ],
    node: [
      row(ICONS.board, 'Raspberry Pi', '/settings/raspberry'),
      row(ICONS.bell, t('Phone alerts'), '/settings/notifications', { detail: t('Get alerts on your iPhone') }),
      ...when(features.backups, row(ICONS.backup, t('Backups'), '/settings/backups', { detail: t('Nightly backup and its copies') })),
      ...when(features.automation, row(ICONS.automation, t('Automation'), '/storage/automation')),
      row(ICONS.console, t('Pi-hole admin'), '/admin/', { detail: t('Opens the Pi-hole console') }),
    ],
    app: [
      ...when(features.updates, row(ICONS.update, t('Updates'), '/updates', availableVersion === null ? {} : { value: t('{0} available', availableVersion) })),
      row(ICONS.info, t('About'), '/settings/about', version === null ? {} : { value: version }),
    ],
  };
}

export function renderSettings(context: RouteContext): PageView {
  const { home, node, app } = groups(context.session);
  return {
    element: h('div', { className: 'page' }, [section({ title: t('Your home') }, [list(home)]), section({ title: 'LEÓN Home' }, [list(node)]), languageSection(), section({}, [list(app)])]),
  };
}
