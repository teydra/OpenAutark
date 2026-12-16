// Round 42 C, D, J: a reply target, an outbound address and a search date are never guessed.
// The real tool code runs; only the IMAP command boundary is replaced. Nothing reaches a network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runMailTool } from '../../../src/runtime/apps/mail/actions.ts';
import { searchDate } from '../../../src/runtime/apps/mail/imap-parse.ts';
import { Mailbox } from '../../../src/runtime/apps/mail/mailbox.ts';
import { replyRecipients } from '../../../src/runtime/apps/mail/mime-build.ts';
import { parseAddressList } from '../../../src/runtime/apps/mail/mime-text.ts';
import { parseMessage } from '../../../src/runtime/apps/mail/mime.ts';

const own = 'me@example.org';
const mail = (...lines: string[]): Buffer => Buffer.from(`${lines.join('\r\n')}\r\n\r\nCosts`);

/** The mail tool on a fake IMAP connection; `sends` counts the SMTP sign-ins it asked for. */
function fixture(message: Buffer = Buffer.alloc(0)) {
  const commands: string[] = [];
  let sends = 0;
  const target = { address: own, smtp: { host: 'smtp.invalid' }, login: async () => { sends++; throw new Error('no SMTP in this test'); } };
  const mailbox = new Mailbox(target as never);
  (mailbox as unknown as { client: unknown }).client = {
    isOpen: true, caps: new Set(['MOVE', 'UIDPLUS']), has: () => false,
    command: async (parts: unknown[]) => {
      const op = String(parts[0]);
      commands.push(op);
      if (op.startsWith('LIST')) return { untagged: ['INBOX', 'Drafts'].map((name) => ({ type: 'LIST', values: [[], '/', name] })) };
      if (op === 'SELECT') return { code: 'UIDVALIDITY 7', untagged: [] };
      if (op.startsWith('UID FETCH')) return { untagged: [{ type: 'FETCH', values: [['UID', '9', 'BODY[]<0>', message, 'FLAGS', []]] }] };
      return { untagged: [] };
    },
  };
  return {
    sends: () => sends,
    ran: (start: string) => commands.some((c) => c.startsWith(start)),
    call: async (name: string, args: Record<string, unknown>) => {
      const result = await runMailTool({ mailbox, target: target as never }, name, args);
      return { error: !!result.isError, text: (result.content[0] as { text: string }).text };
    },
  };
}

test('C: a reply falls back to the original recipients only for a mail that is provably my own', () => {
  const to = (...headers: string[]) => replyRecipients(parseMessage(mail(...headers, 'To: me@example.org, staff@example.org')), own, false).to.map((a) => a.address);
  assert.deepEqual({
    noSender: to('Subject: Budget'),
    unusableSender: to('From: undisclosed'),
    senderAsksForMyAddress: to('From: anna@example.org', 'Reply-To: me@example.org'),
    mySentMail: to('From: Me <ME@example.org>'),
    mySentMailReplyToMe: to('From: me@example.org', 'Reply-To: me@example.org'),
    mySentMailOtherReplyTo: to('From: me@example.org', 'Reply-To: desk@example.org'),
    anna: to('From: anna@example.org'),
  }, {
    noSender: [],
    unusableSender: [],
    senderAsksForMyAddress: [],
    mySentMail: ['staff@example.org'],
    mySentMailReplyToMe: ['staff@example.org'],
    mySentMailOtherReplyTo: ['desk@example.org'],
    anna: ['anna@example.org'],
  });
});

test('C: the reply tool refuses a message without a sender before anything is sent', async () => {
  const { call, sends } = fixture(mail('To: me@example.org, staff@example.org', 'Subject: Budget'));
  for (const all of [false, true]) {
    assert.deepEqual(await call('reply', { id: 'INBOX/7/9', text: 'Fine', all }).catch((e: Error) => e.message), { error: true, text: 'The message has no address to reply to.' });
  }
  assert.equal(sends(), 0);
});

test('D: an outbound address list with one bad item builds no message', async () => {
  const bad = [
    'anna@example.org, bob',
    'anna@example.org; bob',
    'anna@example.org, Bob <bob>',
    'anna@example.org, Bob <>',
    'anna@example.org, "bob',
    'bob@example.org Anna <anna@example.org>',
    'Bob <bob@example.org> Anna <anna@example.org>',
    'anna@example.org: bob@example.org',
  ];
  const calls: Array<[string, Record<string, unknown>, string]> = [
    ...bad.map((to): [string, Record<string, unknown>, string] => ['draft', { to }, 'to']),
    ['send', { to: ['anna@example.org', 'anna@example.org, bob'] }, 'to'],
    ['send', { to: 'anna@example.org', cc: 'carl@example.org, bob' }, 'cc'],
    ['send', { to: 'anna@example.org', bcc: 'carl@example.org, bob' }, 'bcc'],
  ];
  const got: string[] = [];
  const expected: string[] = [];
  for (const [name, args, key] of calls) {
    const { call, ran, sends } = fixture();
    const r = await call(name, { ...args, subject: 'Trip', text: 'When?' }).catch((e: Error) => ({ text: e.message }));
    got.push(`${name} ${JSON.stringify(args[key])}: ${r.text}${ran('APPEND') ? ' [APPEND]' : ''}${sends() ? ' [SMTP]' : ''}`);
    expected.push(`${name} ${JSON.stringify(args[key])}: ${key} has something that is not an email address.`);
  }
  assert.deepEqual(got, expected);
});

test('D: valid lists still compose, and incoming headers stay tolerant', async () => {
  const good = '"Doe, John" <john@example.org>, anna@example.org (Anna), team: a@example.org, b@example.org;, "c@example.org" <d@example.org>, e@example.org <e@example.org>, "F <old>" <f@example.org>,';
  const { call, ran } = fixture();
  const r = await call('draft', { to: good, subject: 'Trip', text: 'When?' });
  assert.equal(r.error, false, r.text);
  assert.ok(ran('APPEND'));
  assert.deepEqual(parseAddressList(good).map((a) => a.address), ['john@example.org', 'anna@example.org', 'a@example.org', 'b@example.org', 'd@example.org', 'e@example.org', 'f@example.org']);
  assert.deepEqual(parseAddressList('anna@example.org, bob, Bob <bob@example.org> Carl <carl@example.org>'), [{ address: 'anna@example.org' }, { name: 'Bob <bob@example.org> Carl', address: 'carl@example.org' }]);
});

test('J: an impossible search date is refused, not moved into the next month', async () => {
  assert.deepEqual(['2026-02-29', '2026-04-31', '2028-02-29', '2026-10-29'].map(searchDate), [undefined, undefined, '29-Feb-2028', '29-Oct-2026']);
  const { call, ran } = fixture();
  for (const key of ['since', 'before']) {
    assert.deepEqual(await call('search', { [key]: '2026-02-29' }), { error: true, text: `${key} must be a date like 2026-10-29.` });
  }
  assert.equal(ran('UID SEARCH'), false);
});

test('J: only YYYY-MM-DD is a search date – other spellings are read in local time and move a day', () => {
  assert.deepEqual(['2026-10-9', '2026-2-29', 'October 29 2026', '2026-10-29T23:00', ''].map(searchDate), [undefined, undefined, undefined, undefined, undefined]);
});
