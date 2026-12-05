// A2A turn fence (split out of identity.ts, 05.12.2026): the answer "is this run fenced?" is kept for the whole run (Felix
// #412), and a turn that began with its engine's own tools takes no text once fenced (NO-GO #417). The question itself –
// who the intake agent is – stays identity.ts isIntakeAgent.
// Owns: a run's kept answer (begin … end), turnFenced, turnBeganOpen, heldFromOpenTurn. Never: the identity, a refusal.

import type { RuntimeServices } from '../contracts.ts';
import { isIntakeAgent } from './identity.ts';

/**
 * Felix #412 (05.12.2026, turn-stable): the answer holds for a whole turn. The executor asks once, before it routes
 * (agents/turn.ts beginTurnFence), and every later question of that run – the engine's fence, each gated call, the outbox, the
 * turn's end – gets that answer or a stricter one: a run that began fenced stays fenced to its end, also when its request is
 * finished, given away or its owner archived meanwhile; a run that began open and whose agent became the intake agent's
 * equal on the way (a request given to it mid-turn) is fenced from then on, and the gate refuses all its calls, since the
 * engine's own tools were not switched off at its start (turnBeganOpen). Released when the run ends (endTurnFence) – a run
 * the executor did not begin (another caller, a part of the runtime) gets the current answer, as before.
 */
type TurnFence = { agentId: string; fenced: boolean; beganOpen: boolean };
const turns = new Map<string, TurnFence>();

/** The executor's question at the start of run `runId`: fenced or not, kept for the run. True: fenced. */
export function beginTurnFence(s: Pick<RuntimeServices, 'db'> & Partial<Pick<RuntimeServices, 'org'>>, agentId: string, runId: string): boolean {
  const fenced = isIntakeAgent(s, agentId);
  const was = turns.get(runId);
  const kept = fenced || (was?.agentId === agentId && was.fenced);
  turns.set(runId, { agentId, fenced: kept, beganOpen: was?.agentId === agentId ? was.beganOpen : !kept });
  return kept;
}

/** The run ended (the executor's finally): its answer goes, the agent's next run asks again. */
export function endTurnFence(runId: string): void {
  turns.delete(runId);
}

/** Is run `runId` of `agentId` fenced? Once yes in a run, yes to its end; without a begun run (no runId), the current answer. */
export function turnFenced(s: Pick<RuntimeServices, 'db'> & Partial<Pick<RuntimeServices, 'org'>>, agentId: string, runId?: string): boolean {
  const turn = runId ? turns.get(runId) : undefined;
  const mine = turn?.agentId === agentId ? turn : undefined;
  if (mine?.fenced) return true;
  const now = isIntakeAgent(s, agentId);
  if (now && mine) mine.fenced = true;
  return now;
}

/** True while run `runId` of `agentId` is fenced but began open – its engine kept its own tools, so the gate refuses every call. */
export function turnBeganOpen(agentId: string, runId?: string): boolean {
  const turn = runId ? turns.get(runId) : undefined;
  return Boolean(turn && turn.agentId === agentId && turn.fenced && turn.beganOpen);
}

/**
 * Felix #417 (05.12.2026, the engine's context): a turn that began with its engine's own tools takes no text into its
 * context once its agent is fenced – a request reached it on the way (outside the move rule: a direct write, a record from
 * before it). The gate already refuses its calls; this holds back every steered fold, note and relay too (agents/dispatch-
 * steer.ts), so a stranger's words reach only a turn whose engine started without tools of its own: the next one, which
 * begins fenced. Asks the current answer (turnFenced), so it holds from the first moment the request is there. A store that
 * cannot be read counts as fenced.
 */
export function heldFromOpenTurn(s: Pick<RuntimeServices, 'db'> & Partial<Pick<RuntimeServices, 'org'>>, agentId: string, runId?: string): boolean {
  const turn = runId ? turns.get(runId) : undefined;
  if (!turn || turn.agentId !== agentId || !turn.beganOpen) return false;
  return turnFenced(s, agentId, runId);
}
