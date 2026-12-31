// Raw pointer and keyboard steps of computer use (split from service.ts, B-055): clicks, moves,
// drags, wheel steps, typing and keys – each behind the same gate: the person's Stop
// (activity.ts), the pointer lease (lease.ts – another agent holds the mouse and keyboard) and the
// person's priority (presence.ts). B-055 Q9: the pointer travels like the motion style says ('instant' jumps with
// the old one-shot ops; 'human' – the default – and 'glide' read the pointer once and replay the
// whole planned path in one helper 'path' request, motion.ts); the person moving the mouse
// mid-path stops it ('human_active' → the presence refusal). Q8: each move is reported as the
// agent's named pointer on 'screen:local' (screen-pointers.ts); the person's pointer when
// computer use sees them active. Q10: the window a step hit is remembered (window-memory.ts).
// B-081: a planned path is reported BEFORE the helper replays it, so the drawn AI cursor (main/screen-cursor.ts)
// travels with the real pointer; the person's pointer carries its idle time and the window under it, kept 5 minutes
// for the agents' lines, read once more per computer.* result (readPerson) while the helper runs anyway and is idle
// (counted: the helper answers one request at a time, so that read never waits behind – or times out over – another).
// Owns: that gate, the human-priority judgement over host and helper idle times, the request per
// step and what it reports. Never: fights the person for mouse or keyboard, retries an input step,
// types through the clipboard, or plans motion itself (motion.ts / shared/model/pointer-motion.ts).

import type { Host } from '../host.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { DEFAULT_MOTION, isMotionStyle, type MotionStep, type MotionStyle } from '../../shared/model/pointer-motion.ts';
import { POINTER_PERSON_TTL_MS, type PointerAction } from '../../shared/model/pointers.ts';
import type { Point } from './geometry.ts';
import type { CallOptions, HelperClient } from './helper.ts';
import { TYPE_MS_PER_CHAR, type HelperOp, type WheelStop } from './protocol.ts';
import { INPUT_OPS, type ComputerActivity } from './activity.ts';
import { noteInjectedInput } from './injected.ts';
import { HUMAN_IDLE_SECONDS, humanActive, humanActiveAfterScroll, isPresenceRefusal, judgePresence, type Presence } from './presence.ts';
import type { ComputerCaller, PointerLease } from './lease.ts';
import type { WindowMemory } from './window-memory.ts';
import type { OwnWindows, StepCheck } from './own-windows.ts';
import type { ScreenPointers } from './screen-pointers.ts';
import { clickPath, dragPath, movePath, strokePath, wheelPath, type Button, type PlannedPath } from './motion.ts';
import type { Shape } from '../moonwalk/shapes.ts';
import { setTimeout as sleep } from 'node:timers/promises';

export interface PointerInputDeps {
  host: Host;
  helper: () => HelperClient;
  activity: ComputerActivity;
  lease: PointerLease;
  windows: WindowMemory;
  own: OwnWindows;
  pointers: ScreenPointers;
  now: () => number;
  canControl: () => boolean;
  requireControl: (feature: string) => void;
  /** The person's `pointer.pace` setting (undefined: computer use's default, pointer-pace.ts). */
  pace?: () => number | undefined;
}

export interface StepOptions { caller?: ComputerCaller; motion?: MotionStyle; signal?: AbortSignal; asked?: boolean }
/** Where a pointer step ended, the window it hit (when the helper says) and the note about another agent there. */
export interface PointerResult extends Point { window?: number; shared?: string }

type StepAnswer = { window?: unknown; title?: unknown } | undefined;

/** The style a call asked for (unknown: refused), else the default. */
export function motionStyle(value: unknown): MotionStyle {
  if (value === undefined) return DEFAULT_MOTION;
  if (!isMotionStyle(value)) throw new WorkforceError('bad_request', "motion must be 'instant', 'glide' or 'human'.");
  return value;
}

export class PointerInput {
  private readonly deps: PointerInputDeps;
  private lastInjectedAt = Number.NEGATIVE_INFINITY;
  private inFlight = 0;

  constructor(deps: PointerInputDeps) {
    this.deps = deps;
  }

  /** The person's speed factor for this PC's pointer (a failing settings read counts as unset). */
  pace(): number | undefined { try { return this.deps.pace?.(); } catch { return undefined; } }

  /** The helper every computer-use request goes through (ComputerService.helper), counting the requests it has in flight and recording when we inject input (injected.ts). */
  counted(inner: HelperClient): HelperClient {
    return {
      call: async <T>(op: HelperOp, args?: Record<string, unknown>, options?: CallOptions): Promise<T> => {
        this.inFlight++;
        const from = INPUT_OPS.has(op) ? this.deps.now() : undefined;
        if (from !== undefined) noteInjectedInput(from, from + (options?.inputMs ?? 0)); // before it runs: a long path or text counts while it goes
        try { return await inner.call<T>(op, args, options); } finally {
          this.inFlight--;
          if (from !== undefined) noteInjectedInput(from, this.deps.now());
        }
      },
      running: () => inner.running(),
      dispose: () => inner.dispose(),
    };
  }

  async click(point: Point, options: StepOptions & { button?: Button; count?: number; targetSize?: number }): Promise<PointerResult> {
    const style = motionStyle(options.motion);
    const button = options.button ?? 'left';
    const count = Math.min(3, Math.max(1, Math.round(options.count ?? 1)));
    const check = this.deps.own.clicking(options.caller, point, button, options.asked);
    if (style === 'instant') return this.oneShot('click', { ...point, button, count }, point, 'click', options, check);
    return this.travel((from) => clickPath(from, point, style, { button, count, targetSize: options.targetSize, pace: this.pace() }), point, 'click', options, check);
  }

  async move(point: Point, options: StepOptions): Promise<PointerResult> {
    const style = motionStyle(options.motion);
    if (style === 'instant') return this.oneShot('move', { ...point }, point, 'move', options);
    return this.travel((from) => movePath(from, point, style, this.pace()), point, 'move', options);
  }

  async drag(from: Point, to: Point, options: StepOptions & { button?: Button; durationMs?: number }): Promise<PointerResult> {
    const style = motionStyle(options.motion);
    await this.gate(options);
    const pointer = style === 'instant' ? undefined : await this.cursor();
    const planned = dragPath(pointer, from, to, style, { button: options.button, durationMs: options.durationMs, pace: this.pace() });
    return this.finish(planned, to, 'drag', options, () => undefined); // a drop can open a window
  }

  /** Drawn strokes, one after another by their `t` – there is one mouse. Each is gated and sent as a drag is. */
  async draw(strokes: readonly Shape[], options: StepOptions & { button?: Button }): Promise<PointerResult> {
    const style = motionStyle(options.motion);
    const started = this.deps.now();
    let from: Point | undefined;
    let result: PointerResult = { x: 0, y: 0 };
    for (const [index, stroke] of [...strokes].sort((a, b) => a.t - b.t).entries()) {
      try {
        const wait = started + stroke.t - this.deps.now();
        if (index && wait > 0) await sleep(wait, undefined, { signal: options.signal });
        await this.gate(options);
        if (!index && style !== 'instant') from = await this.cursor();
        const planned = strokePath(from, stroke, style, { button: options.button, pace: this.pace() });
        from = stroke.points.at(-1)!;
        result = await this.finish(planned, from, 'drag', options, () => undefined);
      } catch (error) {
        if (!index || !(error instanceof WorkforceError)) throw error;
        throw new WorkforceError(error.code, `Stopped after ${index} of ${strokes.length} strokes: ${error.message}`, { details: error.details, cause: error });
      }
    }
    return result;
  }

  async scroll(point: Point | undefined, dx: number, dy: number, options: StepOptions): Promise<PointerResult | undefined> {
    const style = motionStyle(options.motion);
    if (!point || style === 'instant') {
      // Without a point the wheel turns where the pointer is: nothing travels.
      const result = await this.oneShot('scroll', { ...(point ?? {}), dx, dy }, point, 'scroll', options);
      return point ? result : undefined;
    }
    return this.travel((from) => wheelPath(from, point, style, dx, dy, this.pace()), point, 'scroll', options);
  }

  async type(text: string, options: StepOptions): Promise<void> {
    await this.gate(options);
    await this.send('type', { text }, options, text.length * TYPE_MS_PER_CHAR, this.deps.own.typing(options.caller));
  }

  async key(vks: number[], repeat: number, options: StepOptions): Promise<void> {
    await this.gate(options);
    await this.send('key', { vks, repeat }, options, undefined, this.deps.own.keys(options.caller, vks, repeat, options.asked));
  }

  /** The gate of a pointer element step (computer.act click/focus): the lease, then the person (quiet-actions.ts swaps on either refusal). */
  async elementGate(caller: ComputerCaller | undefined): Promise<void> {
    this.deps.lease.check(caller);
    await this.guardHuman();
  }

  noteInjected(): void { this.lastInjectedAt = this.deps.now(); }

  /** The helper's "the person moved the mouse mid-path" (nothing was pressed; a wheel series may have turned in part) as the presence refusal; any other error unchanged. */
  humanRefusal(error: unknown): unknown {
    if (!(error instanceof WorkforceError) || error.details?.humanActive !== true) return error;
    if (this.deps.pointers.wired()) void this.cursorOfPerson();
    const wheel = error.details.wheel as WheelStop | undefined;
    return wheel ? humanActiveAfterScroll(wheel) : humanActive();
  }

  /** An element click arrived at `at` (the helper's answer; else the centre of the observed rectangle). */
  reportClick(caller: ComputerCaller | undefined, at: unknown, rect: [number, number, number, number] | undefined, path: MotionStep[] | undefined): void {
    const point = Array.isArray(at) && at.length === 2 && at.every((n) => typeof n === 'number' && Number.isFinite(n)) ? { x: at[0] as number, y: at[1] as number }
      : rect ? { x: Math.round(rect[0] + rect[2] / 2), y: Math.round(rect[1] + rect[3] / 2) } : undefined;
    if (point) this.deps.pointers.agent(caller, point, 'click', path);
  }

  /**
   * Where the pointer is now (undefined: unknown – the move then jumps). The same answer says
   * whether the person used this PC after our own last input; then their pointer is reported.
   */
  async cursor(): Promise<Point | undefined> {
    const at = await this.readCursor();
    if (!at) return undefined;
    const { point, idle, ours, window } = at;
    if (idle !== undefined && idle < POINTER_PERSON_TTL_MS && (ours === undefined || idle + 150 < ours)) this.deps.pointers.person(point, idle, window);
    return point;
  }

  /** B-081: one cursor read for a computer.* result's lines (where the person's pointer rests), only while the helper runs anyway and has nothing else in flight. */
  async readPerson(): Promise<void> {
    if (this.inFlight === 0 && this.deps.pointers.wired() && this.deps.canControl() && this.deps.helper().running()) await this.cursor();
  }

  /**
   * Human priority: recent input that is not ours pauses the agent. The host's idle time also
   * counts our own injected input, so recent input right after our own action is checked with
   * the helper, which knows exactly when it injected last (millisecond tick counts).
   */
  async guardHuman(): Promise<void> {
    try {
      await this.judgeHuman();
    } catch (error) {
      // The agents see where the person is (one cheap read, only where named pointers are wired).
      if (isPresenceRefusal(error) && (error as WorkforceError).code === 'conflict' && this.deps.pointers.wired()) void this.cursorOfPerson();
      throw error;
    }
  }

  // ------------------------------------------------------------------ internals

  private async judgeHuman(): Promise<void> {
    // A headless runtime has no idle source of its own (its host reports "idle"); on Windows the
    // helper reads the real last-input time instead (Linux: X11 XScreenSaver, when there).
    if (this.deps.host.kind !== 'electron' && this.deps.canControl()) return this.checkPresence();
    let idle: number;
    try { idle = await this.deps.host.idleSeconds(); } catch { idle = Number.POSITIVE_INFINITY; }
    if (!(idle < HUMAN_IDLE_SECONDS)) return;
    const sinceOwn = this.deps.now() - this.lastInjectedAt;
    if (sinceOwn > (HUMAN_IDLE_SECONDS + 1) * 1000) throw humanActive();
    if (!this.deps.canControl()) return;
    return this.checkPresence(idle * 1000);
  }

  /** Precise check with the helper's tick counts (presence.ts judgePresence). */
  private async checkPresence(hostIdleMs?: number): Promise<void> {
    judgePresence(await this.deps.helper().call<Presence>('presence'), hostIdleMs);
  }

  private async cursorOfPerson(): Promise<void> {
    try {
      const at = await this.readCursor();
      if (at) this.deps.pointers.person(at.point, at.idle, at.window);
    } catch { /* the refusal matters, not the position */ }
  }

  /** The helper's 'cursor' answer (undefined: no answer, or one without a point). */
  private async readCursor(): Promise<{ point: Point; idle?: number; ours?: number; window?: string } | undefined> {
    let answer: (Presence & { x?: unknown; y?: unknown; window?: unknown }) | undefined;
    try { answer = await this.deps.helper().call('cursor'); } catch { return undefined; }
    if (typeof answer?.x !== 'number' || typeof answer.y !== 'number' || !Number.isFinite(answer.x) || !Number.isFinite(answer.y)) return undefined;
    return {
      point: { x: answer.x, y: answer.y },
      idle: typeof answer.idleMs === 'number' ? answer.idleMs : undefined,
      ours: typeof answer.injectedAgoMs === 'number' ? answer.injectedAgoMs : undefined,
      window: typeof answer.window === 'string' ? answer.window : undefined,
    };
  }

  private async gate(options: StepOptions): Promise<void> {
    this.deps.requireControl('Mouse and keyboard control');
    options.signal?.throwIfAborted();
    this.deps.activity.guard();
    this.deps.lease.check(options.caller);
    await this.guardHuman();
  }

  /** The old one-request ops for 'instant' (and the wheel where the pointer is). */
  private async oneShot(op: HelperOp, args: Record<string, unknown>, at: Point | undefined, action: PointerAction, options: StepOptions, check?: StepCheck): Promise<PointerResult> {
    await this.gate(options);
    const answer = await this.send<StepAnswer>(op, args, options, undefined, check);
    return this.after(at, action, options.caller, undefined, answer);
  }

  /** Reads the pointer, plans the path from there, replays it in one request. */
  private async travel(plan: (from: Point | undefined) => PlannedPath, to: Point, action: PointerAction, options: StepOptions, check?: StepCheck): Promise<PointerResult> {
    await this.gate(options);
    return this.finish(plan(await this.cursor()), to, action, options, check);
  }

  private async finish(planned: PlannedPath, to: Point, action: PointerAction, options: StepOptions, check?: StepCheck): Promise<PointerResult> {
    this.deps.pointers.agent(options.caller, to, action, planned.path); // before the move: the drawn AI cursor travels with the pointer
    const answer = await this.send<StepAnswer>('path', { ...planned.args }, options, planned.ms, check);
    return this.after(to, action, options.caller, planned.path, answer, true);
  }

  /** One helper request under the lease (`inputMs`: the planned input's own length); the person moving the mouse mid-path is their priority. `check`: the step can open or close a window (own-windows.ts). */
  private async send<T>(op: HelperOp, args: Record<string, unknown>, options: StepOptions, inputMs?: number, check?: StepCheck): Promise<T> {
    const end = this.deps.lease.begin(options.caller);
    const call = () => this.deps.helper().call<T>(op, args, { signal: options.signal, inputMs });
    try {
      return await (check ? this.deps.own.step(options.caller, call, check) : this.deps.own.passing(options.caller, call));
    } catch (error) {
      throw this.humanRefusal(error);
    } finally {
      this.noteInjected();
      end();
    }
  }

  /** `reported`: the move was named before it ran (a planned path); the one-shot ops report on arrival. */
  private after(at: Point | undefined, action: PointerAction, caller: ComputerCaller | undefined, path: MotionStep[] | undefined, answer: StepAnswer, reported = false): PointerResult {
    const window = typeof answer?.window === 'number' && answer.window ? answer.window : undefined;
    if (typeof answer?.title === 'string') this.deps.windows.title(window, answer.title);
    if (at && !reported) this.deps.pointers.agent(caller, at, action, path);
    this.deps.lease.noteWindow(caller, window);
    const shared = this.deps.windows.use(caller, window);
    if (action !== 'move') this.deps.own.worked(caller, window);
    return { x: at?.x ?? 0, y: at?.y ?? 0, ...(window ? { window } : {}), ...(shared ? { shared } : {}) };
  }
}
