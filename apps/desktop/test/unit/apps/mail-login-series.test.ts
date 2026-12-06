// R64 review: a wrong mailbox password must not lock the mailbox at its provider (many lock or block after ~5 failures).
// Every IMAP login of a mailbox goes through its login series: at most LOGIN_BUDGET refused login commands (PLAIN and
// LOGIN counted apart), the LOGIN fallback only on a series' first refusal, never after [ALERT] / [CONTACTADMIN], the
// method that worked is the only one used after; apps.reconnect gets one more command at most once per GRANT_GAP_MS.
// Owns: these assertions. Never: a real mail server (the fake IMAP server on 127.0.0.1 counts the login commands).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as net from 'node:net';
import { ImapClient } from '../../../src/runtime/apps/mail/imap.ts';
import { GRANT_GAP_MS, LOGIN_BUDGET, LoginSeries, LoginsSpent, logIn } from '../../../src/runtime/apps/mail/login-series.ts';
import { ReconnectNeeded, type MailTarget } from '../../../src/runtime/apps/types.ts';
import { LOGIN_RETRIES, MailUpkeep } from '../../../src/runtime/apps/mail-upkeep.ts';
import { FakeImap, type FakeImapOptions } from '../../fixtures/apps/mail-fake-imap.ts';

const sockets = { tls: (o: { host: string; port: number }) => net.connect({ host: o.host, port: o.port }), net: (o: { host: string; port: number }) => net.connect({ host: o.host, port: o.port }) };
const LOGINS = /^(AUTHENTICATE|LOGIN) <hidden>$/;

async function mailbox(opts: FakeImapOptions, password: string, t: { after(fn: () => unknown): void }) {
  const fake = await new FakeImap(opts).start();
  t.after(() => fake.stop());
  let now = 1_000_000;
  const series = new LoginSeries(() => now);
  const target = {
    kind: 'mail', address: 'me@example.com', imap: { host: '127.0.0.1', port: fake.port, tls: 'implicit' }, smtp: { host: '127.0.0.1', port: 1, tls: 'implicit' },
    login: async () => ({ user: 'me@example.com', password }), series,
  } as MailTarget;
  /** One login on a fresh connection, as the tool connection, the upkeep and the watcher each make one. */
  const attempt = async (): Promise<unknown> => {
    const client = await ImapClient.open(target.imap, { sockets, timeoutMs: 3_000 });
    try { await logIn(client, target); return undefined; } catch (error) { return error; } finally { client.destroy(); }
  };
  return { fake, series, attempt, logins: () => fake.log.filter((line) => LOGINS.test(line)), later: (ms: number) => { now += ms; } };
}

test('a password that is always wrong: at most 4 refused login commands reach the server, whoever logs in and how often', async (t) => {
  const box = await mailbox({}, 'wrong-123', t);
  const first = await Promise.all([box.attempt(), box.attempt(), box.attempt()]); // tool connection, upkeep, watcher at once
  for (let i = 0; i < 7; i++) await box.attempt(); // the upkeep's tries again, the watcher's, agents' calls
  assert.ok(box.logins().length <= LOGIN_BUDGET);
  assert.deepEqual(box.logins(), ['AUTHENTICATE <hidden>', 'LOGIN <hidden>', 'AUTHENTICATE <hidden>', 'AUTHENTICATE <hidden>'], 'the fallback only on the first refusal');
  assert.ok(first.every((error) => error instanceof ReconnectNeeded));
  const stopped = await box.attempt();
  assert.ok(stopped instanceof LoginsSpent);
  assert.match((stopped as Error).message, /refused the login \(server: "\[AUTHENTICATIONFAILED\] Invalid credentials"\)\. Autark stopped after 4 refused logins so the provider does not lock the mailbox; apps\.reconnect tries once more\.$/);
  assert.ok(!(stopped as Error).message.includes('wrong-123'));

  box.series.grant(); // apps.reconnect
  await box.attempt();
  assert.equal(box.logins().length, LOGIN_BUDGET + 1, 'one more command, no fallback');
  box.series.grant();
  const soon = await box.attempt();
  assert.equal(box.logins().length, LOGIN_BUDGET + 1, 'a second reconnect within 10 min reaches nothing');
  assert.match((soon as Error).message, /apps\.reconnect tries once more from \d\d:\d\d\.$/);
  box.later(GRANT_GAP_MS);
  box.series.grant();
  await box.attempt();
  assert.equal(box.logins().length, LOGIN_BUDGET + 2);
});

test('the method that worked is the only one used after; a login that works ends the series', async (t) => {
  const box = await mailbox({ refusePlain: true }, 'app-pass', t);
  assert.equal(await box.attempt(), undefined);
  assert.equal(await box.attempt(), undefined);
  assert.deepEqual(box.logins(), ['AUTHENTICATE <hidden>', 'LOGIN <hidden>', 'LOGIN <hidden>']);
  assert.equal(box.series.refused, 0);
});

test('no LOGIN fallback after [CONTACTADMIN] or an [ALERT]; the alert text comes along, clipped', async (t) => {
  const admin = await mailbox({ refusal: '[CONTACTADMIN] Call support' }, 'wrong-123', t);
  const refused = await admin.attempt();
  assert.ok(refused instanceof ReconnectNeeded);
  assert.deepEqual(admin.logins(), ['AUTHENTICATE <hidden>']);
  assert.match((refused as Error).message, /\[CONTACTADMIN\] Call support/);

  const alert = await mailbox({ alert: 'Too many failed logins, wait 15 minutes' }, 'wrong-123', t);
  const warned = await alert.attempt();
  assert.deepEqual(alert.logins(), ['AUTHENTICATE <hidden>']);
  assert.match((warned as Error).message, /\[ALERT\] Too many failed logins/);
});

test('upkeep: a spent login budget says signin at once, also while a try again waits', async () => {
  const timers: Array<{ done: boolean }> = [];
  const signIns: number[] = [];
  const connector = { id: 'hello', name: 'hello', transport: 'mail', enabled: true, fingerprint: 'f', mail: { address: 'me@example.com', password: 'secret://pw' } };
  const u = new MailUpkeep({
    timers: { set: () => { const t = { done: false }; timers.push(t); return t; }, clear: (t) => { (t as { done: boolean }).done = true; } },
    connections: { use: (async () => undefined) as never, close: async () => undefined },
    stopped: () => false, connected: () => connector as never, needsSignIn: (_id, _reason, tries) => { signIns.push(tries); },
    track: () => undefined,
  });
  u.refused('hello', new ReconnectNeeded('refused'));
  assert.equal(timers.filter((x) => !x.done).length, 1);
  u.refused('hello', new LoginsSpent('stopped'));
  assert.deepEqual(signIns, [2]);
  assert.ok(signIns[0] <= LOGIN_RETRIES + 1);
  assert.equal(timers.filter((x) => !x.done).length, 0, 'the waiting try again ends');
});
