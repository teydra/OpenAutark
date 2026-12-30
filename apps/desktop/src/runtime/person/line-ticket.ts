// The lines to the person's own devices, for the companies of this PC that do not hold them (My ID, 25.12.2026). Every open company
// is a process of its own and one of them speaks (service.ts). Another one keeps its wish here under a ticket and calls the one that
// speaks with the ticket alone; that one comes back with it for the wish. So a call into a company is no wish by itself, whoever
// makes it (the way of remote/profile-pc.ts).
// Owns: these tickets, the two calls and the shape of what they carry. Never: which company speaks, and what is done with a wish
// (own-devices.ts).

import { randomBytes } from 'node:crypto';
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { FRIEND_CALLS, type FriendCallName } from '../../shared/model/friends.ts';
import type { LineGiven, LineWish } from '../../shared/model/my-id.ts';
import { isJoin, isKey as isPersonKey, isSig } from '../../shared/person/index.ts';
import { dirOf, siblings } from '../remote/profile-pc.ts';
import { callCompany } from '../root/companies.ts';
import type { LetIn } from './joining.ts';
import { cardOf } from './notes.ts';

export type LineApp = Pick<AppInfo, 'dataDir' | 'companies'>;
/** The longest an ask may wait for its answer. */
export const MAX_ASK_MS = 3_600_000;
const TAKE_MS = 15_000;
/** For the calls themselves, beside what the wish takes. */
const CALL_MS = 10_000;

const wishes = new Map<string, { wish: LineWish; folder: string; wanted(): boolean }>();
const deny = (): never => { throw new WorkforceError('forbidden', 'This company cannot use the line to the person’s devices.'); };

/**
 * Has `company` (its id, null: the first one) do `wish`. `not`: it was not reached or does not speak, and did nothing. Throws when
 * it is not known what it did. `wanted` is asked once more when it comes for the wish; `ms`: how long the wish itself may take.
 */
export async function wishAt(app: LineApp, company: string | null | undefined, wish: LineWish, wanted: () => boolean, ms: number, call = callCompany): Promise<LineGiven> {
  const here = siblings(app);
  const there = here?.others.find(({ id }) => id === company);
  if (!here || !there) return { not: true };
  const ticket = randomBytes(32).toString('hex');
  wishes.set(ticket, { wish, folder: there.folder, wanted });
  try {
    const given = readGiven(await call(dirOf(app, there), 'profiles.useLine', { ticket, folder: here.own.folder }, { timeoutMs: ms + CALL_MS }), wish.what);
    if (!given) throw new WorkforceError('unavailable', 'That company sent no readable answer.');
    return given;
  } catch (error) {
    if (error instanceof WorkforceError && error.details?.reachable === false) return { not: true };
    throw error;
  } finally { wishes.delete(ticket); }
}

/** profiles.takeLine: the wish behind a ticket of this company, once and for that company only. */
export function takeWish(ticket: string, folder: string): LineWish {
  const kept = wishes.get(ticket);
  if (!kept || kept.folder !== folder) return deny();
  wishes.delete(ticket);
  return kept.wanted() ? kept.wish : deny();
}

/** The wish behind `ticket`, fetched from the company here that made it (`issuer`, its folder). */
export async function wishOf(app: LineApp, ticket: string, issuer: string, call = callCompany): Promise<LineWish> {
  const here = siblings(app);
  const from = here?.others.find(({ folder }) => folder === issuer);
  if (!here || !from) return deny();
  return readWish(await call(dirOf(app, from), 'profiles.takeLine', { ticket, folder: here.own.folder }, { timeoutMs: TAKE_MS })) ?? deny();
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isKey = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 100;
const isKeys = (value: unknown): value is string[] => Array.isArray(value) && value.every(isKey);

/** What a linked device says to come in, from another process or over a company line (linked.ts). */
export function readLetIn(value: unknown): LetIn | undefined {
  if (!isObject(value)) return undefined;
  const { root, key, join, sig } = value;
  if (!isPersonKey(root) || !isPersonKey(key) || !isJoin(join) || !isSig(sig)) return undefined;
  const card = cardOf(value.card);
  return { root, key, join, sig, ...(card ? { card } : {}) };
}

function readWish(value: unknown): LineWish | undefined {
  if (!isObject(value)) return undefined;
  const { what, key, kind, body, ms, but } = value;
  if (what === 'fresh') return but === undefined ? { what } : isKey(but) ? { what, but } : undefined;
  if (what === 'letIn') { const word = readLetIn(value); return word && { what, ...word }; }
  if (what === 'friend') return FRIEND_CALLS.includes(value.call as FriendCallName) ? { what, call: value.call as FriendCallName, input: value.input } : undefined;
  if (!isKey(key) || typeof kind !== 'string') return undefined;
  if (what === 'send') return { what, key, kind, body };
  return what === 'ask' && typeof ms === 'number' && ms >= 0 && ms <= MAX_ASK_MS ? { what, key, kind, body, ms } : undefined;
}

function readGiven(value: unknown, what: LineWish['what']): LineGiven | undefined {
  if (!isObject(value)) return undefined;
  const { not, sent, answer, news } = value;
  if (not === true) return { not };
  if (what === 'letIn') {
    const { letIn } = value;
    if (letIn === null) return { letIn };
    if (!isObject(letIn) || !Array.isArray(letIn.list)) return undefined;
    const card = cardOf(letIn.card);
    return { letIn: { list: letIn.list, ...(card ? { card } : {}) } };
  }
  if (what === 'friend') {
    const { friend, friendNo } = value;
    if (isObject(friendNo) && typeof friendNo.code === 'string' && typeof friendNo.message === 'string') return { friendNo: { code: friendNo.code, message: friendNo.message } };
    return isObject(friend) ? { friend } : undefined;
  }
  if (what === 'send') return typeof sent === 'boolean' ? { sent } : undefined;
  if (what === 'ask') return !isObject(answer) ? undefined : { answer: typeof answer.no === 'string' ? { no: answer.no } : { body: answer.body } };
  return isObject(news) && isKeys(news.heard) && isKeys(news.silent) ? { news: { heard: news.heard, silent: news.silent } } : undefined;
}
