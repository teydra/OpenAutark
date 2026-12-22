// What the person's own phone needs, beside the plan login, to have a take heard by the plan's hearing model without this PC
// (2.1.114, owner 21.12.2026: "even when the PC cannot, it must work from the phone"): the model, and the whole system text –
// the rules of a hearing again (shared/voice/retake-prompt.ts) with the words the person's names and terms are spelled like.
// It travels with voice.planLogin (rpc/handlers/voice-plan.ts) and is kept on the phone with the login, so both work offline.
// Owns: that choice and text. Never: the login (plan-transcribe.ts), a request, or a pay-per-use key.

import type { RuntimeServices } from '../contracts.ts';
import type { Account, ModelInfo } from '../../shared/model/providers.ts';
import { CONTEXT_CHARS, RETAKE_SYSTEM } from '../../shared/voice/retake-prompt.ts';
import { listenOptions } from '../decision/listener.ts';
import { tierRank } from '../routing/pool.ts';
import { retakeChoice } from './retake.ts';

export interface PhoneHearing { model: string; system: string }

type Hears = Pick<RuntimeServices, 'accounts' | 'catalog' | 'settings'>;

/** The strongest model that hears on this plan login, or undefined when none does. */
export function planHearingModel(s: Hears, account: Pick<Account, 'id' | 'provider'>): ModelInfo | undefined {
  let models: readonly ModelInfo[];
  try { models = listenOptions(s, 'stt').models; } catch { return undefined; }
  return models.filter((model) => model.provider === account.provider && (!model.accounts.length || model.accounts.includes(account.id)))
    .sort((a, b) => tierRank(b.tier) - tierRank(a.tier) || a.id.localeCompare(b.id))[0];
}

/** The model and the system text for the phone; undefined: hearing again is off, or no model of this plan hears. */
export function phoneHearing(s: Hears, account: Pick<Account, 'id' | 'provider'>): PhoneHearing | undefined {
  if (retakeChoice(s) === 'off') return undefined;
  const model = planHearingModel(s, account);
  if (!model) return undefined;
  let words = '';
  try { words = s.settings.get().voice?.vocabulary?.join(', ').trim().slice(0, CONTEXT_CHARS) ?? ''; } catch { /* none learned */ }
  return { model: model.model, system: words ? `${RETAKE_SYSTEM}\n\nNames and terms the person uses (spelled like this): ${words}` : RETAKE_SYSTEM };
}
