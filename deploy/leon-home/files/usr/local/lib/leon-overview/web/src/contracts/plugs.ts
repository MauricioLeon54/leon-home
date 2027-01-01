import { choice, integer, list, nullable, optionalBoolean, record, string } from '../core/decode.js';
import type { Day } from './network.js';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
export const SUN_EVENTS = ['sunrise', 'sunset'] as const;
export type SunEvent = (typeof SUN_EVENTS)[number];
/** 'HH:MM' in the Pi's local time, or a sun event computed each day for the home's location. */
export type PlugTime = string;
export const isSunEvent = (value: string): value is SunEvent => SUN_EVENTS.some(event => event === value);

/** Weekly window: on at the start, off at the end (Monday = 0); an end at or before the start runs past midnight. */
export interface PlugSchedule {
  days: Array<Day>;
  start: PlugTime;
  end: PlugTime;
}
export interface SunTimes {
  sunrise: string;
  sunset: string;
}
export interface Plug {
  id: string;
  name: string;
  on: boolean | null; // null: the plug did not answer the last reading
  checkedAt: number | null; // epoch seconds of the last answer
  schedule: PlugSchedule | null;
}
/**
 * GET /api/v1/plugs — this home's Wi-Fi plugs, switched over the local network (never Tuya's cloud).
 * sun: today's sunrise and sunset at home; null when the Pi has no location (sun events then unavailable).
 * unavailable: the plug service is not installed or not answering.
 * POST /api/v1/plugs/switch {plug, on} · POST /api/v1/plugs/schedule {plug, schedule | null}
 */
export interface PlugsView {
  status: 'ok' | 'unavailable';
  sun: SunTimes | null;
  plugs: Array<Plug>;
}

function day(value: unknown): Day {
  const number = integer(value, 0, 6);
  switch (number) {
    case 0:
    case 1:
    case 2:
    case 3:
    case 4:
    case 5:
    case 6:
      return number;
    default:
      throw new Error('Invalid day');
  }
}
function plugTime(value: unknown): PlugTime {
  const text = string(value, 7);
  if (!HHMM.test(text) && !isSunEvent(text)) throw new Error('Invalid time');
  return text;
}
/** A valid schedule, or null; also used for drafts on this phone. */
export function parsePlugSchedule(value: unknown): PlugSchedule | null {
  if (value === null || value === undefined) return null;
  const item = record(value),
    days = list(item.days, 7).map(day),
    start = plugTime(item.start),
    end = plugTime(item.end);
  if (days.length === 0 || new Set(days).size !== days.length || start === end) throw new Error('Invalid schedule');
  return { days: [...days].sort((left, right) => left - right), start, end };
}
function sunTimes(value: unknown): SunTimes {
  const item = record(value),
    sunrise = string(item.sunrise, 5),
    sunset = string(item.sunset, 5);
  if (!HHMM.test(sunrise) || !HHMM.test(sunset)) throw new Error('Invalid sun times');
  return { sunrise, sunset };
}

export function parsePlugs(value: unknown): PlugsView {
  const root = record(value);
  return {
    status: choice(root.status, ['ok', 'unavailable'] as const, 'unavailable'),
    sun: nullable(root.sun, sunTimes),
    plugs: list(root.plugs, 16).map(item => {
      const plug = record(item),
        id = string(plug.id, 32);
      if (!/^[a-z0-9]{10,32}$/.test(id)) throw new Error('Invalid plug id');
      return {
        id,
        name: string(plug.name, 40),
        on: optionalBoolean(plug.on),
        checkedAt: nullable(plug.checkedAt, at => integer(at, 1, 4_102_444_800)),
        schedule: parsePlugSchedule(plug.schedule),
      };
    }),
  };
}
