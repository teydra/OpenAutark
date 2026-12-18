// The native turn of each run on a session (B-049 F7): Codex names every turn (turn/start's id), so a split can fork its
// parent's thread at a known turn (splits/fork.ts).
// Owns: kv 'native-turns' – per (agent, chat, engine) the bound ref and its runs' turn ids in order, at most
// MAX_TURNS (the oldest go first); another ref starts the list anew.
// Never: decides a fork, talks to an engine, or keeps anything but ids.

import type { Db } from '../db/database.ts';
import type { EngineId } from '../../shared/model/providers.ts';
import { KvRepo } from '../store/kv.ts';

const NATIVE_TURNS_NS = 'native-turns';
const MAX_TURNS = 300;

interface NativeTurn { runId: string; turn: string }
interface Stored { ref: string; turns: NativeTurn[] }
interface TurnKey { agentId: string; conversationId: string; engine: EngineId }

const keyOf = (key: TurnKey) => `${key.agentId}|${key.conversationId}|${key.engine}`;

function read(db: Db, key: TurnKey): Stored | undefined {
  const stored = new KvRepo(db).get<Stored>(NATIVE_TURNS_NS, keyOf(key));
  return stored && typeof stored.ref === 'string' && Array.isArray(stored.turns) ? stored : undefined;
}

/** Records `turn` as `runId`'s turn on `ref` (once per run and turn; a new ref starts the list anew). Never throws. */
export function recordTurn(db: Db, key: TurnKey, ref: string, runId: string, turn: string, at: number): void {
  try {
    const stored = read(db, key);
    const turns = stored?.ref === ref ? stored.turns : [];
    if (turns.some((entry) => entry.turn === turn)) return;
    new KvRepo(db).set(NATIVE_TURNS_NS, keyOf(key), { ref, turns: [...turns, { runId, turn }].slice(-MAX_TURNS) }, at);
  } catch { /* bookkeeping only: without it a split cannot fork at that turn */ }
}

/** The recorded turns on `ref`, oldest first ([] for another ref or nothing recorded). */
export function turnsOn(db: Db, key: TurnKey, ref: string): NativeTurn[] {
  try {
    const stored = read(db, key);
    return stored?.ref === ref ? stored.turns : [];
  } catch { return []; }
}
