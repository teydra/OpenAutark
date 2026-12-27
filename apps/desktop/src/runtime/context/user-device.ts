// "1.6" = user 1 on device 6: a person and the device they wrote or read on, as the prompt's legend numbers them
// (context/environment.ts numbersLine, numbers/types.ts) – one form for a chat line's label (render.ts lineLabel, from
// meta.device) and the read receipts (read-receipts.ts). Looked up when it is read, never stored: numbers can move.
// Owns: that form and its lookups, each made once per `Numbered`. Never: a guess – an unknown device leaves the user alone.

import { HUMAN_ID } from '../../shared/ids.ts';
import type { Message } from '../../shared/model/chat.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { DeviceEntry } from '../numbers/types.ts';
import { memberHere } from '../numbers/entries.ts';

type Services = Pick<RuntimeServices, 'db'> & Partial<Pick<RuntimeServices, 'numbers'>>;

/** The numbers looked up so far (the lists are rebuilt on each lookup): one per prompt, receipt or line read. */
export type Numbered = Map<string, number | undefined>;

function once(seen: Numbered, key: string, find: () => number | undefined): number | undefined {
  if (!seen.has(key)) { let n: number | undefined; try { n = find(); } catch { n = undefined; } seen.set(key, n); }
  return seen.get(key);
}

/** The user number of a person as rows here name them: on a member's PC `human` is that member, though the list's is the CEO. */
function userNumber(services: Services, person: string, seen: Numbered): number | undefined {
  return once(seen, `user ${person}`, () => (person === HUMAN_ID && memberHere(services.db) ? services.numbers?.self()?.user : services.numbers?.userOf(person)?.n));
}

/**
 * "1.6" (user 1 on device 6), "1" when the device is not known here, undefined for a person without a user number.
 * `device`: by its public key (as a message holds it) or its devices row id (as a read cursor does); a removed one keeps its number.
 */
export function userDevice(services: Services, person: string, device: { key: string } | { ref: string } | undefined, seen: Numbered, knownUser?: number): string | undefined {
  const user = knownUser ?? userNumber(services, person, seen);
  if (user === undefined || !device) return user === undefined ? undefined : String(user);
  const find = (): DeviceEntry | undefined => ('key' in device ? services.numbers?.deviceByKey(device.key) : services.numbers?.deviceByRef(device.ref));
  const n = once(seen, 'key' in device ? `key ${device.key}` : `ref ${device.ref}`, () => find()?.n);
  return n === undefined ? String(user) : `${user}.${n}`;
}

/**
 * What stands behind a person's name in a line's label: " 1.6" for a line whose device is stored (meta.device), '' for every
 * other one, as before 2.1.173. `ctx`: the render context of one prompt or tool answer – its numbers are looked up once.
 */
export function sentOn(ctx: { services: Services }, message: Pick<Message, 'authorId' | 'authorKind'> & { meta?: Message['meta'] }, knownUser?: number): string {
  const key = message.meta?.device;
  if (message.authorKind !== 'human' || typeof key !== 'string' || !key) return '';
  const on = userDevice(ctx.services, message.authorId, { key }, seenFor(ctx), knownUser);
  return on ? ` ${on}` : '';
}

const BY_CONTEXT = new WeakMap<object, Numbered>();
function seenFor(ctx: object): Numbered {
  let seen = BY_CONTEXT.get(ctx);
  if (!seen) BY_CONTEXT.set(ctx, seen = new Map());
  return seen;
}

/** The same device number as in sentOn, when it also tells which CEO wrote in a group. */
export function writingDevice(ctx: { services: Services }, key: string): number | undefined {
  return once(seenFor(ctx), `key ${key}`, () => ctx.services.numbers?.deviceByKey(key)?.n);
}
