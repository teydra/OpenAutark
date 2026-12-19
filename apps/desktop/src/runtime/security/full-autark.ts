// Full Autark (owner 19.12.2026, #115 and #117): the third way a company runs on this PC, on top of Trust AI mode. Its
// managers do not stop between turns (agents/go-on.ts) and read their own text on how independently they work in place of
// the Trust AI one (resources/security/trust/general.full.md). The person switches it on with a drawn signature; that
// drawing, its date and the words signed stay in this PC's database (kv), which no sync carries.
// Who: an agent right under a person, and one with agents under it. The others, and every split part, stay with Trust AI.
// Owns: the stored state, who the mode is for, the check of a drawing. Never: starts a turn, or asks who calls
// (rpc/handlers/full-autark.ts: the person alone).

import type { RuntimeServices } from '../contracts.ts';
import { drawnEnough, FULL_AUTARK_WORDS, MAX_POINTS, MAX_STROKES, type FullAutarkState, type Stroke } from '../../shared/model/full-autark.ts';
import { isPersonId } from '../../shared/model/people.ts';
import { securityOf } from '../../shared/model/system.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { KvRepo } from '../store/kv.ts';

const NS = 'full_autark';
const KEY = 'signed';
/** The coalesce key of a manager's next turn (agents/go-on.ts). */
export const GO_ON_KEY = 'full-autark';

type Store = Pick<RuntimeServices, 'db' | 'settings'>;

/** What stands signed here; `on` only while the company also runs in Trust AI mode. */
export function fullAutark(s: Store): FullAutarkState {
  const stored = new KvRepo(s.db).get<FullAutarkState>(NS, KEY);
  if (!stored) return { on: false };
  return { ...stored, on: stored.on === true && securityOf(s.settings.get()).mode === 'trust' };
}

/** The person signed: the mode is on from the next turn on. */
export function signFullAutark(s: Store, signature: readonly Stroke[], at: number): FullAutarkState {
  if (securityOf(s.settings.get()).mode !== 'trust') throw new WorkforceError('conflict', 'Full Autark needs Trust AI mode.');
  if (!drawnEnough(signature)) throw new WorkforceError('bad_request', 'Draw your signature in the field.');
  const state: FullAutarkState = { on: true, signedAt: at, signature: [...signature], words: FULL_AUTARK_WORDS };
  new KvRepo(s.db).set(NS, KEY, state, at);
  return state;
}

/**
 * Off again, without a signature; the last one is kept as the record of what was signed. Next turns already sent are
 * withdrawn; a turn that runs ends as it is. Also when the security mode changes (rpc/handlers/system.ts): back in Trust
 * AI mode it takes a new signature.
 */
export function endFullAutark(s: Store & Pick<RuntimeServices, 'org' | 'wakes'>, at: number): FullAutarkState {
  const kv = new KvRepo(s.db);
  const stored = kv.get<FullAutarkState>(NS, KEY);
  if (stored) kv.set(NS, KEY, { ...stored, on: false }, at);
  for (const agent of s.org.list()) s.wakes.cancelKey?.(agent.id, GO_ON_KEY);
  return fullAutark(s);
}

/** Whether `agentId` leads: it reports to a person, or agents that still work here report to it. */
export function leads(s: Pick<RuntimeServices, 'org'>, agentId: string): boolean {
  const agent = s.org.get(agentId);
  if (!agent || agent.archivedAt) return false;
  return !agent.managerId || isPersonId(agent.managerId) || s.org.list().some((other) => other.managerId === agentId && !other.archivedAt);
}

/** Whether this agent works in Full Autark now (its own turns; a split part never does – the caller knows). */
export function inFullAutark(s: Store & Pick<RuntimeServices, 'org'>, agentId: string): boolean {
  return fullAutark(s).on && leads(s, agentId);
}

/** The drawing as the window sends it: up to MAX_STROKES lines of x, y numbers between 0 and 1. */
export function strokesOf(value: unknown): Stroke[] {
  const bad = () => new WorkforceError('bad_request', 'The signature could not be read.');
  if (!Array.isArray(value) || value.length > MAX_STROKES) throw bad();
  let points = 0;
  return value.map((line: unknown) => {
    if (!Array.isArray(line) || line.length % 2 !== 0) throw bad();
    points += line.length / 2;
    if (points > MAX_POINTS) throw bad();
    return line.map((n: unknown) => {
      if (typeof n !== 'number' || !(n >= 0 && n <= 1)) throw bad();
      return Math.round(n * 1000) / 1000;
    });
  });
}
