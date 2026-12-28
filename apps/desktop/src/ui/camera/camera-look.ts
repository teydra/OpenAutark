// How a camera's picture is set: turned in quarter steps, mirrored, zoomed into a section (Stanislaus 22.12.2026). Remembered per
// camera on this device (localStorage 'autark.cameraLook' = {device id: look}; none: the plain picture), also for its other windows.
// The order is fixed: the section is cut from what the camera sees, then turned, then mirrored. The picture keeps the camera's size
// (its sides swapped by a quarter turn) at any zoom, so moving the section never changes what a call or a recording is given.
// Owns: the remembered looks and their geometry. Never: a camera or its frames (camera-picture.ts).

import { signal } from '@preact/signals';
import { deviceStore } from '../chat/call/audio-devices.ts';

export const LOOK_KEY = 'autark.cameraLook';
export const MOST_ZOOM = 4;

export type Turn = 0 | 90 | 180 | 270;
/** `turn` is clockwise. `x`, `y`: where the section lies in the room the zoom leaves it, 0 (left, top) to 1, as the camera sees it. */
export interface CameraLook { turn: Turn; mirror: boolean; zoom: number; x: number; y: number }

export const PLAIN: CameraLook = { turn: 0, mirror: false, zoom: 1, x: 0.5, y: 0.5 };
export const isPlain = (look: CameraLook): boolean => look.turn === 0 && !look.mirror && look.zoom === 1;

const within = (value: unknown, least: number, most: number, other: number): number =>
  (typeof value === 'number' && Number.isFinite(value) ? Math.min(most, Math.max(least, value)) : other);

function sound(value: unknown): CameraLook {
  const { turn, mirror, zoom, x, y } = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  return {
    turn: turn === 90 || turn === 180 || turn === 270 ? turn : 0, mirror: mirror === true,
    zoom: within(zoom, 1, MOST_ZOOM, 1), x: within(x, 0, 1, 0.5), y: within(y, 0, 1, 0.5),
  };
}

function stored(): Record<string, CameraLook> {
  try {
    const value = JSON.parse(deviceStore()?.getItem(LOOK_KEY) ?? '{}') as unknown;
    return value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([camera, look]) => [camera, sound(look)])) : {};
  } catch { return {}; }
}

const looks = signal(stored());
if (typeof addEventListener === 'function') addEventListener('storage', (event) => { if (event.key === LOOK_KEY) looks.value = stored(); });

export const lookOf = (camera: string): CameraLook => looks.value[camera] ?? PLAIN;

export function setLook(camera: string, patch: Partial<CameraLook>): void {
  const next = sound({ ...(looks.peek()[camera] ?? PLAIN), ...patch });
  const { [camera]: _before, ...others } = looks.peek();
  looks.value = isPlain(next) ? others : { ...others, [camera]: next };
  try { deviceStore()?.setItem(LOOK_KEY, JSON.stringify(looks.peek())); } catch { /* not remembered: it holds in this window */ }
}

/** How a `width` × `height` camera frame is drawn: `section` of it goes to 0, 0, width, height under `matrix` (canvas setTransform), onto a canvas of `size`. */
export interface Drawing {
  size: { width: number; height: number };
  section: { x: number; y: number; width: number; height: number };
  matrix: [a: number, b: number, c: number, d: number, e: number, f: number];
}

export function drawing(look: CameraLook, width: number, height: number): Drawing {
  const upright = look.turn === 90 || look.turn === 270;
  const size = upright ? { width: height, height: width } : { width, height };
  const part = { width: width / look.zoom, height: height / look.zoom };
  const [a, b, c, d, e, f] = look.turn === 90 ? [0, 1, -1, 0, height, 0]
    : look.turn === 180 ? [-1, 0, 0, -1, width, height]
      : look.turn === 270 ? [0, -1, 1, 0, 0, width] : [1, 0, 0, 1, 0, 0];
  return {
    size,
    section: { x: look.x * (width - part.width), y: look.y * (height - part.height), ...part },
    matrix: look.mirror ? [-a, b, -c, d, size.width - e, f] : [a, b, c, d, e, f],
  };
}

/** The section after the shown picture was dragged by `right`, `down` (parts of its width and height): what is under the finger stays there. */
export function dragged(look: CameraLook, right: number, down: number): Pick<CameraLook, 'x' | 'y'> {
  const room = look.zoom - 1;
  if (room <= 0) return { x: look.x, y: look.y };
  const over = look.mirror ? -right : right;
  const [x, y] = look.turn === 90 ? [down, -over] : look.turn === 180 ? [-over, -down] : look.turn === 270 ? [-down, over] : [over, down];
  return { x: within(look.x - x / room, 0, 1, 0.5), y: within(look.y - y / room, 0, 1, 0.5) };
}
