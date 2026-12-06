// R64: a refused mailbox login is not final at once. The IMAP client falls back from a refused AUTHENTICATE PLAIN to
// LOGIN (encrypted connections only, never with LOGINDISABLED) and names the server's reason, never the password; the
// upkeep tries a refused login again after 1, 2, 4 min before the connector says 'signin' with that reason; the state
// line names apps.reconnect, and the apps.reconnect tool connects the named (or the only stuck) connector again.
// Owns: these assertions. Never: a real mail server (the fake IMAP server on 127.0.0.1, fake timers and connections).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as net from 'node:net';
import { ImapClient } from '../../../src/runtime/apps/mail/imap.ts';
import { LOGIN_RETRIES, MailUpkeep } from '../../../src/runtime/apps/mail-upkeep.ts';
import { mailRefusedText } from '../../../src/runtime/apps/texts.ts';
import { mailRefusedLine } from '../../../src/runtime/apps/tools-result.ts';
import { McpTransportError, ReconnectNeeded, type Connector } from '../../../src/runtime/apps/types.ts';
import { appsTools, pickConnector } from '../../../src/runtime/tools/builtin/apps.ts';
import type { ConnectedApp } from '../../../src/shared/model/apps.ts';
import { FakeImap, type FakeImapOptions } from '../../fixtures/apps/mail-fake-imap.ts';

const sockets = { tls: (o: { host: string; port: number }) => net.connect({ host: o.host, port: o.port }), net: (o: { host: string; port: number }) => net.connect({ host: o.host, port: o.port }) };

async function login(opts: FakeImapOptions, password: string): Promise<{ log: string[]; error?: unknown }> {
  const fake = await new FakeImap(opts).start();
  try {
    const client = await ImapClient.open({ host: '127.0.0.1', port: fake.port, tls: 'implicit' }, { sockets, timeoutMs: 3_000 });
    try { await client.login('me@example.com', password, { fallback: true }); return { log: fake.log }; }
    catch (error) { return { log: fake.log, error }; }
    finally { client.destroy(); }
  } finally { await fake.stop(); }
}

test('IMAP login: a refused AUTHENTICATE PLAIN is tried once with LOGIN; both refused name the server reason, not the password', async () => {
  const ok = await login({ refusePlain: true }, 'app-pass');
  assert.equal(ok.error, undefined);
  assert.deepEqual(ok.log.filter((line) => /LOGIN|AUTHENTICATE/.test(line)), ['AUTHENTICATE <hidden>', 'LOGIN <hidden>']);

  const refused = await login({ refusePlain: true }, 'wrong-secret-123');
  assert.ok(refused.error instanceof ReconnectNeeded);
  const message = (refused.error as Error).message;
  assert.match(message, /refused the login \(server: "\[AUTHENTICATIONFAILED\] Invalid credentials"\)/);
  assert.ok(!message.includes('wrong-secret-123'));

  const disabled = await login({ refusePlain: true, caps: ['IMAP4rev1', 'SASL-IR', 'AUTH=PLAIN', 'LOGINDISABLED'] }, 'app-pass');
  assert.ok(disabled.error instanceof ReconnectNeeded, 'LOGINDISABLED: no plain LOGIN after the refusal');
  assert.ok(!disabled.log.includes('LOGIN <hidden>'));
});

const box: Connector = { id: 'hello', name: 'hello', transport: 'mail', enabled: true, fingerprint: 'f', mail: { address: 'me@example.com', password: 'secret://pw' } } as Connector;

function upkeep(results: Array<'ok' | 'refused' | 'down'>) {
  const timers: Array<{ fn: () => void; ms: number; done: boolean }> = [];
  const signIns: Array<{ reason: string; tries: number }> = [];
  const work: Promise<unknown>[] = [];
  let status: 'ok' | 'signin' = 'ok';
  let opens = 0;
  const u = new MailUpkeep({
    timers: { set: (fn, ms) => { const t = { fn, ms, done: false }; timers.push(t); return t; }, clear: (t) => { (t as { done: boolean }).done = true; } },
    connections: {
      use: (async () => {
        const next = results[opens++] ?? 'ok';
        if (next === 'refused') throw new ReconnectNeeded('The mail server refused the login (server: "[AUTHENTICATIONFAILED] busy").');
        if (next === 'down') throw new McpTransportError('down', false);
        return undefined;
      }) as never,
      close: async () => undefined,
    },
    stopped: () => false,
    connected: () => (status === 'ok' ? box : undefined),
    needsSignIn: (_id, reason, tries) => { signIns.push({ reason, tries }); status = 'signin'; },
    track: (p) => { work.push(p); },
    onNewMail: () => undefined,
  });
  const settle = async () => { while (work.length) await work.shift(); };
  const fire = async () => { const t = timers.find((x) => !x.done); assert.ok(t, 'a try again is set'); t.done = true; t.fn(); await settle(); return t.ms; };
  return { u, timers, signIns, settle, fire, opens: () => opens, status: () => status };
}

test('upkeep: a refused login is tried again after 1, 2, 4 min, then the connector says signin with the reason', async () => {
  const h = upkeep(['refused', 'refused', 'refused', 'refused']);
  h.u.hold('hello');
  await h.settle();
  assert.equal(h.signIns.length, 0, 'one refusal is not final');
  const waits = [await h.fire(), await h.fire(), await h.fire()];
  assert.deepEqual(waits, [60_000, 120_000, 240_000]);
  assert.equal(h.opens(), LOGIN_RETRIES + 1);
  assert.equal(h.signIns.length, 1);
  assert.equal(h.signIns[0].tries, LOGIN_RETRIES + 1);
  assert.match(h.signIns[0].reason, /AUTHENTICATIONFAILED/);
  assert.equal(h.timers.filter((t) => !t.done).length, 0, 'nothing waits after signin');
});

test('upkeep: a login that works on the way forgets the refusals; a refusal in a call while a try waits counts once', async () => {
  const h = upkeep(['refused', 'ok', 'refused', 'ok']);
  h.u.hold('hello');
  await h.settle();
  h.u.refused('hello', new ReconnectNeeded('again')); // an agent's call meets the same refusal: the waiting try stays the one
  assert.equal(h.timers.filter((t) => !t.done).length, 1);
  await h.fire(); // works
  assert.equal(h.status(), 'ok');
  h.u.hold('hello');
  await h.settle(); // refused once more: counted from 1 again
  assert.equal(await h.fire(), 60_000);
  assert.equal(h.signIns.length, 0);
});

test('upkeep: an unreachable server keeps its own retry and never turns into signin', async () => {
  const h = upkeep(['down', 'down', 'ok']);
  h.u.hold('hello');
  await h.settle();
  assert.equal(await h.fire(), 60_000);
  assert.equal(await h.fire(), 120_000);
  assert.equal(h.signIns.length, 0);
});

test('texts: the state line and the call line name the reason, the tries and apps.reconnect with the id', () => {
  const line = mailRefusedText(box, 'The mail server refused the login (server: "[AUTHENTICATIONFAILED] busy").', 4);
  assert.equal(line, 'The mail server refused the login (server: "[AUTHENTICATIONFAILED] busy") (tried 4 times). Check address, "user" and "password" in mail.json (usually an app password); apps.reconnect {"id":"hello"} logs in again.');
  assert.match(mailRefusedText(box, ''), /^The mailbox refused the login\. .*apps\.reconnect \{"id":"hello"\}/);
  assert.match(mailRefusedLine('Hello', new ReconnectNeeded('The mail server refused the login.'), 'hello'), /^Hello: The mail server refused the login\. Autark tries the login again by itself .*apps\.reconnect \{"id":"hello"\} tries now/);
});

const app = (id: string, status: ConnectedApp['status'], extra: Partial<ConnectedApp> = {}): ConnectedApp => ({ id, name: id, transport: 'mail', address: '', status, tools: 0, toolNames: [], ...extra });

test('apps.reconnect: the named or the only stuck connector is connected again; its state comes back in one line', async () => {
  assert.equal((pickConnector([app('a', 'ok'), app('b', 'signin')]) as ConnectedApp).id, 'b');
  assert.match(pickConnector([app('a', 'signin'), app('b', 'error')]) as string, /Several connectors need it/);
  assert.match(pickConnector([app('a', 'ok')]) as string, /No connector needs reconnecting/);
  assert.match(pickConnector([app('a', 'ok')], 'zz') as string, /No connector "zz"/);

  const tool = appsTools.find((t) => t.name === 'apps.reconnect')!;
  assert.equal(tool.category, 'account');
  const asked: string[] = [];
  const apps = {
    list: () => [app('hello', 'signin', { error: 'refused' }), app('notion', 'ok')],
    reconnect: async (id: string) => { asked.push(id); return app(id, 'ok', { tools: 9 }); },
  };
  const out = await tool.run({}, { services: { apps } } as never);
  assert.deepEqual(asked, ['hello']);
  assert.equal(out.isError, undefined);
  assert.match((out.content[0] as { text: string }).text, /hello \(hello\) is connected again – 9 tools\./);

  const still = await tool.run({ id: 'hello' }, { services: { apps: { ...apps, reconnect: async () => app('hello', 'signin', { error: 'The mail server refused the login.' }) } } } as never);
  assert.equal(still.isError, true);
  assert.match((still.content[0] as { text: string }).text, /still not connected \(signin\): The mail server refused the login\./);
});
