// The switch "Live voice with my ChatGPT plan" (Account.planVoice, calls rebuilt P4b – runtime/calls/voice/codex-live.ts):
// its words and which accounts carry it, in one place. 07.12.2026: the person wants it at setup too – on the first run's
// AI card where a ChatGPT (Codex) plan is found or signed in, on a plan added later, and in Settings › Models. All three
// are the same account row (ui/settings/AccountRow.tsx inside ModelSetup.tsx) writing the same accounts.update {planVoice};
// the runtime's messages that point to the switch name it with PLAN_VOICE_LABEL. On by default on every ChatGPT plan login
// (the person, 09.12.2026: "standardmäßig angeschalten … man kann es ja auch abschalten" – migration 134); an off stays off.
// Owns: the label, its one line, and canPlanVoice. Never: the switch's state (Account.planVoice, runtime/accounts/switches.ts).

import { accountUsable, type Account } from './providers.ts';

/** The switch's words, everywhere it shows or is named. */
export const PLAN_VOICE_LABEL = 'Live voice with my ChatGPT plan';
/** Its one line: what it uses, and that it is not OpenAI's offer. */
export const PLAN_VOICE_HINT = 'Calls use your ChatGPT plan\'s voice limit. Unofficial – OpenAI does not offer this; it may stop working any day.';

/** Sara's 0.3.52 check: the switch can show On while its account is Off, and calls then never use it
 *  (runtime/calls/voice/engine-choice.ts `usable` needs account.enabled). So its line says so while the account is off. */
export const PLAN_VOICE_ACCOUNT_OFF = 'Works only while this account is on.';
export function planVoiceHint(account: Pick<Account, 'enabled'> & Partial<Pick<Account, 'state' | 'planVoice'>>): string {
  if (planVoiceOffLine(account)) return PLAN_VOICE_HINT; // the off line already says it – never twice
  return account.enabled ? PLAN_VOICE_HINT : `${PLAN_VOICE_ACCOUNT_OFF} ${PLAN_VOICE_HINT}`;
}

/**
 * 11.12.2026 (Sara, 0.3.53 check): the Live switch row says in one plain line why it is off while its ChatGPT account is off
 * or signed out – the same rule the voice offer reads (accountUsable), so the switch and the call never disagree.
 */
export function planVoiceOffLine(account: Pick<Account, 'enabled'> & Partial<Pick<Account, 'state' | 'planVoice'>>): string | undefined {
  if (account.planVoice !== true || accountUsable({ enabled: account.enabled, state: account.state ?? 'ok' })) return undefined;
  // The row sits on the account's own card (Settings › Models, the first run's AI card): the way out is on that card.
  if (!account.enabled) return 'Calls can\'t use it while this ChatGPT account is switched off – switch the account on.';
  if (account.state === 'needs_login') return 'Calls can\'t use it while this ChatGPT account is signed out – sign in again.';
  return 'Calls can\'t use it while this ChatGPT account does not work on this PC – see the account\'s line.';
}

/** The accounts that can speak in calls: a Codex plan login (ChatGPT sign-in), never an API key. */
export function canPlanVoice(account: Pick<Account, 'provider' | 'auth'>): boolean {
  return account.provider === 'codex' && account.auth === 'cli';
}

/** The switch's accessible name – with two plan logins, which one it is. */
export function planVoiceSwitchName(account: Pick<Account, 'label'>): string {
  return `${PLAN_VOICE_LABEL}: ${account.label}`;
}
