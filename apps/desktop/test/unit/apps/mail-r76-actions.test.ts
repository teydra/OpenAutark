// Round 76 C, D (runtime/apps/mail/actions.ts): a draft's confirmation says the subject that was saved (one line), and a
// search that loses its newest message to a delete still fills the requested window from the older ones.
// Owns: these checks.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runMailTool } from '../../../src/runtime/apps/mail/actions.ts';
import { parseMessage } from '../../../src/runtime/apps/mail/mime.ts';
import type { MailTarget } from '../../../src/runtime/apps/types.ts';

const target = { address: 'me@example.org' } as MailTarget;

async function draft(subject: string) {
  let raw: Uint8Array = new Uint8Array();
  const mailbox = { special: async () => ({ name: 'Drafts' }), append: async (_: unknown, bytes: Uint8Array) => { raw = bytes; return 'Drafts/1/1'; } };
  const result = await runMailTool({ mailbox, target } as never, 'draft', { to: 'team@example.org', subject, text: 'Please review.\r\nTwo lines.' });
  return { result, saved: parseMessage(Buffer.from(raw)) };
}

test('a draft subject over two lines is confirmed as the one line that was saved', async () => {
  const { result, saved } = await draft('  Price\r\nrevision  ');
  assert.equal(saved.subject, 'Price revision');
  assert.equal((result.structuredContent as { subject: string }).subject, 'Price revision');
  assert.doesNotMatch((result.content[0] as { text: string }).text, /[\r\n]/);
  assert.match(saved.text, /Please review\.\nTwo lines\./);
});

test('an ordinary Unicode subject stays readable', async () => {
  const { result, saved } = await draft('Grüße 📦');
  assert.equal(saved.subject, 'Grüße 📦');
  assert.equal((result.structuredContent as { subject: string }).subject, 'Grüße 📦');
});

/** A mailbox whose search finds `uids` but whose FETCH has no row for the ids in `gone`; `asked` logs each FETCH. */
function searching(uids: number[], gone: Set<number>) {
  const asked: number[][] = [];
  const mailbox = {
    folder: async () => ({ name: 'INBOX' }), select: async () => 1, caps: new Set<string>(), searchUids: async () => [...uids],
    fetch: async (ids: number[]) => {
      asked.push([...ids]);
      return new Map(ids.filter((uid) => !gone.has(uid)).map((uid) => [uid, new Map<string, unknown>([['ENVELOPE', [null, `Order ${uid}`]], ['BODY[]', Buffer.from('\r\nHello')], ['FLAGS', []]])]));
    },
  };
  const search = async (limit: number) => {
    const result = await runMailTool({ mailbox, target } as never, 'search', { limit });
    return (result.structuredContent as { messages: Array<{ subject: string }> }).messages.map((m) => m.subject);
  };
  return { asked, search };
}

test('search replaces a message that vanished by the next older one, newest first', async () => {
  const one = searching([1, 2, 3], new Set([3]));
  assert.deepEqual(await one.search(1), ['Order 2']);
  const two = searching([1, 2, 3, 4], new Set([4]));
  assert.deepEqual(await two.search(2), ['Order 3', 'Order 2']);
});

test('search with nothing missing fetches once and never beyond the limit', async () => {
  const { asked, search } = searching([1, 2, 3], new Set());
  assert.deepEqual(await search(2), ['Order 3', 'Order 2']);
  assert.deepEqual(asked, [[3, 2]]);
});

test('search on a stale list stops after a few rounds', async () => {
  const uids = Array.from({ length: 500 }, (_, i) => i + 1);
  const { asked, search } = searching(uids, new Set(uids));
  assert.deepEqual(await search(1), []);
  assert.ok(asked.length <= 5, `${asked.length} fetches`);
});
