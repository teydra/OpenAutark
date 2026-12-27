// The model setup's shared sign-in line survives responsive remounts. The browser may finish after the flow times
// out, or the person may retry from the account row. Neither leaves a red line from the old attempt.
// Owns: the current line and which button runs. Never: starts a sign-in or writes account state.
import { effect, signal } from '@preact/signals';
import { accounts } from '../lib/store.ts';
import { isPlanSignedIn, type PlanProvider, type PlanView } from './plan-setup.ts';

/** The line of the running or last finished flow, and which button runs. */
export const planFlow = signal<{ view?: PlanView; running: PlanProvider | null }>({ running: null });

/**
 * A plan's button waits (disabled, the loader) only while its flow installs or starts the sign-in. Once the sign-in waits for
 * the browser it works again: Stanislaus 20.12.2026 closed the browser by accident and wants "wenn ich auf den Button klicke
 * einfach ein neuer Browser aufgeht" – the click starts the flow over and the runtime opens a fresh sign-in.
 */
export function planTileBusy(flow: { view?: PlanView; running: PlanProvider | null }, tile: string): boolean {
  return flow.running === tile && !(flow.view?.provider === tile && flow.view.browser);
}

/**
 * The sign-in refusal an account row shows under its name. 11.12.2026 (a tester, 0.3.52): the stopped line showed twice – on the
 * row and on the card below the buttons, both read from the same signal. The card holds it (it has "Start again"), so the row
 * stays silent while the card shows an error for this account – by tone and account only, so a later change to the card's
 * wording cannot bring the second line back (Vera, #638).
 */
export function rowRefusal(account: { id: string; state: string }, failures: Readonly<Record<string, { message: string }>>, card: PlanView | undefined): string | undefined {
  if (account.state !== 'needs_login') return undefined;
  const message = failures[account.id]?.message;
  if (message === undefined) return undefined;
  return card?.tone === 'error' && card.accountId === account.id ? undefined : message;
}

export function clearPlanSignInError(id: string): void {
  const { view, running } = planFlow.peek();
  if (view?.tone === 'error' && view.accountId === id) planFlow.value = { running };
}

effect(() => {
  const { view, running } = planFlow.value;
  if (running || view?.tone !== 'error') return;
  const entries = accounts.value.filter((entry) => entry.provider === view.provider);
  const target = entries.find((entry) => entry.id === view.accountId);
  if (target ? isPlanSignedIn(target) : entries.some(isPlanSignedIn)) planFlow.value = { running: null };
});
