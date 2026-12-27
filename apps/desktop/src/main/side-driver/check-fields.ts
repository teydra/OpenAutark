// The small checks every field of a side-browser call goes through (validate.ts, moon-check.ts): a type, a length or a range,
// with one sentence for the agent when it is wrong.
// Owns: these helpers and the error they throw. Never: knows what a call means.

export type Fields = Record<string, unknown>;

/** A field that is wrong; its message is the sentence for the agent. */
export class Invalid extends Error {}
export const fail = (message: string): never => { throw new Invalid(message); };

export const isObject = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);

export function text(value: unknown, name: string, max: number, options: { min?: number } = {}): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') fail(`${name} must be text.`);
  const str = value as string;
  if (str.length < (options.min ?? 0)) fail(`${name} is empty.`);
  if (str.length > max) fail(`${name} is longer than ${max} characters.`);
  return str;
}

export function num(value: unknown, name: string, min: number, max: number, int = false): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || (int && !Number.isInteger(value))) fail(`${name} must be ${int ? 'a whole number' : 'a number'}.`);
  const n = value as number;
  if (n < min || n > max) fail(`${name} must be between ${min} and ${max}.`);
  return n;
}

export function bool(value: unknown, name: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') fail(`${name} must be true or false.`);
  return value as boolean;
}

/** What a person agreed to press: { role, name }. */
export function expected(value: unknown, at: string): { role: string; name: string } | undefined {
  if (value === undefined) return undefined;
  if (!isObject(value)) return fail(`${at} expect must be { role, name }.`);
  return { role: text(value.role, `${at} expect.role`, 40) ?? '', name: text(value.name, `${at} expect.name`, 300) ?? '' };
}

/** `fields` without the ones the call does not name. */
export const given = <T extends object>(fields: T): T => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as T;
