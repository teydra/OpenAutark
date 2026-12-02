// What an agent's homes keep the same beside its record (Umzug 21.11.2026, part 2: "so halten die sich gegenseitig
// synchron … Browser und Dateien") – the door of the two kinds home.ts (its home project) and browser.ts (its sign-ins):
// their pieces on 'sync.file' (ops 'home' and 'browser', kinds/files.ts servePiece) and the leave – homesNow: the open
// browser's state and the project changes the watch still holds go now, before the agent starts on another home
// (agents/move.ts, after its record). Both kinds put their part here when they are made.
// Owns: that door. Never: what a part does (its kind), or logs what travels.

import type { RuntimeServices } from '../../../contracts.ts';
import { WorkforceError } from '../../../../shared/errors.ts';
import { flushers } from '../ledger.ts';

/** One kind's part: a piece for another home, and what goes at a leave. */
export interface HomePart {
  piece(params: Record<string, unknown>, from: string): Promise<unknown>;
  now(agentId: string): Promise<void>;
}

/** The longest a leave waits for homesNow. */
const NOW_MS = 10_000;

const parts = new WeakMap<object, Map<string, HomePart>>();

/** `kind`'s part on this runtime (the last one made counts: a restarted sync). */
export function registerHome(s: object, kind: 'home' | 'browser', part: HomePart): void {
  let mine = parts.get(s);
  if (!mine) parts.set(s, (mine = new Map()));
  mine.set(kind, part);
}

/** 'sync.file' op 'home' or 'browser': one piece for another home of the agent (each part checks who asks). */
export function homePiece(s: object, op: string, params: Record<string, unknown>, from: string): Promise<unknown> {
  const part = parts.get(s)?.get(op);
  if (!part) return Promise.reject(new WorkforceError('not_found', 'That file is not here.'));
  return part.piece(params, from);
}

/**
 * The leave or hand-over moment: `agentId`'s open browser state and the home-project changes still waiting here go to its
 * other homes now – recorded, and the gathered units pushed. Resolves when they are on their way (bounded); never throws.
 */
export async function homesNow(s: RuntimeServices, agentId: string): Promise<void> {
  const mine = parts.get(s);
  if (!mine) return;
  const done = Promise.all([...mine.values()].map((part) => part.now(agentId).catch(() => undefined))).then(() => flushers.get(s.db)?.()).catch(() => undefined);
  await Promise.race([done, new Promise<void>((resolve) => { (setTimeout(resolve, NOW_MS) as { unref?: () => void }).unref?.(); })]);
}
