// A person's model pick for an agent (owner 16.12.2026: "sie ist sie selbst, deswegen darf sie sich selbst die Entscheidungen
// treffen"): no pin is written – the agent hears one line, in its running turn or a new one, with who wants which model and
// why, and decides itself (model.set switches; it may keep its model and say why). Only when its engine does not come up
// (agents/turn.ts) does Autark switch to the asked model without it, with one log line.
// Owns: the kv rows ns model_ask (per agent: the latest open ask). Never: routes or writes a pin unasked.

import type { RuntimeServices } from '../contracts.ts';
import type { Agent } from '../../shared/model/org.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { KvRepo } from '../store/kv.ts';
import { findDirect } from '../chat/direct.ts';
import '../contracts/numbers.ts';

const NS = 'model_ask';

export interface ModelAsk { modelId: string; by: string; at: number; text?: string }

type Services = Pick<RuntimeServices, 'db' | 'clock' | 'catalog' | 'dispatcher' | 'wakes' | 'log'> & Partial<Pick<RuntimeServices, 'numbers'>>;

const wakeKey = (agentId: string): string => `model-ask:${agentId}`;
const nameOf = (s: Pick<RuntimeServices, 'catalog'>, id: string): string => s.catalog.get(id)?.name ?? id;

/** The line the agent reads (first person, like every note to it). */
function askLine(s: Pick<RuntimeServices, 'catalog'>, ask: ModelAsk): string {
  return `${ask.by} asks me to switch to ${nameOf(s, ask.modelId)}${ask.text ? `: "${ask.text}".` : '.'} My call: models.set {model: "${ask.modelId}", now: true} switches; if I keep my model, I tell ${ask.by} why in one line.`;
}

/** Stores the ask (a newer one replaces it) and tells the agent: its running main turn, else a new turn in its 1:1 with the person. */
export function askModel(s: Services, agentId: string, input: Omit<ModelAsk, 'at'>): void {
  const ask: ModelAsk = { ...input, at: s.clock.now() };
  new KvRepo(s.db).set(NS, agentId, ask, ask.at);
  const line = askLine(s, ask);
  const wake = () => s.wakes.wake({ agentId, reason: 'manual', conversationId: findDirect(s, agentId, HUMAN_ID), note: line, coalesceKey: wakeKey(agentId) });
  const run = s.dispatcher.activity().find((item) => item.agentId === agentId && !item.split);
  if (!run || typeof s.dispatcher.tell !== 'function') return wake();
  s.dispatcher.tell(agentId, run.runId, line, wake).catch(wake);
}

export function pendingAsk(s: Pick<RuntimeServices, 'db'>, agentId: string): ModelAsk | undefined {
  return new KvRepo(s.db).get<ModelAsk>(NS, agentId);
}

/** The agent answered: it set a model itself, or a turn that began after the ask ended well (`since`: its start). */
export function dropAsk(s: Pick<RuntimeServices, 'db'>, agentId: string, since?: number): void {
  const ask = pendingAsk(s, agentId);
  if (ask && (since === undefined || since >= ask.at)) new KvRepo(s.db).delete(NS, agentId);
}

/** The person's newer pick is set without the agent: an older ask goes, with the turn that still waits to tell it. */
export function withdrawAsk(s: Pick<RuntimeServices, 'db' | 'wakes'>, agentId: string): void {
  dropAsk(s, agentId);
  s.wakes.cancelKey?.(agentId, wakeKey(agentId));
}

/**
 * The engine did not come up: the asked model becomes the agent's start model without asking it (pinBy the asker), one log
 * line says so, and the agent as it is now comes back – undefined when nothing was asked.
 */
export function applyAsk(s: Pick<RuntimeServices, 'db' | 'org' | 'log' | 'catalog'>, agent: Agent, why: string): Agent | undefined {
  const ask = pendingAsk(s, agent.id);
  if (!ask) return undefined;
  new KvRepo(s.db).delete(NS, agent.id);
  if (agent.modelPolicy?.pin === ask.modelId) return undefined;
  s.log.info(`engine did not start – switched to ${nameOf(s, ask.modelId)}, the model ${ask.by} asked for`, { agentId: agent.id, from: agent.modelPolicy?.pin ?? 'auto', to: ask.modelId, why });
  return s.org.update(agent.id, { modelPolicy: { ...agent.modelPolicy, pin: ask.modelId, pinBy: { name: ask.by, at: ask.at } } });
}
