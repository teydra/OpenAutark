// The one shape of `waitFor`: its argument schema (one constant, added to every tool that declares `waitsOn`), what a
// condition means on which surface, and what it needs from the security gate beyond the step itself.
// Owns: these rules and their texts. Never: waits or reads anything.

import type { JsonSchema } from '../tools/types.ts';
import type { Need } from '../security/needs.ts';
import type { SecuritySwitch } from '../../shared/model/security-settings.ts';
import { WorkforceError } from '../../shared/errors.ts';
import path from 'node:path';

export const WAIT_ARG = 'waitFor';
export const WAIT_DEFAULT_MS = 15_000;
export const WAIT_MAX_MS = 120_000;
export const WAIT_KINDS = ['text', 'gone', 'window', 'url', 'file', 'process', 'reply', 'changed'] as const;

/** Where a tool's step shows: text and gone are looked for there ('none': it has no screen). */
export type WaitSurface = 'phone' | 'screen' | 'page';
export type WaitsOn = WaitSurface | 'none';
export type WaitKind = typeof WAIT_KINDS[number];
export interface Condition { kind?: WaitKind; value: string; timeoutMs: number }

const STRING = { type: 'string' };

/** The argument as every agent reads it – short, because it stands on every acting tool. */
export const WAIT_FOR_PROPERTY: JsonSchema = Object.freeze({
  type: 'object',
  description: 'After the step, waits in this same call for one thing: {text} or {gone} (it shows on, or leaves, the screen or page), {window} (words of a title), {url}, {file} (it appears or changes), {process} (it ends), {reply: true} (an answer in the chat I wrote to) or {changed: true} (the screen or page differs from before). timeoutMs up to 120000, default 15000; alone it only pauses. The answer says whether it came and after how long.',
  properties: {
    text: STRING, gone: STRING, window: STRING, url: STRING, file: STRING, process: STRING,
    reply: { anyOf: [{ type: 'boolean' }, STRING] },
    changed: { type: 'boolean' },
    timeoutMs: { type: 'integer', minimum: 100, maximum: WAIT_MAX_MS },
  },
  additionalProperties: false,
});

/** The one condition a `waitFor` names (reply: true → value ''), or why it cannot be waited for on this surface. */
export function conditionOf(wanted: Record<string, unknown>, on: WaitsOn, tool: string): Condition {
  const bad = (message: string) => new WorkforceError('bad_request', message);
  const named = WAIT_KINDS.filter((kind) => wanted[kind] !== undefined && wanted[kind] !== false);
  if (named.length > 1) throw bad(`${WAIT_ARG} takes one condition, not ${named.join(' and ')}.`);
  const timeoutMs = typeof wanted.timeoutMs === 'number' ? wanted.timeoutMs : WAIT_DEFAULT_MS;
  const kind = named[0];
  if (!kind) return { value: '', timeoutMs };
  const raw = wanted[kind];
  const value = kind === 'changed' || (kind === 'reply' && (raw === true || raw === 'true')) ? '' : String(raw).trim();
  if (!value && kind !== 'changed' && !(kind === 'reply' && raw !== '')) throw bad(`${WAIT_ARG}.${kind} is empty.`);
  if (kind === 'file' && !path.isAbsolute(value)) throw bad(`${WAIT_ARG}.file needs a full path.`);
  if ((kind === 'text' || kind === 'gone' || kind === 'changed') && on === 'none') throw bad(`${tool} has no screen, so ${WAIT_ARG}.${kind} has nothing to look at. window, file, process, reply or timeoutMs work here.`);
  if (kind === 'url' && on !== 'page') throw bad(`${WAIT_ARG}.url reads a browser page's address: it works on browser.* steps.`);
  return { kind, value, timeoutMs };
}

/** The gate's need for reading the file a `waitFor.file` names – the one place it is made (the call's gate and the probe's looks). */
export const fileNeed = (file: string): Need => ({ capability: 'read', path: file.trim() });

/** What waiting reads beyond the step: a file it names, and the PC's screen unless the step is a computer step itself. */
export function waitNeeds(args: Record<string, unknown>, gate: SecuritySwitch | undefined, on: WaitsOn): Need[] {
  const wanted = args[WAIT_ARG] as Record<string, unknown> | undefined;
  if (!wanted || typeof wanted !== 'object') return [];
  const needs: Need[] = [];
  if (typeof wanted.file === 'string') needs.push(fileNeed(wanted.file));
  const screen = (wanted.window !== undefined && on !== 'phone') || (on === 'screen' && (wanted.text !== undefined || wanted.gone !== undefined || wanted.changed === true));
  if (screen && gate !== 'computer') needs.push({ capability: 'computer' });
  return needs;
}
