import { choice, integer, list, nullable, nullableNumber, record, string } from '../core/decode.js';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const epoch = (value: unknown): number => integer(value, 1, 4_102_444_800);

export interface ReportOutage {
  start: number;
  end: number;
  seconds: number;
  cause: 'provider' | 'home';
}
/**
 * GET /api/v1/internet/report?month=YYYY-MM — one month from the Pi's daily internet archive (400 days).
 * month null: nothing archived yet. Downtime counts outages only (two or more failed 30 s probes);
 * availabilityPercent is over the monitored time, which excludes gaps without samples.
 */
export interface InternetReport {
  months: Array<string>; // newest first
  month: string | null;
  daysWatched: number;
  firstDay: string | null;
  lastDay: string | null;
  monitoredSeconds: number;
  availabilityPercent: number | null;
  downSeconds: { provider: number; home: number };
  outages: Array<ReportOutage>; // oldest first, ≤ 200
  outageCount: number;
  longestSeconds: number | null;
  medianMs: number | null;
  speed: { tests: number; medianDownMbps: number | null; minDownMbps: number | null; medianUpMbps: number | null; minUpMbps: number | null };
}

function month(value: unknown): string {
  const text = string(value, 7);
  if (!MONTH.test(text)) throw new Error('Invalid month');
  return text;
}
function day(value: unknown): string {
  const text = string(value, 10);
  if (!DAY.test(text)) throw new Error('Invalid day');
  return text;
}

export function parseInternetReport(value: unknown): InternetReport {
  const root = record(value),
    current = nullable(root.month, month),
    empty = { tests: 0, medianDownMbps: null, minDownMbps: null, medianUpMbps: null, minUpMbps: null };
  if (current === null)
    return {
      months: [],
      month: null,
      daysWatched: 0,
      firstDay: null,
      lastDay: null,
      monitoredSeconds: 0,
      availabilityPercent: null,
      downSeconds: { provider: 0, home: 0 },
      outages: [],
      outageCount: 0,
      longestSeconds: null,
      medianMs: null,
      speed: empty,
    };
  const down = record(root.downSeconds),
    speed = record(root.speed);
  return {
    months: list(root.months, 24).map(month),
    month: current,
    daysWatched: integer(root.daysWatched, 0, 31),
    firstDay: nullable(root.firstDay, day),
    lastDay: nullable(root.lastDay, day),
    monitoredSeconds: integer(root.monitoredSeconds, 0, 32 * 86_400),
    availabilityPercent: nullableNumber(root.availabilityPercent, 0, 100),
    downSeconds: { provider: integer(down.provider, 0, 32 * 86_400), home: integer(down.home, 0, 32 * 86_400) },
    outages: list(root.outages, 200).map(item => {
      const outage = record(item);
      return { start: epoch(outage.start), end: epoch(outage.end), seconds: integer(outage.seconds, 0, 32 * 86_400), cause: choice(outage.cause, ['provider', 'home'] as const, 'provider') };
    }),
    outageCount: integer(root.outageCount, 0, 100_000),
    longestSeconds: nullable(root.longestSeconds, value => integer(value, 0, 32 * 86_400)),
    medianMs: nullableNumber(root.medianMs, 0, 100_000),
    speed: {
      tests: integer(speed.tests, 0, 31),
      medianDownMbps: nullableNumber(speed.medianDownMbps, 0, 100_000),
      minDownMbps: nullableNumber(speed.minDownMbps, 0, 100_000),
      medianUpMbps: nullableNumber(speed.medianUpMbps, 0, 100_000),
      minUpMbps: nullableNumber(speed.minUpMbps, 0, 100_000),
    },
  };
}
