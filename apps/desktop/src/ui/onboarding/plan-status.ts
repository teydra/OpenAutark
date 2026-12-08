// The model setup's shared sign-in line survives responsive remounts. The browser may finish after the flow times
// out, or the person may retry from the account row. Neither leaves a red line from the old attempt.
// Owns: the current line and which button runs. Never: starts a sign-in or writes account state.
import { effect, signal } from '@preact/signals';
import { accounts } from '../lib/store.ts';
import { isPlanSignedIn, type PlanProvider, type PlanView } from './plan-setup.ts';

/** The line of the running or last finished flow, and which button runs. */
export const planFlow = signal<{ view?: PlanView; running: PlanProvider | null }>({ running: null });

export function clearPlanSignInError(id: string): void {
  const { view, running } = planFlow.peek();
  if (view?.tone === 'error' && view.accountId === id) planFlow.value = { running };
}

effect(() => {
  const view = planFlow.value.view;
  if (view?.tone !== 'error' || !view.accountId) return;
  const account = accounts.value.find((entry) => entry.id === view.accountId);
  if (account && isPlanSignedIn(account)) clearPlanSignInError(account.id);
});
