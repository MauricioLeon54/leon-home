import { boolean, integer, nullable, record } from '../core/decode.js';

const epoch = (value: unknown): number => integer(value, 1, 4_102_444_800);

export interface BackupRun {
  lastRunAt: number;
  succeeded: boolean;
}
export interface BackupCopy {
  copiedAt: number;
  bytes: number;
}
/**
 * GET /api/v1/backups — this Pi's nightly encrypted backup (null: no run since the Pi started) and the
 * Mac's last successful copies of it (mac) and of the family Pi's backup (family); null: never reported.
 */
export interface BackupsView {
  pi: BackupRun | null;
  mac: BackupCopy | null;
  family: BackupCopy | null;
}

function copy(value: unknown): BackupCopy {
  const item = record(value);
  return { copiedAt: epoch(item.copiedAt), bytes: integer(item.bytes, 1, 2 ** 40) };
}

export function parseBackups(value: unknown): BackupsView {
  const root = record(value);
  return {
    pi: nullable(root.pi, item => {
      const run = record(item);
      return { lastRunAt: epoch(run.lastRunAt), succeeded: boolean(run.succeeded) };
    }),
    mac: nullable(root.mac, copy),
    family: nullable(root.family, copy),
  };
}
