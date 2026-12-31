// STIMME 21.11.2026 (+ review): voice.planLogin (runtime/rpc/handlers/voice-plan.ts) hands the ChatGPT plan login only
// to the person's own paired Android phone, proven by its device key: the native link's signature of
// "autark-plan-login\n<deviceId>\n<at>" against the key of that device's phone record. Refused: the page's bearer token
// (same device token, no key), a desktop browser device (no phone record with a key), a wrong key, an
// old or replayed `at`, an owner session (the window, an agent's wf), an employee, plain http. Only while dictation here
// goes to the plan (routing.stt auto/codex), with the language hint this PC would send; `fresh` asks Codex to refresh.
// The signature vector is the one apps/android test/phoneuse/PlanHearingTest.java signs with the same seed.
// Owns: these assertions. Never: a real login, Codex server, network or device key.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPrivateKey, sign } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { PROOF_WINDOW_MS, planProofText, register } from '../../../src/runtime/rpc/handlers/voice-plan.ts';
import { restDeepgram } from '../../../src/runtime/voice/live-deepgram.ts';
import { HandlerTable, scopeDenial, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { ResultOf } from '../../../src/shared/api/methods.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { RETAKE_SYSTEM } from '../../../src/shared/voice/retake-prompt.ts';

const table = new HandlerTable();
register(table);
const entry = table.get('voice.planLogin')!;
const live = table.get('voice.liveLogin')!;
const NOW = 1_800_000_000_000;
const phone: ClientScope = { kind: 'device', deviceId: 'dev_phone', secure: true };
/** A test key (seed 32 × 7, no real device): its public key, and the signature PlanHearingTest.java computes too. */
const SEED = Buffer.alloc(32, 7);
const PUBLIC = '6kpsY-KcUgq-9VB7Ey7F-ZVHdq6-vnuSQh7qaRRG0iw';
const VECTOR = 'NHAmZpVGM9Iux17oMpmZVQhS8b6IzPZsrkIYi8qbOabNoAil2qgYaAbPepQM0xaOvJWGZBdlI9nJEHsyUQcjAg';
const keyOf = (seed: Buffer) => createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' });
const proofOf = (deviceId: string, at: number, seed = SEED, login: 'plan' | 'live' = 'plan') => sign(null, Buffer.from(planProofText(deviceId, at, login), 'utf8'), keyOf(seed)).toString('base64url');

/** Device rows by id: the paired phone with its key; a browser device without one. */
const ROWS: Record<string, object> = {
  dev_phone: { id: 'dev_phone', name: 'S23', kind: 'phone', role: 'client', fingerprint: 'f', public_key: PUBLIC, addresses: '[]', caps: '{}', status: 'online', self: 0, paired_at: 1, last_seen_at: 1, revoked_at: null },
  dev_browser: { id: 'dev_browser', name: 'iPhone', kind: 'phone', role: 'client', fingerprint: 'g', public_key: null, addresses: '[]', caps: '{}', status: 'online', self: 0, paired_at: 1, last_seen_at: 1, revoked_at: null },
};

let clock = NOW;
function rig(options: { stt?: string; signedIn?: boolean; hears?: string[]; voice?: object } = {}) {
  const home = mkdtempSync(path.join(os.tmpdir(), 'plan-login-'));
  writeFileSync(path.join(home, 'auth.json'), JSON.stringify({ tokens: { access_token: 'tok-test', account_id: 'acct-test' } }));
  const refreshes: unknown[] = [];
  const logs: Array<{ msg: string; data: unknown }> = [];
  const account = { id: 'acc_c', provider: 'codex', email: 'lernraummuster@example.com', auth: 'cli', plan: 'plus', home, state: 'ok', priority: 0, enabled: true };
  const services = {
    clock: { now: () => clock },
    db: { get: (_sql: string, params: unknown[]) => ROWS[String(params[0])] },
    log: { info: (msg: string, data: unknown) => logs.push({ msg, data }), debug: () => undefined, warn: () => undefined, error: () => undefined },
    settings: { get: () => ({ routing: options.stt ? { stt: options.stt } : {}, ...(options.voice ? { voice: options.voice } : {}) }) },
    catalog: { list: () => (options.hears ?? []).map((model) => ({ id: `codex/${model}`, provider: 'codex', engine: 'codex', model, tier: /astra/.test(model) ? 'frontier' : 'strong', available: true, accounts: [], caps: { audioIn: true } })) },
    accounts: { list: () => (options.signedIn === false ? [] : [account]), candidates: () => [account] },
    engines: { get: () => ({ realtime: async () => ({ hold: () => () => undefined, request: async (_m: string, params: unknown) => { refreshes.push(params); return {}; } }) }) },
  } as unknown as RuntimeServices;
  const call = async (params: Record<string, unknown>, scope: ClientScope = phone, secure = true) => await entry.handler(params as never, {
    scope, secure, services, extras: {} as HandlerContext['extras'], topics: new Set(), signal: new AbortController().signal,
  }) as ResultOf<'voice.planLogin'>;
  /** A call as the native link makes it: a fresh `at`, signed by the device key. */
  const proven = (params: Record<string, unknown> = {}, deviceId = 'dev_phone', seed = SEED) => { const at = ++clock; return { ...params, at, proof: proofOf(deviceId, at, seed) }; };
  return { call, proven, refreshes, logs, done: () => rmSync(home, { recursive: true, force: true }) };
}
const refused = (error: unknown) => error instanceof WorkforceError && error.code === 'forbidden';

test('the signature both sides compute: the shared vector', () => {
  assert.equal(proofOf('dev_phone', NOW), VECTOR);
  assert.equal(planProofText('dev_phone', NOW), 'autark-plan-login\ndev_phone\n1800000000000');
});

test('my Android phone, proven by its device key, gets the login, its expiry and the language hint; nothing of it is logged', async () => {
  const before = process.env.AUTARK_SYSTEM_LANGUAGE;
  process.env.AUTARK_SYSTEM_LANGUAGE = 'de-DE';
  const t = rig();
  try {
    const login = await t.call(t.proven({ language: 'de' }));
    assert.equal(login.token, 'tok-test');
    assert.equal(login.accountId, 'acct-test');
    assert.deepEqual(login.names, ['lernraummuster@example.com', 'lernraummuster'], 'what the phone takes off its own hearing');
    assert.equal(login.expiresAt, clock + 10 * 60_000, 'a token without exp: ten minutes');
    assert.equal(login.language, 'de');
    assert.equal((await t.call(t.proven({ language: 'en-US' }))).language, undefined, 'English on a German PC: the endpoint detects it, as transcribe.ts');
    assert.deepEqual(t.refreshes, []);
    assert.doesNotMatch(JSON.stringify(t.logs), /tok-test|acct-test/);
    await t.call(t.proven({ fresh: true }));
    assert.deepEqual(t.refreshes, [{ refreshToken: true }], 'fresh: Codex refreshes first');
  } finally {
    t.done();
    if (before === undefined) delete process.env.AUTARK_SYSTEM_LANGUAGE; else process.env.AUTARK_SYSTEM_LANGUAGE = before;
  }
});

test('2.1.114: with the login goes the model that hears best and its rules, the learned words in them; none when hearing again is off', async () => {
  const t = rig({ hears: ['gpt-6.2-sol', 'gpt-6.3-astra'], voice: { vocabulary: ['Tomasz Wójcik', 'Freilassing'] } });
  try {
    const { hearing } = await t.call(t.proven({ language: 'de' }));
    assert.equal(hearing?.model, 'gpt-6.3-astra');
    assert.ok(hearing!.system.startsWith(RETAKE_SYSTEM));
    assert.match(hearing!.system, /spelled like this\): Tomasz Wójcik, Freilassing$/);
  } finally { t.done(); }
  const off = rig({ hears: ['gpt-6.3-astra'], voice: { retake: 'off' } });
  try { assert.equal((await off.call(off.proven())).hearing, undefined); } finally { off.done(); }
  const deaf = rig();
  try { assert.equal((await deaf.call(deaf.proven())).hearing, undefined); } finally { deaf.done(); }
});

test('the page\'s bearer token, a browser or iPhone device, another key, an old or replayed proof: refused', async () => {
  const t = rig();
  try {
    await assert.rejects(t.call({ at: ++clock, proof: 'x'.repeat(86) }), refused, 'the page: same device token, no key');
    await assert.rejects(t.call(t.proven({}, 'dev_phone', Buffer.alloc(32, 9))), refused, 'another key');
    await assert.rejects(t.call(t.proven({}, 'dev_browser'), { ...phone, deviceId: 'dev_browser' }), refused, 'a device without a phone key (a browser)');
    const once = t.proven();
    await t.call(once);
    await assert.rejects(t.call(once), refused, 'a proof counts once');
    const old = clock - PROOF_WINDOW_MS - 1;
    await assert.rejects(t.call({ at: old, proof: proofOf('dev_phone', old) }), refused, 'outside the window');
    await assert.rejects(t.call(t.proven(), { kind: 'owner', person: true }), refused, 'the window');
    await assert.rejects(t.call(t.proven(), { kind: 'owner', agentId: 'agent_1' }), refused, 'an agent\'s wf');
    await assert.rejects(t.call(t.proven(), { ...phone, secure: false }, false), refused, 'plain http');
    await assert.rejects(t.call({}), (error: unknown) => error instanceof WorkforceError && error.code === 'bad_request', 'no proof at all');
  } finally { t.done(); }
  assert.equal(scopeDenial(entry.rule, phone), undefined);
  assert.notEqual(scopeDenial(entry.rule, { kind: 'person', personId: 'p', deviceId: 'd', tokenId: 't', role: 'ceo', secure: true }), undefined, 'an employee never');
});

test('dictation here goes to another choice, or no plan login: the phone keeps the PC\'s way (unavailable)', async () => {
  const local = rig({ stt: 'local' });
  try { await assert.rejects(local.call(local.proven()), (error: unknown) => error instanceof WorkforceError && error.code === 'unavailable'); } finally { local.done(); }
  const none = rig({ signedIn: false });
  try { await assert.rejects(none.call(none.proven()), /No ChatGPT plan login/); } finally { none.done(); }
  const bad = rig();
  try {
    const badRequest = (error: unknown) => error instanceof WorkforceError && error.code === 'bad_request';
    await assert.rejects(bad.call(bad.proven({ language: 'de; DROP' })), badRequest);
    await assert.rejects(bad.call(bad.proven({ fresh: 'yes' })), badRequest);
    await assert.rejects(bad.call(bad.proven({ token: 'x' })), badRequest);
  } finally { bad.done(); }
});

test('18.1.15: the pass for live hearing goes to the same proven phone, for its own proof only, once; neither key nor pass is logged', async (t) => {
  restDeepgram(0);
  const http = createServer((request, response) => {
    request.resume();
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ access_token: 'pass-test', expires_in: 600 }));
  });
  await new Promise<void>((done) => http.listen(0, '127.0.0.1', done));
  t.after(() => { restDeepgram(0); http.close(); });
  const logs: unknown[] = [];
  const log = (...told: unknown[]) => { logs.push(told); };
  const account = { id: 'acc_dg', provider: 'deepgram', auth: 'api_key', secretId: 'sec_1', state: 'ok', enabled: true, baseUrl: `http://127.0.0.1:${(http.address() as AddressInfo).port}/v1` };
  const services = {
    clock: { now: () => clock },
    db: { get: (_sql: string, params: unknown[]) => ROWS[String(params[0])] },
    log: { info: log, debug: log, warn: log, error: log },
    settings: { get: () => ({ routing: {} }) },
    accounts: { get: () => account, list: () => [account], candidates: () => [], apiKey: () => 'key-test' },
  } as unknown as RuntimeServices;
  const ask = async (params: Record<string, unknown>, scope: ClientScope = phone, secure = true) => await live.handler(params as never, {
    scope, secure, services, extras: {} as HandlerContext['extras'], topics: new Set(), signal: new AbortController().signal,
  }) as ResultOf<'voice.liveLogin'>;
  const proven = (login: 'plan' | 'live', seed = SEED) => { const at = ++clock; return { language: 'de', at, proof: proofOf('dev_phone', at, seed, login) }; };

  const once = proven('live'), pass = await ask(once);
  assert.equal(pass.token, 'pass-test');
  assert.equal(pass.scheme, 'Bearer');
  assert.equal(pass.expiresAt, clock + 600_000);
  assert.match(pass.url, /^ws:\/\/127\.0\.0\.1:\d+\/v2\/listen\?/);
  await assert.rejects(ask(once), refused, 'a proof counts once');
  await assert.rejects(ask(proven('plan')), refused, 'the proof for the plan\'s login');
  await assert.rejects(ask(proven('live', Buffer.alloc(32, 9))), refused, 'another key');
  await assert.rejects(ask(proven('live'), { kind: 'owner', person: true }), refused, 'the window');
  await assert.rejects(ask(proven('live'), { ...phone, secure: false }, false), refused, 'plain http');
  const plan = rig();
  try {
    await assert.rejects(plan.call({ at: clock, proof: proofOf('dev_phone', clock, SEED, 'live') }), refused, 'and this proof is none for the plan');
    await plan.call(plan.proven());
  } finally { plan.done(); }
  assert.doesNotMatch(JSON.stringify(logs), /pass-test|key-test/);
  assert.notEqual(scopeDenial(live.rule, { kind: 'person', personId: 'p', deviceId: 'd', tokenId: 't', role: 'ceo', secure: true }), undefined, 'an employee never');
});
