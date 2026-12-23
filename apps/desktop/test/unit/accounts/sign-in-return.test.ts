// 2.1.110 (Stanislaus 22.12.2026: "ich will aber keinen Code eingeben"): a Codex or Claude Code sign-in the person only confirms
// in their phone's browser. The CLI is asked for the page that returns to its own listener (Claude Code over its control
// protocol, Codex over its app server), returned() replays the page's answer to that listener on this PC, and the account
// works. Covered: which pages and answers count, the replay (own host and port only), a wrong answer never forwarded, a
// lost connection asked again, a refused confirmation, a CLI that does not know the way (the code one follows in the same
// call), pending() per phone, a page that never comes, and that nothing of it is logged.
// Owns: nothing in production. Never starts a real CLI (scripted children, a listener of its own on 127.0.0.1).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import * as http from 'node:http';
import { createServer, type AddressInfo } from 'node:net';
import { AWAY_MS, SignIns } from '../../../src/runtime/accounts/sign-in.ts';
import { replay } from '../../../src/runtime/accounts/sign-in-return.ts';
import { returnPoint, returnsTo, RETURN_QUERY_MAX } from '../../../src/shared/model/sign-in-return.ts';
import { Supervisor } from '../../../src/runtime/system/supervisor.ts';
import { awayAsk } from '../../../src/runtime/rpc/handlers/sign-ins.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import { account, fakeFinder, fakeOs, fakeSpawn, tick, type FakeChild, type SpawnCall } from '../engines/fakes.ts';

const STATE = 'Hq3sYw0rPzXn6TtKcV1mBd8uJf5gLe2a';
const PASTE_URL = 'https://claude.com/cai/oauth/authorize?code=true&client_id=c1&redirect_uri=https%3A%2F%2Fplatform.claude.com%2Foauth%2Fcode%2Fcallback&state=hidden';
const pageOf = (host: string, port: number, path: string, state = STATE) => `${host}?client_id=c1&response_type=code&redirect_uri=${encodeURIComponent(`http://localhost:${port}${path}`)}&state=${state}`;
const CLAUDE = 'https://claude.com/cai/oauth/authorize';
const CODEX = 'https://auth.openai.com/oauth/authorize';
const ended = (error: unknown) => error instanceof WorkforceError && error.code === 'not_found' && error.message === 'The sign-in ended – start it again.';

/** Whether this machine has an IPv6 loopback address at all. */
const IPV6 = await new Promise<boolean>((resolve) => {
  const probe = createServer().once('error', () => resolve(false));
  probe.listen(0, '::1', () => probe.close(() => resolve(true)));
});
const ipv6 = { skip: IPV6 ? false : 'no ::1 on this machine' };

/** A CLI's own listener: `answer` says what a request gets; `port` 0: any free one. */
async function listener(t: TestContext, answer: (url: string, response: http.ServerResponse) => void, address = '127.0.0.1', port = 0): Promise<{ port: number; seen: string[]; hosts: string[] }> {
  const seen: string[] = [];
  const hosts: string[] = [];
  const server = http.createServer((request, response) => { seen.push(request.url ?? ''); hosts.push(request.headers.host ?? ''); answer(request.url ?? '', response); });
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(port, address, resolve); });
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { port: (server.address() as AddressInfo).port, seen, hosts };
}

type Request = { id?: unknown; method?: string; request_id?: string; request?: { subtype: string } };
const control = (child: FakeChild, id: string | undefined, response?: unknown) => child.send({ type: 'control_response', response: { subtype: response === undefined ? 'error' : 'success', request_id: id, ...(response === undefined ? { error: 'unknown subtype' } : { response }) } });

/** SignIns with scripted CLIs: `script` answers what a child is told; the account state its check finds is `h.state`. */
function rig(script: (message: Request, child: FakeChild, call: SpawnCall) => void, print: (call: SpawnCall) => void = () => {}, urlWaitMs = 2_000) {
  const logged: unknown[] = [];
  const failed: string[] = [];
  const { spawn, calls } = fakeSpawn((call) => { call.child.onLine = (line, child) => { script(line as Request, child, call); }; call.child.stdin.once('end', () => { call.child.exit(0); }); print(call); });
  const log = Object.fromEntries(['debug', 'info', 'warn', 'error'].map((level) => [level, (...args: unknown[]) => { logged.push([level, ...args]); }])) as never;
  const supervisor = new Supervisor({ spawn, os: fakeOs(), killTree: async (pid) => { calls.find((call) => call.child.pid === pid)?.child.exit(null as never); }, log });
  const h = { state: 'needs_login' as Account['state'], calls, logged, failed, service: undefined as unknown as SignIns };
  h.service = new SignIns({
    finder: fakeFinder({ codex: '/bin/codex', claude: '/bin/claude' }), supervisor, env: {}, now: () => 0, urlWaitMs, version: '1.2.3', log,
    label: (provider) => provider, check: async () => {}, state: () => h.state, failed: (_id, message) => { failed.push(message); },
  });
  return h;
}

const claude = account({ id: 'acc_claude', provider: 'claude', home: '/data/accounts/claude/acc_claude' });
const codex = account({ id: 'acc_codex', provider: 'codex', home: '/data/accounts/codex/acc_codex' });

/** Claude Code's control protocol: the page returns to `port`; `finish` is called with the way to end the sign-in. */
const claudeScript = (port: () => number, finish: (done: (ok: boolean) => void) => void) => (message: Request, child: FakeChild) => {
  if (message.request?.subtype === 'claude_authenticate') control(child, message.request_id, { manualUrl: PASTE_URL, automaticUrl: pageOf(CLAUDE, port(), '/callback') });
  if (message.request?.subtype === 'claude_oauth_wait_for_completion') finish((ok) => control(child, message.request_id, ok ? {} : undefined));
};

test('a sign-in page names the loopback address it returns to; only its own answer counts', () => {
  const point = returnPoint(pageOf(CLAUDE, 40123, '/callback'));
  assert.deepEqual(point, { host: 'localhost', port: 40123, path: '/callback', state: STATE });
  assert.equal(returnPoint(PASTE_URL), undefined, 'the page that ends in a code');
  assert.equal(returnPoint('https://auth.openai.com/codex/device'), undefined);
  assert.equal(returnPoint(undefined), undefined);
  assert.equal(returnPoint(pageOf(CLAUDE, 40123, '/callback', 'short')), undefined);
  assert.equal(returnPoint(pageOf(CLAUDE, 80, '/callback')), undefined, 'no port a CLI listens on');
  assert.equal(returnPoint(pageOf(CLAUDE, 40123, '/callback').replace('localhost', 'evil.example')), undefined);
  assert.ok(returnsTo(point!, `code=a%23b&state=${STATE}`));
  assert.ok(returnsTo(point!, `code=a&state=${STATE}.more`), 'Codex\'s page may add to its state');
  assert.ok(returnsTo(point!, `error=access_denied&state=${STATE}`));
  for (const query of ['', `state=${STATE}`, 'code=a', 'code=a&state=other', `code=a b&state=${STATE}`, `code=a&state=${STATE}#x`, `code=a\r\nX: y&state=${STATE}`, `code=${'a'.repeat(RETURN_QUERY_MAX)}&state=${STATE}`]) assert.equal(returnsTo(point!, query), false, query.slice(0, 40));
});

test('the replay goes to the CLI\'s listener with the host its page names, and on to its own next page only', async (t) => {
  const other = await listener(t, (_url, response) => { response.end(); });
  const cli = await listener(t, (url, response) => {
    if (url.startsWith('/own')) response.writeHead(302, { location: `http://localhost:${cli.port}/success?id=1` });
    else if (url.startsWith('/away')) response.writeHead(302, { location: `http://localhost:${other.port}/x` });
    else if (url.startsWith('/web')) response.writeHead(302, { location: 'https://platform.claude.com/oauth/code/success' });
    else if (url.startsWith('/loop')) response.writeHead(302, { location: '/loop' });
    response.end('ok');
  });
  const point = { host: 'localhost' as const, port: cli.port, state: STATE };
  await replay({ ...point, path: '/own' }, 'code=a%23b', 5_000);
  assert.deepEqual(cli.seen, ['/own?code=a%23b', '/success?id=1'], 'the query as it came');
  assert.deepEqual(cli.hosts, [`localhost:${cli.port}`, `localhost:${cli.port}`]);
  await replay({ ...point, path: '/away' }, 'code=a', 5_000);
  await replay({ ...point, path: '/web' }, 'code=a', 5_000);
  assert.deepEqual(other.seen, [], 'never anywhere else');
  await replay({ ...point, path: '/loop' }, 'code=a', 5_000);
  assert.equal(cli.seen.filter((url) => url.startsWith('/loop')).length, 3, 'a loop ends');
  const free = await listener(t, () => {});
  await assert.rejects(replay({ ...point, port: free.port, path: '/callback' }, 'code=topsecret', 50), (error: Error) => !error.message.includes('topsecret') && error.cause === undefined, 'a silent listener: an error without the address');
});

test('a CLI that listens on ::1 alone (localhost on a Mac) gets the answer there, once', ipv6, async (t) => {
  const cli = await listener(t, (url, response) => {
    if (url.startsWith('/callback')) response.writeHead(302, { location: `http://localhost:${cli.port}/success` });
    response.end('ok');
  }, '::1');
  await replay({ host: 'localhost', port: cli.port, path: '/callback', state: STATE }, 'code=a', 5_000);
  assert.deepEqual(cli.seen, ['/callback?code=a', '/success']);
  assert.deepEqual(cli.hosts, [`localhost:${cli.port}`, `localhost:${cli.port}`]);
  await assert.rejects(replay({ host: '127.0.0.1', port: cli.port, path: '/callback', state: STATE }, 'code=a', 5_000));
  assert.equal(cli.seen.length, 2, 'a page that names 127.0.0.1 means that address');
});

test('an answer that reached the listener on 127.0.0.1 never goes to ::1 as well', ipv6, async (t) => {
  const cli = await listener(t, (_url, response) => { response.destroy(); });
  const other = await listener(t, (_url, response) => { response.end(); }, '::1', cli.port);
  await assert.rejects(replay({ host: 'localhost', port: cli.port, path: '/callback', state: STATE }, 'code=a', 5_000));
  assert.deepEqual([cli.seen, other.seen], [['/callback?code=a'], []]);
});

test('claude: confirming in the phone\'s browser is enough – no code, nothing opens on the PC, nothing is logged', async (t) => {
  let finish: (ok: boolean) => void = () => {};
  const cli = await listener(t, (_url, response) => { response.writeHead(302, { location: 'https://platform.claude.com/oauth/code/success' }); response.end(); h.state = 'ok'; finish(true); });
  const h = rig(claudeScript(() => cli.port, (done) => { finish = done; }));
  const page = pageOf(CLAUDE, cli.port, '/callback');
  assert.deepEqual(await h.service.login(claude, true, true, true, { returns: true, device: 'dev_1' }), { started: true, url: page, returns: true });
  assert.ok(h.calls[0].args.includes('stream-json'), 'the control protocol');
  assert.ok(!h.calls[0].args.includes('login'));
  assert.deepEqual(h.calls[0].options.stdio, ['pipe', 'pipe', 'pipe']);
  assert.match(h.calls[0].options.env?.BROWSER ?? '', /where\.exe$|\/true$/);
  assert.equal(h.calls[0].options.env?.CLAUDE_CONFIG_DIR, '/data/accounts/claude/acc_claude');
  assert.deepEqual(h.service.pending('dev_1'), { id: 'acc_claude', url: page, returns: true }, 'a reloaded page finds it again');
  assert.equal(h.service.pending('dev_2'), undefined, 'another phone does not');

  await assert.rejects(h.service.returned('acc_claude', 'code=foreign&state=other'), (error: unknown) => error instanceof WorkforceError && error.code === 'bad_request' && !error.message.includes('foreign'));
  await assert.rejects(h.service.code('acc_claude', 'abc'), ended, 'it takes no code');
  assert.deepEqual(cli.seen, [], 'a foreign answer never reaches the CLI');
  assert.equal(h.calls[0].child.killed, false, '…and does not end the sign-in');

  const query = `code=good%23one&state=${STATE}`;
  const [first, second] = await Promise.all([h.service.returned('acc_claude', query), h.service.returned('acc_claude', query)]);
  assert.deepEqual([first, second], [{ ok: true }, { ok: true }]);
  assert.deepEqual(cli.seen, [`/callback?${query}`], 'handed on once');
  assert.deepEqual(await h.service.returned('acc_claude', query), { ok: true }, 'the phone lost the first answer and asks again');
  await assert.rejects(h.service.returned('acc_claude', 'code=x&state=other'), ended);
  assert.equal(h.service.pending('dev_1'), undefined);
  assert.deepEqual(h.failed, []);
  const log = JSON.stringify(h.logged);
  for (const secret of ['good', STATE, 'oauth', String(cli.port)]) assert.ok(!log.includes(secret), `${secret} is not logged`);
  assert.match(log, /"away":"returns"/);
  await h.service.dispose();
});

test('2.1.101: inside the asking phone its browser reaches the CLI itself – the app only opens the page, and the CLI\'s own word ends it', async (t) => {
  let finish: (ok: boolean) => void = () => {};
  const cli = await listener(t, (_url, response) => { response.writeHead(302, { location: 'https://platform.claude.com/oauth/code/success' }); response.end(); h.state = 'ok'; finish(true); });
  const h = rig(claudeScript(() => cli.port, (done) => { finish = done; }));
  const page = pageOf(CLAUDE, cli.port, '/callback');
  assert.deepEqual(await h.service.login(claude, true, true, true, { inside: true, device: 'dev_1' }), { started: true, url: page, confirm: true }, 'also for a browser there that could take no answer');
  assert.ok(h.calls[0].args.includes('stream-json'), 'the way without a code');
  assert.deepEqual(h.service.pending('dev_1'), { id: 'acc_claude', url: page, confirm: true });
  await fetch(`http://127.0.0.1:${cli.port}/callback?code=good&state=${STATE}`, { redirect: 'manual' }); // the phone's browser, straight to the CLI
  for (let i = 0; i < 100 && h.service.pending('dev_1'); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(h.service.pending('dev_1'), undefined, 'it ended');
  assert.deepEqual(h.failed, []);
  await h.service.dispose();
});

test('2.1.101: only the phone this runtime runs in counts as inside', () => {
  const ctx = (deviceId: string, onPhone?: string) => ({ scope: { kind: 'device', deviceId }, services: { devices: { self: () => ({ caps: { onPhone } }) } } }) as unknown as Parameters<typeof awayAsk>[0];
  assert.deepEqual(awayAsk(ctx('dev_phone', 'dev_phone'), { returns: true }), { returns: true, inside: true, device: 'dev_phone' });
  assert.deepEqual(awayAsk(ctx('dev_other', 'dev_phone'), { returns: true }), { returns: true, device: 'dev_other' });
  assert.deepEqual(awayAsk(ctx('dev_phone'), {}), { device: 'dev_phone' });
});

test('claude: a refused confirmation and an answer the CLI does not take end the sign-in with a no', async (t) => {
  let finish: (ok: boolean) => void = () => {};
  const cli = await listener(t, (_url, response) => { response.statusCode = 400; response.end(); finish(false); });
  const h = rig(claudeScript(() => cli.port, (done) => { finish = done; }));
  for (const query of [`error=access_denied&state=${STATE}`, `code=old&state=${STATE}`]) {
    await h.service.login(claude, true, true, true, { returns: true });
    assert.deepEqual(await h.service.returned('acc_claude', query), { ok: false }, query.slice(0, 10));
    await tick();
    assert.notEqual(h.calls.at(-1)!.child.exitCode, null, 'the CLI ended');
    assert.deepEqual(await h.service.returned('acc_claude', query), { ok: false }, 'asked again: the same no');
  }
  assert.equal(h.failed.length, 2, 'the account says why once each');
  await h.service.dispose();
});

test('a CLI that does not know the way gets the sign-in with a code in the same call', async () => {
  const h = rig((message, child) => { control(child, message.request_id); }, (call) => {
    if (call.args.includes('login')) setImmediate(() => { call.child.stdout.write(`visit: ${PASTE_URL}\n`); });
  });
  assert.deepEqual(await h.service.login(claude, true, true, true, { returns: true, device: 'dev_1' }), { started: true, url: PASTE_URL, paste: true });
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[0].child.killed, true, 'the first one ended');
  assert.deepEqual(h.service.pending('dev_1'), { id: 'acc_claude', url: PASTE_URL, paste: true });
  assert.deepEqual(await h.service.login(claude, true, true, true, { returns: true }), { started: true, url: PASTE_URL, paste: true }, 'asked again: the running one, not a third');
  assert.equal(h.calls.length, 2);
  await h.service.dispose();
});

test('a page of another host, or one that returns elsewhere, is never handed out', async () => {
  for (const automaticUrl of [pageOf('https://evil.example/authorize', 40123, '/callback'), PASTE_URL, 42]) {
    const h = rig((message, child) => { if (message.request?.subtype === 'claude_authenticate') control(child, message.request_id, { automaticUrl }); }, (call) => {
      if (call.args.includes('login')) setImmediate(() => { call.child.stdout.write(`visit: ${PASTE_URL}\n`); });
    });
    assert.deepEqual(await h.service.login(claude, true, true, false, { returns: true }), { started: true, url: PASTE_URL, paste: true });
    await h.service.dispose();
  }
});

test('codex: its app server hands out the page, the answer goes to its listener and its /success page ends it', async (t) => {
  let child: FakeChild | undefined;
  const cli = await listener(t, (url, response) => {
    if (url.startsWith('/success')) { response.end('done'); h.state = 'ok'; child!.send({ method: 'account/login/completed', params: { loginId: 'l1', success: true, error: null } }); return; }
    response.writeHead(302, { location: `http://localhost:${cli.port}/success?id_token=x` });
    response.end();
  });
  const page = pageOf(CODEX, cli.port, '/auth/callback');
  const heard: string[] = [];
  const h = rig((message, own) => {
    child = own;
    heard.push(message.method ?? '');
    if (message.method === 'initialize') own.send({ id: message.id, result: { userAgent: 'codex' } });
    if (message.method === 'account/login/start') own.send({ id: message.id, result: { type: 'chatgpt', loginId: 'l1', authUrl: page } });
  });
  assert.deepEqual(await h.service.login(codex, true, true, false, { returns: true }), { started: true, url: page, returns: true });
  assert.deepEqual(h.calls[0].args, ['app-server', '--listen', 'stdio://']);
  assert.equal(h.calls[0].options.env?.CODEX_HOME, '/data/accounts/codex/acc_codex');
  assert.deepEqual(heard, ['initialize', 'initialized', 'account/login/start']);
  assert.deepEqual(await h.service.returned('acc_codex', `code=c&scope=openid+email&state=${STATE}`), { ok: true });
  assert.deepEqual(cli.seen, [`/auth/callback?code=c&scope=openid+email&state=${STATE}`, '/success?id_token=x']);
  await h.service.dispose();
});

test('"use a code instead" replaces it, a second tap shares the start, and a page that never comes says so', async () => {
  const h = rig(claudeScript(() => 40123, () => {}), (call) => {
    if (call.args.includes('login')) setImmediate(() => { call.child.stdout.write(`visit: ${PASTE_URL}\n`); });
  });
  const [one, two] = await Promise.all([1, 2].map(() => h.service.login(claude, true, true, true, { returns: true })));
  assert.deepEqual(one, two);
  assert.equal(h.calls.length, 1, 'a double tap starts one sign-in');
  assert.equal((await h.service.login(claude, true, true, true, { returns: true })).url, one.url, 'the button again: the same page, still waiting');
  assert.equal(h.calls.length, 1);
  assert.deepEqual(await h.service.login(claude, true, true, true), { started: true, url: PASTE_URL, paste: true });
  assert.equal(h.calls[0].child.killed, true);
  await assert.rejects(h.service.returned('acc_claude', `code=late&state=${STATE}`), ended);
  await h.service.dispose();
  assert.equal(AWAY_MS, 15 * 60_000);

  const silent = rig(() => {}, () => {}, 20);
  await assert.rejects(silent.service.login(claude, true, true, true, { returns: true }), (error: unknown) => error instanceof WorkforceError && error.code === 'unavailable' && error.message === 'claude did not open its sign-in page. Try again.');
  assert.equal(silent.calls.length, 2, 'both ways were tried');
  assert.ok(silent.calls.every((call) => call.child.killed), 'neither is left running');
  assert.deepEqual(silent.failed, [], 'the call itself said why');
  await silent.service.dispose();
});
