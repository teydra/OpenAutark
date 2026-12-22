// B-091: a plan sign-in the person finishes on their phone. The runtime starts it "away" when the call comes from a
// device (accounts.login / accounts.add) and returns the page with a one-time code (`code`: Codex, Copilot CLI) or with
// `paste` (Claude Code, Google's plans); the PC never gets either, so its CLI keeps opening the PC's browser. The sheet
// (SignInSheet.tsx) shows it and closes itself with a toast once the account works – `code`: the CLI ends on its own after
// the code was entered on the page; `paste`: the code the page showed, handed back with accounts.loginCode. One opened on
// an account that already worked waits for an accepted code or the person's own close.
// 2.1.110 (Stanislaus 22.12.2026: "ich will aber keinen Code eingeben, ich will, dass es einfach, wenn ich im Browser
// bestätige, dass der Token da ist"): a phone app whose 'status' says signIn:true asks with `returns` (awayAsk). Its sign-in
// has nothing to type: the app opens the page itself and listens where it returns to (native-port.ts 'signin'), and
// sign-in-back.ts hands the page's answer to the PC. A browser or an older app keeps the way with a code, and "Use a code
// instead" changes to it. `confirm` (Kimi Code, Grok Build): the page holds its code already, so there it is the same everywhere;
// a phone app whose 'status' says signInPage:true opens that page at once too, over itself, and closes it once the account works.
// Owns: the open sheet and these steps. Never: logs or keeps a code, or decides account state (the runtime does).

import { effect, signal } from '@preact/signals';
import type { AwaySignIn } from '../../shared/api/methods-providers.ts';
import { returnPoint } from '../../shared/model/sign-in-return.ts';
import { openExternal } from '../lib/platform.ts';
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

/** The sign-ins whose sheet the person closed or opened another over: they run on, but their sheet does not come back by itself (sign-in-back.ts). */
const closed = new Set<string>();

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
  closed.delete(id);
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

/** The person closed the sheet; the sign-in runs on until its time is up. */
export function closeAwaySignIn(): void {
  const sheet = awaySignIn.peek();
  if (sheet) closed.add(sheet.id);
  awaySignIn.value = null;
}

/** Whether this sign-in runs on without its sheet. */
export const closedAwaySignIn = (id: string): boolean => closed.has(id);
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
