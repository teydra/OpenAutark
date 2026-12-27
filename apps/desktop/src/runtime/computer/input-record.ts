// The PC side of input recordings (computer.record_input / computer.enter_input, owner 06.12.2026): a window's UI
// Automation tree as the replay check sees it (ScreenNow, window-relative pixels), the recorder process
// (resources/computer/windows-record.ps1 – its own short process, so a 60 s recording never blocks or restarts the shared
// helper), its strokes turned into a RawRecording, and the replay of planned strokes as the helper's own 'path' drags under
// the pointer lease and the person's priority (one press, the recorded way, one release per stroke).
// Owns: those conversions and the two device steps. Never: logs, returns or journals a point, a label or a stroke count;
// presses before the window is in front at its recorded place; tries a stroke twice.

import { WorkforceError } from '../../shared/errors.ts';
import type { Supervisor } from '../system/supervisor.ts';
import type { Box, PlannedStroke, RawRecording, ScreenNow } from '../secrets/input-sequence.ts';
import { RECORD_SECONDS } from '../secrets/input-sequence.ts';
import type { HelperClient } from './helper.ts';
import type { ComputerCaller, PointerLease } from './lease.ts';
import type { OwnWindows } from './own-windows.ts';
import { parseNodes, type UiNode } from './tree.ts';
import type { WindowInfo } from './service.ts';

/** What the two steps need of ComputerService (service.ts inputDeps). */
export interface ComputerInputDeps {
  supervisor: Pick<Supervisor, 'spawn'>;
  /** resources/computer/windows-record.ps1 (unpacked in a packaged app). */
  recorder: string;
  helper(): HelperClient;
  lease: PointerLease;
  guardHuman(): Promise<void>;
  windows(signal?: AbortSignal): Promise<WindowInfo[]>;
  /** While true, agents' screenshots of this PC are refused (the person's private input is on the screen). */
  setRecording(on: boolean): void;
  platform: NodeJS.Platform;
  /** Whose window is which (own-windows.ts): the look before the focus. */
  own: Pick<OwnWindows, 'passing'>;
}

const CLICK_ROLES = new Set(['button', 'checkbox', 'radiobutton', 'menuitem', 'listitem', 'hyperlink', 'tabitem', 'treeitem', 'splitbutton', 'dataitem']);
const CLICK_PATTERNS = new Set(['invoke', 'toggle', 'select', 'expand']);

/** A window's tree nodes in pixels of the window (its top-left = 0,0); clickable: a pressable role or pattern. */
export function windowNodes(nodes: readonly UiNode[], rect: readonly [number, number, number, number]): ScreenNow['nodes'] {
  const [wx, wy] = rect;
  const out: ScreenNow['nodes'] = [];
  for (const node of nodes) {
    if (!node.rect || node.offscreen) continue;
    const [x, y, w, h] = node.rect;
    if (!(w > 0 && h > 0)) continue;
    const clickable = CLICK_ROLES.has(node.role) || (node.patterns ?? []).some((pattern) => CLICK_PATTERNS.has(pattern));
    out.push({
      cls: node.role, ...(node.aid ? { id: node.aid } : {}), b: [x - wx, y - wy, x - wx + w, y - wy + h] as Box,
      ...(node.name?.trim() ? { label: node.name.trim() } : {}), ...(clickable ? { clickable: true } : {}),
    });
  }
  return out;
}

/** The tree of one window, window-relative (empty when it cannot be read – a game, a canvas, a closed window). */
export async function readWindow(helper: HelperClient, window: WindowInfo, signal?: AbortSignal): Promise<ScreenNow['nodes']> {
  if (!window.rect) return [];
  try {
    const result = await helper.call<{ nodes?: unknown }>('tree', { hwnd: window.hwnd, depth: 40, maxNodes: 2000 }, { signal });
    return windowNodes(parseNodes(result?.nodes), window.rect);
  } catch (error) {
    if (signal?.aborted) throw error;
    return [];
  }
}

/** The window as the replay check reads it: its size, its process, its title (compared, never shown) and its readable elements. */
export function screenOf(window: WindowInfo, nodes: ScreenNow['nodes']): ScreenNow {
  return { w: window.rect?.[2] ?? 0, h: window.rect?.[3] ?? 0, app: window.process || 'unknown', title: window.title ?? '', readable: nodes.length > 0, nodes };
}

/** The smallest clickable element under a point, else -1 (a drawing surface: the point follows the layout's offset). */
export function hitIndex(nodes: ScreenNow['nodes'], x: number, y: number): number {
  let best = -1, area = Infinity;
  nodes.forEach((node, index) => {
    if (!node.clickable) return;
    const [l, t, r, b] = node.b;
    if (x < l || x >= r || y < t || y >= b) return;
    const size = (r - l) * (b - t);
    if (size < area) { best = index; area = size; }
  });
  return best;
}

/** The recorder's answer (windows-record.ps1). */
export interface Recorded { result: 'done' | 'cancelled' | 'timeout' | 'unavailable' | 'error'; message?: string; strokes: Array<{ t: number; d: number; p: Array<[number, number, number]> }> }

/** Strokes in screen pixels, the window before and after → the RawRecording the vault stores (input-sequence.ts buildValue). */
export function rawOf(recorded: Recorded, window: WindowInfo, before: ScreenNow['nodes'], after: ScreenNow | undefined): RawRecording {
  const [wx, wy, w, h] = window.rect ?? [0, 0, 0, 0];
  const elements: RawRecording['elements'] = [];
  const indexOf = new Map<number, number>();
  const element = (x: number, y: number) => {
    const hit = hitIndex(before, x, y);
    if (hit < 0) return -1;
    if (!indexOf.has(hit)) {
      const node = before[hit];
      indexOf.set(hit, elements.length);
      elements.push({ ...(node.cls ? { cls: node.cls } : {}), ...(node.id ? { id: node.id } : {}), b: node.b, ...(node.label ? { label: node.label } : {}) });
    }
    return indexOf.get(hit)!;
  };
  // A click or drag that left the window would be squeezed to its edge on replay (review 06.12.2026): never stored.
  const outside = recorded.strokes.some((stroke) => stroke.p.some(([sx, sy]) => sx < wx || sy < wy || sx >= wx + w || sy >= wy + h));
  if (outside) throw new WorkforceError('conflict', 'A click or drag went outside the window, so nothing was stored (a replay could not follow it there). I ask the person to record it again, inside the window.');
  const strokes = recorded.strokes.map((stroke) => ({
    t: stroke.t, d: stroke.d,
    p: stroke.p.map(([sx, sy, ms]) => { const x = sx - wx, y = sy - wy; return [x, y, ms, element(x, y)] as [number, number, number, number]; }),
  }));
  const clickables = before.filter((node) => node.clickable).map((node) => node.b);
  const signature = (nodes: ScreenNow['nodes']) => nodes.filter((node) => node.clickable).map((node) => node.b.map((n) => Math.round(n / 4)).join(',')).sort().join(';');
  // Changed: the window closed or moved on (another layout of pressable elements).
  const changed = !after || after.app !== (window.process || 'unknown') || signature(after.nodes) !== signature(before);
  return { screen: { w, h }, app: window.process || 'unknown', ...(window.title ? { title: window.title } : {}), elements, strokes, clickables, changed };
}

function parseRecorded(stdout: string): Recorded {
  const line = stdout.split(/\r?\n/).map((part) => part.trim()).filter((part) => part.startsWith('{')).pop();
  let value: Partial<Recorded> = {};
  try { value = line ? JSON.parse(line) as Partial<Recorded> : {}; } catch { value = {}; }
  const result = value.result && ['done', 'cancelled', 'timeout', 'unavailable', 'error'].includes(value.result) ? value.result : 'error';
  const strokes = Array.isArray(value.strokes) ? value.strokes : [];
  return { result, ...(typeof value.message === 'string' ? { message: value.message.slice(0, 300) } : {}), strokes };
}

/** Runs the recorder over `window` until ✓, ✕, the time limit or `signal`; holds the pointer lease and blocks screenshots meanwhile. */
export async function recordWindow(deps: ComputerInputDeps, input: { window: WindowInfo; caller?: ComputerCaller; signal?: AbortSignal; seconds?: number }): Promise<Recorded> {
  if (deps.platform !== 'win32') throw new WorkforceError('unavailable', 'Recording a private input on a PC works on Windows for now. Nothing was recorded.');
  const rect = input.window.rect;
  if (!rect) throw new WorkforceError('unavailable', 'The window reports no position. Nothing was recorded.');
  const seconds = input.seconds ?? RECORD_SECONDS;
  const request = Buffer.from(JSON.stringify({ seconds, rect }), 'utf8').toString('base64');
  deps.lease.check(input.caller);
  const end = deps.lease.begin(input.caller, input.window.hwnd);
  deps.setRecording(true);
  const lease = deps.supervisor.spawn({
    command: 'powershell.exe', args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', deps.recorder, '-Request', request],
    owner: 'computer:record-input', kind: 'light', stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  lease.child.stdout?.on('data', (chunk: Buffer) => { stdout = `${stdout}${chunk.toString('utf8')}`.slice(-200_000); });
  const stop = () => { void lease.release(); };
  input.signal?.addEventListener('abort', stop, { once: true });
  // The script compiles its C# first (a few seconds); after the limit plus that, it is ended.
  const limit = setTimeout(stop, (seconds + 30) * 1000);
  (limit as { unref?: () => void }).unref?.();
  try {
    await lease.exited;
  } finally {
    clearTimeout(limit);
    input.signal?.removeEventListener('abort', stop);
    deps.setRecording(false);
    end();
  }
  if (input.signal?.aborted) return { result: 'cancelled', strokes: [] };
  return parseRecorded(stdout);
}

/** What agents read when an observation waits for a recording (service.ts: screenshots, ui_tree, find). */
export const recordingWait = (what: string) => `The person is recording a private input on this PC right now, so ${what} must wait until it ends (about a minute at most).`;

/**
 * A failed 'path' step in fixed words by its error code – never the helper's own message, which can name a screen point
 * (review 06.12.2026) – and whether the button may have gone down: the person's mouse before the press (humanActive), a
 * window over the target (covered), a window closed to agents (forbidden) or a malformed step (bad_request) all stop
 * before the press; anything else may have pressed.
 */
export function strokeFailure(error: unknown, signal?: AbortSignal): { why: string; pressed: boolean } {
  const code = error instanceof WorkforceError ? error.code : 'internal';
  const details = (error instanceof WorkforceError ? error.details : undefined) as { humanActive?: boolean; covered?: boolean } | undefined;
  if (signal?.aborted) return { why: 'The task was stopped.', pressed: true };
  if (code === 'conflict' && details?.humanActive) return { why: 'The person moved the mouse or held a button, so the pointer stopped before pressing.', pressed: false };
  if (code === 'conflict' && details?.covered) return { why: 'Another window (a popup or a notification) lay over the recorded window where a press would land.', pressed: false };
  if (code === 'forbidden') return { why: 'A press would have reached a window that is closed to computer use here.', pressed: false };
  if (code === 'bad_request') return { why: 'A point of the recording lies outside the screen now.', pressed: false };
  if (code === 'conflict') return { why: 'The person moved the mouse during a press, so it was let go early.', pressed: true };
  if (code === 'timeout') return { why: 'The computer did not finish the step in time.', pressed: true };
  return { why: 'The computer refused the step.', pressed: true };
}

const APPROACH_STEPS = 6;
const APPROACH_MS = 90;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Enters planned strokes (window-relative) once in `window`: brings it to the front, checks it is still at `rect`, then per
 * stroke the helper's 'path' drag – a short way to the first point, press, the recorded way spread over its duration,
 * release. The person moving the mouse before the first press, a window over the target, or input that would reach
 * Autark's window ends it with "Nothing was touched."; a stop after the first press may have pressed (the
 * answer says so). Every error leaves here in fixed words (strokeFailure), never with the helper's own message.
 */
export async function enterStrokes(deps: ComputerInputDeps, input: { window: WindowInfo; strokes: PlannedStroke[]; caller?: ComputerCaller; signal?: AbortSignal }): Promise<void> {
  if (deps.platform !== 'win32') throw new WorkforceError('unavailable', 'Entering an input recording on a PC works on Windows for now. Nothing was touched.');
  const helper = deps.helper();
  const hwnd = input.window.hwnd;
  const before = async <T>(step: () => Promise<T>): Promise<T> => {
    try { return await step(); } catch (error) { throw new WorkforceError('conflict', `${strokeFailure(error, input.signal).why} Nothing was touched.`); }
  };
  deps.lease.check(input.caller);
  await before(() => deps.guardHuman());
  const end = deps.lease.begin(input.caller, hwnd);
  try {
    // read first: the focus and the strokes would else hide what the person did before
    const focused = await before(() => deps.own.passing(input.caller, () => helper.call<{ focused?: boolean }>('focus_window', { hwnd }, { signal: input.signal })));
    if (focused?.focused !== true) throw new WorkforceError('conflict', 'The window could not be brought to the front. Nothing was touched.');
    const now = (await before(() => deps.windows(input.signal))).find((window) => window.hwnd === hwnd);
    const [x0, y0, w0, h0] = input.window.rect ?? [0, 0, 0, 0];
    const rect = now?.rect;
    if (!rect || Math.abs(rect[0] - x0) > 2 || Math.abs(rect[1] - y0) > 2 || Math.abs(rect[2] - w0) > 2 || Math.abs(rect[3] - h0) > 2) {
      throw new WorkforceError('conflict', 'The window moved or changed its size while it came to the front. Nothing was touched.');
    }
    const started = Date.now();
    for (let index = 0; index < input.strokes.length; index++) {
      const stroke = input.strokes[index];
      const wait = started + stroke.t - Date.now();
      if (index > 0 && wait > 0) await sleep(Math.min(wait, 5_000));
      input.signal?.throwIfAborted();
      const points = stroke.points.map((point) => ({ x: Math.round(point.x + x0), y: Math.round(point.y + y0) }));
      const cursorCall = () => helper.call<{ x?: number; y?: number }>('cursor', {}, { signal: input.signal });
      const cursor = await (index === 0 ? before(cursorCall) : cursorCall().catch((error: unknown) => { throw new WorkforceError('internal', strokeFailure(error, input.signal).why); }));
      const from = { x: Number(cursor?.x) || 0, y: Number(cursor?.y) || 0 };
      const first = points[0];
      const steps: number[] = [];
      for (let k = 1; k <= APPROACH_STEPS; k++) {
        const f = k / APPROACH_STEPS;
        steps.push(Math.round(from.x + (first.x - from.x) * f), Math.round(from.y + (first.y - from.y) * f), Math.round(APPROACH_MS * f));
      }
      const duration = Math.max(1, Math.min(10_000, Math.round(stroke.d)));
      const held: number[] = [];
      points.forEach((point, k) => held.push(point.x, point.y, points.length === 1 ? duration : Math.round((duration * k) / (points.length - 1))));
      try {
        // target: the helper refuses before the button goes down when another window lies under a press point (review 06.12.2026).
        await helper.call('path', { steps, from: [from.x, from.y], end: 'drag', drag: held, dwellMs: 30, downMs: 0, settleMs: 0, target: hwnd },
          { signal: input.signal, inputMs: APPROACH_MS + duration + 500 });
      } catch (error) {
        const { why, pressed } = strokeFailure(error, input.signal);
        if (index === 0 && !pressed) throw new WorkforceError('conflict', `${why} Nothing was touched.`);
        throw new WorkforceError(error instanceof WorkforceError ? error.code : 'internal', why);
      }
    }
  } finally { end(); }
}
