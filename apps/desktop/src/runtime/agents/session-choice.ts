// Turn phase 1, the session part: the native session this turn resumes, or none – then the turn starts fresh from the
// system prompt, the task and a short look back (context/fresh-start.ts). A session starts fresh when the agent compacted since it was used,
// when it grew past the hard limit or sat idle with a grown context (agents/compact.ts), or when its standing text or mode changed (engines replay the
// prompt a session started with). A split's first turn may start as a fork of its parent's session (split-turn.ts).
// Owns: chooseSession, beginsAnew and renewSession. Never: builds the prompt or the input, or starts the engine.

import type { RuntimeServices } from '../contracts.ts';
import type { EngineId, RouteDecision } from '../../shared/model/providers.ts';
import type { Engine } from '../engines/types.ts';
import { SessionStore, type SessionBinding } from './sessions.ts';
import type { TurnPlan, TurnRequest } from './turn-types.ts';
import { LEGACY_SESSION, resumable } from '../engines/managed-session.ts';
import { foldPending, idle, readFold, tooBig } from './compact.ts';
import { seedSplit, type SeedContext } from './split-turn.ts'; // B-057

/** Drops the session binding and notes why. 'folder': bound to another working folder (Codex). */
export async function renewSession(services: RuntimeServices, plan: TurnPlan, engine: EngineId, runId: string, reason: 'compact' | 'context' | 'idle' | 'prompt' | 'overflow' | 'folder', details: Record<string, unknown> = {}): Promise<void> {
  new SessionStore(services.db).remove(plan.agent.id, plan.thread, engine);
  const data = reason === 'folder' ? { fresh: reason, ...details } : { sessionRenewed: reason };
  services.runs.item(runId, { kind: 'note', data, effectStatus: 'none' });
}

/** What ends a bound session whatever the prompt says: my fold, the hard limit, a long pause. The fold counts too when another
 *  engine's session took it up (26.12.2026, 6.1.54): this one was last used before it, so it still holds what was dropped and lacks the handover. */
function spent(services: RuntimeServices, plan: TurnPlan, session: SessionBinding, contextWindow: number | undefined): 'compact' | 'context' | 'idle' | undefined {
  const fold = readFold(services.db, plan.agent.id, plan.thread);
  return foldPending(fold) || (fold && fold.at > session.updatedAt) ? 'compact'
    : tooBig(session.contextTokens, contextWindow) ? 'context'
    : idle(services.clock.now() - session.updatedAt, session.contextTokens) ? 'idle' : undefined;
}

/** The window the engine reported for this model (the one it really runs with), else the catalog's. */
function windowFor(store: SessionStore, session: SessionBinding | undefined, engine: Engine, route: RouteDecision, catalogWindow: number | undefined): number | undefined {
  return (session && session.model === route.modelId ? session.contextWindow : undefined) ?? store.reportedWindow(engine.id, route.modelId) ?? catalogWindow;
}

/**
 * Whether this turn reads its standing text anew, as far as that shows before the prompt is built: after a fold, or on an
 * engine with sessions when none goes on here. The turn looks for newer texts first (texts/service.ts beforeSession).
 */
export function beginsAnew(services: RuntimeServices, plan: TurnPlan, engine: Engine, accountId: string, route: RouteDecision, catalogWindow: number | undefined): boolean {
  if (foldPending(readFold(services.db, plan.agent.id, plan.thread))) return true;
  if (!engine.caps.sessions) return false;
  const store = new SessionStore(services.db);
  const session = store.get(plan.agent.id, plan.thread, engine.id);
  if (!session || (session.accountId && session.accountId !== accountId)) return true;
  return spent(services, plan, session, windowFor(store, session, engine, route, catalogWindow)) !== undefined;
}

interface SessionChoice {
  session?: SessionBinding;
  contextWindow?: number;
  /** A split's session forked from its parent (it holds the earlier context). */
  seeded?: boolean;
  /** A split's seed text (splits/fork.ts), put before the turn's input. */
  prefix?: string;
}

/**
 * The native session for this turn: none for another account (a session lives in one account home), none when a reason to
 * start fresh holds.
 */
export async function chooseSession(services: RuntimeServices, plan: TurnPlan, request: TurnRequest, engine: Engine, accountId: string, route: RouteDecision, catalogWindow: number | undefined, key: string, seed?: SeedContext): Promise<SessionChoice> {
  const store = new SessionStore(services.db);
  let session = engine.caps.sessions ? store.get(plan.agent.id, plan.thread, engine.id) : undefined;
  if (session && session.accountId && session.accountId !== accountId) session = undefined;
  const contextWindow = windowFor(store, session, engine, route, catalogWindow);
  if (session && !(await resumable(engine, seed?.account ?? services.accounts.get(accountId), session.ref))) {
    session = undefined;
    services.runs.item(request.runId, { kind: 'note', data: { sessionRenewed: 'managed-shell', reason: LEGACY_SESSION }, effectStatus: 'none' });
  }
  if (session) {
    const why = spent(services, plan, session, contextWindow) ?? (session.promptKey && session.promptKey !== key ? 'prompt' : undefined);
    if (!why) return { session, contextWindow };
    await renewSession(services, plan, engine.id, request.runId, why);
    return { contextWindow };
  }
  const seeded = await seedSplit(services, plan, request, engine, route, key, seed);
  return seeded ? { session: seeded.session, contextWindow, prefix: seeded.prefix, seeded: seeded.session !== undefined } : { contextWindow };
}
