// What the plan setup (plan-setup.ts) says once a plan signed in and was asked one tiny question (accounts.try): it answers,
// its plan does not include the agents and what to do then, or the question proved nothing. 01.01.2027, before the first
// public launch: a Claude Free or a ChatGPT plan without Codex signed in, the line said so in green, and the person's first
// agent stayed silent. Only the runtime's 'plan' names the plan as the reason; no network, a used-up quota or a slow answer
// is a sign-in that worked and says what happened, without the red.
// Owns: these texts and which of them is an error. Never: asks (plan-setup.ts) or reads what a provider said (accounts/try-turn.ts).

import type { AccountTry } from '../../shared/api/methods-providers.ts';
import { PLAN_REFUSALS } from '../../shared/model/providers.ts';
import type { PlanProvider, PlanView } from './plan-setup.ts';

/** The program that runs the agents on the plan. */
export const PLAN_CLI: Record<PlanProvider, string> = { codex: 'Codex', claude: 'Claude Code', antigravity: 'Google Antigravity' };
const AI_NAME: Record<PlanProvider, string> = { codex: 'ChatGPT', claude: 'Claude', antigravity: 'Google' };

export const checkingText = (provider: PlanProvider): string => `Signed in. Checking that ${AI_NAME[provider]} answers…`;
export const answersText = (provider: PlanProvider): string => `${AI_NAME[provider]} account signed in, and it answers.`;
/** The status check alone tells a Claude Free plan: no question is sent. */
export const CLAUDE_FREE_TEXT = 'Signed in, but Claude Code needs a Claude Pro or Max plan. Upgrade, or pick another AI.';
export const NO_CODEX_TEXT = 'Signed in, but this ChatGPT plan does not include Codex. Upgrade to Plus and switch it on again, or pick another AI.';
/** The paid-use lock held the question back and no quota is known to be used up (runtime/accounts/paid-lock.ts). */
export const UNREAD_TEXT = 'Signed in. Autark cannot read this plan\'s quota yet, so it sent no test question.';
export const noAnswerText = (message: string): string => `Signed in, but the test question got no answer: ${message}`;

function refusedText(provider: PlanProvider, why: NonNullable<Extract<AccountTry, { ok: false }>['why']>): string {
  if (why !== 'plan') return `Signed in, but ${PLAN_CLI[provider]} refused it for ${PLAN_REFUSALS[why].reason}. Fix that and switch it on again, or pick another AI.`;
  if (provider === 'codex') return NO_CODEX_TEXT;
  return provider === 'claude' ? CLAUDE_FREE_TEXT : `Signed in, but this plan does not include ${PLAN_CLI[provider]}. Upgrade it, or pick another AI.`;
}

/** The line for `answer`; `usedUp`: "Used up until 14:00" when the account's own reading says so (lib/limits.ts quotaLabel). */
export function planAnswer(provider: PlanProvider, answer: AccountTry, usedUp: string | undefined): Pick<PlanView, 'text' | 'tone' | 'refused' | 'retry'> {
  if (answer.ok) return { text: answersText(provider), tone: 'ok' };
  switch (answer.reason) {
    case 'plan': return { text: refusedText(provider, answer.why && answer.why in PLAN_REFUSALS ? answer.why : 'plan'), tone: 'error', refused: 'turn' };
    case 'signed_out': return { text: `${AI_NAME[provider]} did not accept the sign-in – sign in again.`, tone: 'error', retry: true };
    case 'missing': return { text: `Signed in, but ${answer.message}`, tone: 'error' };
    case 'limit': return { text: `Signed in. ${answer.message}` };
    case 'paid': return { text: usedUp ? `Signed in. ${usedUp}.` : UNREAD_TEXT };
    default: return { text: noAnswerText(answer.message) };
  }
}
