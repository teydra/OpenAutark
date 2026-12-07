// "Running now" on Settings › Models (owner 06.12.2026: "You should see much better who is running now"): how many
// turns each account carries on this PC, asked again whenever the live runs change (a turn starts, ends or switches
// its model) – accounts.running, owner-only, since the activity rows phones hear never name the account.
// The last answer stays for the next mount (07.12.2026: a resize remounts the view, and its rows said "Connected" until
// the fresh answer came – the window test saw that on CI); the fresh answer replaces it.
// Owns: the hook (the marker's words: providers.ts runningLabel). Never: guesses an account from a model name.

import { activity } from '../lib/store.ts';
import { can } from '../lib/session.ts';
import { rpc } from '../lib/rpc.ts';
import { useAsync } from './controls.tsx';

/** Running turns per account id; {} where this session may not ask (a phone, an older PC). */
let last: Record<string, number> = {};

export function useAccountsRunning(): Record<string, number> {
  const live = activity.value.map((run) => `${run.runId}:${run.engine ?? ''}:${run.model ?? ''}`).join(',');
  const { data } = useAsync(async () => (can('accounts.running') ? rpc.call('accounts.running') : {}), [live]);
  if (data) last = data;
  return data ?? last;
}
