// Feedback 1.1.6: mailboxes signed in with the Google / Microsoft account (SASL XOAUTH2) instead of a password.
// The XOAUTH2 string (Google's documented example), an access token the server refuses fetched fresh once and tried once
// more (IMAP with and without SASL-IR, SMTP send), a refused sign-in that says "sign in again" – never the app-password
// text – and the token refresh's refusal (invalid_grant) as the same state. Password mailboxes: mail-imap, mail-smtp,
// mail-login-series and mail-login-retry, unchanged.
// Owns: these assertions. Never: a real mail server or token endpoint (fakes on 127.0.0.1, a fake fetch).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as net from 'node:net';
import { ImapClient, SIGN_IN_REFUSED, xoauth2 } from '../../../src/runtime/apps/mail/imap.ts';
import { LoginSeries, logIn } from '../../../src/runtime/apps/mail/login-series.ts';
import { connectMail } from '../../../src/runtime/apps/mail/index.ts';
import { sendMail } from '../../../src/runtime/apps/mail/smtp.ts';
import { MailSignIn, signInAgain, type MailSignInDeps } from '../../../src/runtime/apps/mail/sign-in.ts';
import { mailRefusedText } from '../../../src/runtime/apps/texts.ts';
import { readConnectors } from '../../../src/runtime/apps/connectors.ts';
import { ReconnectNeeded, type Connector, type MailTarget, type McpCallResult } from '../../../src/runtime/apps/types.ts';
import { FakeImap, type FakeImapOptions } from '../../fixtures/apps/mail-fake-imap.ts';
import { FakeSmtp } from '../../fixtures/apps/mail-fake-smtp.ts';
import { dataFolder } from './service-fakes.ts';

const connect = (o: { host: string; port: number; socket?: net.Socket }) => o.socket ?? net.connect({ host: '127.0.0.1', port: o.port });
const SOCKETS = { tls: connect, net: connect };
const CLIENT = { clientInfo: { name: 'workforce', version: '0.2.0' } };
const textOf = (r: McpCallResult) => (r.content[0] as { text: string }).text;

/** A signed-in mailbox whose held token is `held` until a fresh one (`fresh`) is asked for; counts the fresh asks. */
function signedIn(imapPort: number, smtpPort: number, held: string, fresh = 'good-token') {
  const asked = { fresh: 0 };
  const target = {
    kind: 'mail', address: 'me@example.com', imap: { host: '127.0.0.1', port: imapPort, tls: 'implicit' }, smtp: { host: '127.0.0.1', port: smtpPort, tls: 'implicit' },
    // the held token stays the stale one: each caller (IMAP, SMTP) has to ask for a fresh one itself
    login: async (renew?: boolean) => {
      if (renew) asked.fresh += 1;
      return { user: 'me@example.com', password: renew ? fresh : held, bearer: true };
    },
    series: new LoginSeries(),
  } as MailTarget;
  return { target, asked };
}

async function imapLogin(opts: FakeImapOptions, held: string, fresh: string, t: { after(fn: () => unknown): void }) {
  const fake = await new FakeImap(opts).start();
  t.after(() => fake.stop());
  const box = signedIn(fake.port, 1, held, fresh);
  const client = await ImapClient.open(box.target.imap, { sockets: SOCKETS, timeoutMs: 3_000 });
  t.after(() => client.destroy());
  const error = await logIn(client, box.target).then(() => undefined, (e: unknown) => e);
  return { fake, error, asked: box.asked };
}

test('the XOAUTH2 initial response: base64 of "user=…^Aauth=Bearer …^A^A" (Google\'s documented example)', () => {
  assert.equal(Buffer.from(xoauth2('me@example.com', 'tok'), 'base64').toString('utf8'), 'user=me@example.com\u0001auth=Bearer tok\u0001\u0001');
  assert.equal(xoauth2('someuser@example.com', 'ya29.vF9dft4qmTc2Nvb3RlckBhdHRhdmlzdGEuY29tCg'),
    'dXNlcj1zb21ldXNlckBleGFtcGxlLmNvbQFhdXRoPUJlYXJlciB5YTI5LnZGOWRmdDRxbVRjMk52YjNSbGNrQmhkSFJoZG1semRHRXVZMjl0Q2cBAQ==');
});

test('IMAP: an expired access token is fetched fresh once and the login tried once more – with and without SASL-IR', async (t) => {
  for (const caps of [undefined, ['IMAP4rev1', 'AUTH=XOAUTH2', 'IDLE']]) {
    const box = await imapLogin(caps ? { caps } : {}, 'old-token', 'good-token', t);
    assert.equal(box.error, undefined);
    assert.deepEqual(box.fake.bearers, ['old-token', 'good-token']);
    assert.equal(box.asked.fresh, 1);
    assert.ok(!box.fake.log.some((line) => /LOGIN|good-token|old-token/.test(line)), 'no password login, no token in the server log');
  }
});

test('IMAP: a sign-in the server keeps refusing says "sign in again", after exactly one fresh try, without the token', async (t) => {
  const box = await imapLogin({}, 'old-token', 'still-bad', t);
  assert.ok(box.error instanceof ReconnectNeeded);
  assert.equal((box.error as Error).message, SIGN_IN_REFUSED);
  assert.doesNotMatch((box.error as Error).message, /password|still-bad|old-token/);
  assert.deepEqual(box.fake.bearers, ['old-token', 'still-bad']);
  assert.equal(box.asked.fresh, 1);
});

test('SMTP: a refused token ends the XOAUTH2 exchange with the empty line and says "sign in again"; a good one sends', async () => {
  const fake = await new FakeSmtp({}).start();
  try {
    const server = { host: '127.0.0.1', port: fake.port, tls: 'implicit' as const };
    const send = (password: string) => sendMail({ server, login: { user: 'me@example.com', password, bearer: true }, from: 'me@example.com', to: ['a@x.org'], raw: Buffer.from('Subject: hi\r\n\r\nx\r\n'), sockets: SOCKETS });
    await assert.rejects(send('old-token'), (e: unknown) => e instanceof ReconnectNeeded && e.message === SIGN_IN_REFUSED);
    assert.ok(fake.dialogue.includes('AUTH XOAUTH2 <hidden>') && fake.dialogue.includes('<empty:true>'));
    assert.deepEqual(await send('good-token'), { accepted: ['a@x.org'], rejected: [] });
    assert.deepEqual(fake.bearers, ['old-token', 'good-token']);
  } finally { await fake.stop(); }
});

test('send tool: IMAP and SMTP each fetch a fresh token once when the held one is refused, and the mail goes out', async () => {
  const imap = await new FakeImap({}).start();
  const smtp = await new FakeSmtp({}).start();
  const box = signedIn(imap.port, smtp.port, 'old-token');
  const conn = await connectMail(box.target, { ...CLIENT, ...SOCKETS, timeoutMs: 3_000 });
  try {
    const result = await conn.callTool('send', { to: 'ann@x.org', subject: 'Hi', text: 'Hallo' });
    assert.equal(textOf(result), 'Sent "Hi" to ann@x.org.');
    assert.deepEqual(smtp.bearers, ['old-token', 'good-token']);
    assert.equal(smtp.mails.length, 1);
    assert.deepEqual(imap.bearers, ['old-token', 'good-token']);
    assert.equal(box.asked.fresh, 2, 'one fresh token for the IMAP login, one for the SMTP send');
  } finally { await conn.close(); await imap.stop(); await smtp.stop(); }
});

test('the token refresh: a new access token kept in memory; a withdrawn sign-in (invalid_grant) means "sign in again"', async () => {
  const calls: string[] = [];
  let answer: { status: number; body: unknown } = { status: 200, body: { access_token: 'access-1', expires_in: 3600 } };
  const deps: MailSignInDeps = {
    env: {}, clock: { now: () => 1_000_000 } as MailSignInDeps['clock'], openExternal: () => undefined,
    secrets: { use: async () => 'refresh-1', hasToken: () => true } as unknown as MailSignInDeps['secrets'],
    fetch: async (url, init) => {
      calls.push(`${init.method} ${url} ${init.body ?? ''}`);
      return { ok: answer.status < 300, status: answer.status, headers: { get: () => null }, text: async () => JSON.stringify(answer.body) };
    },
  };
  const signIn = new MailSignIn(deps);
  assert.equal(await signIn.access('microsoft', 'vault-1'), 'access-1');
  assert.equal(await signIn.access('microsoft', 'vault-1'), 'access-1', 'held, not fetched again');
  assert.equal(calls.length, 1);
  assert.match(calls[0], /^POST https:\/\/login\.microsoftonline\.com\/.*grant_type=refresh_token/);
  assert.match(calls[0], /refresh_token=refresh-1/);
  answer = { status: 400, body: { error: 'invalid_grant' } };
  await assert.rejects(signIn.access('microsoft', 'vault-1', true), (e: unknown) => e instanceof ReconnectNeeded && e.message === signInAgain('microsoft'));
  assert.match(signInAgain('microsoft'), /Microsoft sign-in of this mailbox expired or was withdrawn – sign in again/);
  signIn.close();
});

test('mail.json "signIn": parsed, a wrong value named; its refusal text asks for a new sign-in, not an app password', () => {
  const data = dataFolder();
  data.write('mail.json', { mailboxes: { gmail: { address: 'me@gmail.com', signIn: 'google', password: 'secret://s1' }, odd: { address: 'x@y.org', signIn: 'yahoo', password: 'p' } } });
  const { connectors, problems } = readConnectors(data.dir);
  assert.equal(connectors.find((c) => c.name === 'gmail')?.mail?.signIn, 'google');
  assert.equal(connectors.find((c) => c.name === 'odd')?.mail?.signIn, undefined);
  assert.ok(problems.some((p) => /"odd": "signIn" must be "google" or "microsoft"/.test(p)));
  const gmail = connectors.find((c) => c.name === 'gmail') as Connector;
  const text = mailRefusedText(gmail, SIGN_IN_REFUSED, 2);
  assert.match(text, /Sign the mailbox in again/);
  assert.doesNotMatch(text, /app password/);
  assert.match(mailRefusedText({ ...gmail, mail: { ...gmail.mail!, signIn: undefined } }, 'refused'), /app password/);
});
