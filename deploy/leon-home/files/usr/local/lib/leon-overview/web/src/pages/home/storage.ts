import type { HomeView } from '../../contracts/home.js';
import { type CleanupItem, type CleanupState, STORAGE_REPORTS, type StorageReport } from '../../contracts/macStorage.js';
import { postAction } from '../../core/api.js';
import { h } from '../../core/dom.js';
import { ago, bytes } from '../../core/format.js';
import { t } from '../../i18n/index.js';
import { button } from '../../ui/button.js';
import { confirm } from '../../ui/confirm.js';
import { list, type ListRow } from '../../ui/list.js';
import { section } from '../../ui/section.js';
import { showToast } from '../../ui/toast.js';

export interface StorageActions {
  isBusy: boolean;
  onConfirm: (planId: string, totalBytes: number) => void;
}

const ITEM_LABELS = {
  npmCache: 'npm cache',
  yarnCache: 'Yarn cache',
  vscodeVsixCache: 'VS Code extension downloads',
  limaCache: 'Lima image cache',
  gradleCaches: 'Gradle caches',
  xcodeDerivedData: 'Xcode DerivedData older than 14 days',
  pnpmStore: 'pnpm store (unused packages)',
  homebrewCache: 'Homebrew downloads and old versions',
  unavailableSimulators: 'Unavailable simulators',
} as const satisfies Record<CleanupItem, string>;
const REPORT_LABELS = { trash: 'Trash', downloads: 'Downloads', androidAvd: 'Android emulators', coreSimulator: 'iOS simulators (all)' } as const satisfies Record<StorageReport, string>;
const STATE_TEXT = {
  none: 'Nothing to clean',
  available: 'Waiting for your confirmation',
  pending: 'Confirmed · the Mac applies it when LEÓN Labs is open',
  applied: 'Applied',
  expired: 'Expired · the Mac will measure again',
} as const satisfies Record<CleanupState, string>;

/** Asks, then records the approval on the Pi. The Mac alone checks and applies its own plan. */
export async function approveCleanup(planId: string, totalBytes: number, token: string): Promise<void> {
  const isConfirmed = await confirm({
    title: t('Free {0} on the Mac?', bytes(totalBytes)),
    message: t('Only rebuildable caches are removed. The Mac applies it on its next refresh while LEÓN Labs is open.'),
    confirmLabel: t('Confirm cleanup'),
  });
  if (!isConfirmed) return;
  try {
    const { ok, outcome } = await postAction('/api/v1/mac/cleanup', { planId }, token);
    if (ok && outcome === 'pending') {
      showToast('applied', t('Cleanup confirmed'));
      return;
    }
    if (outcome === 'expired') {
      showToast('refused', t('This cleanup is no longer current'));
      return;
    }
  } catch {
    // The approval may have been recorded; the card shows the state on the next reading.
  }
  showToast('unverified', t('LEÓN Home did not confirm'));
}

/** The Mac's storage: free space, the pending cleanup and what is only reported. */
export function macStorageSection(view: HomeView, actions: StorageActions): HTMLElement | null {
  const storage = view.macStorage;
  if (!storage) return null;
  const { plan } = storage,
    low = storage.diskFreePercent < 15,
    rows: Array<ListRow> = [
      { kind: 'value', title: t('Mac free space'), leading: { kind: 'dot', tone: storage.isCurrent ? (low ? 'warn' : 'good') : 'unknown' }, value: `${storage.diskFreePercent}%` },
      ...(plan?.items ?? []).map((item): ListRow => ({ kind: 'value', title: t(ITEM_LABELS[item.key]), value: item.upTo ? t('up to {0}', bytes(item.bytes)) : bytes(item.bytes) })),
      ...STORAGE_REPORTS.filter(key => key in storage.report).map((key): ListRow => ({
        kind: 'value',
        title: t(REPORT_LABELS[key]),
        detail: t('Only reported'),
        value: bytes(storage.report[key] ?? null),
      })),
      {
        kind: 'value',
        title: t('Last Mac cleanup'),
        detail: storage.lastAppliedAt === null ? t('never') : t('{0} · freed {1}', ago(storage.lastAppliedAt), bytes((storage.lastFreedMb ?? 0) * 2 ** 20)),
      },
      {
        kind: 'value',
        title: t('Last Docker tidy'),
        detail: storage.dockerLastTidyAt === null ? t('never') : t('{0} · freed {1}', ago(storage.dockerLastTidyAt), bytes((storage.dockerLastFreedMb ?? 0) * 2 ** 20)),
      },
    ];
  const canConfirm = storage.cleanup === 'available' && plan !== null && storage.isCurrent;
  return section({ title: t('Mac storage'), meta: t(STATE_TEXT[storage.cleanup]), tone: low ? 'warn' : undefined }, [
    list(rows),
    ...(canConfirm
      ? [button({ label: t('Confirm cleanup · {0}', bytes(plan.totalBytes)), variant: 'primary', isDisabled: actions.isBusy, onPress: () => actions.onConfirm(plan.planId, plan.totalBytes) })]
      : []),
    h('p', { className: 'note', text: storage.isCurrent ? t('Read by the Mac {0}', ago(storage.observedAt)) : t('Stale reading: last read by the Mac {0}', ago(storage.observedAt)) }),
  ]);
}

/** Public endpoints the Pi checks every five minutes; names and results only. */
export function endpointsSection(view: HomeView): HTMLElement | null {
  const state = view.endpoints;
  if (!state || state.endpoints.length === 0) return null;
  const failing = state.endpoints.filter(endpoint => endpoint.ok === false).length;
  return section({ title: t('Endpoints'), meta: failing ? t('{0} failing', failing) : t('All answering'), tone: failing ? 'warn' : undefined }, [
    list(
      state.endpoints.map((endpoint): ListRow => ({
        kind: 'value',
        title: endpoint.name,
        leading: { kind: 'dot', tone: !state.isCurrent || endpoint.ok === null ? 'unknown' : endpoint.ok ? 'good' : 'warn' },
        detail: endpoint.status === null ? t('no answer') : `HTTP ${endpoint.status}`,
        value: endpoint.latencyMs === null ? '—' : `${endpoint.latencyMs} ms`,
      }))
    ),
    h('p', { className: 'note', text: state.at === null ? t('No check yet') : t('Checked {0}. Alert after 2 failures in a row.', ago(state.at)) }),
  ]);
}
