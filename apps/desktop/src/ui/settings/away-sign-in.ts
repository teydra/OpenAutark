// B-091: a plan sign-in the person finishes on their phone. The runtime starts it "away" when the call comes from a
// device (accounts.login / accounts.add) and returns the page with a one-time code (`code`: Codex, Copilot CLI) or with
// `paste` (Claude Code, Google's plans); the PC never gets either, so its CLI keeps opening the PC's browser. The sheet
// (SignInSheet.tsx) shows it and closes itself with a toast once the account works – `code`: the CLI ends on its own after
// the code was entered on the page; `paste`: the code the page showed, handed back with accounts.loginCode. One opened on
// an account that already worked waits for an accepted code or the person's own close.
// 3.1.93: that close (X, the phone's Back) is a real cancel – accounts.cancelLogin ends the sign-in, its line goes, and the
// sheet stays away after a restart. Leaving the browser or the app is none.
// 2.1.110 (Stanislaus 22.12.2026: "ich will aber keinen Code eingeben, ich will, dass es einfach, wenn ich im Browser
// bestätige, dass der Token da ist"): a phone app whose 'status' says signIn:true asks with `returns` (awayAsk). Its sign-in
// has nothing to type: the app opens the page itself and listens where it returns to (native-port.ts 'signin'), and
// sign-in-back.ts hands the page's answer to the PC. A browser or an older app keeps the way with a code, and "Use a code
// instead" changes to it. `confirm` (Kimi Code, Grok Build): the page holds its code already, so there it is the same everywhere;
// a phone app whose 'status' says signInPage:true opens that page at once too, over itself, and closes it once the account works.
// Owns: the open sheet, these steps and what this phone remembers of a cancel. Never: logs or keeps a code, or decides account state (the runtime does).

import { effect, signal } from '@preact/signals';
import type { AwaySignIn } from '../../shared/api/methods-providers.ts';
import { returnPoint } from '../../shared/model/sign-in-return.ts';
import { openExternal } from '../lib/platform.ts';
import { connectionFailure } from '../lib/rpc-error.ts';
import { rpc } from '../lib/rpc.ts';
import { accounts } from '../lib/store.ts';
import { pushToast } from '../lib/toasts.ts';
import { nativeCan, sendNative } from '../pwa/native-port.ts';

/**
 * The open sheet: its account, the page, the code to enter there; `confirm`: confirming in the browser is enough; `returns`: it
 * is too, and the phone app takes the page's answer; `confirming`: that answer is on its way to the PC; `failed`: the last
 * code was not accepted, or the confirmed sign-in did not finish;
 * `working`: the account already worked when it opened (a switch of login) – only an accepted code or answer or the person closes it.
 */
export interface AwaySheet { id: string; url: string; code?: string; confirm?: true; returns?: true; confirming?: true; failed?: true; working?: true }

export const awaySignIn = signal<AwaySheet | null>(null);

export const CODE_FAILED = 'That code did not work – open sign-in again.';
export const RETURN_FAILED = 'The sign-in did not finish – open it again.';

/** The sign-ins whose sheet the person closed or opened another over: their sheet does not come back by itself (sign-in-back.ts). */
const closed = new Set<string>();

/**
 * A cancel, kept across a restart for as long as such a sign-in could still run (the runtime's AWAY_MS): by account id its
 * time, and `tell` while the PC has not heard of it. Never a code or an address.
 */
const CANCELLED_KEY = 'wf.signInCancelled';
const CANCELLED_MS = 15 * 60_000;
type Cancelled = Record<string, { at: number; tell?: true }>;
const cancelListeners = new Set<(id: string) => void>();

function cancelled(): Cancelled {
  try {
    const kept = JSON.parse(localStorage.getItem(CANCELLED_KEY) ?? '{}') as Cancelled;
    return Object.fromEntries(Object.entries(kept).filter(([, one]) => Date.now() - one.at < CANCELLED_MS));
  } catch { return {}; } // storage blocked: `closed` holds it for this page
}

/** Writes one entry, or with no `one` removes it; old ones go with every write. */
function remember(id?: string, one?: Cancelled[string]): void {
  const all = cancelled();
  if (id && one) all[id] = one; else if (id) delete all[id];
  try { localStorage.setItem(CANCELLED_KEY, JSON.stringify(all)); } catch { /* storage may be blocked */ }
}

/**
 * Only while connected: a queued call would go out a second time beside tellCancelled, and also after a later start. Only a
 * connection that got lost leaves it to be told again: a PC with an older version refuses the call for good.
 */
function tell(id: string, at: number): void {
  if (rpc.status.peek() !== 'open') return;
  void rpc.call('accounts.cancelLogin', { id }).then(() => true, (error: unknown) => !connectionFailure(error)).then((heard) => {
    if (heard && cancelled()[id]?.at === at) remember(id, { at });
  });
}

function cancelSignIn(id: string): void {
  const at = Date.now();
  remember(id, { at, tell: true });
  tell(id, at);
}

/** The person closed the sheet while a call that may have started this sign-in anew was out: then it is cancelled again (true). */
export function cancelledMeanwhile(id: string): boolean {
  if (!cancelled()[id]) return false;
  cancelSignIn(id);
  return true;
}

/** Tells the PC what it has not heard of yet; on every (re)connect, before anything else goes out (sign-in-back.ts). */
export function tellCancelled(): void {
  remember();
  for (const [id, one] of Object.entries(cancelled())) if (one.tell) tell(id, one.at);
}

/** A new start for this account: the old close is forgotten, and a cancel not yet told is not – it would end the new one. */
export function forgetClosedSignIn(id: string): void {
  closed.delete(id);
  if (cancelled()[id]) remember(id);
}

/** Hears of each cancel: the plan tile's line waits for that account (onboarding/plan-setup.ts). */
export function onAwayCancel(heard: (id: string) => void): () => void {
  cancelListeners.add(heard);
  return () => { cancelListeners.delete(heard); };
}

const usable = (state: string | undefined): boolean => state === 'ok' || state === 'cooling';
const working = (id: string): { working?: true } => (usable(accounts.peek().find((account) => account.id === id)?.state) ? { working: true } : {});

/** Whether the person finishes this sign-in here, in the sheet; otherwise the PC's browser or a window there has it. */
export const isAway = (result: AwaySignIn): boolean => Boolean(result.code || result.paste || result.confirm || result.returns);

/** Whether the phone app opens this sign-in's page itself, over itself: where confirming is enough (an older app only one whose answer it takes). */
export const appOpens = (result: AwaySignIn): boolean => Boolean(result.returns || (result.confirm && nativeCan('signInPage')));

/** What this page adds to accounts.login and accounts.add: its phone app takes the sign-in page's answer itself. */
export function awayAsk(): { returns?: true } {
  return nativeCan('signIn') ? { returns: true } : {};
}

/**
 * Opens the sheet for a sign-in the person finishes here (isAway); false: none.
 * Where confirming is enough the phone app opens the page at once – with `returns` it listens for the page's answer too –
 * unless `open` is false (the sheet of a sign-in that already runs, after a reload).
 */
export function openAwaySignIn(id: string, result: { url?: string; signInUrl?: string } & AwaySignIn, open = true): boolean {
  const url = result.url ?? result.signInUrl;
  if (!url || !isAway(result)) return false;
  const before = awaySignIn.peek();
  if (before && before.id !== id) closed.add(before.id);
  forgetClosedSignIn(id);
  awaySignIn.value = { id, url, ...(result.code ? { code: result.code } : {}), ...(result.confirm ? { confirm: true as const } : {}), ...(result.returns ? { returns: true as const } : {}), ...working(id) };
  const point = result.returns ? returnPoint(url) : undefined;
  if (point) sendNative({ t: 'signin', id, url, port: point.port, path: point.path, state: point.state, open });
  else if (open && appOpens(result)) openSignInPage({ id, url });
  return true;
}

/** Opens a sign-in's page whose answer does not come here: over the phone app, which is in front again once the account works; else in the browser. */
export function openSignInPage({ id, url }: Pick<AwaySheet, 'id' | 'url'>): void {
  if (!nativeCan('signInPage') || !sendNative({ t: 'signin', id, url, open: true })) openExternal(url);
}

/**
 * The person closed the sheet: a cancel. Not while the page's answer is on its way to the PC (`confirming`) – then only the
 * sheet goes and the toast still comes. The PC keeps a sign-in that is already through (runtime sign-in.ts leave()).
 */
export function closeAwaySignIn(): void {
  const sheet = awaySignIn.peek();
  if (!sheet) return;
  closed.add(sheet.id);
  awaySignIn.value = null;
  if (sheet.confirming) return;
  sendNative({ t: 'signin.done', id: sheet.id }); // the app stops listening for this page's answer
  cancelSignIn(sheet.id);
  for (const heard of [...cancelListeners]) heard(sheet.id);
}

/** Whether the person cancelled this account's sign-in and started none since. */
export const cancelledSignIn = (id: string): boolean => Boolean(cancelled()[id]);
/** Whether this sign-in's sheet stays away. */
export const closedAwaySignIn = (id: string): boolean => closed.has(id) || cancelledSignIn(id);
/** Another sign-in's sheet is open: this one ends without its own, with its toast. */
export const besideAwaySignIn = (id: string): void => { closed.add(id); };

/** The account works: its sheet closes with a toast. The toast also comes, once, when the person had closed the sheet. */
export function signedIn(id: string): void {
  const sheet = awaySignIn.peek();
  if (!closed.delete(id) && sheet?.id !== id) return;
  if (sheet?.id === id) awaySignIn.value = null;
  sendNative({ t: 'signin.done', id }); // also for a closed sheet: its page may still lie over the app
  pushToast({ title: `${accounts.peek().find((account) => account.id === id)?.label ?? 'Account'} signed in` });
}

// the sheet closes itself once the account store shows its account working (again)
effect(() => {
  const sheet = awaySignIn.value;
  if (sheet && !sheet.working && usable(accounts.value.find((entry) => entry.id === sheet.id)?.state)) signedIn(sheet.id);
});

/**
 * `paste`: hands the code from the page to the waiting sign-in. A code that did not work starts a fresh sign-in
 * right away, so the next "Open sign-in" tap opens its page directly (a page opened after a wait is blocked by the
 * phone's browser).
 */
export async function submitCode(code: string): Promise<void> {
  const sheet = awaySignIn.peek();
  if (!sheet) return;
  const ok = await rpc.call('accounts.loginCode', { id: sheet.id, code }).then((result) => result.ok, () => false);
  if (ok) return signedIn(sheet.id);
  if (awaySignIn.peek()?.id !== sheet.id) return;
  const again = await rpc.call('accounts.login', { id: sheet.id }).catch(() => undefined);
  if (cancelledMeanwhile(sheet.id)) return;
  if (awaySignIn.peek()?.id === sheet.id) awaySignIn.value = { ...sheet, url: again?.url ?? sheet.url, failed: true };
}

/** "Open sign-in" where confirming is enough: the runtime starts the wait over (or a fresh sign-in, when it ended) and the app opens its page. */
export async function openReturnPage(): Promise<void> {
  const sheet = awaySignIn.peek();
  if (!sheet?.returns || sheet.confirming) return;
  const again = await rpc.call('accounts.login', { id: sheet.id, ...awayAsk() }).catch(() => undefined);
  if (cancelledMeanwhile(sheet.id) || awaySignIn.peek()?.id !== sheet.id) return;
  if (!again || !openAwaySignIn(sheet.id, again)) awaySignIn.value = { ...sheet, failed: true };
}

/** The way with a code for the same account: the person asked for it, or the phone could not listen or open a browser. */
export async function switchToCode(id: string): Promise<void> {
  sendNative({ t: 'signin.done', id });
  if (!awaySignIn.peek() && cancelled()[id]) return; // the app's word about a page came after the person cancelled
  const started = await rpc.call('accounts.login', { id }).catch(() => undefined);
  const sheet = awaySignIn.peek();
  if (cancelledMeanwhile(id) || (sheet ? sheet.id !== id : closedAwaySignIn(id))) return; // the person closed this one meanwhile, or another sheet is open
  if (!(started && openAwaySignIn(id, started)) && sheet) awaySignIn.value = { ...sheet, failed: true };
}
