import type { HomeView, SetupTask, StorageIssue } from '../../contracts/home.js';
import { ago } from '../../core/format.js';
import { t } from '../../i18n/index.js';
import { list, type ListRow } from '../../ui/list.js';
import { section } from '../../ui/section.js';
import type { StatusTone } from '../../ui/statusDot.js';

/** What happened to the drive or its power, and what the owner can do about it. */
const STORAGE_NOTICES = {
  lowVoltage: {
    tone: 'danger',
    title: t('The Pi is not getting enough power. The drive is read-only to protect it.'),
    hint: t('Use the official Raspberry Pi power supply (5.1 V, 3 A) or a powered USB hub for the drive.'),
  },
  recovering: {
    tone: 'warn',
    title: t('Power is back. The drive returns to normal after 10 minutes of stable power.'),
    hint: t('Nothing to do. Keep the Pi plugged in.'),
  },
  diskMissing: {
    tone: 'warn',
    title: t('The movie drive is not connected.'),
    hint: t('Plug the drive back in. It will be used automatically.'),
  },
  diskSeveral: {
    tone: 'warn',
    title: t('Several USB drives are connected. LEÓN did not guess which one to use.'),
    hint: t('Leave only the movie drive connected.'),
  },
  diskUnsupported: {
    tone: 'warn',
    title: t('The new drive uses a different format than the old one. Nothing was changed.'),
    hint: t('Connect the old drive again, or ask the person who set up LEÓN Home.'),
  },
  diskCheckFailed: {
    tone: 'danger',
    title: t('The new drive has errors, so it was not opened.'),
    hint: t('Try the drive on a computer, or use another drive.'),
  },
  diskAdopted: {
    tone: 'good',
    title: t('The new drive is now in use instead of the old one.'),
    hint: t('Nothing to do. Your movies are on the new drive.'),
  },
} as const satisfies Record<StorageIssue, { tone: StatusTone; title: string; hint: string }>;

function taskRow(task: SetupTask): ListRow {
  switch (task.kind) {
    case 'storage': {
      const notice = STORAGE_NOTICES[task.code];
      return { kind: 'navigation', leading: { kind: 'dot', tone: notice.tone }, title: notice.title, detail: notice.hint, value: ago(task.since), href: '/storage' };
    }
    case 'connectRouter':
      return {
        kind: 'navigation',
        leading: { kind: 'dot', tone: 'warn' },
        title: t('Connect your router'),
        detail: t('Enter the router administrator password once. LEÓN then reconnects by itself and shows device names, ports and pauses.'),
        href: '/network',
      };
    case 'nameDevices':
      return {
        kind: 'navigation',
        leading: { kind: 'dot', tone: 'idle' },
        title: task.count === 1 ? t('Name 1 device') : t('Name {0} devices', task.count),
        detail: t('Give each device used today a name you recognize, so pauses and alerts are clear.'),
        href: '/network',
      };
  }
}

/** First steps left for the owner; absent once the installation is complete. A replaced drive is only news. */
export function tasksSection(view: HomeView): HTMLElement | null {
  if (view.tasks.length === 0) return null;
  const pending = view.tasks.filter(task => !(task.kind === 'storage' && task.code === 'diskAdopted')).length,
    rows = list(view.tasks.map(taskRow));
  if (pending === 0) return section({ title: t('For your information') }, [rows]);
  const meta = pending === 1 ? t('1 to do') : t('{0} to do', pending);
  return section({ title: t('Pending'), meta, tone: 'warn' }, [rows]);
}
