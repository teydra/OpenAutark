// One call of a Moonwalk job (shared/model/moon-call.ts) checked field by field before it reaches a tab, like every other call
// of the side browser (validate.ts).
// Owns: what each call and each step may hold, and the limits. Never: talks to a page (pure).

import { MOON_OPS, MOON_STEPS, type MoonCall, type MoonStep, type MoonStroke } from '../../shared/model/moon-call.ts';
import { bool, expected, fail, given, isObject, num, text, type Fields } from './check-fields.ts';

const NUMBER_MAX = 1_000_000_000;
const TEXT_MAX = 100_000;
const STROKES_MAX = 64;
const POINTS_MAX = 500;
const STROKE_MS = 15_000;

const whole = (value: unknown, name: string): number | undefined => num(value, name, 0, NUMBER_MAX, true);

function place(value: unknown, name: string): { x: number; y: number } | undefined {
  if (value === undefined) return undefined;
  const at = (given: unknown): number => num(given, name, -NUMBER_MAX, NUMBER_MAX) ?? fail(`${name} must be {x, y}.`);
  return isObject(value) ? { x: at(value.x), y: at(value.y) } : fail(`${name} must be {x, y}.`);
}

function strokes(value: unknown): MoonStroke[] | undefined {
  if (value === undefined) return undefined;
  const wrong = (): never => fail(`moon step strokes must be up to ${STROKES_MAX} of {t, d, points: {x, y}[]} with at most ${POINTS_MAX} points.`);
  if (!Array.isArray(value) || value.length > STROKES_MAX) return wrong();
  const at = (given: unknown, least: number, most: number): number => num(given, 'moon step strokes', least, most) ?? wrong();
  return value.map((stroke: unknown): MoonStroke => {
    if (!isObject(stroke) || !Array.isArray(stroke.points) || stroke.points.length > POINTS_MAX) return wrong();
    return given({
      t: at(stroke.t, 0, STROKE_MS), d: at(stroke.d, 0, STROKE_MS),
      points: stroke.points.map((point: unknown) => (isObject(point) ? { x: at(point.x, -NUMBER_MAX, NUMBER_MAX), y: at(point.y, -NUMBER_MAX, NUMBER_MAX) } : wrong())),
      expect: expected(stroke.expect, 'moon step strokes'),
    });
  });
}

function stepOf(value: unknown): MoonStep {
  if (!isObject(value)) return fail('moon step must be an object.');
  const does = value.do as MoonStep['do'];
  if (!MOON_STEPS.includes(does)) fail(`Unknown Moonwalk step (use ${MOON_STEPS.join(', ')}).`);
  const side = value.side;
  if (side !== undefined && side !== 'before' && side !== 'after') return fail('moon step side must be before or after.');
  return given({
    do: does,
    n: whole(value.n, 'moon step n'),
    text: text(value.text, 'moon step text', TEXT_MAX),
    old: text(value.old, 'moon step old', TEXT_MAX),
    enter: bool(value.enter, 'moon step enter'),
    keys: text(value.keys, 'moon step keys', 60),
    to: whole(value.to, 'moon step to'),
    side,
    up: bool(value.up, 'moon step up'),
    strokes: strokes(value.strokes),
    host: text(value.host, 'moon step host', 253),
    open: bool(value.open, 'moon step open'),
    whole: text(value.whole, 'moon step whole', 8192),
    file: text(value.file, 'moon step file', 4096, { min: 1 }),
  });
}

function callOf(value: Fields): MoonCall {
  const op = value.op as MoonCall['op'];
  const seen = (): number => whole(value.seen, 'moon call seen') ?? fail('A Moonwalk step names the look its numbers come from (seen).');
  switch (op) {
    case 'begin': return { op, human: bool(value.human, 'moon call human') ?? false };
    case 'do': return given({ op, step: stepOf(value.step), seen: seen(), expect: expected(value.expect, 'moon call') });
    case 'aim': return given({ op, n: whole(value.n, 'moon call n'), at: place(value.at, 'moon call at'), seen: seen() });
    case 'go': return given({ op, url: text(value.url, 'moon call url', 8192, { min: 1 }) ?? fail('go needs a url.'), passed: bool(value.passed, 'moon call passed') });
    case 'find': return { op, text: text(value.text, 'moon call text', 500, { min: 1 }) ?? fail('find needs a text.') };
    case 'place': return { op, n: whole(value.n, 'moon call n') ?? fail('place needs the number of a thing.') };
    case 'look': case 'settle': case 'end': case 'picture': case 'full': return { op };
    default: return fail(`Unknown Moonwalk call (use ${MOON_OPS.join(', ')}).`);
  }
}

/** The job's name and its call, or Invalid with the sentence why not. */
export function checkMoon(value: unknown): { job: string; call: MoonCall } {
  if (!isObject(value) || !isObject(value.call)) return fail('moon must be an object with job and call.');
  const job = text(value.job, 'moon.job', 80, { min: 1 }) ?? fail('moon.job is missing.');
  if (!/^[\w.:-]+$/.test(job)) fail('moon.job has characters a job name never has.');
  return { job, call: callOf(value.call) };
}
