import { type BackupCopy, parseBackups } from '../../contracts/backups.js';
import { h } from '../../core/dom.js';
import { ago, bytes } from '../../core/format.js';
import type { PageView, RouteContext } from '../../core/router.js';
import { t } from '../../i18n/index.js';
import { list, type ListRow } from '../../ui/list.js';
import { section } from '../../ui/section.js';
import { livePage } from './livePage.js';

const REFRESH_MS = 120_000;
const HOUR = 3600;

function copyRow(title: string, copied: BackupCopy | null, limitSeconds: number, missing: string): ListRow {
  if (copied === null) return { kind: 'value', leading: { kind: 'dot', tone: 'idle' }, title, detail: missing };
  const isLate = Date.now() / 1000 - copied.copiedAt > limitSeconds;
  return {
    kind: 'value',
    leading: { kind: 'dot', tone: isLate ? 'warn' : 'good' },
    title,
    detail: isLate ? t('Late: last copy {0}', ago(copied.copiedAt)) : t('Last copy {0}', ago(copied.copiedAt)),
    value: bytes(copied.bytes),
  };
}

/** The nightly encrypted backup and its copies on the Mac, with the same limits as the phone alerts. */
export function renderBackups(context: RouteContext): PageView {
  return livePage({
    context,
    path: '/api/v1/backups',
    parse: parseBackups,
    intervalMs: REFRESH_MS,
    observedAt: () => null,
    build(view) {
      const pi = view.pi,
        isLate = pi !== null && Date.now() / 1000 - pi.lastRunAt > 30 * HOUR,
        nightly: ListRow =
          pi === null
            ? { kind: 'value', leading: { kind: 'dot', tone: 'idle' }, title: t('Nightly backup on the Pi'), detail: t('No run since the Pi started. It runs every night around 3:30.') }
            : {
                kind: 'value',
                leading: { kind: 'dot', tone: pi.succeeded && !isLate ? 'good' : 'warn' },
                title: t('Nightly backup on the Pi'),
                detail: pi.succeeded ? t('Last run {0}', ago(pi.lastRunAt)) : t('The last run failed {0}', ago(pi.lastRunAt)),
              };
      return [
        section({ title: t('Backups') }, [
          list([
            nightly,
            copyRow(t('Copy on the Mac'), view.mac, 50 * HOUR, t('Not reported yet. It appears after the Mac’s next daily copy.')),
            copyRow(t('Family Pi copy on the Mac'), view.family, 9 * 24 * HOUR, t('Not reported yet. It appears after the next weekly copy.')),
          ]),
          h('p', { className: 'note', text: t('Backups are encrypted on the Pi; the Mac only copies them and never decrypts. Turn on the backup alerts to hear when one is late.') }),
        ]),
      ];
    },
  });
}
