// What the account rows and the model setup share: starting an official sign-in and following a terminal sign-in or
// sign-out until it shows (re-checked whenever this window gets focus again, at most 30 min, then a toast), and what
// fixes or removes an account. A Codex or Claude Code sign-in opens the browser itself; a plan's sign-in started from the
// phone opens the sign-in sheet instead (away-sign-in.ts). 16.11.2026: where that page still opened in the PC's pane (its
// answer returns to the PC), the phone's pane sheet opens on it; a terminal or window it opened on the PC says so.
// Owns: these flows and texts. Never: reads or shows tokens, or decides account state (the runtime does).

import type { AwaySignIn } from '../../shared/api/methods-providers.ts';
import { PROVIDER_NAMES, type Account, type ProviderId } from '../../shared/model/providers.ts';
import { people } from '../lib/people.ts';
import { openExternal, platform } from '../lib/platform.ts';
import { rpc } from '../lib/rpc.ts';
import { accounts, forgetSignInFailure } from '../lib/store.ts';
import { askText, confirm } from '../lib/dialog.tsx';
import { pushToast } from '../lib/toasts.ts';
import { clearPlanSignInError } from '../onboarding/plan-status.ts';
import { showOpenedOnPc } from '../workspace/phone-tabs.ts';
import { awayAsk, forgetClosedSignIn, isAway, openAwaySignIn } from './away-sign-in.ts';
import { act } from './controls.tsx';
import { SIGN_IN, signInHint } from './providers.ts';

const RECHECK_FOR_MS = 30 * 60_000;

/** Sign-ins and -outs in a terminal window, which may stay open after they finished. */
export const inTerminal = (provider: ProviderId | undefined) => provider !== undefined && SIGN_IN[provider] === 'terminal';

/** What fixes a 'Sign-in needed' account that has no official sign-in (API key, environment key, server). */
export function repairText(account: Account): string {
  if (account.auth === 'env') return `The key in ${account.envVar} is missing or was rejected – set a valid key and restart Autark, or remove this connection`;
  return account.auth === 'local' ? 'The server rejected this connection – fix its access settings, then remove it and add it again'
    : 'The key is missing or was refused – replace it';
}

/** 10.12.2026 (task 24.4.82): a new key for a connection whose key was refused or is gone – the account keeps its place. */
export async function replaceKey(account: Pick<Account, 'id' | 'label'>): Promise<void> {
  const apiKey = await askText({ title: `Replace key: ${account.label}`, label: 'New API key', body: 'The connection keeps its place.', confirmLabel: 'Replace key', secret: true });
  if (apiKey) await act(() => rpc.call('accounts.update', { id: account.id, apiKey }), 'Could not replace the key');
}

/** What removing an account does (the confirm text); 17.11.2026: it also leaves this company's other PCs, where the account row travels to. */
export function removeText(account: Account, shared = false): string {
  if (account.auth === 'cli' && !noSignIn(account)) return removePlan(account, shared);
  const base = removeWhat(account);
  // an environment key and a local server a PC found never travel
  if (account.detected && account.auth !== 'cli') return base;
  return `${base} It also goes from this company's other PCs.`;
}

/** A plan row nobody signed in: 'needs_login' and no login's e-mail. One signed out here keeps its address, so it can still be removed everywhere. */
const noSignIn = (account: Account) => account.auth === 'cli' && account.state === 'needs_login' && !account.email;

/**
 * 23.12.2026 (CEO): a plan is its person's, so their Remove takes it from all their companies and PCs (accounts/removed-logins.ts);
 * switching it off is for one company. `shared`: an employer's or another CEO's plans show here too, whose Remove stays in this company;
 * then the person's other PCs are not told of one of their own either (remote/plan-offers.ts), so this PC alone signs it out.
 */
function removePlan(account: Account, shared: boolean): string {
  const plan = account.email ?? 'the plan';
  const own = !account.home || account.detected; // the CLI's own sign-in is never ended here
  const goes = shared ? `This company stops using ${plan}, on its other PCs too. If it is your own plan, it also goes from your other companies on this PC${own ? '' : ' and is signed out here'}.`
    : `This removes ${plan} from all your companies${own ? '' : ' and signs it out'}, here and on your other PCs.`;
  const stays = own ? ` The sign-in ${PROVIDER_NAMES[account.provider]} itself has on this PC stays.` : '';
  const off = shared ? '' : ' A PC that is off follows once it is on again; for a lost one, end the sign-in at the provider.';
  return `${goes}${stays}${off} To stop using it in this company only, turn it off instead.`;
}

function removeWhat(account: Account): string {
  if (noSignIn(account)) return 'This company stops using this account. It is not signed in, so there is nothing to sign out. You can add it again under Settings › Models.';
  if (account.auth === 'env') return `Autark stops using the key in ${account.envVar}; the variable itself stays as it is.`;
  if (account.secretId?.startsWith('secret://')) return 'Autark stops using this connection; its key stays in Settings › Secrets.';
  if (account.auth === 'api_key') return 'Autark deletes the stored key and stops using this connection.';
  return account.detected ? 'The server keeps running; Autark stops using it until you add it again under Settings › Models.' : 'The server keeps running; Autark stops using this account.';
}

/** Asks before a connection is removed, with the words of removeText; true when the person confirmed. The account row and the first run's connection row both use it. */
export function confirmRemove(account: Account): Promise<boolean> {
  const shared = people.value.some((person) => person.fromEmployer || (person.role === 'ceo' && !person.owner && person.status !== 'revoked'));
  return confirm({ title: `Remove ${account.label}?`, body: removeText(account, shared), confirmLabel: 'Remove', danger: true });
}

/** The confirm text of "Sign out": it ends the sign-in on this PC, for every company here that uses it; Remove takes the plan from all PCs. */
export function signOutText(account: Account): string {
  return `This signs ${account.email ?? 'this login'} out on this PC, so every company here that uses this sign-in loses it. To stop using it in this company only, turn it off instead.`;
}

const findAccount = (id: string) => accounts.value.find((account) => account.id === id);
const watching = new Map<string, () => void>();

/**
 * After a terminal sign-in or sign-out: whenever this window gets focus again, detection re-checks
 * the account (the runtime checks its open terminal sign-ins first) until the change shows – then a
 * toast – or 30 min passed.
 */
export function recheckOnFocus(id: string, goal: 'in' | 'out'): void {
  watching.get(id)?.();
  const since = Date.now();
  let checking = false;
  const reached = (account: Account) => (goal === 'in' ? account.state === 'ok' || account.state === 'cooling' : account.state === 'needs_login');
  const stop = () => { window.removeEventListener('focus', onFocus); if (watching.get(id) === stop) watching.delete(id); };
  const onFocus = () => void (async () => {
    const before = findAccount(id);
    if (checking) return;
    if (!before || before.state === 'disabled' || Date.now() - since > RECHECK_FOR_MS) return stop();
    checking = true;
    try { if (!reached(before)) await rpc.call('accounts.detect'); } catch { /* the next focus tries again */ } finally { checking = false; }
    const after = findAccount(id);
    if (after && reached(after)) { stop(); pushToast({ title: `${after.label} ${goal === 'in' ? 'signed in' : 'signed out'}` }); }
  })();
  watching.set(id, stop);
  window.addEventListener('focus', onFocus);
}

/** The toast after a sign-in started and, for a terminal sign-in, the re-check on focus; a phone's sign-in opens its sheet. */
export function signInStarted(id: string, provider: ProviderId | undefined, result: { url?: string; signInUrl?: string } & AwaySignIn = {}): void {
  if (openAwaySignIn(id, result)) return;
  pushToast({ title: 'Sign-in started', body: signInHint(provider, platform !== 'desktop') }); // the phone: it opened on the PC
  if (inTerminal(provider)) recheckOnFocus(id, 'in');
}

/** B-051 L4: CLIs whose headless sign-in opens the browser itself (runtime accounts/sign-in.ts) – the page they printed is a link to offer, never a second tab. */
const OPENS_OWN_BROWSER: ReadonlySet<ProviderId> = new Set<ProviderId>(['codex', 'claude']);

/** Starts the official sign-in for an existing account; opens a returned URL that neither the CLI nor the phone's sheet opens, and returns the result. */
export async function startLogin(id: string, provider = findAccount(id)?.provider): Promise<({ started: boolean; url?: string } & AwaySignIn) | undefined> {
  forgetSignInFailure(id);
  clearPlanSignInError(id);
  forgetClosedSignIn(id);
  const result = await act(() => rpc.call('accounts.login', { id, ...awayAsk() }), 'Could not start sign-in');
  if (result?.url && !isAway(result) && !(provider && OPENS_OWN_BROWSER.has(provider))) {
    // 16.11.2026: from the phone the runtime already opened the page in the PC's pane (its answer returns to the PC) – one tab, the sheet shows it
    if (!showOpenedOnPc()) openExternal(result.url);
  }
  if (result?.started) signInStarted(id, provider, result);
  return result;
}
