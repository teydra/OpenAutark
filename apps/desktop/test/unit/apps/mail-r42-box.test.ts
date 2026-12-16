// Round 42 A, B, E (runtime/apps/mail/{mailbox,actions}.ts): mail is deleted only where it is – no folder is the Trash
// because a nested one is called so, and a message id names its folder exactly – and a read is never empty. The IMAP
// replies are given at the command boundary, so the listing order and the FETCH rows are exactly these.
// Owns: these checks.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runMailTool } from '../../../src/runtime/apps/mail/actions.ts';
import { Mailbox } from '../../../src/runtime/apps/mail/mailbox.ts';
import type { ImapArg, ImapValue } from '../../../src/runtime/apps/mail/imap-parse.ts';
import type { MailTarget, McpCallResult } from '../../../src/runtime/apps/types.ts';

const folder = (name: string, attrs: string[] = [], delimiter = '/') => ({ type: 'LIST', values: [attrs, delimiter, name] as ImapValue[] });
const row = (...values: ImapValue[]) => ({ type: 'FETCH', values: [['UID', '9', ...values]] as ImapValue[] });

/** A mailbox with these folders (UIDVALIDITY 7) that answers every UID FETCH with `rows`; `log` is what it was asked. */
function fixture(folders: unknown[], rows: unknown[] = []) {
  const log: string[] = [];
  const target = { address: 'me@example.org' } as MailTarget;
  const mailbox = new Mailbox(target);
  const command = async (parts: ImapArg[]) => {
    const op = parts[0] as string;
    log.push(parts.map((p) => (typeof p === 'string' ? p : 'bytes')).join(' '));
    if (op.startsWith('LIST')) return { untagged: folders };
    if (op === 'SELECT') return { code: 'UIDVALIDITY 7', untagged: [] };
    return { untagged: op.startsWith('UID FETCH') ? rows : [] };
  };
  Object.assign(mailbox, { client: { isOpen: true, caps: new Set(['MOVE', 'UIDPLUS']), has: () => false, command } });
  return { log, call: (name: string, args: Record<string, unknown>) => runMailTool({ mailbox, target }, name, args) };
}
const textOf = (r: McpCallResult) => (r.content[0] as { text: string }).text;

test('delete in a nested folder called like the Trash moves to the real Trash, in either listing order', async () => {
  for (const list of [[folder('Projects/Trash'), folder('Trash')], [folder('Trash'), folder('Projects/Trash')]]) {
    const { call, log } = fixture(list);
    const result = await call('delete', { id: 'Projects/Trash/7/9' });
    assert.deepEqual(result.structuredContent, { folder: 'Trash', id: undefined, permanent: false });
    assert.deepEqual(log.filter((l) => l.startsWith('UID')), ['UID MOVE 9 "Trash"']);
  }
});

test('delete is for good in the server-tagged Trash (nested too) and in the Trash of the INBOX namespace', async () => {
  for (const [list, id] of [
    [[folder('Trash'), folder('Mail/Old', ['\\Trash'])], 'Mail/Old/7/9'],
    [[folder('INBOX'), folder('INBOX.Trash', [], '.')], 'INBOX.Trash/7/9'],
    [[folder('INBOX'), folder('INBOX/Trash')], 'INBOX/Trash/7/9'],
  ] as const) {
    const { call } = fixture([...list]);
    assert.equal(textOf(await call('delete', { id })), 'Deleted for good (it was in Trash).', id);
  }
});

test('a message id whose folder is gone is refused before SELECT, never taken for the folder now in that role', async () => {
  const { call, log } = fixture([folder('Deleted Items', ['\\Trash'])]);
  for (const [name, args] of [['delete', {}], ['read', {}], ['move', { folder: 'trash' }], ['mark', { read: true }]] as const) {
    const result = await call(name, { ...args, id: 'Trash/7/9' });
    assert.equal(result.isError, true, `${name}: ${textOf(result)}`);
    assert.match(textOf(result), /out of date .* search again/);
  }
  assert.deepEqual(log, ['LIST "" "*"']);
  assert.equal(textOf(await call('search', { folder: 'trash' })), 'No messages in Deleted Items match.', 'a word a person typed still finds it');
});

test('a flag update beside the body keeps the whole read, whichever row comes first; the last flags count', async () => {
  const body = row('BODY[]<0>', Buffer.from('Subject: Order\r\n\r\nCancel order'), 'FLAGS', []);
  const seen = row('FLAGS', ['\\Seen']);
  for (const [rows, unread] of [[[body, seen], false], [[seen, body], true]] as const) {
    const result = await fixture([folder('INBOX')], [...rows]).call('read', { id: 'INBOX/7/9' });
    const read = result.structuredContent as { text: string; subject: string; unread: boolean };
    assert.deepEqual([read.text, read.subject, read.unread], ['Cancel order', 'Order', unread]);
  }
});

test('a FETCH answer without the body is a message that is gone, not an empty one', async () => {
  const result = await fixture([folder('INBOX')], [row('FLAGS', ['\\Seen'])]).call('read', { id: 'INBOX/7/9' });
  assert.equal(result.isError, true, textOf(result));
  assert.match(textOf(result), /That message is gone/);
});
