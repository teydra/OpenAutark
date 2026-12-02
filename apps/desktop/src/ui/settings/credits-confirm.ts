// 02.12.2026 (task_52zcqqxn, words and layout by Mika): the question before "Let the AI set it up" (ApiCredits.tsx) hands the
// manager a to-do with steps that cannot be undone. In Demo Workshop a test click led to two organisation links, one of them
// with another signed-in account. The person says yes first, knowing what happens and with which account. The dialog is
// `careful` (lib/dialog.tsx): Cancel has the focus, the yes has no primary colour, and at a narrow width the buttons stack.
// A plan without monthly API credits (Pro: a key as reserve) links no organisation, so its question names only the key.
// Owns: these words. Never: calls the runtime or decides for the person.

import type { Account } from '../../shared/model/providers.ts';

export const SETUP_CONFIRM_TITLE = 'Link your Anthropic Console organisation?';
export const SETUP_CONFIRM_BODY = "The AI will sign in to Anthropic in your browser, link your Console organisation to this plan and create an API key called 'Autark'. Autark stores the key encrypted. Anthropic can't undo the link.";
export const SETUP_CONFIRM_LABEL = 'Link and create key';

export interface SetupConfirm { title: string; body: string; note?: string; confirmLabel: string; careful: true }

/** The confirm() options for this plan (`monthly`: it has monthly API credits); the account is named when the plan knows its e-mail. */
export function setupConfirm(account: Pick<Account, 'email'>, monthly: boolean): SetupConfirm {
  const email = account.email?.trim();
  const words = monthly
    ? { title: SETUP_CONFIRM_TITLE, body: SETUP_CONFIRM_BODY, confirmLabel: SETUP_CONFIRM_LABEL }
    : { title: 'Create an Anthropic API key?', body: "The AI will sign in to Anthropic in your browser and create an API key called 'Autark'. Autark stores the key encrypted. The key is billed per use.", confirmLabel: 'Create key' };
  return { ...words, careful: true, ...(email ? { note: `Account: ${email}` } : {}) };
}
