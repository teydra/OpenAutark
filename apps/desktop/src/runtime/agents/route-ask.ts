// What an agent's next turn runs on, asked of the PC the agent works on (2.1.172). Each PC routes with its own connections:
// a plan kept on one PC is not on the others, so a notebook that worked the route out itself showed a weak stand-in for an
// agent that ran on Opus on the server all day.
// - An agent of this PC: the router's own answer, like its next turn (agents/turn-prepare.ts) – nothing starts, nothing is spent.
// - One that works on another linked PC: that PC answers (peer method agents.route; the company's CEOs' PCs, and an
//   employee's PC the company asks). Without an answer – it is off, older, or the link does not open the method – there is none: a guess from
//   here would be about the wrong connections.
// Owns: that question and its answer. Never: routes a turn (the dispatcher starts one only on the agent's own PC) or dials a PC that is not online.

import type { RuntimeServices } from '../contracts.ts';
import type { RouteDecision } from '../../shared/model/providers.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { MAIN_THREAD } from '../../shared/model/origin.ts';
import { CEO_LINKS, type LinkKind } from '../devices/mesh-methods.ts';
import { homeElsewhere } from '../devices/sync/home.ts';
import type { PeerHandler } from '../devices/rpc-peer.ts';
import { SessionStore } from './sessions.ts';

export const ROUTE_METHOD = 'agents.route';
/** The page that asks shows the agent's chosen model meanwhile, so a slow link gets no long wait. */
const ASK_MS = 8_000;

export interface RouteQuestion {
  agentId: string;
  conversationId?: string;
  mode?: string;
  /** Without a chat the agent's own model does not answer. */
  ignorePin?: boolean;
}

/** The route of the agent's next turn on this PC. */
async function routeHere(s: RuntimeServices, ask: RouteQuestion): Promise<RouteDecision> {
  const agent = s.org.get(ask.agentId);
  if (!agent) throw new WorkforceError('not_found', 'Agent not found.');
  const { pin: _pin, ...unpinned } = agent.modelPolicy ?? {};
  const live = ask.conversationId || !ask.ignorePin ? new SessionStore(s.db).newest(agent.id, MAIN_THREAD) : undefined;
  return s.router.route({
    agent: ask.ignorePin && !ask.conversationId ? { ...agent, modelPolicy: unpinned } : agent,
    conversationId: ask.conversationId,
    mode: s.modes.get(ask.mode ?? agent.mode),
    ...(live?.model ? { on: live.model } : {}),
  });
}

/** What the agent's next turn runs on, from the PC it works on. */
export async function nextTurnRoute(s: RuntimeServices, ask: RouteQuestion): Promise<RouteDecision> {
  const home = homeElsewhere(s, ask.agentId);
  if (!home) return routeHere(s, ask);
  if (!s.devices.online(home)) throw new WorkforceError('unavailable', 'The PC this agent works on is not in reach, so its next model is not known here.', { details: { deviceId: home, reachable: false } });
  const answer = (await s.devices.call(home, ROUTE_METHOD, ask, undefined, ASK_MS)) as { route?: Partial<RouteDecision> } | null;
  const route = answer?.route;
  if (typeof route?.modelId !== 'string' || typeof route.reason !== 'string') throw new WorkforceError('unavailable', 'The PC this agent works on did not say what its next turn runs on.');
  return route as RouteDecision;
}

/** agents.route from another PC: answered only for an agent that works here, so a question never travels on. */
export async function serveRoute(s: RuntimeServices, params: unknown): Promise<{ route: RouteDecision }> {
  const { agentId, conversationId, mode, ignorePin } = (params ?? {}) as Record<string, unknown>;
  if (typeof agentId !== 'string' || !s.org.get(agentId) || homeElsewhere(s, agentId)) throw new WorkforceError('not_found', 'This agent does not work on this PC.');
  return {
    route: await routeHere(s, {
      agentId, ...(typeof conversationId === 'string' ? { conversationId } : {}), ...(typeof mode === 'string' ? { mode } : {}), ...(ignorePin === true ? { ignorePin } : {}),
    }),
  };
}

/** Answers the other PCs' questions on `mesh` (the PCs of the company's CEOs, and the company an employee's PC belongs to). */
export function startRouteAnswers(s: RuntimeServices, mesh: { register(method: string, handler: PeerHandler, kinds: readonly LinkKind[]): void }): void {
  mesh.register(ROUTE_METHOD, (params) => serveRoute(s, params), CEO_LINKS);
}
