// The quiet switch line of one turn (RT5), for agents/turn.ts announceSwitch: a turn on another model than the last one says
// why in the route's own words ("my model", "X cannot run now (…)" while another stands in), an effort or temperature that was
// asked for says so; everything else shows in the work view. postRunLine posts one quiet line of a run in its chat (the
// agent's own, meta.fromRun) – turn.ts, and turn-attempt.ts for a switch inside the running turn (B-083).
// Owns: what the last turn ran on, which switch gets a line and posting a run's line. Never: routes, or reads anything but runs.

import type { RuntimeServices } from '../contracts.ts';
import type { Effort, RouteDecision } from '../../shared/model/providers.ts';
import type { StatusLine } from '../../shared/model/chat.ts';
import type { Run } from '../../shared/model/runs.ts';
import type { TurnPlan } from './turn-types.ts';
import { REQUESTED_WHY, switchText } from './switch-line.ts';

export interface RouteLine { text: string; details: Record<string, unknown> }

/** What my last done turn ran on (switchedFrom; B-083: with its temperature). */
export interface SwitchFrom { modelId: string; effort: Effort; temperature?: number; at?: number }

/** Whose line it is, how the turn's temperature reaches its model (sent) and whether that temperature is my own request. */
export interface LineOf { agent: string; sent?: boolean; ownTemperature?: boolean }

/** Runs looked at for my last done turn. */
const SWITCH_WINDOW = 50;

/**
 * The switch line's base: what my last done turn ran on, in whichever chat (one context – the line stands once, in the chat
 * of the turn that switched); none: a first turn, no line. B-083: with the temperature that turn ran with; `at`: when it
 * began (a start model set since is new). A part has its own last turn (25.12.2026: beside the main part's model, each turn of a
 * part that stays in a task was a switch, and its line stood there before every answer).
 */
export function switchedFrom(services: Pick<RuntimeServices, 'runs' | 'log'>, plan: Pick<TurnPlan, 'agent' | 'split'>): SwitchFrom | undefined {
  const { split } = plan;
  let last: Run | undefined;
  try {
    const runs = split ? [...services.runs.listBySplit?.([split.splitId]) ?? []].reverse() : services.runs.listTopLevel?.(plan.agent.id, SWITCH_WINDOW) ?? services.runs.list(plan.agent.id, SWITCH_WINDOW).filter((run) => !run.splitId); // B-057
    last = runs.find((run) => run.model && run.status === 'done');
  } catch (error) {
    services.log.warn('reading the last turn failed', { agentId: plan.agent.id, error: String(error) });
  }
  if (!last?.model) return undefined;
  return {
    modelId: last.model, effort: last.effort ?? 'medium',
    ...(last.route?.temperature !== undefined ? { temperature: last.route.temperature } : {}), ...(last.startedAt !== undefined ? { at: last.startedAt } : {}),
  };
}

export function routeLine(route: RouteDecision, modelName: string, from: SwitchFrom | undefined, of: LineOf): RouteLine | undefined {
  const model = from ? from.modelId !== route.modelId : route.standIn === true;
  const effort = from !== undefined && from.effort !== route.effort && route.effortBy === 'request';
  const warmth = of.ownTemperature === true && from?.temperature !== route.temperature;
  if (!model && !effort && !warmth) return undefined;
  // the line names the model that stands in already, so its why is only what keeps the chosen one away
  const [why, paid] = (model ? route.reason.split(' · ')[0] : effort ? 'effort asked for' : REQUESTED_WHY).split(` – ${modelName} stands in`);
  const to = { modelName: paid ? `${modelName} (${paid.replace(/^, /, '')})` : modelName, effort: route.effort, temperature: route.temperature, sent: of.sent };
  return {
    text: switchText(of.agent, to, why),
    details: {
      ...(from ? { from: from.modelId } : {}), to: route.modelId, effort: route.effort, reason: route.reason, by: route.by, ...(route.standIn ? { standIn: true } : {}),
      ...(route.temperature !== undefined ? { temperature: route.temperature, temperatureSent: of.sent === true } : {}),
    },
  };
}

/** A quiet line of a run in its chat (meta.fromRun: the UI may fold it into the run's steps); none without a chat. Never throws. */
export function postRunLine(services: Pick<RuntimeServices, 'chats' | 'log'>, run: { agentId: string; runId: string; conversationId?: string; taskId?: string }, type: StatusLine['type'], text: string, details: Record<string, unknown>): void {
  if (!run.conversationId) return;
  try { services.chats.status(run.conversationId, { type, text, details }, { authorId: run.agentId, taskId: run.taskId, fromRun: run.runId }); } catch (error) {
    services.log.warn('status line failed', { error: String(error) });
  }
}
