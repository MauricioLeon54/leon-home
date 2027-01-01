import type { Plan, Room, SignalPoint, Spot } from '../../contracts/signalMap.js';
import { h } from '../../core/dom.js';

/** Farther than this from every measured spot, the floor stays uncoloured: no reading, no claim. */
const REACH_M = 2.5;
const TILE_M = 0.25;
const PIECE_M = 0.15;
const PITCH = 0.85;
const TAP_PX = 8;
const TOP_M = 1.6;
type Rgb = readonly [number, number, number];

function rgb(hex: string): Rgb {
  const value = parseInt(hex.slice(1), 16);
  return [value >> 16, (value >> 8) & 255, value & 255];
}
const css = (color: Rgb, shade = 1): string => `rgb(${color.map(part => Math.round(part * shade)).join(' ')})`;
const mix = (from: Rgb, to: Rgb, share: number): Rgb => [from[0] + (to[0] - from[0]) * share, from[1] + (to[1] - from[1]) * share, from[2] + (to[2] - from[2]) * share];

export function roomAt(plan: Plan, { x, y }: Spot): Room | null {
  return plan.rooms.find(room => x >= room.x && x <= room.x + room.width && y >= room.y && y <= room.y + room.length) ?? null;
}
/** Inverse-distance estimate from spots in the same zone, or null when none is near enough. */
export function estimate(plan: Plan, points: ReadonlyArray<SignalPoint>, spot: Spot, zone: string): number | null {
  let total = 0,
    weights = 0;
  for (const point of points) {
    if (roomAt(plan, point)?.zone !== zone) continue;
    const distance = Math.hypot(point.x - spot.x, point.y - spot.y);
    if (distance > REACH_M) continue;
    const weight = 1 / (distance * distance + 0.05);
    total += point.dbm * weight;
    weights += weight;
  }
  return weights === 0 ? null : total / weights;
}

/** Colour tokens, in the order phones are chosen. */
export const PHONE_COLORS = ['down', 'up', 'text'] as const;
/** Readings this close cannot be told apart: spots repeated within minutes already differ this much. */
export const SAME_SIGNAL_DB = 4;
export interface PhoneReading {
  color: (typeof PHONE_COLORS)[number];
  dbm: number;
}
/** 1 where the floor's estimate equals the phone's signal, 0 from SAME_SIGNAL_DB apart. */
export function likeness(estimated: number | null, dbm: number): number {
  return estimated === null ? 0 : Math.max(0, 1 - Math.abs(estimated - dbm) / SAME_SIGNAL_DB);
}

export interface PlanScene {
  plan: Plan;
  points: ReadonlyArray<SignalPoint>;
  spot: Spot | null;
  /** null shows the signal; a list lights the floor where each phone's signal fits. */
  phones: ReadonlyArray<PhoneReading> | null;
}
export interface PlanCanvas {
  element: HTMLCanvasElement;
  show(scene: PlanScene): void;
  dispose(): void;
}

interface Projection {
  project: (x: number, y: number, z: number) => readonly [number, number];
  /** Larger is farther from the viewer. */
  depth: (x: number, y: number) => number;
  floor: (px: number, py: number) => Spot;
}
/** Orthographic view turned by yaw, scaled so the whole home fits. */
function projection(plan: Plan, yaw: number, width: number, height: number): Projection {
  const cos = Math.cos(yaw),
    sin = Math.sin(yaw),
    flat = Math.sin(PITCH),
    tall = Math.cos(PITCH),
    across = (x: number, y: number): number => x * cos - y * sin,
    depth = (x: number, y: number): number => x * sin + y * cos,
    corners = plan.rooms.flatMap(room => [room.x, room.x + room.width].flatMap(x => [room.y, room.y + room.length].map(y => [across(x, y), depth(x, y) * flat] as const))),
    left = Math.min(...corners.map(([u]) => u)),
    right = Math.max(...corners.map(([u]) => u)),
    bottom = Math.min(...corners.map(([, v]) => v)),
    top = Math.max(...corners.map(([, v]) => v)) + TOP_M * tall,
    scale = Math.min((width - 24) / (right - left), (height - 24) / (top - bottom)),
    originX = width / 2 - ((left + right) / 2) * scale,
    originY = height / 2 + ((bottom + top) / 2) * scale;
  return {
    depth,
    project: (x, y, z) => [originX + across(x, y) * scale, originY - (depth(x, y) * flat + z * tall) * scale],
    floor(px, py) {
      const u = (px - originX) / scale,
        v = (originY - py) / scale / flat;
      return { x: u * cos + v * sin, y: v * cos - u * sin };
    },
  };
}

/** What the drawing steps share for one frame. */
interface Frame {
  context: CanvasRenderingContext2D;
  view: Projection;
  yaw: number;
  token: (name: string) => Rgb;
  heat: (dbm: number) => Rgb;
  face: (corners: ReadonlyArray<readonly [number, number, number]>, color: string) => void;
}
function createFrame(element: HTMLCanvasElement, context: CanvasRenderingContext2D, view: Projection, yaw: number): Frame {
  const style = getComputedStyle(element),
    token = (name: string): Rgb => rgb(style.getPropertyValue(`--${name}`).trim()),
    [good, warn, danger] = [token('fill-good'), token('fill-warn'), token('fill-danger')];
  return {
    context,
    view,
    yaw,
    token,
    // Green from −50 dBm, amber at −67, red from −80; the page's colour scale uses the same stops.
    heat: dbm => (dbm >= -67 ? mix(warn, good, Math.min(1, (dbm + 67) / 17)) : mix(warn, danger, Math.min(1, (-67 - dbm) / 13))),
    face(corners, color) {
      context.beginPath();
      for (const [x, y, z] of corners) context.lineTo(...view.project(x, y, z));
      context.closePath();
      context.fillStyle = context.strokeStyle = color;
      context.fill();
      context.stroke();
    },
  };
}
function drawFloor({ face, heat, token }: Frame, { plan, points, phones }: PlanScene): void {
  const bare = token('off'),
    paint = (dbm: number | null): Rgb => {
      if (!phones) return dbm === null ? bare : heat(dbm);
      return phones.reduce<Rgb>((floor, phone) => mix(floor, token(phone.color), 0.85 * likeness(dbm, phone.dbm)), bare);
    };
  for (const room of plan.rooms) {
    const columns = Math.ceil(room.width / TILE_M),
      rows = Math.ceil(room.length / TILE_M),
      w = room.width / columns,
      l = room.length / rows;
    for (let column = 0; column < columns; column++)
      for (let row = 0; row < rows; row++) {
        const x = room.x + column * w,
          y = room.y + row * l,
          dbm = estimate(plan, points, { x: x + w / 2, y: y + l / 2 }, room.zone);
        face(
          [
            [x, y, 0],
            [x + w, y, 0],
            [x + w, y + l, 0],
            [x, y + l, 0],
          ],
          css(paint(dbm))
        );
      }
  }
}
function drawFurniture({ face, view: current, yaw }: Frame, plan: Plan): void {
  // Painter's algorithm: small pieces, far to near, so furniture sorts correctly beside long walls.
  const pieces: Array<{ depth: number; paint: () => void }> = [];
  for (const item of plan.items) {
    const color = rgb(item.color),
      columns = Math.max(1, Math.ceil(item.width / PIECE_M)),
      rows = Math.max(1, Math.ceil(item.length / PIECE_M)),
      w = item.width / columns,
      l = item.length / rows,
      top = item.z + item.height,
      nearY = Math.cos(yaw) > 0,
      nearX = Math.sin(yaw) < 0;
    for (let column = 0; column < columns; column++)
      for (let row = 0; row < rows; row++) {
        const x = item.x + column * w,
          y = item.y + row * l,
          sideX = nearX ? x + w : x,
          sideY = nearY ? y : y + l;
        pieces.push({
          depth: current.depth(x + w / 2, y + l / 2) - item.z / 10,
          paint() {
            if (row === (nearY ? 0 : rows - 1))
              face(
                [
                  [x, sideY, item.z],
                  [x + w, sideY, item.z],
                  [x + w, sideY, top],
                  [x, sideY, top],
                ],
                css(color, 0.7)
              );
            if (column === (nearX ? columns - 1 : 0))
              face(
                [
                  [sideX, y, item.z],
                  [sideX, y + l, item.z],
                  [sideX, y + l, top],
                  [sideX, y, top],
                ],
                css(color, 0.85)
              );
            face(
              [
                [x, y, top],
                [x + w, y, top],
                [x + w, y + l, top],
                [x, y + l, top],
              ],
              css(color)
            );
          },
        });
      }
  }
  pieces.sort((a, b) => b.depth - a.depth);
  for (const piece of pieces) piece.paint();
}
function drawLabels({ context, view: current, heat, token }: Frame, { plan, points, spot, phones }: PlanScene, fontFamily: string): void {
  const taken: Array<readonly [number, number, number, number]> = [];
  const label = (text: string, [x, y]: readonly [number, number], color: string): void => {
    const half = context.measureText(text).width / 2 + 5,
      box = [x - half, y - 9, x + half, y + 9] as const;
    if (taken.some(other => box[0] < other[2] && box[2] > other[0] && box[1] < other[3] && box[3] > other[1])) return;
    taken.push(box);
    context.fillStyle = 'rgb(14 14 14 / 0.8)'; // dark in both themes: the numbers keep the floor's colours
    context.fillRect(box[0], box[1], half * 2, 18);
    context.fillStyle = color;
    context.fillText(text, x, y);
  };
  context.font = `600 12px ${fontFamily}`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  const text = '#eeeae3',
    muted = '#a8a399';
  if (spot && !phones) {
    const [x, y] = current.project(spot.x, spot.y, 0);
    context.beginPath();
    context.arc(x, y, 9, 0, 2 * Math.PI);
    context.strokeStyle = css(token('text'));
    context.lineWidth = 3;
    context.stroke();
    context.lineWidth = 1;
    taken.push([x - 11, y - 11, x + 11, y + 11]);
  }
  label('Router', current.project(plan.router.x, plan.router.y, 1), text);
  if (!phones) for (const point of [...points].reverse()) label(String(point.dbm), current.project(point.x, point.y, 0), css(heat(point.dbm)));
  for (const room of plan.rooms) if (room.zone !== plan.rooms[0]?.zone) label(room.name, current.project(room.x + room.width / 2, room.y + room.length / 2, 0), text);
  for (const item of plan.items) if (item.name !== '') label(item.name, current.project(item.x + item.width / 2, item.y + item.length / 2, item.z + item.height), muted);
}

/** The home in 3D: drag sideways to turn it, tap the floor (or use the arrow keys) to choose a spot. */
export function createPlanCanvas(onSpot: (spot: Spot) => void): PlanCanvas {
  const element = h('canvas', { className: 'plan-canvas', attrs: { role: 'img', tabindex: '0' } });
  let scene: PlanScene | null = null,
    view: Projection | null = null,
    yaw = 0.28,
    drag: { x: number; yaw: number; isTap: boolean } | null = null;

  function draw(): void {
    const context = element.getContext('2d'),
      width = element.clientWidth,
      height = element.clientHeight;
    if (!context || !scene || width === 0) return;
    const ratio = window.devicePixelRatio || 1;
    view = projection(scene.plan, yaw, width, height);
    element.width = Math.round(width * ratio);
    element.height = Math.round(height * ratio);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    const frame = createFrame(element, context, view, yaw);
    drawFloor(frame, scene);
    drawFurniture(frame, scene.plan);
    drawLabels(frame, scene, getComputedStyle(element).fontFamily);
  }

  function choose(spot: Spot): void {
    if (scene && roomAt(scene.plan, spot)) onSpot({ x: Math.round(spot.x * 100) / 100, y: Math.round(spot.y * 100) / 100 });
  }
  element.addEventListener('pointerdown', event => {
    drag = { x: event.clientX, yaw, isTap: true };
    element.setPointerCapture(event.pointerId);
  });
  element.addEventListener('pointermove', event => {
    if (!drag) return;
    const moved = event.clientX - drag.x;
    if (Math.abs(moved) > TAP_PX) drag.isTap = false;
    if (drag.isTap) return;
    yaw = drag.yaw + moved * 0.008;
    draw();
  });
  element.addEventListener('pointerup', event => {
    if (drag?.isTap === true && view) {
      const box = element.getBoundingClientRect();
      choose(view.floor(event.clientX - box.left, event.clientY - box.top));
    }
    drag = null;
  });
  element.addEventListener('pointercancel', () => (drag = null));
  element.addEventListener('keydown', event => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key],
      first = scene?.plan.rooms[0],
      from = scene?.spot ?? (first ? { x: first.x + first.width / 2, y: first.y + first.length / 2 } : null);
    if (!step || !from) return;
    event.preventDefault();
    choose({ x: from.x + (step[0] ?? 0) * TILE_M, y: from.y + (step[1] ?? 0) * TILE_M });
  });
  const observer = new ResizeObserver(draw),
    theme = window.matchMedia('(prefers-color-scheme: dark)');
  observer.observe(element);
  theme.addEventListener('change', draw); // the colours were read for the other theme
  return {
    element,
    show(next) {
      scene = next;
      draw();
    },
    dispose() {
      observer.disconnect();
      theme.removeEventListener('change', draw);
    },
  };
}
