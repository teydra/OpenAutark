// One call of a Moonwalk job (shared/model/moon-call.ts) checked field by field before it reaches a tab, like every other call
// of the side browser (validate.ts).
// Owns: what each call and each step may hold, and the limits. Never: talks to a page (pure).

import { MOON_OPS, MOON_STEPS, type MoonCall, type MoonStep } from '../../shared/model/moon-call.ts';
import type { MoonPermit } from '../../shared/model/moon-permit.ts';
import { bool, expected, fail, given, isObject, num, text, type Fields } from './check-fields.ts';

const NUMBER_MAX = 1_000_000_000;
const TEXT_MAX = 100_000;
const POINTS_MAX = 500;

const whole = (value: unknown, name: string): number | undefined => num(value, name, 0, NUMBER_MAX, true);

function points(value: unknown): [number, number][] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > POINTS_MAX) return fail(`moon step points must be a list of up to ${POINTS_MAX} places.`);
  return value.map((point: unknown, i): [number, number] => {
    const at = `moon step points[${i}]`;
    if (!Array.isArray(point) || point.length !== 2) return fail(`${at} must be [x, y].`);
    return [num(point[0], at, 0, 100) ?? fail(`${at} must be [x, y].`), num(point[1], at, 0, 100) ?? fail(`${at} must be [x, y].`)];
  });
}

function permitOf(value: unknown): MoonPermit | undefined {
  if (value === undefined) return undefined;
  if (!isObject(value) || !Array.isArray(value.fields) || value.fields.length > 100) return fail('moon step permit must be an object with button, to and fields.');
  const { also } = value;
  if (also !== undefined && (!Array.isArray(also) || also.length > 100)) return fail('moon step permit also must be a list of texts.');
  const need = (it: unknown, name: string): string => text(it, `moon step permit ${name}`, TEXT_MAX, { min: 1 }) ?? fail(`moon step permit ${name} is missing.`);
  return given({
    button: need(value.button, 'button'),
    to: need(value.to, 'to'),
    toField: text(value.toField, 'moon step permit toField', TEXT_MAX, { min: 1 }),
    fields: value.fields.map((field: unknown) => (isObject(field) ? given({ name: text(field.name, 'moon step permit name', TEXT_MAX), text: need(field.text, 'text') }) : fail('moon step permit fields must be objects.'))),
    also: also?.map((it: unknown) => need(it, 'also')),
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
    points: points(value.points),
    host: text(value.host, 'moon step host', 253),
    open: bool(value.open, 'moon step open'),
    whole: text(value.whole, 'moon step whole', 8192),
    file: text(value.file, 'moon step file', 4096, { min: 1 }),
    permit: does === 'press' ? permitOf(value.permit) : undefined,
    within: does === 'press' ? num(value.within, 'moon step within', 0, 86_400_000) : undefined,
  });
}

function callOf(value: Fields): MoonCall {
  const op = value.op as MoonCall['op'];
  const seen = (): number => whole(value.seen, 'moon call seen') ?? fail('A Moonwalk step names the look its numbers come from (seen).');
  switch (op) {
    case 'begin': return { op, human: bool(value.human, 'moon call human') ?? false };
    case 'do': return given({ op, step: stepOf(value.step), seen: seen(), expect: expected(value.expect, 'moon call') });
    case 'aim': return given({ op, n: whole(value.n, 'moon call n'), seen: seen() });
    case 'go': return given({ op, url: text(value.url, 'moon call url', 8192, { min: 1 }) ?? fail('go needs a url.'), passed: bool(value.passed, 'moon call passed') });
    case 'find': return { op, text: text(value.text, 'moon call text', 500, { min: 1 }) ?? fail('find needs a text.') };
    case 'size': return { op, n: whole(value.n, 'moon call n') ?? fail('size needs the number of a thing.') };
    case 'look': case 'settle': case 'end': return { op };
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
