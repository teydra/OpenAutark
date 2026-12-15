// Model guidance shared by runtime and UI: the one model preference ("Model choice", B-044) and the work plan rule. Everything here is a mild, overridable signal – never a block; hard
// budgets, pins and policy bounds stay where they are (routing/policies.ts).
//   choice Settings.routing.costMode, stored 'best' | 'balanced' | 'economy', shown Best | Balanced |
//          Cheaper (B-044, 25.10.: "einfach nur Balanced oder halt nur das Beste oder ein bisschen
//          weniger"). The router's weights follow it (routing/score.ts) and every agent reads it as the
//          "model preference" in models.list (routing/model-list.ts) – one switch for both.
//   work   the Work use (Settings.routing.work, shared/model/models-uses.ts): a plan's provider id ('codex') is the
//          plan agent turns prefer (routing/score.ts workPlanBonus); 'auto' = Claude Code while an enabled Claude
//          Code plan login exists, exactly as if 'claude' were chosen; a model id pins instead (routing/pins.ts).
//          Helper calls never use it (their use is Decisions, routing/helper-default.ts).
// B-044 removed the soft quality floor and cost guide (routing.guide, migration 69 strips stored
// values): the model choice above is the one cost preference.
// Owns: these shapes, defaults and labels, and the work plan rule. Never: reads settings or the catalog itself, or decides a route.

import type { Account } from './providers.ts';
import { accountCharge } from './charge.ts';
import { USE_AUTO, isProviderChoice } from './models-uses.ts';

/** The stored model choice (Settings.routing.costMode, ModelPolicy.costMode). */
export type ModelChoice = 'best' | 'balanced' | 'economy';
/** Best | Balanced | Cheaper, in this order (Settings › Models › Model choice). */
export const MODEL_CHOICES: readonly ModelChoice[] = ['best', 'balanced', 'economy'];
export const MODEL_CHOICE_LABELS: Readonly<Record<ModelChoice, string>> = { best: 'Best', balanced: 'Balanced', economy: 'Cheaper' };

/** The default work plan: Claude Code (provider 'claude'). */
export const DEFAULT_WORK_PLAN = 'claude';

/**
 * The plan agent turns prefer and whether it is the default (see the header's "work"): `work` is the Work use's value
 * ('auto', a plan's provider id, or a model id – a pin, no plan preference); undefined plan = none.
 */
export function effectiveWorkPlan(work: string | undefined, accounts: readonly Pick<Account, 'provider' | 'enabled' | 'auth' | 'plan'>[]): { plan?: string; byDefault: boolean } {
  const chosen = work?.trim();
  if (chosen && chosen !== USE_AUTO) return isProviderChoice(chosen) ? { plan: chosen, byDefault: false } : { byDefault: false };
  const claude = accounts.some((account) => account.provider === DEFAULT_WORK_PLAN && account.enabled && accountCharge(account) === 'plan');
  return claude ? { plan: DEFAULT_WORK_PLAN, byDefault: true } : { byDefault: false };
}
