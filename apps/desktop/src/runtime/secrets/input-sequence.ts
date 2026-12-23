// Input secrets (owner 06.12.2026, 16:48 and 17:54): some private things are not text – a drawn pattern, a bank
// app's on-screen PIN pad, a drawing the AI must not see. The person does it once on their own screen while Autark
// records (phone.record_input / computer.record_input); it is stored like any secret, kind 'input-sequence', and an
// agent enters it by its handle without ever seeing it – a password manager's autofill for touches and clicks.
// The stored value (encrypted like every secret) is INPUT_PREFIX, a newline and one line of JSON (InputValue): the
// surface's size, orientation and density; the strokes as points normalized to the surface (0–1, 4 decimals) with their
// timing; per point the element under it at record time (class, resource id, bounds – and its label, which stays inside
// the value because the labels of the pressed keys would give a PIN away); the clickable boxes on screen, no labels
// (fingerprint); and a short log.
// Task 2.1.74, 22.12.2026: a recording is a secret made of coordinates. Its handle goes into phone.act and computer.act
// (type) on any screen; nothing here refuses because of the app, the lock or the layout. Where the touches go now is
// input-place.ts, what agents read about it input-words.ts. A pattern stroke has no points but its dots, the pattern
// view's element (host) and its grid (input-pattern.ts).
// Review of PR 894: a lock-screen finger trace of an older app (S2) and a pattern that left the phone locked (S1) are not
// stored (wrongOnLock in input-pattern.ts): they are no recording of what unlocks the phone.
// Owns: the value format, the timing of a replay and the hint. Never: talks to a device or the vault, or puts a point, a
// label or a stroke count into a text an agent reads.

import { WorkforceError } from '../../shared/errors.ts';
import { dotCentres, patternMs, patternOf, retimed, wrongOnLock } from './input-pattern.ts';

export const INPUT_KIND = 'input-sequence' as const;
export const INPUT_PREFIX = 'autark-input/1';
export const INPUT_TAG = 'input-sequence';
/** How long the person has on a phone for each of the two steps – to tap Start (keypad in front of them), then, from Start, to tap
 *  Stop – before an unconfirmed recording is discarded. The phone (UseService.RECORD_SECONDS) keeps to it; one value here. */
export const RECORD_SECONDS = 90;
/** How long the PC waits for a phone recording: both steps and the way there and back. The phone's StepDeadline.RECORD_MS is a little under it. */
export const RECORD_WAIT_MS = (2 * RECORD_SECONDS + 20) * 1000;
/** Limits a recording must stay inside (the phone and the PC helper keep to them too). */
export const MAX_STROKES = 64;
export const MAX_POINTS = 400;
export const MAX_ELEMENTS = 64;
export const MAX_CLICKABLES = 200;
const MAX_LOG = 20;
/** The longest one replay may run on the device (the phone's gesture step keeps to it too); a longer recording runs faster (input-place.ts). */
export const REPLAY_MAX_MS = 15_000;
/** A pause between two touches longer than this is shortened to it on replay; each touch keeps its own duration. */
export const MAX_PAUSE_MS = 1_500;
/** [left, top, right, bottom]. In InputValue normalized to the surface (0–1); on a live screen in pixels. */
export type Box = [number, number, number, number];
export type Surface = 'android' | 'windows';

export interface InputElement { cls?: string; id?: string; b: Box; label?: string }
/** One finger down to up: `t` ms after the first stroke began, `d` ms long; points [x, y, ms since its start, element index or -1].
 *  A lock pattern instead: p empty, dots 1–9 in drawing order, host = the pattern view's element, grid = its dot centres as
 *  shares of the host's box (x1, y1, … x9, y9) when the phone could read them (input-pattern.ts). */
export interface InputStroke { t: number; d: number; p: Array<[number, number, number, number]>; dots?: number[]; host?: number; grid?: number[] }
/** Where the phone read a pattern's dots: the view's cells, (when it gives none) the view's spoken announcements, or
 *  (when it exposes no dots at all, e.g. Samsung One UI) the person's finger path over Autark's pad mapped onto the view's grid. */
export const DOTS_FROM = ['cells', 'announcements', 'touch'] as const;
export type DotsFrom = typeof DOTS_FROM[number];
/** The word as a DotsFrom, or undefined for anything else. */
export const dotsFromOf = (value: unknown): DotsFrom | undefined => (DOTS_FROM as readonly unknown[]).includes(value) ? value as DotsFrom : undefined;
export interface InputLogEntry { at: number; agent: string; device: string; action: 'record' | 'replay' | 'refused' | 'approved'; result: string }

export interface InputValue {
  surface: Surface;
  /** The phone's device id or the PC's device id it was recorded on. */
  device: string;
  model?: string;
  /** Android package or Windows process name in front at record time. */
  app: string;
  /** Windows: the window's title at record time (kept inside: it can name an account). */
  title?: string;
  /** Android: recorded on the lock screen. */
  locked?: boolean;
  /** Phone: the screen in pixels; PC: the window's client area in pixels. rotation 0–3 (Android Surface.ROTATION_*), dpi/density when known. */
  screen: { w: number; h: number; rotation?: number; density?: number };
  elements: InputElement[];
  strokes: InputStroke[];
  fingerprint: Box[];
  /** The recording itself changed the screen (unlocked it, left the keypad); after a replay the agent hears when it did not. */
  changes: boolean;
  log: InputLogEntry[];
  recorded: number;
  /** Only with a pattern stroke: how the phone read its dots (a word an agent may read). */
  dotsFrom?: DotsFrom;
}

/** What a device reported for one recording, in pixels of its surface (phone op 'record', the PC helper's record_input). */
export interface RawRecording {
  screen: { w: number; h: number; rotation?: number; density?: number };
  app: string;
  title?: string;
  locked?: boolean;
  elements: Array<{ cls?: string; id?: string; b: Box; label?: string }>;
  strokes: Array<{ t: number; d: number; p: Array<[number, number, number, number]>; dots?: number[]; host?: number; grid?: number[] }>;
  clickables: Box[];
  changed: boolean;
  dotsFrom?: DotsFrom;
}

/** The screen as it is now, in pixels: size, app, lock, and its readable elements (labels compared, never shown). */
export interface ScreenNow {
  w: number;
  h: number;
  rotation?: number;
  app?: string;
  /** Windows: the window's title now (compared with the stored one, never shown). */
  title?: string;
  locked?: boolean;
  /** Android shows its own unlock prompt (biometric or device credential) over an app. */
  prompt?: boolean;
  /** That prompt shows Autark no field, and this Android may keep apps out of it. */
  fieldHidden?: boolean;
  /** False when the device gave no readable element tree (some lock screens, a game). */
  readable: boolean;
  nodes: Array<{ cls?: string; id?: string; b: Box; label?: string; clickable?: boolean; password?: boolean }>;
}

export interface PlannedStroke { t: number; d: number; points: Array<{ x: number; y: number }> }
const round4 = (value: number) => Math.round(value * 10_000) / 10_000;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const str = (value: unknown, max = 200): string | undefined => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined);
export const labelKey = (value: string | undefined) => (value ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

function box(value: unknown): Box | undefined {
  if (!Array.isArray(value) || value.length !== 4 || !value.every(finite)) return undefined;
  const [l, t, r, b] = value as number[];
  return r > l && b > t ? [l, t, r, b] : undefined;
}

const norm = (b: Box, w: number, h: number): Box => [round4(b[0] / w), round4(b[1] / h), round4(b[2] / w), round4(b[3] / h)];
export const px = (b: Box, w: number, h: number): Box => [b[0] * w, b[1] * h, b[2] * w, b[3] * h];

/** A device's raw recording checked and turned into the value to store (throws on anything malformed or empty). */
export function buildValue(raw: RawRecording, meta: { surface: Surface; device: string; model?: string; at: number; agent: string }): InputValue {
  const w = Math.round(raw?.screen?.w), h = Math.round(raw?.screen?.h);
  if (!(w > 0 && h > 0)) throw new WorkforceError('unavailable', 'The device did not report its screen size, so nothing was stored.');
  const app = str(raw.app);
  if (!app) throw new WorkforceError('unavailable', 'The device did not say which app was in front, so nothing was stored.');
  const strokes = Array.isArray(raw.strokes) ? raw.strokes.slice(0, MAX_STROKES + 1) : [];
  if (strokes.length > MAX_STROKES) throw new WorkforceError('bad_request', `A recording holds at most ${MAX_STROKES} touches or clicks; nothing was stored.`);
  const elements: InputElement[] = (Array.isArray(raw.elements) ? raw.elements.slice(0, MAX_ELEMENTS) : []).map((element) => {
    const b = box(element?.b) ?? [0, 0, 1, 1];
    const out: InputElement = { b: norm(b, w, h) };
    const cls = str(element?.cls, 80), id = str(element?.id), label = str(element?.label, 120);
    if (cls) out.cls = cls;
    if (id) out.id = id;
    if (label) out.label = label;
    return out;
  });
  const kept: InputStroke[] = [];
  for (const stroke of strokes) {
    const t = Math.max(0, Math.round(finite(stroke?.t) ? stroke.t : 0));
    const pattern = patternOf(stroke, elements.length);
    if (pattern) { kept.push({ t, d: Math.max(1, Math.round(finite(stroke.d) ? stroke.d : 1)), p: [], ...pattern }); continue; }
    const points = Array.isArray(stroke?.p) ? stroke.p.slice(0, MAX_POINTS) : [];
    const p: InputStroke['p'] = [];
    for (const point of points) {
      if (!Array.isArray(point) || !point.slice(0, 3).every(finite)) continue;
      const [x, y, dt] = point;
      const e = Number.isInteger(point[3]) && point[3] >= 0 && point[3] < elements.length ? point[3] : -1;
      p.push([round4(Math.min(1, Math.max(0, x / w))), round4(Math.min(1, Math.max(0, y / h))), Math.max(0, Math.round(dt)), e]);
    }
    if (!p.length) continue;
    kept.push({ t, d: Math.max(1, Math.round(finite(stroke.d) ? stroke.d : p[p.length - 1][2])), p });
  }
  if (!kept.length) throw new WorkforceError('conflict', 'The recording holds no touch or click, so nothing was stored.');
  const wrong = wrongOnLock({ locked: raw.locked, changes: raw.changed }, meta.surface, { w, h }, kept);
  if (wrong) throw new WorkforceError('conflict', `Nothing was stored: ${wrong.reason}`);
  const fingerprint = (Array.isArray(raw.clickables) ? raw.clickables.slice(0, MAX_CLICKABLES) : []).map(box).filter((b): b is Box => Boolean(b)).map((b) => norm(b, w, h));
  const screen: InputValue['screen'] = { w, h };
  if (finite(raw.screen.rotation)) screen.rotation = Math.round(raw.screen.rotation);
  if (finite(raw.screen.density) && raw.screen.density > 0) screen.density = Math.round(raw.screen.density);
  const value: InputValue = {
    surface: meta.surface, device: meta.device, ...(meta.model ? { model: meta.model.slice(0, 80) } : {}), app,
    ...(str(raw.title) ? { title: str(raw.title) } : {}), ...(raw.locked ? { locked: true } : {}),
    screen, elements, strokes: kept, fingerprint, changes: raw.changed === true, log: [], recorded: meta.at,
    ...(kept.some((stroke) => stroke.dots) && dotsFromOf(raw.dotsFrom) ? { dotsFrom: dotsFromOf(raw.dotsFrom) } : {}),
  };
  return logged(value, { at: meta.at, agent: meta.agent, device: meta.device, action: 'record', result: 'recorded' });
}

export function serializeInput(value: InputValue): string {
  return `${INPUT_PREFIX}\n${JSON.stringify(value)}`;
}

/** The stored text read back; throws a plain error for anything that is not an input recording. */
export function parseInput(stored: string): InputValue {
  const [first, ...rest] = String(stored ?? '').split('\n');
  if (first.trim() !== INPUT_PREFIX) throw new WorkforceError('bad_request', 'This secret is not an input recording.');
  let value: InputValue | undefined;
  try { value = JSON.parse(rest.join('\n')) as InputValue; } catch { /* refused below */ }
  if (!value || (value.surface !== 'android' && value.surface !== 'windows') || !finite(value.screen?.w) || !finite(value.screen?.h)
    || !Array.isArray(value.strokes) || !Array.isArray(value.elements) || !Array.isArray(value.fingerprint) || typeof value.app !== 'string') {
    throw new WorkforceError('bad_request', 'This input recording cannot be read; ask the person to record it again.');
  }
  const { status: _held, ...kept } = value as InputValue & { status?: unknown }; // before 22.12.2026 'check' held the next replay back
  return { ...kept, log: Array.isArray(value.log) ? value.log : [], changes: value.changes === true };
}

/** The value with one more log line (the newest MAX_LOG kept). */
export function logged(value: InputValue, entry: InputLogEntry): InputValue {
  const line = { ...entry, agent: entry.agent.slice(0, 60), device: entry.device.slice(0, 120), result: entry.result.slice(0, 200) };
  return { ...value, log: [...value.log, line].slice(-MAX_LOG) };
}

/** The non-secret line the catalog shows where a value would be (≤ 40 characters). */
export function inputHint(value: Pick<InputValue, 'surface'>): string {
  return `Recorded · ${value.surface === 'android' ? 'phone' : 'PC'} input`;
}

/** The hint of a stored text, or undefined when it does not read as an input recording. */
export function storedInputHint(stored: string): string | undefined {
  try { return inputHint(parseInput(stored)); } catch { return undefined; }
}

// ---------------------------------------------------------------- the timing of a replay

/**
 * When each stroke starts on replay (ms after the first): as recorded, except that a pause between two strokes longer than
 * MAX_PAUSE_MS is shortened to it (review 06.12.2026: the person may take 60 s to record, a replay runs at most
 * REPLAY_MAX_MS). Each stroke keeps its own duration.
 */
export function replayStarts(strokes: ReadonlyArray<Pick<InputStroke, 't' | 'd'>>): number[] {
  const starts: number[] = [];
  strokes.forEach((stroke, i) => {
    if (i === 0) { starts.push(0); return; }
    const prev = strokes[i - 1];
    const gap = Math.max(0, stroke.t - prev.t);
    starts.push(starts[i - 1] + Math.min(gap, Math.max(1, prev.d) + MAX_PAUSE_MS));
  });
  return starts;
}

/** How long a replay of these strokes runs, pauses shortened (replayStarts). */
export function replayLength(strokes: ReadonlyArray<Pick<InputStroke, 't' | 'd'>>): number {
  const starts = replayStarts(strokes);
  return strokes.reduce((end, stroke, i) => Math.max(end, starts[i] + Math.max(1, stroke.d)), 0);
}

/** The strokes as a replay times them: a pattern takes patternMs through its dots on the box `boxOf(host)` gives, the rest as recorded. */
export function replayTiming(strokes: readonly InputStroke[], boxOf: (host: number) => Box | undefined): Array<{ t: number; d: number }> {
  return retimed(strokes, strokes.map((stroke) => {
    const b = stroke.dots ? boxOf(stroke.host ?? -1) : undefined;
    return stroke.dots && b ? patternMs(dotCentres({ dots: stroke.dots, ...(stroke.grid ? { grid: stroke.grid } : {}) }, b)) : stroke.d;
  }));
}
