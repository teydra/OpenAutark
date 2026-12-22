// B-091: a plan sign-in the person finishes on their phone. The runtime starts it "away" when the call comes from a
// device (accounts.login / accounts.add) and returns the page with Codex's one-time code (`code`) or Claude Code's
// `paste`; the PC never gets either, so its CLI keeps opening the PC's browser. The sheet (SignInSheet.tsx) shows it and
// closes itself with a toast once the account works – Codex: its CLI ends on its own after the code was entered on the
// page; Claude Code: the code the page showed, handed back with accounts.loginCode. One opened on an account that
// already worked waits for an accepted code or the person's own close.
// 2.1.110 (Stanislaus 22.12.2026: "ich will aber keinen Code eingeben, ich will, dass es einfach, wenn ich im Browser
// bestätige, dass der Token da ist"): a phone app whose 'status' says signIn:true asks with `returns` (awayAsk). Its sign-in
// has nothing to type: the app opens the page itself and listens where it returns to (native-port.ts 'signin'), and
// sign-in-back.ts hands the page's answer to the PC. A browser or an older app keeps the way with a code, and "Use a code
// instead" changes to it.
// Owns: the open sheet and these steps. Never: logs or keeps a code, or decides account state (the runtime does).

import { effect, signal } from '@preact/signals';
import type { AwaySignIn } from '../../shared/api/methods-providers.ts';
import { returnPoint } from '../../shared/model/sign-in-return.ts';
import { rpc } from '../lib/rpc.ts';
import { accounts } from '../lib/store.ts';
import { pushToast } from '../lib/toasts.ts';
import { nativeCan, sendNative } from '../pwa/native-port.ts';

/**
 * The open sheet: its account, the page, Codex's code; `returns`: confirming in the browser is enough, `confirming`: that
 * answer is on its way to the PC; `failed`: the last Claude Code code was not accepted, or the confirmed sign-in did not finish;
 * `working`: the account already worked when it opened (a switch of login) – only an accepted code or answer or the person closes it.
 */
export interface AwaySheet { id: string; url: string; code?: string; returns?: true; confirming?: true; failed?: true; working?: true }

export const awaySignIn = signal<AwaySheet | null>(null);

export const CODE_FAILED = 'That code did not work – open sign-in again.';
export const RETURN_FAILED = 'The sign-in did not finish – open it again.';

/** The sign-in whose sheet the person closed: it runs on, but its sheet does not come back by itself (sign-in-back.ts). */
let closed: string | undefined;

const usable = (state: string | undefined): boolean => state === 'ok' || state === 'cooling';
const working = (id: string): { working?: true } => (usable(accounts.peek().find((account) => account.id === id)?.state) ? { working: true } : {});

/** What this page adds to accounts.login and accounts.add: its phone app takes the sign-in page's answer itself. */
export function awayAsk(): { returns?: true } {
  return nativeCan('signIn') ? { returns: true } : {};
}

/**
 * Opens the sheet for a sign-in result with `code`, `paste` or `returns`; false: none (the PC's browser has the sign-in).
 * With `returns` the phone app listens for the page's answer and opens the page at once – unless `open` is false (the
 * sheet of a sign-in that already runs, after a reload).
 */
export function openAwaySignIn(id: string, result: { url?: string; signInUrl?: string } & AwaySignIn, open = true): boolean {
  const url = result.url ?? result.signInUrl;
  if (!url || !(result.code || result.paste || result.returns)) return false;
  closed = undefined;
  awaySignIn.value = { id, url, ...(result.code ? { code: result.code } : {}), ...(result.returns ? { returns: true as const } : {}), ...working(id) };
  const point = result.returns ? returnPoint(url) : undefined;
  if (point) sendNative({ t: 'signin', id, url, port: point.port, path: point.path, state: point.state, open });
  return true;
}

/** The person closed the sheet; the sign-in runs on until its time is up. */
export function closeAwaySignIn(): void {
  closed = awaySignIn.peek()?.id;
  awaySignIn.value = null;
}

/** Whether the person closed this sign-in's sheet. */
export const closedAwaySignIn = (id: string): boolean => closed === id;

/** The account works: its sheet closes with a toast. The toast also comes, once, when the person had closed the sheet. */
export function signedIn(id: string): void {
  const sheet = awaySignIn.peek();
  if (sheet?.id !== id && closed !== id) return;
  if (closed === id) closed = undefined;
  if (sheet?.id === id) {
    awaySignIn.value = null;
    if (sheet.returns) sendNative({ t: 'signin.done', id });
  }
  pushToast({ title: `${accounts.peek().find((account) => account.id === id)?.label ?? 'Account'} signed in` });
}

// the sheet closes itself once the account store shows its account working (again)
effect(() => {
  const sheet = awaySignIn.value;
  if (sheet && !sheet.working && usable(accounts.value.find((entry) => entry.id === sheet.id)?.state)) signedIn(sheet.id);
});

/**
 * Claude Code: hands the code from the page to the waiting sign-in. A code that did not work starts a fresh sign-in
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
  if (awaySignIn.peek()?.id === sheet.id) awaySignIn.value = { ...sheet, url: again?.url ?? sheet.url, failed: true };
}

/** "Open sign-in" where confirming is enough: the runtime starts the wait over (or a fresh sign-in, when it ended) and the app opens its page. */
export async function openReturnPage(): Promise<void> {
  const sheet = awaySignIn.peek();
  if (!sheet?.returns || sheet.confirming) return;
  const again = await rpc.call('accounts.login', { id: sheet.id, ...awayAsk() }).catch(() => undefined);
  if (awaySignIn.peek()?.id !== sheet.id) return;
  if (!again || !openAwaySignIn(sheet.id, again)) awaySignIn.value = { ...sheet, failed: true };
}

/** The way with a code for the same account: the person asked for it, or the phone could not listen or open a browser. */
export async function switchToCode(id: string): Promise<void> {
  sendNative({ t: 'signin.done', id });
  const started = await rpc.call('accounts.login', { id }).catch(() => undefined);
  const sheet = awaySignIn.peek();
  if (sheet ? sheet.id !== id : closedAwaySignIn(id)) return; // another sign-in's sheet, or the person closed this one meanwhile
  if (!(started && openAwaySignIn(id, started)) && sheet) awaySignIn.value = { ...sheet, failed: true };
}
