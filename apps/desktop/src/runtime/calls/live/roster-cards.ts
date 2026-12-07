// Calls rebuilt (DESIGN 07.12.2026 §5.6): the card Luna reads per candidate agent when it decides who answers in a call –
// built by code, never by a model, ~40 tokens each: the name, the role line, what it works on now (its Digest line in the
// call's live state, the one the screen shows) and its 3 newest open quest titles. Twelve cards stay ~500 tokens, so the
// Gate's input is ~1k tokens and its answer comes in about a second.
// Owns: the card and its text. Never: who is in the call (the hub) or the decision (gate.ts).

import type { CallLiveState, RosterCard } from '../../../shared/model/call-live.ts';
import type { RuntimeServices } from '../../contracts.ts';

/** Characters of one card's text at most (≈ 60 tokens). */
export const CARD_CHARS = 240;
const ROLE_CHARS = 60;
const NOW_CHARS = 60;
const QUEST_CHARS = 40;
const QUESTS = 3;

const quiet = <T>(read: () => T, fallback: T): T => { try { return read(); } catch { return fallback; } };
const flat = (text: string, max: number) => {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
};

/** The card of one agent: its role, what it does in this call's state, its newest open quests. */
export function rosterCard(services: Pick<RuntimeServices, 'org' | 'tasks'>, state: Pick<CallLiveState, 'agents'> | undefined, agentId: string): RosterCard {
  const agent = quiet(() => services.org.get(agentId), undefined);
  const now = state?.agents.find((one) => one.agentId === agentId)?.doing;
  const quests = quiet(() => services.tasks.list({ assigneeId: agentId, assigneeKind: 'agent', status: ['open', 'waiting'], limit: 12 }), [])
    .filter((task) => !task.parentId)
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    .slice(0, QUESTS)
    .map((task) => flat(task.title, QUEST_CHARS));
  return {
    agentId,
    name: agent?.name ?? agentId,
    role: flat(agent?.role ?? '', ROLE_CHARS),
    ...(now ? { now: flat(now, NOW_CHARS) } : {}),
    quests,
  };
}

/** One card as the line Luna reads: "id · Name – role · now: … · quests: a; b; c" (≤ CARD_CHARS). */
export function cardText(card: RosterCard): string {
  const parts = [`${card.agentId} · ${card.name}${card.role ? ` – ${card.role}` : ''}`];
  if (card.now) parts.push(`now: ${card.now}`);
  if (card.quests.length) parts.push(`quests: ${card.quests.join('; ')}`);
  return flat(parts.join(' · '), CARD_CHARS);
}
