// Input secrets (owner 06.12.2026, 16:48 and 17:54): some private things are not text – a drawn pattern, a bank
// app's on-screen PIN pad, a drawing the AI must not see. The person does it once on their own screen while Autark
// records (phone.record_input / computer.record_input); it is stored like any secret, kind 'input-sequence', and an
// agent replays it by its handle (phone.enter_input / computer.enter_input) without ever seeing it – a password
// manager's autofill for touches and clicks.
// The stored value (encrypted like every secret) is INPUT_PREFIX, a newline and one line of JSON (InputValue): the
// surface's size, orientation and density; the strokes as points normalized to the surface (0–1, 4 decimals) with their
// timing; per point the element under it at record time (class, resource id, bounds – and its label, which stays inside
// the value because the labels of the pressed keys would give a PIN away); the layout fingerprint (the unordered set of
// clickable boxes on screen, no labels); its status ('check' after a replay that seems to have failed) and a short log.
// Agents see only the description (describeInput): which app, what the layout looks like, the fingerprint in words.
// "Dass es nicht verrutscht": planReplay checks size, orientation, app and fingerprint before anything is touched,
// maps each point onto its element where that element moved a little, and refuses – with a plain reason, touching
// nothing – when the layout moved too far, a pressed element is gone, or the elements carry other labels (a shuffled
// keypad). judgeAfter says whether the screen changed the way it did at record time.
// owner 21.12.2026 (task 2.1.74): a recorded lock pattern replayed its first move sideways; the pattern is stored as dots
// and replayed through the live dot centres once the screen is still. A pattern stroke has no points but its dots, the
// pattern view's element (host) and its dot grid (input-pattern.ts); the host is matched like any pressed element.
// Review of PR 894: a lock-screen finger trace of an older app (S2) and a pattern that left the phone locked (S1) are
// neither stored nor entered (wrongOnLock in input-pattern.ts): each replay would enter a wrong pattern, each costs a try.
// Owns: the value format, the replay plan, the after-check, the description and hint. Never: talks to a device or the
// vault, or puts a point, a label or a stroke count into a text an agent reads.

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
/** The longest one replay may run on the device (the phone's gesture step keeps to it too); a longer recording is refused at save. */
export const REPLAY_MAX_MS = 15_000;
/** A pause between two touches longer than this is shortened to it on replay; each touch keeps its own duration. */
export const MAX_PAUSE_MS = 1_500;
/** What agents read when a replay cannot notice a keypad that shuffles its keys (review 06.12.2026). */
export const NO_LABELS = 'The pressed keys had no readable labels, so a keypad that shuffles its keys cannot be detected.';
/** The most a layout may move as a whole and still count as the recorded one (share of width / height). */
const MAX_SHIFT = 0.15;
/** The share of recorded clickable boxes that must be found again (moved together by one offset). */
const MIN_MATCH = 0.8;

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
  /** The recording itself changed the screen (unlocked it, left the keypad); a replay is judged by that. */
  changes: boolean;
  status: 'ready' | 'check';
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
  /** False when the device gave no readable element tree (some lock screens, a game). */
  readable: boolean;
  nodes: Array<{ cls?: string; id?: string; b: Box; label?: string; clickable?: boolean }>;
}

export interface PlannedStroke { t: number; d: number; points: Array<{ x: number; y: number }> }
export type ReplayPlan =
  /** labelsChecked: every touch began and ended on a labelled element, so a shuffled keypad would have been refused. */
  | { ok: true; strokes: PlannedStroke[]; moved: boolean; layoutChecked: boolean; labelsChecked: boolean }
  | { ok: false; code: 'size' | 'app' | 'locked' | 'unreadable' | 'layout' | 'missing' | 'shuffled' | 'outside' | 'long' | 'title' | 'trace' | 'failed'; reason: string };

const round4 = (value: number) => Math.round(value * 10_000) / 10_000;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const str = (value: unknown, max = 200): string | undefined => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined);
const labelKey = (value: string | undefined) => (value ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

function box(value: unknown): Box | undefined {
  if (!Array.isArray(value) || value.length !== 4 || !value.every(finite)) return undefined;
  const [l, t, r, b] = value as number[];
  return r > l && b > t ? [l, t, r, b] : undefined;
}

const norm = (b: Box, w: number, h: number): Box => [round4(b[0] / w), round4(b[1] / h), round4(b[2] / w), round4(b[3] / h)];
const px = (b: Box, w: number, h: number): Box => [b[0] * w, b[1] * h, b[2] * w, b[3] * h];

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
  if (replayLength(replayTiming(kept, (host) => px(elements[host].b, w, h))) > REPLAY_MAX_MS) throw new WorkforceError('bad_request', `Entering this recording would take longer than ${REPLAY_MAX_MS / 1000} s even with the pauses shortened (a very long press or swipe), so it could never be replayed; nothing was stored. Ask the person to record it again, a little quicker.`);
  const fingerprint = (Array.isArray(raw.clickables) ? raw.clickables.slice(0, MAX_CLICKABLES) : []).map(box).filter((b): b is Box => Boolean(b)).map((b) => norm(b, w, h));
  const screen: InputValue['screen'] = { w, h };
  if (finite(raw.screen.rotation)) screen.rotation = Math.round(raw.screen.rotation);
  if (finite(raw.screen.density) && raw.screen.density > 0) screen.density = Math.round(raw.screen.density);
  const value: InputValue = {
    surface: meta.surface, device: meta.device, ...(meta.model ? { model: meta.model.slice(0, 80) } : {}), app,
    ...(str(raw.title) ? { title: str(raw.title) } : {}), ...(raw.locked ? { locked: true } : {}),
    screen, elements, strokes: kept, fingerprint, changes: raw.changed === true, status: 'ready', log: [], recorded: meta.at,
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
  return { ...value, status: value.status === 'check' ? 'check' : 'ready', log: Array.isArray(value.log) ? value.log : [], changes: value.changes === true };
}

/** The value with one more log line (the newest MAX_LOG kept). */
export function logged(value: InputValue, entry: InputLogEntry): InputValue {
  const line = { ...entry, agent: entry.agent.slice(0, 60), device: entry.device.slice(0, 120), result: entry.result.slice(0, 200) };
  return { ...value, log: [...value.log, line].slice(-MAX_LOG) };
}

/** The non-secret line the catalog shows where a value would be (≤ 40 characters). */
export function inputHint(value: Pick<InputValue, 'surface' | 'status'>): string {
  return `${value.status === 'check' ? 'Check needed' : 'Ready'} · ${value.surface === 'android' ? 'phone' : 'PC'} input`;
}

/** The hint of a stored text, or undefined when it does not read as an input recording. */
export function storedInputHint(stored: string): string | undefined {
  try { return inputHint(parseInput(stored)); } catch { return undefined; }
}

// ---------------------------------------------------------------- the replay plan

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

/** Whether every touch began and ended on an element with a readable label – only then would a replay notice a keypad that shuffled its keys.
 *  A lock pattern counts as readable: a 3×3 grid of dots cannot shuffle. */
export function labelsReadable(value: Pick<InputValue, 'strokes' | 'elements'>): boolean {
  if (!value.strokes.length) return false;
  return value.strokes.every((stroke) => stroke.dots !== undefined || [stroke.p[0], stroke.p[stroke.p.length - 1]]
    .every((point) => Boolean(point) && point[3] >= 0 && value.elements[point[3]]?.label !== undefined));
}

/** Pixels two boxes may differ by and still be "the same place": 1.5 % of the shorter side, at least 6. */
const toleranceOf = (w: number, h: number) => Math.max(6, Math.round(0.015 * Math.min(w, h)));
const sameSize = (a: Box, b: Box, tol: number) => Math.abs((a[2] - a[0]) - (b[2] - b[0])) <= tol && Math.abs((a[3] - a[1]) - (b[3] - b[1])) <= tol;
const near = (a: Box, b: Box, dx: number, dy: number, tol: number) => Math.abs(a[0] + dx - b[0]) <= tol && Math.abs(a[1] + dy - b[1]) <= tol && sameSize(a, b, tol);

/** The one offset that puts the most `recorded` boxes onto `current` ones (within the shift limit), and how many it fits. */
export function bestOffset(recorded: Box[], current: Box[], w: number, h: number): { dx: number; dy: number; matched: number } {
  const tol = toleranceOf(w, h);
  const count = (dx: number, dy: number) => recorded.filter((r) => current.some((c) => near(r, c, dx, dy, tol))).length;
  let best = { dx: 0, dy: 0, matched: count(0, 0) };
  if (best.matched === recorded.length) return best;
  const tried = new Set<string>(['0,0']);
  for (const r of recorded.slice(0, 40)) {
    for (const c of current) {
      if (!sameSize(r, c, tol)) continue;
      const dx = Math.round(c[0] - r[0]), dy = Math.round(c[1] - r[1]);
      if (Math.abs(dx) > MAX_SHIFT * w || Math.abs(dy) > MAX_SHIFT * h) continue;
      const key = `${dx},${dy}`;
      if (tried.has(key)) continue;
      tried.add(key);
      const matched = count(dx, dy);
      if (matched > best.matched || (matched === best.matched && Math.hypot(dx, dy) < Math.hypot(best.dx, best.dy))) best = { dx, dy, matched };
    }
  }
  return best;
}

/** How the recorded buttons fit the clickable ones of `now`: the best common offset, and whether enough of them are there. */
function layoutFit(value: InputValue, now: ScreenNow): { dx: number; dy: number; matched: number; fits: boolean } {
  const { w, h } = value.screen;
  const best = bestOffset(value.fingerprint.map((b) => px(b, w, h)), now.nodes.filter((node) => node.clickable).map((node) => node.b), w, h);
  return { ...best, fits: best.matched >= Math.ceil(MIN_MATCH * value.fingerprint.length) };
}

/** Orientation in words for a size. */
const shape = (w: number, h: number) => (w > h ? 'landscape' : 'portrait');

/**
 * Where each recorded point lands on the screen as it is now – or why nothing may be touched. Checks, in order: size and
 * orientation, the app (and the lock), the fingerprint (one common offset, at most MAX_SHIFT), then each element a point
 * pressed: found again (same class, id and size near its place) and with the same label, else a refusal.
 */
export function planReplay(value: InputValue, now: ScreenNow): ReplayPlan {
  const { w, h } = value.screen;
  const device = value.surface === 'android' ? 'phone' : 'window';
  const wrong = wrongOnLock(value, value.surface, value.screen, value.strokes);
  if (wrong) return { ok: false, code: wrong.code, reason: wrong.reason[0].toUpperCase() + wrong.reason.slice(1) };
  if (Math.abs(now.w - w) > 2 || Math.abs(now.h - h) > 2 || (finite(value.screen.rotation) && finite(now.rotation) && value.screen.rotation !== now.rotation)) {
    const turned = shape(now.w, now.h) !== shape(w, h);
    return { ok: false, code: 'size', reason: `The ${device} is ${Math.round(now.w)}×${Math.round(now.h)} ${shape(now.w, now.h)} now; it was recorded at ${w}×${h} ${shape(w, h)}. ${turned ? (value.surface === 'android' ? 'Turn the phone back' : 'Bring the window back to its size') : (value.surface === 'android' ? 'The display size changed' : 'Resize the window to the recorded size')}, or ask the person to record it again.` };
  }
  if (value.surface === 'android') {
    if (value.locked && now.locked === false) return { ok: false, code: 'locked', reason: 'It was recorded on the lock screen, and the phone is unlocked now.' };
    if (!value.locked && now.locked === true) return { ok: false, code: 'locked', reason: 'The phone is locked, and this was recorded in an app.' };
  }
  if (now.app && now.app !== value.app) return { ok: false, code: 'app', reason: `Another app is in front (${now.app.slice(0, 80)}); it was recorded in ${value.app}. Bring up the screen the description names.` };
  const tooLong: ReplayPlan = { ok: false, code: 'long', reason: `Entering this recording would take longer than ${REPLAY_MAX_MS / 1000} s. Ask the person to record it again, a little quicker.` };
  const recordedBox = (host: number) => (value.elements[host] ? px(value.elements[host].b, w, h) : undefined);
  if (replayLength(replayTiming(value.strokes, recordedBox)) > REPLAY_MAX_MS) return tooLong;
  const tol = toleranceOf(w, h);
  const usedElements = new Set<number>();
  for (const stroke of value.strokes) {
    for (const point of stroke.p) if (point[3] >= 0) usedElements.add(point[3]);
    if (stroke.dots && Number.isInteger(stroke.host)) usedElements.add(stroke.host!);
  }
  const needsTree = value.fingerprint.length > 0 || usedElements.size > 0;
  if (needsTree && (!now.readable || now.nodes.length === 0)) {
    return { ok: false, code: 'unreadable', reason: `The ${device} gives no readable layout now (it did at record time), so I cannot check that the buttons are where they were.` };
  }
  let dx = 0, dy = 0;
  if (value.fingerprint.length) {
    const fit = layoutFit(value, now);
    if (!fit.fits) {
      return { ok: false, code: 'layout', reason: `The screen does not look like it did at record time (${fit.matched} of ${value.fingerprint.length} buttons are where they were, also allowing for a small shift). Bring up the screen the description names, then call again.` };
    }
    ({ dx, dy } = fit);
  }
  // Each pressed element found again: same class and id, the same size, near its recorded place plus the common offset.
  const mapped = new Map<number, Box>();
  for (const index of usedElements) {
    const element = value.elements[index];
    if (!element) continue;
    const rec = px(element.b, w, h);
    const candidates = now.nodes.filter((node) => (!element.cls || node.cls === element.cls) && (!element.id || node.id === element.id) && near(rec, node.b, dx, dy, tol));
    candidates.sort((a, b) => Math.hypot(a.b[0] - rec[0] - dx, a.b[1] - rec[1] - dy) - Math.hypot(b.b[0] - rec[0] - dx, b.b[1] - rec[1] - dy));
    const found = candidates[0];
    if (!found) return { ok: false, code: 'missing', reason: 'An element this recording pressed is not where it was (or is gone). This is not the recorded screen, or its layout changed.' };
    if (element.label !== undefined && labelKey(found.label) !== labelKey(element.label)) {
      return { ok: false, code: 'shuffled', reason: 'The buttons carry other labels than at record time – a keypad that shuffles its keys, or a different screen. The recording cannot be entered here.' };
    }
    mapped.set(index, found.b);
  }
  // Windows (review 06.12.2026): when no pressed element could be checked (a canvas, a browser page outside the tree), any
  // same-size window of the process would pass – so its title must be the recorded one.
  if (value.surface === 'windows' && value.title && mapped.size === 0 && labelKey(now.title) !== labelKey(value.title)) {
    return { ok: false, code: 'title', reason: 'The window\'s title is not the one at record time (another page or account?), and no pressed button could be checked in its layout. Bring up the recorded window, then call again.' };
  }
  let moved = dx !== 0 || dy !== 0;
  const differs = (a: Box, b: Box) => a[0] !== b[0] || a[1] !== b[1] || a[2] !== b[2] || a[3] !== b[3];
  // A lock pattern goes through the dot centres of the pattern view as it is now (input-pattern.ts), never a recorded trace.
  for (const stroke of value.strokes) {
    if (!stroke.dots) continue;
    const live = mapped.get(stroke.host ?? -1), rec = recordedBox(stroke.host ?? -1);
    if (!live || !rec) return { ok: false, code: 'missing', reason: 'The pattern view this recording drew on is not where it was (or is gone). This is not the recorded screen, or its layout changed.' };
    if (live.some((n, k) => Math.abs(n - rec[k]) > 1)) moved = true; // the stored box is rounded to shares: under a pixel is no move
  }
  const timing = replayTiming(value.strokes, (host) => mapped.get(host));
  if (replayLength(timing) > REPLAY_MAX_MS) return tooLong;
  const starts = replayStarts(timing);
  const strokes: PlannedStroke[] = value.strokes.map((stroke, i) => ({
    t: starts[i], d: timing[i].d,
    points: stroke.dots ? dotCentres({ dots: stroke.dots, ...(stroke.grid ? { grid: stroke.grid } : {}) }, mapped.get(stroke.host!)!) : stroke.p.map(([nx, ny, , e]) => {
      const x = nx * w, y = ny * h;
      const element = e >= 0 ? value.elements[e] : undefined;
      const target = e >= 0 ? mapped.get(e) : undefined;
      if (!element || !target) return { x: x + dx, y: y + dy };
      const rec = px(element.b, w, h);
      if (differs(target, rec)) moved = true;
      const sx = (target[2] - target[0]) / (rec[2] - rec[0]), sy = (target[3] - target[1]) / (rec[3] - rec[1]);
      return { x: target[0] + (x - rec[0]) * sx, y: target[1] + (y - rec[1]) * sy };
    }),
  }));
  for (const stroke of strokes) {
    for (const point of stroke.points) {
      if (!(point.x >= 0 && point.y >= 0 && point.x < w && point.y < h)) return { ok: false, code: 'outside', reason: 'After the layout shift a point would leave the screen. This is not the recorded layout.' };
      point.x = Math.round(point.x);
      point.y = Math.round(point.y);
    }
  }
  return { ok: true, strokes, moved, layoutChecked: needsTree, labelsChecked: labelsReadable(value) };
}

/** After one replay: did the screen change the way it did at record time? 'changed' when the app, the lock or the layout is another.
 *  A lock-screen recording only when the phone is seen unlocked (PR 894 review 2, F1): a lockout countdown is no unlock. */
export function judgeAfter(value: InputValue, before: ScreenNow, after: ScreenNow): 'changed' | 'same' {
  if (value.surface === 'android' && value.locked) return after.locked === false ? 'changed' : 'same';
  if ((after.app ?? '') !== (before.app ?? '') || Boolean(after.locked) !== Boolean(before.locked)) return 'changed';
  if (Math.abs(after.w - before.w) > 2 || Math.abs(after.h - before.h) > 2) return 'changed';
  if (!after.readable) return before.readable ? 'changed' : 'same';
  if (value.fingerprint.length) return layoutFit(value, after).fits ? 'same' : 'changed';
  const signature = (screen: ScreenNow) => screen.nodes.filter((node) => node.clickable).map((node) => node.b.map(Math.round).join(',')).sort().join(';');
  return signature(after) === signature(before) ? 'same' : 'changed';
}

// ---------------------------------------------------------------- what agents read

/** The layout in words: how many clickable areas, where, and a grid when most share one size. No labels, no counts of touches. */
export function layoutWords(value: Pick<InputValue, 'fingerprint'>): string {
  const boxes = value.fingerprint;
  if (!boxes.length) return 'The layout was not readable at record time, so a replay checks only the app and the screen size.';
  const pct = (n: number) => Math.round(n * 100);
  const left = Math.min(...boxes.map((b) => b[0])), right = Math.max(...boxes.map((b) => b[2]));
  const top = Math.min(...boxes.map((b) => b[1])), bottom = Math.max(...boxes.map((b) => b[3]));
  const sizeKey = (b: Box) => `${Math.round((b[2] - b[0]) * 50)}x${Math.round((b[3] - b[1]) * 50)}`;
  const bySize = new Map<string, Box[]>();
  for (const b of boxes) bySize.set(sizeKey(b), [...(bySize.get(sizeKey(b)) ?? []), b]);
  const common = [...bySize.values()].sort((a, b) => b.length - a.length)[0];
  let grid = '';
  if (common.length >= 4) {
    const distinct = (values: number[]) => values.sort((a, b) => a - b).filter((v, i, all) => i === 0 || v - all[i - 1] > 0.02).length;
    const cols = distinct(common.map((b) => (b[0] + b[2]) / 2)), rows = distinct(common.map((b) => (b[1] + b[3]) / 2));
    if (cols * rows >= common.length && cols > 1 && rows > 1) grid = `; ${common.length} of them the same size, in ${cols} columns × ${rows} rows`;
  }
  return `${boxes.length} clickable area${boxes.length === 1 ? '' : 's'} at record time, within ${pct(left)}–${pct(right)} % across and ${pct(top)}–${pct(bottom)} % down${grid}.`;
}

/** The secret's description: the agent's own words first, then Autark's facts about where and how it replays. */
export function describeInput(agentText: string, value: InputValue, deviceName: string): string {
  const where = value.surface === 'android'
    ? `phone.enter_input on ${deviceName}${value.model ? ` (${value.model})` : ''}, ${value.locked ? 'the lock screen' : `app ${value.app}`}, ${value.screen.w}×${value.screen.h} ${shape(value.screen.w, value.screen.h)}`
    : `computer.enter_input on ${deviceName}, a window of ${value.app}, ${value.screen.w}×${value.screen.h} window`;
  const after = value.changes ? 'At record time the screen changed afterwards (unlocked or moved on); a replay after which the same screen still shows counts as failed.' : 'At record time the screen stayed the same afterwards (a drawing or a step before a confirm button).';
  const labels = labelsReadable(value) ? '' : ` ${NO_LABELS} If this app shuffles its keys, do not replay it.`;
  const pattern = value.strokes.some((stroke) => stroke.dots)
    ? ' It holds a lock pattern, stored as its dots: a replay waits until the screen is still and draws through the dot centres of the pattern view as it is then.'
    : '';
  return [
    agentText.trim(),
    `Autark: an input recording for ${where}. ${layoutWords(value)} ${after}${pattern} Replay checks this layout first and touches nothing if it moved, a pressed element is gone, or the labels changed; one try per call.${labels}`,
  ].filter(Boolean).join('\n\n').slice(0, 4000);
}
