// The prepaid exception for a real agent turn: consider what the request may use before considering health, retry
// excludes, or ranking. Owns: the routing and last-send proof; helpers without this request stay locked.

import type { RouteRequest, RuntimeServices } from '../contracts.ts';
import type { Account, ModelInfo } from '../../shared/model/providers.ts';
import { SYSTEM_ID } from '../../shared/ids.ts';
import { allApplicablePlansExhausted } from '../accounts/paid-lock.ts';
import { companyPlansOnly } from './company-plans.ts';
import { resolveCategory } from './categories.ts';
import { asListed, modelMatches } from './pins.ts';
import { cleanPolicy, effectivePolicy } from './policies.ts';
import { NEVER, strengthOf, unmetNeed, withinTiers } from './score.ts';
import { needsPolicy } from './split-route.ts';

export function prepaidRouteProof(
  services: RuntimeServices, request: RouteRequest, now: number,
  models?: readonly ModelInfo[],
  sending?: { account: Account; modelId: string },
): boolean {
  if (request.agent.id === SYSTEM_ID) return false;
  try {
    const s = companyPlansOnly(services, request.agent, true);
    const catalog = models ?? s.catalog.list();
    const accounts = s.accounts.list();
    const agent = sending ? s.org.get(request.agent.id) : request.agent;
    if (!agent) return false;
    cleanPolicy(agent.modelPolicy); // The normal router tolerates legacy, invalid policy; that is not proof.
    const policy = needsPolicy(effectivePolicy(s, agent), request, s.settings.get().routing.costMode);
    const category = resolveCategory(request.mode.category, request.text);
    // The mode minimum tier is a preference, not a hard constraint. A non-self start model may run outside the band. Match all eligible copies without asking whether they run now.
    const pins = policy.pin && !policy.pin.self ? new Set(modelMatches(catalog, policy.pin.modelId, asListed)) : undefined;
    const eligible = (model: ModelInfo): boolean | undefined => {
      if (strengthOf(model, category) <= NEVER) return false;
      if (!pins?.has(model) && (!withinTiers(model.tier, policy.floorTier, policy.ceilingTier) || policy.avoid.includes(model.id))) return false;
      let structured = false;
      if (request.needs?.structured && model.caps.structuredOutput === undefined) {
        try { structured = s.engines.get(model.engine).caps.structured; } catch { return undefined; }
      }
      return unmetNeed(model, request.needs, structured) === undefined;
    };
    if (sending) {
      const current = accounts.find((account) => account.id === sending.account.id);
      if (!current?.enabled) return false;
      if (!catalog.some((model) => model.id === sending.modelId && model.available && model.provider === current.provider
        && model.accounts.includes(current.id) && eligible(model) === true)) return false;
    }
    return allApplicablePlansExhausted(accounts, catalog, now, eligible);
  } catch {
    return false;
  }
}
