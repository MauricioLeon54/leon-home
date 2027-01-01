import { address, items, nullable, number, oneOf, record, string } from '../core/decode.js';

const ROUTER_STATES = ['current', 'stale', 'locked', 'error', 'unavailable'] as const;
const metres = (value: unknown): number => number(value, 0, 100);
const signal = (value: unknown): number => number(value, -100, -1);

/** Metres on the floor: x across the home, y away from the router's end. */
export interface Spot {
  x: number;
  y: number;
}
/** Signal is only estimated between spots of the same zone: walls separate zones. */
export interface Room extends Spot {
  name: string;
  zone: string;
  width: number;
  length: number;
}
export interface PlanItem extends Spot {
  name: string;
  z: number;
  width: number;
  length: number;
  height: number;
  color: string;
}
export interface Plan {
  router: Spot;
  rooms: Array<Room>;
  items: Array<PlanItem>;
}
export interface SignalPoint extends Spot {
  at: number;
  dbm: number;
  low: number;
  high: number;
}
export interface SignalDevice {
  address: string;
  name: string;
  signalDbm: number;
}
/** GET /api/v1/signal-map — plan null: the administrator has not installed one. */
export interface SignalMapView {
  plan: Plan | null;
  points: Array<SignalPoint>;
  router: { status: (typeof ROUTER_STATES)[number]; observedAt: number | null; devices: Array<SignalDevice> };
}

function spot(value: Record<string, unknown>): Spot {
  return { x: metres(value.x), y: metres(value.y) };
}
function color(value: unknown): string {
  const text = string(value, 7);
  if (!/^#[0-9a-f]{6}$/.test(text)) throw new Error('Invalid colour');
  return text;
}
function parsePlan(value: unknown): Plan {
  const plan = record(value);
  return {
    router: spot(record(plan.router)),
    rooms: items(plan.rooms, 30, item => {
      const room = record(item);
      return { ...spot(room), name: string(room.name, 40), zone: string(room.zone, 40), width: metres(room.width), length: metres(room.length) };
    }),
    items: items(plan.items, 80, value => {
      const item = record(value);
      return { ...spot(item), name: string(item.name, 40), z: metres(item.z), width: metres(item.width), length: metres(item.length), height: metres(item.height), color: color(item.color) };
    }),
  };
}

export function parseSignalMap(value: unknown): SignalMapView {
  const root = record(value),
    router = record(root.router);
  return {
    plan: nullable(root.plan, parsePlan),
    points: items(root.points, 200, item => {
      const point = record(item);
      return { ...spot(point), at: number(point.at, 1, 4_102_444_800), dbm: signal(point.dbm), low: signal(point.low), high: signal(point.high) };
    }),
    router: {
      status: oneOf(router.status, ROUTER_STATES),
      observedAt: nullable(router.observedAt, item => number(item, 1, 4_102_444_800)),
      devices: items(router.devices, 64, item => {
        const device = record(item);
        return { address: address(device.address), name: string(device.name, 64), signalDbm: signal(device.signalDbm) };
      }),
    },
  };
}
