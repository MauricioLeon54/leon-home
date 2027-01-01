import { address, integer, items, list, nullableNumber, number, record, string } from '../core/decode.js';

const PERIODS = 144;
/** One period of one device: null, no router reading; 'away', read but not connected; or what it did. */
export type Period = null | 'away' | { dbm: number | null; low: number | null; high: number | null; mbps: number | null };
export interface DeviceDay {
  address: string;
  name: string;
  periods: Array<Period>;
}
/** GET /api/v1/home-day — the last 24 hours, oldest first, in periods of binSeconds from start. */
export interface HomeDay {
  binSeconds: number;
  start: number;
  devices: Array<DeviceDay>;
}

function parsePeriod(value: unknown): Period {
  if (value === null) return null;
  if (value === 0) return 'away';
  const [dbm, low, high, mbps] = list(value, 4);
  return { dbm: nullableNumber(dbm, -100, -1), low: nullableNumber(low, -100, -1), high: nullableNumber(high, -100, -1), mbps: nullableNumber(mbps, 0, 200_000) };
}

export function parseHomeDay(value: unknown): HomeDay {
  const root = record(value);
  return {
    binSeconds: integer(root.binSeconds, 60, 3600),
    start: number(root.start, 1, 4_102_444_800),
    devices: items(root.devices, 48, item => {
      const device = record(item);
      return { address: address(device.address), name: string(device.name, 64), periods: items(device.periods, PERIODS, parsePeriod) };
    }),
  };
}
