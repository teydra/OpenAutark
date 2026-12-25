// One request of a live measurement to the ChatGPT-plan endpoint, sent the way the app sends it (engines/lean-codex.ts).
// 23.12.2026: two measurements ran on one login at once, the server refused 62 of 80 sentences with HTTP 429, and they stood in the
// result as failed. So a refused request waits and is asked again; the wait is no part of the answer's time.
// Never prints a token or an account id.

import type { LoginToken } from '../../src/runtime/calls/voice/login-token.ts';
import { LEAN_URL } from '../../src/runtime/engines/lean-codex.ts';

const WAITS_MS = [5_000, 15_000, 30_000, 60_000, 60_000];

/** The answer's raw stream, how long that one request took, and how long was waited before it. */
export async function planAsk(login: LoginToken, body: string, timeoutMs = 15_000, waits: readonly number[] = WAITS_MS): Promise<{ text: string; ms: number; waitedMs: number }> {
  let waitedMs = 0;
  for (let refused = 0; ; refused++) {
    const started = performance.now();
    const response = await fetch(LEAN_URL, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeoutMs), body,
      headers: { Authorization: `Bearer ${login.token}`, 'chatgpt-account-id': login.accountId, 'Content-Type': 'application/json', Accept: 'text/event-stream', originator: 'autark' },
    });
    const text = await response.text();
    if (response.ok) return { text, ms: performance.now() - started, waitedMs };
    const wait = response.status === 429 ? waits[refused] : undefined;
    if (wait === undefined) throw new Error(`HTTP ${response.status}`);
    console.log(`(refused with HTTP 429, asked again in ${wait / 1000} s)`);
    await new Promise((resolve) => setTimeout(resolve, wait));
    waitedMs += wait;
  }
}