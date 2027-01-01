import { boolean, items, nullable, nullableNumber, number, oneOf, optionalBoolean, record, string } from '../core/decode.js';

/** The Mac's storage summary and the Pi's endpoint checks on GET /api/v1/home (overview.py). */

/** mac-tidy's fixed cleanup categories and report-only totals; nothing else crosses to the phone. */
export const CLEANUP_ITEMS = ['npmCache', 'yarnCache', 'vscodeVsixCache', 'limaCache', 'gradleCaches', 'xcodeDerivedData', 'pnpmStore', 'homebrewCache', 'unavailableSimulators'] as const;
export type CleanupItem = (typeof CLEANUP_ITEMS)[number];
export const STORAGE_REPORTS = ['trash', 'downloads', 'androidAvd', 'coreSimulator'] as const;
export type StorageReport = (typeof STORAGE_REPORTS)[number];
/** available: can be confirmed · pending: confirmed, waiting for the Mac · applied · expired · none. */
export type CleanupState = 'none' | 'available' | 'pending' | 'applied' | 'expired';

export interface MacStorageView {
  observedAt: number;
  isCurrent: boolean;
  diskFreePercent: number;
  plan: { planId: string; plannedAt: number; totalBytes: number; items: Array<{ key: CleanupItem; bytes: number; upTo: boolean }> } | null;
  report: Partial<Record<StorageReport, number | null>>;
  lastAppliedAt: number | null;
  lastFreedMb: number | null;
  dockerLastTidyAt: number | null;
  dockerLastFreedMb: number | null;
  cleanup: CleanupState;
}

export interface EndpointsView {
  at: number | null;
  isCurrent: boolean;
  endpoints: Array<{ name: string; ok: boolean | null; status: number | null; latencyMs: number | null; failures: number; checkedAt: number | null; history: Array<boolean> }>; // ≤ 16
}

const unixSeconds = (value: unknown, now: number): number => number(value, 1, now + 30);

export function parseMacStorage(value: unknown, now: number): MacStorageView {
  const root = record(value),
    report = record(root.report ?? {}),
    nullableSeconds = (item: unknown): number | null => nullable(item, seconds => unixSeconds(seconds, now));
  return {
    observedAt: unixSeconds(root.observedAt, now),
    isCurrent: boolean(root.isCurrent),
    diskFreePercent: number(root.diskFreePercent, 0, 100),
    plan: nullable(root.plan, item => {
      const plan = record(item);
      return {
        planId: oneOfPattern(plan.planId),
        plannedAt: unixSeconds(plan.plannedAt, now),
        totalBytes: number(plan.totalBytes, 0, 2 ** 50),
        items: items(plan.items, CLEANUP_ITEMS.length, entry => {
          const row = record(entry);
          return { key: oneOf(row.key, CLEANUP_ITEMS), bytes: number(row.bytes, 0, 2 ** 50), upTo: boolean(row.upTo) };
        }),
      };
    }),
    report: Object.fromEntries(STORAGE_REPORTS.filter(key => key in report).map(key => [key, nullableNumber(report[key], 0, 2 ** 50)])),
    lastAppliedAt: nullableSeconds(root.lastAppliedAt),
    lastFreedMb: nullableNumber(root.lastFreedMb, 0, 2 ** 30),
    dockerLastTidyAt: nullableSeconds(root.dockerLastTidyAt),
    dockerLastFreedMb: nullableNumber(root.dockerLastFreedMb, 0, 2 ** 30),
    cleanup: oneOf(root.cleanup, ['none', 'available', 'pending', 'applied', 'expired']),
  };
}
function oneOfPattern(value: unknown): string {
  const text = string(value, 16);
  if (!/^[0-9a-f]{16}$/u.test(text)) throw new Error('Invalid plan');
  return text;
}
export function parseEndpoints(value: unknown, now: number): EndpointsView {
  const root = record(value);
  return {
    at: nullable(root.at, item => unixSeconds(item, now)),
    isCurrent: boolean(root.isCurrent),
    endpoints: items(root.endpoints, 16, item => {
      const row = record(item);
      return {
        name: string(row.name, 64),
        ok: optionalBoolean(row.ok),
        status: nullableNumber(row.status, 100, 599),
        latencyMs: nullableNumber(row.latencyMs, 0, 600_000),
        failures: number(row.failures, 0, 1000),
        checkedAt: nullable(row.checkedAt, at => unixSeconds(at, now)),
        history: items(row.history, 12, boolean),
      };
    }),
  };
}
