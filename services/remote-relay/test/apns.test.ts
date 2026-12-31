// The ring for a locked iPhone, against a stand-in for Apple that speaks real HTTP/2: what goes to Apple and nothing more,
// what its answers mean, and a server without a key.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { createServer, type IncomingHttpHeaders } from 'node:http2';
import { createServer as createTcpServer, type AddressInfo, type Socket } from 'node:net';
import { createRings, ringsFromEnv } from '../src/apns.ts';
import { createRelay } from '../src/relay.ts';
import { connect } from './clients.ts';

const TOKEN = 'a1'.repeat(32);
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });

async function apple(answers: Array<[number, string?]>) {
  const seen: Array<{ headers: IncomingHttpHeaders; body: string }> = [];
  const server = createServer();
  server.on('stream', (stream, headers) => {
    let body = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => { body += chunk; });
    stream.on('end', () => {
      seen.push({ headers, body });
      const [status, reason] = answers.shift() ?? [200];
      stream.respond({ ':status': status });
      stream.end(reason ? JSON.stringify({ reason }) : '');
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { seen, hosts: { production: url, sandbox: url }, close: () => server.close() };
}

test('a ring reaches Apple as an empty VoIP push signed by this server; its answers come back as codes; nothing is logged', async (t) => {
  const fake = await apple([[200], [410, 'Unregistered'], [400, 'BadDeviceToken'], [429, 'TooManyRequests'], [403, 'InvalidProviderToken']]);
  const log: string[] = [];
  const rings = createRings({ key: privateKey, keyId: 'KEYID12345', teamId: 'TEAMID6789', hosts: fake.hosts, log: (message, data) => log.push(`${message} ${JSON.stringify(data)}`) });
  const relay = await createRelay({ port: 0, host: '127.0.0.1', rings });
  t.after(async () => { await relay.close(); fake.close(); });
  const pc = await connect(relay.port);
  await pc.next('ready');

  const answers: unknown[] = [];
  for (let ref = 1; ref <= 5; ref++) {
    // What a client adds beside the token and env reaches nobody.
    pc.send({ t: 'ring', ref, token: TOKEN, env: 'production', topic: 'other', name: 'Mara', body: { aps: { alert: 'x' } } });
    const { t: type, ...answer } = await pc.next('ring');
    answers.push(answer);
  }
  assert.deepEqual(answers, [{ ref: 1, ok: true }, { ref: 2, ok: false, code: 'gone' }, { ref: 3, ok: false, code: 'gone' }, { ref: 4, ok: false, code: 'busy' }, { ref: 5, ok: false, code: 'failed' }]);

  const [first, second] = fake.seen;
  assert.equal(first.body, '{"aps":{}}');
  const { authorization, ...headers } = first.headers;
  assert.deepEqual(Object.fromEntries(Object.entries(headers).filter(([name]) => !name.startsWith(':') || name === ':path' || name === ':method')), {
    ':method': 'POST', ':path': `/3/device/${TOKEN}`, 'apns-push-type': 'voip', 'apns-topic': 'com.teydralab.autark.voip', 'apns-priority': '10', 'apns-expiration': '0', 'content-type': 'application/json',
  });
  const [head, claims, signature] = authorization!.replace(/^bearer /, '').split('.');
  assert.deepEqual(JSON.parse(Buffer.from(head, 'base64url').toString()), { alg: 'ES256', kid: 'KEYID12345' });
  assert.equal(JSON.parse(Buffer.from(claims, 'base64url').toString()).iss, 'TEAMID6789');
  assert.ok(verify('sha256', Buffer.from(`${head}.${claims}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url')));
  assert.equal(second.headers.authorization, authorization, 'the signed token is used again');
  assert.deepEqual(log, ['a ring did not reach Apple {"status":403,"reason":"InvalidProviderToken"}']);

  pc.send({ t: 'ring', ref: 6, token: `${TOKEN}/../x`, env: 'production' });
  assert.equal((await pc.next('error')).code, 'bad_request');
  assert.equal(fake.seen.length, 5);
});

test('an iPhone gets only so many rings a minute, whoever asks; a server without a key says off', async (t) => {
  const fake = await apple([]);
  const relay = await createRelay({ port: 0, host: '127.0.0.1', limits: { ringsPerTokenPerMinute: 1 }, rings: createRings({ key: privateKey, keyId: 'KEYID12345', teamId: 'TEAMID6789', hosts: fake.hosts }) });
  const bare = await createRelay({ port: 0, host: '127.0.0.1' });
  t.after(async () => { await relay.close(); await bare.close(); fake.close(); });
  const [one, other, third] = [await connect(relay.port), await connect(relay.port), await connect(bare.port)];
  for (const pc of [one, other, third]) await pc.next('ready');
  const ask = async (pc: typeof one) => { pc.send({ t: 'ring', ref: 1, token: TOKEN, env: 'sandbox' }); return pc.next('ring'); };
  assert.equal((await ask(one)).ok, true);
  assert.equal((await ask(other)).code, 'busy');
  assert.equal((await ask(third)).code, 'off');
  assert.equal(fake.seen.length, 1);
});

test('who keeps naming dead tokens is stopped before Apple slows this server for everyone', async (t) => {
  const fake = await apple([[400, 'BadDeviceToken'], [410, 'Unregistered']]);
  const relay = await createRelay({ port: 0, host: '127.0.0.1', limits: { ringsGonePerMinute: 2 }, rings: createRings({ key: privateKey, keyId: 'KEYID12345', teamId: 'TEAMID6789', hosts: fake.hosts }) });
  t.after(async () => { await relay.close(); fake.close(); });
  const [one, other] = [await connect(relay.port), await connect(relay.port)];
  for (const pc of [one, other]) await pc.next('ready');
  const ask = async (pc: typeof one, token: string) => { pc.send({ t: 'ring', ref: 1, token, env: 'production' }); return (await pc.next('ring')).code; };
  assert.equal(await ask(one, 'b1'.repeat(32)), 'gone');
  assert.equal(await ask(one, 'b2'.repeat(32)), 'gone');
  assert.equal(await ask(one, 'b3'.repeat(32)), 'busy');
  assert.equal(await ask(other, 'b4'.repeat(32)), 'busy', 'a new device key from the same address changes nothing');
  assert.equal(fake.seen.length, 2);
});

test('a connection to Apple that never comes up ends the ring in its time and is not kept for the next one', async (t) => {
  const open = new Set<Socket>();
  let connections = 0;
  const dead = createTcpServer((socket) => { connections++; open.add(socket); socket.on('error', () => undefined); socket.on('close', () => open.delete(socket)); socket.resume(); });
  await new Promise<void>((done) => dead.listen(0, '127.0.0.1', done));
  const url = `https://127.0.0.1:${(dead.address() as AddressInfo).port}`; // TLS is never answered
  const rings = createRings({ key: privateKey, keyId: 'KEYID12345', teamId: 'TEAMID6789', hosts: { production: url, sandbox: url }, answerMs: 100 });
  t.after(() => { rings.close(); for (const socket of open) socket.destroy(); dead.close(); });
  const late = new Promise<string>((done) => { setTimeout(() => done('still open'), 3000).unref(); });
  assert.equal(await Promise.race([rings.send(TOKEN, 'production'), late]), 'failed');
  assert.equal(connections, 2, 'the second try takes a new connection');
  for (let i = 0; i < 50 && open.size; i++) await new Promise((done) => setTimeout(done, 20));
  assert.equal(open.size, 0, 'no dead connection stays open');
});

test('the key comes from the environment whole or not at all, and is never in the log', () => {
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
  const ids = { RELAY_APNS_KEY_ID: 'KEYID12345', RELAY_APNS_TEAM_ID: 'TEAMID6789' };
  const log: string[] = [];
  const from = (env: Record<string, string>) => { const rings = ringsFromEnv(env, (message) => log.push(message)); rings?.close(); return Boolean(rings); };
  for (const key of [pem, pem.replaceAll('\n', '\\n'), Buffer.from(pem).toString('base64'), pem.replace(/-----[^-]+-----|\s/g, '')]) assert.ok(from({ ...ids, RELAY_APNS_KEY: key }));
  assert.equal(from({}), false);
  assert.deepEqual(log, []);
  assert.equal(from({ RELAY_APNS_KEY: pem }), false);
  assert.equal(from({ ...ids, RELAY_APNS_KEY: pem.slice(0, 60) }), false);
  assert.equal(log.length, 2);
  assert.match(log[0], /RELAY_APNS_KEY_ID and RELAY_APNS_TEAM_ID missing/);
  assert.ok(!log.join().includes(pem.split('\n')[1].slice(0, 20)));
});
