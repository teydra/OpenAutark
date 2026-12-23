// Where the touches of an input recording (input-sequence.ts) go on the screen as it is now (task 2.1.74, 22.12.2026: a
// recording is a secret made of coordinates; its handle goes where coordinates would go, on any screen, and Autark blocks
// nothing). Without a box of the agent they follow what they were made on: a pattern the pattern field that shows now, a
// tap the key it pressed – by its label, so a keypad that shuffles its keys still gets the right ones –, and what is not
// found goes to its recorded place, scaled to this screen. With a box (Area) the whole recording moves into it. What
// differs from record time comes back as short facts; the agent decides what they mean.
// Owns: the field a recording covers, the plan of a replay with its facts, what changed after it. Never: refuses, talks to
// a device, or names a point, a label, an order or a count – a fact is about the screen, the field is the whole keypad,
// pattern or drawing area, and a box over the edge is told from the box alone.

import { dotCentres, moves, oldTrace } from './input-pattern.ts';
import {
  labelKey, px, REPLAY_MAX_MS, replayLength, replayStarts, replayTiming,
  type Box, type InputElement, type InputValue, type PlannedStroke, type ScreenNow, type Surface,
} from './input-sequence.ts';

/** A place on the screen as an agent gives and reads it, in pixels. */
export interface Area { x: number; y: number; width: number; height: number }
export interface Placed {
  strokes: PlannedStroke[];
  /** Where the recorded field lies now, in pixels. */
  field: Box;
  /** What differs from record time, one sentence each. */
  facts: string[];
  /** The pattern field or the pressed keys were seen on this screen (false: the touches go to their recorded place). */
  found: boolean;
}

/** The most a layout may move as a whole and still count as the recorded one (share of width / height). */
const MAX_SHIFT = 0.15;
/** The share of recorded clickable boxes that must be found again (moved together by one offset). */
const MIN_MATCH = 0.8;
/** Shares of the screen: how far sizes of one keypad's keys may differ, and how large an area must be to be named as a drawing's field. */
const KEY_SIZE = 0.006, AREA_W = 0.4, AREA_H = 0.1;
const WHOLE: Box = [0, 0, 1, 1];

/** Pixels two boxes may differ by and still be "the same place": 1.5 % of the shorter side, at least 6. */
const toleranceOf = (w: number, h: number) => Math.max(6, Math.round(0.015 * Math.min(w, h)));
const sameSize = (a: Box, b: Box, tol: number) => Math.abs((a[2] - a[0]) - (b[2] - b[0])) <= tol && Math.abs((a[3] - a[1]) - (b[3] - b[1])) <= tol;
const near = (a: Box, b: Box, dx: number, dy: number, tol: number) => Math.abs(a[0] + dx - b[0]) <= tol && Math.abs(a[1] + dy - b[1]) <= tol && sameSize(a, b, tol);
const away = (a: Box, b: Box) => Math.hypot((a[0] + a[2] - b[0] - b[2]) / 2, (a[1] + a[3] - b[1] - b[3]) / 2);

/** The box around the largest group of at least four same-size boxes (a keypad), whichever of them were pressed. */
function keypadOf(boxes: readonly Box[]): Box | undefined {
  let best: Box[] = [];
  for (const one of boxes) {
    const group = boxes.filter((other) => sameSize(one, other, KEY_SIZE));
    if (group.length > best.length) best = group;
  }
  if (best.length < 4) return undefined;
  return [Math.min(...best.map((b) => b[0])), Math.min(...best.map((b) => b[1])), Math.max(...best.map((b) => b[2])), Math.max(...best.map((b) => b[3]))];
}

/**
 * The field a recording was made in, as shares of the screen – what an agent may know and move: the pattern's view, the
 * whole keypad, the area drawn on, else the whole screen. Never a box around the touches or a single pressed key: those
 * would give a short PIN or a corner pattern away.
 */
export function fieldOf(value: Pick<InputValue, 'strokes' | 'elements' | 'fingerprint' | 'screen'>): Box {
  const pattern = value.strokes.find((stroke) => stroke.dots);
  const host = pattern && value.elements[pattern.host ?? -1];
  if (host) return host.b;
  const points = value.strokes.flatMap((stroke) => stroke.p);
  const keypad = keypadOf(value.fingerprint);
  if (keypad && points.every(([x, y]) => x >= keypad[0] && x <= keypad[2] && y >= keypad[1] && y <= keypad[3])) return keypad;
  const on = points[0]?.[3] ?? -1;
  const area = value.elements[on]?.b;
  const drawn = value.strokes.some((stroke) => moves(stroke.p, value.screen.w, value.screen.h));
  return area && drawn && points.every((point) => point[3] === on) && area[2] - area[0] >= AREA_W && area[3] - area[1] >= AREA_H ? area : WHOLE;
}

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

const PATTERN_VIEW = /lock_?pattern|bouncer_pattern/i; // the second: Android 17's lock screen (emulator run 51051232522)
/** A node that calls itself a lock pattern field: the lock screen's, Android's prompt's, an app's. */
export const isPatternField = (node: { cls?: string; id?: string }): boolean => PATTERN_VIEW.test(node.id ?? '') || PATTERN_VIEW.test(node.cls ?? '');

/** The pattern field on the screen now: the recorded view where it was or elsewhere, else any view that calls itself a lock pattern. */
function patternNow(recorded: Box, element: InputElement, now: ScreenNow): Box | undefined {
  const same = now.nodes.filter((node) => (element.id || element.cls) && node.id === element.id && node.cls === element.cls);
  const named = now.nodes.filter(isPatternField);
  // A view without an id shares its class with others: only its own place counts then.
  const known = element.id ? same : same.filter((node) => near(recorded, node.b, 0, 0, toleranceOf(now.w, now.h)));
  return [known, named].map((list) => list.map((node) => node.b).sort((a, b) => away(a, recorded) - away(b, recorded))[0]).find(Boolean);
}

type Match = { b: Box; how: 'same' | 'followed' | 'relabelled' };
/** A pressed element on the screen now: at its place with its label, else the nearest one with that label, else what stands at its place, else the one of its id. */
function elementNow(recorded: Box, element: InputElement, now: ScreenNow, dx: number, dy: number): Match | undefined {
  const tol = toleranceOf(now.w, now.h), label = labelKey(element.label);
  const byPlace = (a: { b: Box }, b: { b: Box }) => away(a.b, recorded) - away(b.b, recorded);
  const here = now.nodes.filter((node) => (!element.cls || node.cls === element.cls) && (!element.id || node.id === element.id) && near(recorded, node.b, dx, dy, tol)).sort(byPlace);
  const kept = here.find((node) => !label || labelKey(node.label) === label);
  if (kept) return { b: kept.b, how: 'same' };
  const named = !label ? [] : now.nodes.filter((node) => node.clickable && labelKey(node.label) === label).sort(byPlace);
  // A digit is the same key on every keypad, whatever its app builds it from (the lock screen's, then a prompt's keyboard).
  const followed = named.find((node) => !element.cls || node.cls === element.cls) ?? (/^\d$/.test(label) ? named[0] : undefined);
  if (followed) return { b: followed.b, how: 'followed' };
  if (here[0]) return { b: here[0].b, how: 'relabelled' };
  // The Enter of another keypad is built from other classes and lies on another row (Android 17.0's prompt after its lock screen);
  // at its recorded place there is a digit. A digit's id says nothing where keys shuffle.
  const byId = !element.id || /^\d$/.test(label) ? [] : now.nodes.filter((node) => node.clickable && node.id === element.id);
  return byId.length === 1 ? { b: byId[0].b, how: 'followed' } : undefined;
}

const across = (n: number, from0: number, from1: number, to0: number, to1: number) => to0 + (n - from0) * ((to1 - to0) / Math.max(1e-6, from1 - from0));
/** The map that puts box `from` onto box `to`. */
const onto = (from: Box, to: Box) => (x: number, y: number): [number, number] => [across(x, from[0], from[2], to[0], to[2]), across(y, from[1], from[3], to[1], to[3])];

/** How the screen as a whole differs from the recorded one: lock, app, size. */
function screenFacts(value: InputValue, now: ScreenNow, surface: Surface): string[] {
  if (surface !== value.surface) return [`It was recorded on ${value.surface === 'android' ? 'a phone' : 'a PC'}; its field is stretched onto this ${surface === 'android' ? 'screen' : 'window'}.`];
  const facts: string[] = [];
  const phone = value.surface === 'android', w = Math.round(now.w), h = Math.round(now.h);
  if (phone && value.locked && now.locked === false) facts.push('It was recorded on the lock screen; this time the phone was already unlocked.');
  else if (phone && !value.locked && now.locked) facts.push(`This time the phone was locked; it was recorded in ${value.app}.`);
  else if (now.app && now.app !== value.app && !value.locked) facts.push(`Another app is in front (${now.app.slice(0, 80)}) than at record time (${value.app}).`);
  if (Math.abs(w - value.screen.w) > 2 || Math.abs(h - value.screen.h) > 2) facts.push(`The ${phone ? 'screen' : 'window'} is ${w}×${h} now and was ${value.screen.w}×${value.screen.h} at record time.`);
  if (oldTrace(value)) facts.push('It is a finger trace of an older Autark app, which may miss the pattern; a new recording draws it dot by dot.');
  return facts;
}

/** Where every touch goes on the screen as it is now, moved into `to` when the agent names a box. Always a plan, never a refusal. */
export function placeReplay(value: InputValue, now: ScreenNow, to?: Area, surface: Surface = value.surface): Placed {
  const { w, h } = now;
  const facts = screenFacts(value, now, surface);
  const field = px(fieldOf(value), w, h);
  const recorded = value.elements.map((element) => px(element.b, w, h));
  let point: (x: number, y: number, element: number) => [number, number];
  let host: (index: number) => Box;
  let placed: Box, found = true;
  if (to) {
    placed = [to.x, to.y, to.x + to.width, to.y + to.height];
    const move = onto(field, placed);
    point = (x, y) => move(x, y);
    host = (index) => { const [l, t, r, b] = recorded[index] ?? field; return [...move(l, t), ...move(r, b)]; };
    if (placed[0] < 0 || placed[1] < 0 || placed[2] > w || placed[3] > h) facts.push('The box reaches over the edge of the screen.');
  } else {
    const boxes = value.fingerprint.map((b) => px(b, w, h));
    const best = boxes.length ? bestOffset(boxes, now.nodes.filter((node) => node.clickable).map((node) => node.b), w, h) : undefined;
    const fits = !best || best.matched >= Math.ceil(MIN_MATCH * boxes.length);
    const dx = fits && best ? best.dx : 0, dy = fits && best ? best.dy : 0;
    const live = new Map<number, Match>();
    const pressed = new Set(value.strokes.flatMap((stroke) => stroke.p.map((p) => p[3]).filter((index) => index >= 0 && value.elements[index])));
    for (const index of pressed) { const match = elementNow(recorded[index], value.elements[index], now, dx, dy); if (match) live.set(index, match); }
    const hosts = new Set(value.strokes.flatMap((stroke) => (stroke.dots && value.elements[stroke.host ?? -1] ? [stroke.host!] : [])));
    for (const index of hosts) { const b = patternNow(recorded[index], value.elements[index], now); if (b) live.set(index, { b, how: 'same' }); else live.delete(index); }

    const hows = [...live.values()].map((match) => match.how);
    const seen = live.size === new Set([...pressed, ...hosts]).size;
    found = hosts.size ? [...hosts].every((index) => live.has(index)) : seen && fits;
    if (!now.readable && (boxes.length || recorded.length)) facts.push('The screen gives no readable layout, so the touches went to their recorded place.');
    else if (hosts.size && !found) facts.push('No pattern field could be read on the screen, so it went where the pattern was at record time.');
    else if (hows.includes('followed')) facts.push('The keys are not where they were at record time; the touches followed the labels.');
    else if (hows.includes('relabelled')) facts.push('The keys carry other labels than at record time.');
    else if (!found) facts.push('The screen does not look like it did at record time.');
    else if (dx || dy) facts.push('The layout had shifted a little; the touches moved with it.');

    const whole = field[0] <= 0 && field[1] <= 0 && field[2] >= w && field[3] >= h;
    const first = [...hosts][0];
    placed = first !== undefined ? live.get(first)?.b ?? field : whole ? field : [field[0] + dx, field[1] + dy, field[2] + dx, field[3] + dy];
    host = (index) => live.get(index)?.b ?? recorded[index] ?? field;
    point = (x, y, index) => { const match = live.get(index); return match ? onto(recorded[index], match.b)(x, y) : [x + dx, y + dy]; };
  }
  const timing = replayTiming(value.strokes, host);
  const starts = replayStarts(timing);
  const squeeze = Math.min(1, REPLAY_MAX_MS / Math.max(1, replayLength(timing)));
  const inside = (n: number, size: number) => Math.min(Math.max(0, Math.round(size) - 1), Math.max(0, Math.round(n)));
  const strokes = value.strokes.map((stroke, i) => ({
    t: Math.floor(starts[i] * squeeze), d: Math.max(1, Math.floor(timing[i].d * squeeze)),
    points: (stroke.dots
      ? dotCentres({ dots: stroke.dots, ...(stroke.grid ? { grid: stroke.grid } : {}) }, host(stroke.host ?? -1)).map((at): [number, number] => [at.x, at.y])
      : stroke.p.map(([x, y, , element]) => point(x * w, y * h, element))).map(([x, y]) => ({ x: inside(x, w), y: inside(y, h) })),
  }));
  return { strokes, field: placed, facts, found };
}

/** What the screen showed after the touches: whether its app, lock, size or clickable boxes are others than before them. */
export function changedAfter(before: ScreenNow, after: ScreenNow): boolean {
  if ((after.app ?? '') !== (before.app ?? '') || Boolean(after.locked) !== Boolean(before.locked) || Boolean(after.prompt) !== Boolean(before.prompt) || after.readable !== before.readable) return true;
  if (Math.abs(after.w - before.w) > 2 || Math.abs(after.h - before.h) > 2) return true;
  const layout = (screen: ScreenNow) => screen.nodes.filter((node) => node.clickable).map((node) => node.b.map(Math.round).join(',')).sort().join(';');
  return layout(after) !== layout(before);
}

/** A box as an agent reads it: "x 90, y 1100, 900×900". */
export const areaWords = (b: Box): string => `x ${Math.round(b[0])}, y ${Math.round(b[1])}, ${Math.round(b[2] - b[0])}×${Math.round(b[3] - b[1])}`;
