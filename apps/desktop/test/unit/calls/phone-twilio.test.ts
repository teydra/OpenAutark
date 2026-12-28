// 3.1.161 (PHONE-ANSWER-DESIGN.md proof order 1): Twilio on the answering PC without Twilio – the signature against
// twilio-node's own test vector, URL forms and repeated fields; the route's webhook: good/bad signature, a spoofed host,
// wrong route, account or number, duplicates and retries, a second concurrent call, admission refusals with one fixed
// TwiML, the single-use stream path, its signature, expiry; the stream: START must match call, account and format, no
// media before it, oversized frames and floods end the call, stop and close free only this slot, send/clear framing;
// and the real 127.0.0.1 phone port end to end with a fake Twilio signing its requests; the reach probe: no address,
// an address that ends here, one that ends elsewhere or nowhere, a quick tunnel's warning, and a token used only once.
// Owns: these checks. Never: a real Twilio account, number or token (the token here is a test string).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import WebSocket from 'ws';
import { streamPath, voicePath } from '../../../src/shared/model/phone-answer.ts';
import type { Admission } from '../../../src/runtime/calls/phone/admit.ts';
import { LocalIngress } from '../../../src/runtime/calls/phone/local-ingress.ts';
import { reachOf } from '../../../src/runtime/calls/phone/reach.ts';
import { emptyStats, type PhoneSession } from '../../../src/runtime/calls/phone/provider.ts';
import { DISCLOSURE, UNAVAILABLE, streamTwiml } from '../../../src/runtime/calls/phone/twiml.ts';
import { expectedSignature, formFields, signedData, urlForms, validTwilioSignature } from '../../../src/runtime/calls/phone/twilio-signature.ts';
import { PENDING_MS, START_MS, TwilioRoute, type TwilioRouteConfig } from '../../../src/runtime/calls/phone/twilio-route.ts';
import { attachTwilioStream, IDLE_MS, MAX_FRAME, type StreamSocket } from '../../../src/runtime/calls/phone/twilio-stream.ts';

const TOKEN = 'test-auth-token-not-real';
const ACCOUNT = `AC${'0'.repeat(31)}1`;
const CALL = `CA${'a'.repeat(32)}`;
const CALL2 = `CA${'b'.repeat(32)}`;
const NUMBER = '+12025550100';
const CONFIG: TwilioRouteConfig = { routeId: 'R'.repeat(22), publicUrl: 'https://phone.example.org', accountSid: ACCOUNT, receivingNumber: NUMBER, language: 'en', handling: 'agent' };

function setup(admission: () => Admission = () => ({ ok: true, agentId: 'agent-1' })) {
  let now = 1_000;
  const stats = emptyStats();
  let bindings = 0;
  const route = new TwilioRoute({ config: () => CONFIG, authToken: async () => TOKEN, admit: admission, now: () => now, stats, random: () => `bind${++bindings}` });
  return { route, stats, advance: (ms: number) => { now += ms; }, now: () => now };
}

const fields = (callSid = CALL, extra: Array<[string, string]> = []): Array<[string, string]> => [['AccountSid', ACCOUNT], ['CallSid', callSid], ['From', '+12025550123'], ['To', NUMBER], ['CallStatus', 'ringing'], ...extra];
const sign = (url: string, params: Array<[string, string]>, token = TOKEN) => expectedSignature(token, url, params);
const webhook = (route: TwilioRoute, params = fields(), options: { url?: string; token?: string; path?: string } = {}) => {
  const path = options.path ?? voicePath(CONFIG.routeId);
  return route.webhook({ path, query: '', params, signature: sign(options.url ?? `${CONFIG.publicUrl}${path}`, params, options.token) });
};
const streamUrl = (binding: string) => `wss://phone.example.org${streamPath(CONFIG.routeId, binding)}`;
const upgrade = (route: TwilioRoute, binding: string, token = TOKEN) => route.upgrade({ path: streamPath(CONFIG.routeId, binding), query: '', signature: sign(streamUrl(binding), [], token) });

test('signature: twilio-node\'s own test vector, URL forms, repeated fields sorted', () => {
  const params: Array<[string, string]> = [['CallSid', 'CA1234567890ABCDE'], ['Caller', '+14158675309'], ['Digits', '1234'], ['From', '+14158675309'], ['To', '+18005551212']];
  const url = 'https://mycompany.com/myapp.php?foo=1&bar=2';
  assert.equal(expectedSignature('12345', url, params), 'RSOYDt4T1cUTdK1PDd93/VVr8B8=');
  assert.equal(validTwilioSignature('12345', 'RSOYDt4T1cUTdK1PDd93/VVr8B8=', url, params), true);
  assert.equal(validTwilioSignature('12345', 'RSOYDt4T1cUTdK1PDd93/VVr8B8=', url, [...params, ['Extra', '1']]), false, 'a field added after signing');
  assert.equal(validTwilioSignature('', 'x', url, params), false);
  assert.equal(validTwilioSignature('12345', undefined, url, params), false);
  assert.deepEqual(urlForms('https://a.example:443/x?y=1'), ['https://a.example:443/x?y=1', 'https://a.example/x?y=1']);
  const signedWithPort = expectedSignature('k', 'https://a.example:443/v', []);
  assert.equal(validTwilioSignature('k', signedWithPort, 'https://a.example/v', []), true, 'Twilio may sign with the default port');
  assert.equal(signedData('u', [['b', '2'], ['a', 'z'], ['a', 'y']]), 'uayazb2');
  assert.deepEqual(formFields('a=1&b=x%2By&a=2'), [['a', '1'], ['b', 'x+y'], ['a', '2']]);
});

test('a retry keeps the original notice; no transcript can open if handling changed while it was spoken', async () => {
  const config: TwilioRouteConfig = { ...CONFIG, handling: 'message-only' };
  const route = new TwilioRoute({ config: () => config, authToken: async () => TOKEN, admit: () => ({ ok: true, agentId: 'agent-1' }), now: () => 1, stats: emptyStats(), random: () => 'bind1' });
  const first = await webhook(route);
  assert.match(first.twiml!, /AI assistant.*short written message/);
  assert.doesNotMatch(first.twiml!, /transcript/);
  config.handling = 'agent';
  assert.deepEqual(await webhook(route), first);
  assert.equal(await upgrade(route, 'bind1'), true);
  assert.equal(route.start({ callSid: CALL, accountSid: ACCOUNT, encoding: 'audio/x-mulaw', sampleRate: 8000, channels: 1 }), undefined);
  assert.equal(route.busy, false);
});

test('callers hear about AI and retained text before streaming and a neutral goodbye on server close', () => {
  assert.match(DISCLOSURE.en, /AI.*text transcript.*saved.*hang up/);
  assert.match(DISCLOSURE.de, /KI.*Mitschrift.*gespeichert.*legen Sie.*auf/);
  for (const language of ['en', 'de'] as const) {
    const xml = streamTwiml(language, streamUrl('bind1'), 'agent');
    assert.ok(xml.includes(`${DISCLOSURE[language]}</Say><Connect>`));
    assert.match(xml, /<\/Connect><Say language="[^"]+">[^<]+<\/Say><Hangup\/><\/Response>$/);
  }
});

test('webhook: a valid call gets the disclosure, then its own single-use stream; a retry the same answer', async () => {
  const { route } = setup();
  const answer = await webhook(route);
  assert.equal(answer.status, 200);
  assert.ok(answer.twiml!.indexOf(DISCLOSURE.en) < answer.twiml!.indexOf('<Connect>'), 'the AI disclosure comes before any media');
  assert.match(answer.twiml!, new RegExp(`<Stream url="${streamUrl('bind1').replace(/[.?]/g, '\\$&')}"/>`));
  assert.match(answer.twiml!, /<\/Connect><Say language="en-US">[^<]+Goodbye\.<\/Say><Hangup\/><\/Response>$/);
  const again = await webhook(route);
  assert.equal(again.twiml, answer.twiml, 'Twilio retry: same path, no second slot');
  const other = await webhook(route, fields(CALL2));
  assert.match(other.twiml!, new RegExp(UNAVAILABLE.en), 'a second call while one is pending: busy');
});

test('webhook: bad signature, spoofed host, wrong route, account or number get no TwiML', async () => {
  const { route, stats } = setup();
  assert.equal((await webhook(route, fields(), { token: 'other' })).status, 403);
  assert.equal((await webhook(route, fields(), { url: `https://attacker.example${voicePath(CONFIG.routeId)}` })).status, 403, 'signed for another host');
  assert.equal((await webhook(route, fields(), { path: voicePath('W'.repeat(22)) })).status, 404);
  assert.equal((await webhook(route, [['AccountSid', `AC${'9'.repeat(32)}`], ...fields().slice(1)])).status, 403);
  assert.equal((await webhook(route, fields().map(([k, v]) => [k, k === 'To' ? '+12025550199' : v]))).status, 403);
  assert.equal((await webhook(route, fields('CA-not-a-sid'))).status, 400);
  assert.equal(route.busy, false, 'nothing reserved');
  assert.equal(stats.refused['bad-signature'], 2);
});

test('webhook: every admission refusal is the same fixed sentence and reserves nothing', async () => {
  for (const reason of ['off', 'closed-hours', 'no-agent', 'no-voice'] as const) {
    const { route, stats } = setup(() => ({ ok: false, reason }));
    const answer = await webhook(route);
    assert.equal(answer.twiml, `<?xml version="1.0" encoding="UTF-8"?><Response><Say language="en-US">${UNAVAILABLE.en}</Say><Hangup/></Response>`);
    assert.equal(route.busy, false);
    assert.equal(stats.refused[reason], 1);
  }
  const { route } = setup(() => { throw new Error('settings unreadable'); });
  assert.match((await webhook(route)).twiml!, new RegExp(UNAVAILABLE.en), 'an admission that throws fails closed');
});

test('upgrade: only the issued path, Twilio\'s signature over it, once; an expired path frees the slot', async () => {
  const { route, advance } = setup();
  await webhook(route);
  assert.equal(await upgrade(route, 'bind2'), false, 'a path never issued');
  assert.equal(await upgrade(route, 'bind1', 'other'), false, 'bad signature');
  assert.equal(await upgrade(route, 'bind1'), true);
  assert.equal(await upgrade(route, 'bind1'), false, 'single use');
  advance(START_MS);
  assert.equal(route.busy, false, 'no START in time: freed');
  const { route: late, advance: wait } = setup();
  await webhook(late);
  wait(PENDING_MS);
  assert.equal(await upgrade(late, 'bind1'), false, 'path expired');
  assert.match((await webhook(late)).twiml!, new RegExp(UNAVAILABLE.en), 'the same CallSid never opens a second call');
});

class FakeSocket {
  sent: Array<Record<string, unknown>> = [];
  closed = false;
  private handlers: Record<string, Array<(...args: unknown[]) => void>> = {};
  on = ((event: string, listener: (...args: never[]) => void): void => { (this.handlers[event] ??= []).push(listener as (...args: unknown[]) => void); }) as StreamSocket['on'];
  send(text: string): void { this.sent.push(JSON.parse(text) as Record<string, unknown>); }
  close(): void { if (this.closed) return; this.closed = true; for (const h of this.handlers.close ?? []) h(); }
  message(value: unknown): void { for (const h of this.handlers.message ?? []) h(JSON.stringify(value), false); }
}
const start = (over: Record<string, unknown> = {}) => ({ event: 'start', streamSid: 'MZ1', start: { callSid: CALL, accountSid: ACCOUNT, streamSid: 'MZ1', mediaFormat: { encoding: 'audio/x-mulaw', sampleRate: 8000, channels: 1 }, ...over } });
const fakeTimers = () => { const pending: Array<{ at: number; run: () => void; stopped: boolean }> = []; let now = 0; return { later: (ms: number, run: () => void) => { const one = { at: now + ms, run, stopped: false }; pending.push(one); return { stop: () => { one.stopped = true; } }; }, advance: (ms: number) => { now += ms; for (const one of pending.filter((p) => !p.stopped && p.at <= now)) { one.stopped = true; one.run(); } } }; };

async function streaming(over?: Record<string, unknown>) {
  const ctx = setup();
  await webhook(ctx.route);
  await upgrade(ctx.route, 'bind1');
  const socket = new FakeSocket();
  const timers = fakeTimers();
  const sessions: PhoneSession[] = [];
  const ends: string[] = [];
  attachTwilioStream(socket, ctx.route, (session) => { sessions.push(session); session.onEnd((why) => ends.push(why)); }, { timers, now: ctx.now });
  socket.message({ event: 'connected' });
  socket.message(start(over));
  return { ...ctx, socket, sessions, ends, timers };
}

test('stream: START must match call, account and format; then audio both ways, clear, and one end on stop', async () => {
  for (const over of [{ callSid: CALL2 }, { accountSid: `AC${'9'.repeat(32)}` }, { mediaFormat: { encoding: 'audio/l16', sampleRate: 16000, channels: 1 } }]) {
    const { sessions, socket, route } = await streaming(over);
    assert.equal(sessions.length, 0, JSON.stringify(over));
    assert.equal(socket.closed, true);
    assert.equal(route.busy, false);
  }
  const { sessions, socket, route, ends } = await streaming();
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].callerNumber, '+12025550123', 'metadata only');
  assert.doesNotMatch(sessions[0].key, /CA[0-9a-f]{32}/, 'Twilio\'s call id never leaves the adapter');
  const heard: number[] = [];
  sessions[0].onAudio((ulaw) => heard.push(ulaw.byteLength));
  socket.message({ event: 'media', streamSid: 'MZ1', media: { track: 'inbound', payload: Buffer.alloc(160, 0x7f).toString('base64') } });
  assert.deepEqual(heard, [160]);
  sessions[0].send(new Uint8Array(400));
  assert.deepEqual(socket.sent.map((m) => (m.media as { payload: string }).payload.length), [216, 216, 108], '20 ms pieces, base64');
  assert.ok(socket.sent.every((m) => m.event === 'media' && m.streamSid === 'MZ1'));
  sessions[0].clear();
  assert.deepEqual(socket.sent.at(-1), { event: 'clear', streamSid: 'MZ1' });
  socket.message({ event: 'stop', streamSid: 'MZ1' });
  socket.close();
  assert.deepEqual(ends, ['hung-up'], 'one end, however many signals');
  assert.equal(route.busy, false);
});

test('stream: oversized media, a flood, a second START and silence end the call; media before START never flows', async () => {
  const big = await streaming();
  big.socket.message({ event: 'media', streamSid: 'MZ1', media: { payload: Buffer.alloc(MAX_FRAME + 1).toString('base64') } });
  assert.deepEqual(big.ends, ['bad-media']);
  const flood = await streaming();
  for (let i = 0; i < 250; i++) flood.socket.message({ event: 'mark', streamSid: 'MZ1', mark: { name: String(i) } });
  assert.deepEqual(flood.ends, ['flood']);
  const twice = await streaming();
  twice.socket.message(start());
  assert.deepEqual(twice.ends, ['second-start']);
  const quiet = await streaming();
  quiet.timers.advance(IDLE_MS);
  assert.deepEqual(quiet.ends, ['idle']);
  const early = setup();
  await webhook(early.route);
  await upgrade(early.route, 'bind1');
  const socket = new FakeSocket();
  let opened = 0;
  attachTwilioStream(socket, early.route, () => { opened++; }, { timers: fakeTimers() });
  socket.message({ event: 'media', streamSid: 'MZ1', media: { payload: 'AAAA' } });
  assert.equal(opened, 0);
  assert.equal(socket.closed, true);
  assert.equal(early.route.busy, false);
});

test('the phone port: only its two paths on 127.0.0.1, Twilio-signed over the configured URL, end to end to the stream', async () => {
  const { route } = setup();
  const opened: PhoneSession[] = [];
  const ingress = new LocalIngress({ route: () => route, stream: (socket, r) => attachTwilioStream(socket, r, (session) => opened.push(session)) });
  await ingress.listen(0);
  const base = `http://127.0.0.1:${ingress.port}`;
  try {
    const params = fields();
    const body = new URLSearchParams(params).toString();
    const post = (path: string, signature: string, type = 'application/x-www-form-urlencoded') => fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': type, 'X-Twilio-Signature': signature, Host: 'phone.example.org' }, body });
    assert.equal((await fetch(`${base}/`)).status, 404);
    assert.equal((await post(voicePath(CONFIG.routeId), 'bad')).status, 403);
    assert.equal((await post(voicePath(CONFIG.routeId), sign(`${CONFIG.publicUrl}${voicePath(CONFIG.routeId)}`, params), 'application/json')).status, 415);
    const big = await fetch(`${base}${voicePath(CONFIG.routeId)}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'a='.padEnd(20_000, 'x') });
    assert.equal(big.status, 413);
    const good = await post(voicePath(CONFIG.routeId), sign(`${CONFIG.publicUrl}${voicePath(CONFIG.routeId)}`, params));
    assert.equal(good.status, 200);
    assert.match(good.headers.get('content-type') ?? '', /text\/xml/);
    assert.match(await good.text(), /<Stream url="wss:\/\/phone\.example\.org\/t\/R+\/stream\/bind1"\/>/);
    const refused = await new Promise<number>((resolve) => { const ws = new WebSocket(`ws://127.0.0.1:${ingress.port}${streamPath(CONFIG.routeId, 'bind1')}`, { headers: { 'X-Twilio-Signature': 'bad' } }); ws.on('unexpected-response', (_q, res) => resolve(res.statusCode ?? 0)); ws.on('error', () => resolve(-1)); });
    assert.equal(refused, 403);
    const ws = new WebSocket(`ws://127.0.0.1:${ingress.port}${streamPath(CONFIG.routeId, 'bind1')}`, { headers: { 'X-Twilio-Signature': sign(streamUrl('bind1'), []) } });
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    ws.send(JSON.stringify(start()));
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(opened.length, 1);
    ws.close();
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(route.busy, false, 'the caller hung up: slot free');
  } finally { ingress.close(); }
});

test('reach: no address says so with the one fix; the probe proves the address ends at this port, once per token', async () => {
  const { route } = setup();
  const ingress = new LocalIngress({ route: () => route, stream: () => undefined });
  await ingress.listen(0);
  const local = `http://127.0.0.1:${ingress.port}`;
  try {
    const none = await reachOf({ routeId: CONFIG.routeId, ingress });
    assert.equal(none.ok, false);
    assert.match((none as { say: string }).say, new RegExp(`^No public address yet.*Fix: .*Cloudflare Tunnel with a fixed name.*127\\.0\\.0\\.1:${ingress.port}`));
    assert.deepEqual(await reachOf({ publicUrl: local, routeId: CONFIG.routeId, ingress }), { ok: true, url: local });
    const elsewhere = await reachOf({ publicUrl: local, routeId: CONFIG.routeId, ingress: { port: ingress.port, expectProbe: () => undefined } });
    assert.match((elsewhere as { say: string }).say, /no longer reaches this PC \(it answered 404 – it ends somewhere else\).*Fix: start the tunnel again/);
    const gone = await reachOf({ publicUrl: 'http://127.0.0.1:9', routeId: CONFIG.routeId, ingress });
    assert.equal(gone.ok, false);
    let used = '';
    const quick = await reachOf({ publicUrl: 'https://four-words-here.trycloudflare.com', routeId: CONFIG.routeId, ingress, fetch: (async (url: string) => { used = url.replace('https://four-words-here.trycloudflare.com', local); return fetch(used); }) as typeof fetch });
    assert.equal(quick.ok, true);
    assert.match((quick as { warn: string }).warn, /changes on every restart/);
    assert.equal((await fetch(used)).status, 404, 'a used token answers no more');
    assert.equal((await fetch(`${local}/t/${CONFIG.routeId}/probe/${'A'.repeat(22)}`)).status, 404);
    assert.equal((await reachOf({ publicUrl: local, routeId: CONFIG.routeId, ingress: null })).ok, false);
  } finally { ingress.close(); }
});
