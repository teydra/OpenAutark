// B-057 S10 – how a split's turn routes (router.ts applies it for RouteRequest.split). The part's own choice
// (agents/split-turn.ts turns 'cheap' | 'strong' | a needs word | a model id – or none named – into RouteRequest.previous,
// needs.tier / needs.work and split.fresh) beats the agent's pin, and – when it names an effort – the agent's fixed effort.
// Halb 21.11.2026 (live 19.–20.11.: 0 of 23 parts with no model named started below the strong tier): a fresh part says what
// its hardest step asks – check, chain or judgment (SPLIT_NEED) – and that is an effort and the cost mode the router's own
// kind default picks with inside its pool (routing/kind.ts kindTier for a part: economy = the tier below strong, balanced =
// strong, best = the top tier): check → the small tier's best value (a part at medium; its floor 'small' keeps local runtimes out),
// chain → the strong tier's best value at high, judgment → the top tier's first choice at high. A tier with no model that
// can run on this PC's accounts is not in the pool, so the kind default lands on the next tier up.
// 11.12.2026 (task 3.4.69 b): the word lives in RouteRequest.needs.work, so any turn can declare it – a call's agent turn says
// 'check' (callRoute): a spoken line asks a short, sure answer now. The turn then keeps the agent's pin (a part drops it) and
// the person's 'Best' choice (a part's word beats it); the Work model and the agent's own model.set come first in the router.
// Owns: those adjustments and the needs table. Never: picks a model, changes state, or touches a route with no needs word.

import type { RouteRequest } from '../contracts.ts';
import type { Effort, ModelInfo } from '../../shared/model/providers.ts';
import type { SplitNeeds } from '../../shared/model/splits.ts';
import type { EffectivePolicy } from './policies.ts';
import type { CostMode } from './score.ts';

/** What each needs word asks of the router. */
export const SPLIT_NEED: Record<SplitNeeds, { effort: Effort; costMode: CostMode; floor?: ModelInfo['tier'] }> = {
  check: { effort: 'medium', costMode: 'economy', floor: 'small' },
  chain: { effort: 'high', costMode: 'balanced' },
  judgment: { effort: 'high', costMode: 'best' },
};

/** The needs word a part's stored model holds; undefined for a model id, 'cheap', 'strong' or none. */
export function needsOfModel(model: string | undefined): SplitNeeds | undefined {
  return model && Object.prototype.hasOwnProperty.call(SPLIT_NEED, model) ? model as SplitNeeds : undefined;
}

/** The `needs` of a request that declares `work`: the word and its tier floor (no local runtimes for 'check'). */
export const workNeeds = (work: SplitNeeds): NonNullable<RouteRequest['needs']> => ({ work, ...(SPLIT_NEED[work].floor ? { tier: SPLIT_NEED[work].floor } : {}) });

/** A call's agent turn (a turn with a callId and no task or part) asks for a quick, sure answer: needs 'check'. */
export function callRoute(plan: { callId?: string; split?: unknown }): Pick<RouteRequest, 'needs'> {
  return plan.callId && !plan.split ? { needs: workNeeds('check') } : {};
}

/**
 * The policy of a route that declares needs.work: the cost mode of its needs. A split also has no agent pin (the Work use
 * still applies, router.ts) and no fixed effort when it names one; a turn keeps its pin, and the person's 'Best' stays.
 */
export function needsPolicy(policy: EffectivePolicy, request: Pick<RouteRequest, 'split' | 'previous' | 'needs'>, chosen?: CostMode): EffectivePolicy {
  const work = request.needs?.work;
  if (!request.split && !work) return policy;
  const effortNamed = request.split && request.previous?.explicit === true && request.previous.asked !== 'model';
  const person = !request.split && (policy.costMode ?? chosen) === 'best'; // `chosen`: the person's Model choice in Settings
  return {
    ...policy,
    ...(request.split ? { pin: undefined } : {}),
    ...(effortNamed ? { agentEffort: undefined } : {}),
    ...(work && !person ? { costMode: SPLIT_NEED[work].costMode } : {}),
  };
}
