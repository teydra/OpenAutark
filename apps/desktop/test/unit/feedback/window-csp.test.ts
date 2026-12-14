// 14.12.2026: from 0.3.20 (the window sends its own feedback, e9ae38bb) to 0.3.57 no report written in the desktop
// window ever reached the mailbox – the window's CSP (main/protocols/rules.ts APP_CSP) said connect-src 'self', so the
// page's fetch to Firestore failed as "Failed to fetch", direct.ts read that as "no connection", and the outbox kept the
// report in the window's IndexedDB, trying again forever. The phone page's CSP (runtime/http/static.ts) allowed the
// mailbox, so only phone reports arrived. Owns: every page that sends feedback may reach the host it sends to.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { APP_CSP as WINDOW_CSP } from '../../../src/main/protocols/rules.ts';
import { APP_CSP as PHONE_CSP } from '../../../src/runtime/http/static.ts';
import { generateReceiverKeys } from '../../../src/runtime/feedback/seal.ts';
import { sendReport, type Receiver } from '../../../src/ui/feedback/direct.ts';
import type { OutboxEntry } from '../../../src/ui/feedback/outbox.ts';

/** Whether `csp` lets a page fetch `url` (connect-src, falling back to default-src; 'self' never covers another host). */
function connectAllows(csp: string, url: string): boolean {
  const directives = new Map(csp.split(';').map((part) => part.trim().split(/\s+/)).filter((p) => p[0]).map(([name, ...sources]) => [name!, sources]));
  const sources = directives.get('connect-src') ?? directives.get('default-src') ?? [];
  const { origin, protocol } = new URL(url);
  return sources.some((source) => source === origin || source === '*' || source === `${protocol}` || (source.startsWith('https://*.') && origin.endsWith(source.slice('https://*'.length))));
}

test('the desktop window and the phone page may both reach the mailbox their feedback goes to', async () => {
  const receiver: Receiver = { publicKey: generateReceiverKeys().publicKey, project: 'autark-feedback-7', apiKey: 'AIza-test' };
  const urls: string[] = [];
  const run = (async (url: string) => { urls.push(url); return new Response(null, { status: 200 }); }) as unknown as typeof fetch;
  const entry: OutboxEntry = { clientId: 'fc-csp-0123456789ab', at: 1_700_000_000_000, text: 'hi', where: { view: 'tasks' } as OutboxEntry['where'], client: 'PC window' };
  await sendReport(entry, receiver, run);
  assert.equal(urls.length, 1);
  assert.ok(connectAllows(WINDOW_CSP, urls[0]!), `the desktop window's CSP blocks ${new URL(urls[0]!).origin}: ${WINDOW_CSP}`);
  assert.ok(connectAllows(PHONE_CSP, urls[0]!), `the phone page's CSP blocks ${new URL(urls[0]!).origin}: ${PHONE_CSP}`);
});

test('the check itself: connect-src \'self\' does not reach Google', () => {
  assert.equal(connectAllows("default-src 'self'; connect-src 'self'", 'https://firestore.googleapis.com/v1/x'), false);
  assert.equal(connectAllows("connect-src 'self' https://firestore.googleapis.com", 'https://firestore.googleapis.com/v1/x'), true);
});
