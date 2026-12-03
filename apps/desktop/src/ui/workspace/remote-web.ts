// Pure helpers of the remote website tab (RemoteWebTab.tsx, B-076): the feed key of a tab on a PC and the call target
// it stands for (no device: this PC), which remote problems can replace the picture, and the rule that says
// the same input failure only once in a while. Konrad 24.11.2026 (Stanislaus: red banners on every short drop): a drop of this window's
// connection keeps the last picture and shows nothing here – the status line's one quiet line says it after 5 s – and
// what the person does meanwhile is held in order and sent once the connection is back (rpc.ts, up to QUEUE_LIMIT_MS).
// Owns: these helpers. Never: renders, calls the runtime or keeps input.

import { connectionFailure, errorText } from '../lib/rpc-error.ts';

/** The feed key of `tab` on `device` (device ids never hold a '|'). */
export const remoteKey = (device: string, tab: string): string => `${device}|${tab}`;

/** The side.* target of a feed key; an empty device means this PC (no `device` sent). */
export function remoteTarget(key: string): { device?: string; tab: string } {
  const at = key.indexOf('|');
  const device = at > 0 ? key.slice(0, at) : '';
  const tab = key.slice(at + 1);
  return device ? { device, tab } : { tab };
}

/** True when `text` should be said now: it differs from the last one said, or that was `ms` or more ago. */
export function sayOnce(ms: number, now: () => number = Date.now): (text: string) => boolean {
  let last = { text: '', at: Number.NEGATIVE_INFINITY };
  return (text) => {
    const at = now();
    if (text === last.text && at - last.at < ms) return false;
    last = { text, at };
    return true;
  };
}

/** A problem only shows after it stood this long (Konrad 24.11.2026: a drop under 5 s shows nothing; the last picture stays). */
export const PROBLEM_GRACE_MS = 5000;

/**
 * The problem the far side reports (a failed pull's text, the page's own error) – but not this window's own connection
 * going away (connectionFailure: the status line's one connection line says that, and the pulls start again on reconnect).
 */
export function farProblem(error: string | null | undefined, pageError?: string | null): string | null {
  if (error && !connectionFailure(error)) return error;
  return pageError || null;
}

/**
 * The line of an agent's browser view (BrowserLive.tsx): the feed's failed pull, the page's own error or the last input
 * failure – but never "Connection to the runtime was lost." or "… nothing was sent." (Konrad 3.12.2026: it said the same
 * drop a second time, in the view, beside the status line's one line; after a reconnect it would even outlive the drop).
 * Any other failure of the same three keeps its words. The page's own error (state.error) is held to the same rule:
 * the runtime only sets it from its own texts (browser/view.ts, side-view.ts) and never from this window's connection,
 * so it cannot carry the drop today – but should one ever repeat it, it would say the drop a second time, and a short or
 * long drop would look the same to the view.
 */
export function browserProblem(error: string | null | undefined, pageError?: string | null, inputError?: string | null): string | null {
  const own = (text: string | null | undefined): string | null => (text && !connectionFailure(text) ? text : null);
  return own(error) ?? own(pageError) ?? own(inputError);
}

/**
 * Where a failed input of an agent's browser view goes (BrowserLive.tsx). browserProblem keeps the drop out of the view's
 * line, so a connection failure must not end there: it goes to `away` – toasts.ts toastError, the way RemoteWebTab.tsx
 * reports it – where 'unsent' (nothing went out after QUEUE_LIMIT_MS) is said once in the quiet toast when the connection
 * is back and 'lost' says nothing more. Any other failure becomes the view's line, in its own words.
 */
export function inputFailure(error: unknown, line: (text: string) => void, away: (error: unknown) => void): void {
  if (connectionFailure(error)) away(error);
  else line(errorText(error));
}
