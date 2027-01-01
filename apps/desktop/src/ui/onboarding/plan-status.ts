// The model setup's shared sign-in line survives responsive remounts. The browser may finish after the flow times
// out, or the person may retry from the account row. Neither leaves a red line from the old attempt.
// Owns: the current line, which button runs and which wait their turn. Never: starts a sign-in or writes account state.
import { effect, signal } from '@preact/signals';
import { accounts } from '../lib/store.ts';
import { isPlanSignedIn, type PlanProvider, type PlanView } from './plan-setup.ts';

/** The line of the running or last finished flow, which button runs, and the plans picked after it, in their order (plan-queue.ts). */
export interface PlanFlowState { view?: PlanView; running: PlanProvider | null; queued?: readonly PlanProvider[] }
export const planFlow = signal<PlanFlowState>({ running: null });

/**
 * A plan's button waits (disabled, the loader) only while its flow installs or starts the sign-in. Once the sign-in waits for
 * the browser it works again: Stanislaus 20.12.2026 closed the browser by accident and wants "wenn ich auf den Button klicke
 * einfach ein neuer Browser aufgeht" – the click starts the flow over and the runtime opens a fresh sign-in.
 */
export function planTileBusy(flow: PlanFlowState, tile: string): boolean {
  return flow.running === tile && !(flow.view?.provider === tile && flow.view.browser);
}

/**
 * What a picked plan's tile says until its turn: 'next' while the running one installs (nothing to press), 'now' once that one
 * only waits for its browser – a press then starts this plan beside it.
 */
export function planTileTurn(flow: PlanFlowState, tile: string): 'next' | 'now' | undefined {
  if (!flow.running || !flow.queued?.some((one) => one === tile)) return undefined;
  return planTileBusy(flow, flow.running) ? 'next' : 'now';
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
  return cardSays(account, card) ? undefined : message;
}

/** The card's line under the buttons already says what is wrong with this account: its row does not say it again. */
export const cardSays = (account: { id: string }, card: PlanView | undefined): boolean => card?.tone === 'error' && card.accountId === account.id;

/** A plan the test question found refused: seen switched off, so switched on again ends its line (the account's event may come after the answer). */
let heldSeen: string | undefined;

/** Whether what the red line says is over. */
function errorOver(view: PlanView): boolean {
  const entries = accounts.value.filter((entry) => entry.provider === view.provider);
  const target = entries.find((entry) => entry.id === view.accountId);
  if (!view.refused) return target ? isPlanSignedIn(target) : entries.some(isPlanSignedIn);
  if (!target) return true; // removed
  if (view.refused === 'check') return target.state === 'ok' || target.state === 'cooling'; // upgraded
  if (target.hold) heldSeen = target.id;
  return heldSeen === target.id && target.enabled;
}

export function clearPlanSignInError(id: string): void {
  const { view, ...rest } = planFlow.peek();
  if (view?.tone === 'error' && view.accountId === id) planFlow.value = rest;
}

effect(() => {
  const { view, running } = planFlow.value;
  if (running || view?.tone !== 'error') return;
  if (!errorOver(view)) return;
  heldSeen = undefined;
  planFlow.value = { running: null };
});
