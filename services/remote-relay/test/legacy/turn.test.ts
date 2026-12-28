// The media relay's logins (22.12.2026): who gets one – the host of a meeting while a guest has a tunnel to it, not a device
// that merely connects –, how many a day, and what each kind of relay hands out (turn.ts). The provider is a stand-in here.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createRelay } from '../../src/legacy/relay.ts';
import { TTL_SECONDS, hostedTurn, ownTurn, turnFromEnv, type TurnIssuer } from '../../src/legacy/turn.ts';
import { connect, device, settle } from './clients.ts';

const LOGIN = [{ urls: ['turn:relay.example:3478?transport=udp'], username: 'u', credential: 'c' }];

/** A meeting's host (findable, as the app registers it) and a guest that knows it; `door` opens the guest's tunnel. */
async function meeting(port: number) {
  const host = device();
  const guest = device();
  const h = await connect(port, { me: host, peers: [guest.fp], findable: true });
  await h.next('ready');
  const g = await connect(port, { me: guest, peers: [host.fp] });
  await g.next('ready');
  const door = async () => { g.send({ t: 'open', ref: 1, to: host.fp }); await g.next('opened'); await h.next('incoming'); };
  return { h, g, door, close: () => { h.ws.close(); g.ws.close(); } };
}

test('the host of a meeting gets a login once a guest is there; the guest itself and a device without one get none', async (t) => {
  const relay = await createRelay({ port: 0, host: '127.0.0.1', turn: async () => LOGIN });
  t.after(() => relay.close());
  const { h, g, door, close } = await meeting(relay.port);
  t.after(close);

  h.send({ t: 'turn', ref: 1 });
  assert.equal((await h.next('error', (frame) => frame.ref === 1)).code, 'forbidden', 'nobody is there yet');
  await door();
  h.send({ t: 'turn', ref: 2 });
  const got = await h.next('turn');
  assert.deepEqual(got, { t: 'turn', ref: 2, servers: LOGIN, ttl: TTL_SECONDS });
  g.send({ t: 'turn', ref: 3 });
  assert.equal((await g.next('error', (frame) => frame.ref === 3)).code, 'forbidden', 'a guest gets it from the host, not here');
  assert.deepEqual([relay.stats().turnToday, relay.stats().turnOn], [1, true]);
});

test('logins end at the daily number, and one the provider did not give counts for nothing', async (t) => {
  let clock = Date.parse('2026-12-22T10:00:00Z');
  let works = false;
  const logged: string[] = [];
  const relay = await createRelay({
    port: 0, host: '127.0.0.1', now: () => clock, limits: { turnPerDay: 2 }, log: (message) => logged.push(message),
    turn: async () => { if (!works) throw new Error('down'); return LOGIN; },
  });
  t.after(() => relay.close());
  const { h, door, close } = await meeting(relay.port);
  t.after(close);
  await door();

  h.send({ t: 'turn', ref: 1 });
  assert.equal((await h.next('error', (frame) => frame.ref === 1)).code, 'no_relay');
  assert.equal(relay.stats().turnToday, 0);
  assert.ok(logged.includes('no media relay login'));
  works = true;
  for (const ref of [2, 3]) { h.send({ t: 'turn', ref }); await h.next('turn', (frame) => frame.ref === ref); }
  h.send({ t: 'turn', ref: 4 });
  assert.equal((await h.next('error', (frame) => frame.ref === 4)).code, 'quota');
  clock += 24 * 3600_000;
  h.send({ t: 'turn', ref: 5 });
  await h.next('turn', (frame) => frame.ref === 5);
});

test('all devices together stop at the total, and a burst cannot run past it while the provider still thinks', async (t) => {
  let give: () => void = () => undefined;
  const waits = new Promise<void>((resolve) => { give = resolve; });
  let asked = 0;
  const relay = await createRelay({
    port: 0, host: '127.0.0.1', limits: { turnPerDayTotal: 1 },
    turn: async () => { asked += 1; await waits; return LOGIN; },
  });
  t.after(() => relay.close());
  const { h, door, close } = await meeting(relay.port);
  t.after(close);
  await door();
  h.send({ t: 'turn', ref: 1 });
  h.send({ t: 'turn', ref: 2 });
  assert.equal((await h.next('error', (frame) => frame.ref === 2)).code, 'quota');
  give();
  await h.next('turn', (frame) => frame.ref === 1);
  assert.equal(asked, 1);
});

test('a server without a relay says so, and a request without a number is refused', async (t) => {
  const relay = await createRelay({ port: 0, host: '127.0.0.1' });
  t.after(() => relay.close());
  const { h, door, close } = await meeting(relay.port);
  t.after(close);
  await door();
  h.send({ t: 'turn', ref: 1 });
  assert.equal((await h.next('error', (frame) => frame.ref === 1)).code, 'no_relay');
  h.send({ t: 'turn' });
  assert.equal((await h.next('error', (frame) => frame.ref === undefined)).code, 'bad_request');
  await settle();
  assert.equal(relay.stats().turnOn, false);
});

test('the hosted relay: the key goes to its API only, two of its addresses come back', async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const answers = (body: unknown, status = 201) => (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response(JSON.stringify(body), { status }); }) as unknown as typeof fetch;
  // the answer as Cloudflare documents it (18.12.2026)
  const documented = { iceServers: [
    { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.cloudflare.com:443'] },
    { urls: ['turn:turn.cloudflare.com:3478?transport=udp', 'turn:turn.cloudflare.com:3478?transport=tcp', 'turns:turn.cloudflare.com:5349?transport=tcp',
      'turn:turn.cloudflare.com:443?transport=udp', 'turn:turn.cloudflare.com:80?transport=tcp', 'turns:turn.cloudflare.com:443?transport=tcp'], username: 'name', credential: 'word' },
  ] };
  const servers = await hostedTurn('key', 'token', answers(documented))();
  assert.deepEqual(servers, [{ urls: ['turn:turn.cloudflare.com:3478?transport=udp', 'turns:turn.cloudflare.com:443?transport=tcp'], username: 'name', credential: 'word' }]);
  assert.equal(calls[0]!.url, 'https://rtc.live.cloudflare.com/v1/turn/keys/key/credentials/generate-ice-servers');
  assert.equal((calls[0]!.init.headers as Record<string, string>).authorization, 'Bearer token');
  assert.deepEqual(JSON.parse(String(calls[0]!.init.body)), { ttl: TTL_SECONDS });
  assert.ok(!JSON.stringify(servers).includes('token'));
  await assert.rejects(hostedTurn('key', 'token', answers({}, 401))(), /401/);
  await assert.rejects(hostedTurn('key', 'token', answers({ iceServers: [{ urls: 'https://elsewhere.example', username: 'a', credential: 'b' }] }))(), /named no relay/);
});

test('a relay of one\'s own: the login names its end and proves the shared secret; the environment picks the kind', async () => {
  const at = Date.parse('2026-12-22T10:00:00Z');
  const [server] = await ownTurn(['turn:turn.example.org:3478'], 'shared', () => at)();
  assert.equal(Number(server!.username.split(':')[0]), at / 1000 + TTL_SECONDS);
  assert.equal(server!.credential, createHmac('sha1', 'shared').update(server!.username).digest('base64'));

  const from = async (env: Record<string, string>) => { const issue: TurnIssuer | undefined = turnFromEnv(env); return issue && (await issue()).flatMap((entry) => entry.urls); };
  assert.equal(turnFromEnv({}), undefined);
  assert.equal(turnFromEnv({ TURN_KEY_ID: 'a' }), undefined, 'half a key is none');
  assert.ok(turnFromEnv({ TURN_KEY_ID: 'a', TURN_KEY_API_TOKEN: 'b' }));
  assert.deepEqual(await from({ TURN_URLS: 'turn:a.example:3478?transport=udp, https://b.example ,turns:a.example:443?transport=tcp', TURN_SECRET: 's' }), ['turn:a.example:3478?transport=udp', 'turns:a.example:443?transport=tcp']);
  assert.equal(turnFromEnv({ TURN_URLS: 'turn:a.example', TURN_SECRET: 's', RELAY_TURN: 'off' }), undefined, 'the stop');
});
