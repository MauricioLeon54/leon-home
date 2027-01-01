import { integer, items, list, nullable, nullableNumber, number, oneOf, record, string } from '../core/decode.js';

const BANDS = ['2.4', '5', '6'] as const;
export interface Neighbour {
  /** Empty when the network hides its name. */
  ssid: string;
  band: (typeof BANDS)[number];
  channel: number;
  dbm: number;
  busyPercent: number | null;
}
export interface RadarScan {
  at: number;
  /** null: that radio did not answer in the last scan. */
  wifi: Array<Neighbour> | null;
  bluetooth: { near: number; mid: number; far: number } | null;
  history: Array<{ at: number; wifi: number | null; bluetooth: number | null }>;
}
/** GET /api/v1/radar — scan null: the Pi has not listened yet. */
export interface RadarView {
  scan: RadarScan | null;
  ownNetworks: Array<string>;
}

export function parseRadar(value: unknown): RadarView {
  const root = record(value);
  return {
    scan: nullable(root.scan, item => {
      const scan = record(item);
      return {
        at: number(scan.at, 1, 4_102_444_800),
        wifi: nullable(scan.wifi, networks =>
          items(networks, 80, entry => {
            const network = record(entry);
            return {
              ssid: string(network.ssid, 64),
              band: oneOf(network.band, BANDS),
              channel: integer(network.channel, 1, 233),
              dbm: number(network.dbm, -100, -1),
              busyPercent: nullableNumber(network.busyPercent, 0, 100),
            };
          })
        ),
        bluetooth: nullable(scan.bluetooth, entry => {
          const counts = record(entry);
          return { near: integer(counts.near, 0, 10_000), mid: integer(counts.mid, 0, 10_000), far: integer(counts.far, 0, 10_000) };
        }),
        history: items(scan.history, 48, entry => {
          const [at, wifi, bluetooth] = list(entry, 3);
          return { at: number(at, 1, 4_102_444_800), wifi: nullableNumber(wifi, 0, 10_000), bluetooth: nullableNumber(bluetooth, 0, 10_000) };
        }),
      };
    }),
    ownNetworks: items(root.ownNetworks, 8, item => string(item, 64)),
  };
}
