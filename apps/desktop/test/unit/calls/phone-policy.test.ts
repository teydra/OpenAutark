// 3.1.161 (PHONE-ANSWER-DESIGN.md proof order 2): who may be answered when – off by default, exact hour endpoints,
// overnight, both DST transitions as the PC's wall-clock minutes, half-set or equal windows fail closed, the chosen agent
// only (gone or archived: no substitute), no voice or provider: refused; calls.phone is checked strictly and never
// travels to another PC; the carrier codes; and call.phone: status names what is missing, set makes the route id
// and the port once, says plainly when there is no public address yet, refuses an unknown agent or handle, and changes need the setup switch while reading does not.
// Owns: these checks. Never: a real settings file, secret or phone.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { agent, harness } from '../chat/harness.ts';
import { phoneNumbers } from './forwarded-fixture.ts';
import { forwardCodes, telLink, type PhoneAnswerSettings } from '../../../src/shared/model/phone-answer.ts';
import { admit, hoursAllow, type AdmitInput } from '../../../src/runtime/calls/phone/admit.ts';
import { validateCalls } from '../../../src/runtime/settings/call-keys.ts';
import { deepMerge } from '../../../src/runtime/settings/validate.ts';
import { travels } from '../../../src/runtime/devices/sync/settings.ts';
import { callPhone } from '../../../src/runtime/tools/builtin/call-phone.ts';
import type { CallSettings } from '../../../src/shared/model/call-live.ts';

const m = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

test('hours: start inclusive, end exclusive, overnight wraps, all day without; bad windows fail closed', () => {
  const day = { from: '08:00', to: '18:00' };
  assert.equal(hoursAllow(day, m('07:59')), false);
  assert.equal(hoursAllow(day, m('08:00')), true);
  assert.equal(hoursAllow(day, m('17:59')), true);
  assert.equal(hoursAllow(day, m('18:00')), false);
  const night = { from: '22:00', to: '06:00' };
  assert.deepEqual([m('21:59'), m('22:00'), m('23:59'), 0, m('05:59'), m('06:00')].map((minute) => hoursAllow(night, minute)), [false, true, true, true, true, false]);
  assert.equal(hoursAllow(undefined, m('03:00')), true);
  for (const bad of [{ from: '08:00' }, { from: '08:00', to: '08:00' }, { from: '8:00', to: '18:00' }, { from: '24:00', to: '01:00' }, [], 'all day']) assert.equal(hoursAllow(bad, m('09:00')), 'bad', JSON.stringify(bad));
  assert.equal(hoursAllow(day, 1440), 'bad');
});

test('DST on the PC\'s wall clock: a skipped hour never occurs, a repeated one is judged the same both times', () => {
  const window = { from: '02:00', to: '03:00' };
  const spring = [m('01:58'), m('01:59'), m('03:00'), m('03:01')]; // 02:00–02:59 do not exist
  assert.deepEqual(spring.map((minute) => hoursAllow(window, minute)), [false, false, false, false]);
  const autumn = [m('02:30'), m('02:59'), m('02:00'), m('02:30'), m('03:00')]; // 02:00–02:59 twice
  assert.deepEqual(autumn.map((minute) => hoursAllow(window, minute)), [true, true, true, true, false]);
});

test('admission: off by default, then hours, the chosen agent only, provider, voice – in that order', () => {
  const ok: AdmitInput = { answer: true, hours: undefined, localMinute: 600, agent: { id: 'agent-1' }, voiceReady: true, providerReady: true };
  assert.deepEqual(admit(ok), { ok: true, agentId: 'agent-1' });
  assert.deepEqual(admit({ ...ok, answer: undefined }), { ok: false, reason: 'off' });
  assert.deepEqual(admit({ ...ok, answer: 'true' }), { ok: false, reason: 'off' });
  assert.deepEqual(admit({ ...ok, hours: { from: '22:00', to: '06:00' } }), { ok: false, reason: 'closed-hours' });
  assert.deepEqual(admit({ ...ok, hours: { from: '22:00' } }), { ok: false, reason: 'bad-hours' });
  assert.deepEqual(admit({ ...ok, agent: undefined }), { ok: false, reason: 'no-agent' });
  assert.deepEqual(admit({ ...ok, agent: { id: 'agent-1', archived: true } }), { ok: false, reason: 'no-agent' });
  assert.deepEqual(admit({ ...ok, providerReady: false }), { ok: false, reason: 'provider' });
  assert.deepEqual(admit({ ...ok, voiceReady: false }), { ok: false, reason: 'no-voice' });
});

const valid: PhoneAnswerSettings = { answer: true, agentId: 'agent-1', hours: { from: '08:00', to: '18:00' }, language: 'de', provider: 'twilio', receivingNumber: '+12025550100', accountSid: `AC${'0'.repeat(32)}`, authTokenRef: 'secret://twilio-auth', publicUrl: 'https://phone.example.org', routeId: 'R'.repeat(22), port: 41_000 };
const check = (phone: unknown) => { try { validateCalls({ audioPort: false, phone } as CallSettings, (path, expected) => { throw new Error(`${path}: ${expected}`); }); return 'ok'; } catch (error) { return (error as Error).message.split(':')[0]; } };

test('calls.phone is checked strictly; hours merge and clear; it never travels to another PC', () => {
  assert.equal(check(valid), 'ok');
  assert.equal(check({}), 'ok');
  for (const [key, value] of Object.entries({ answer: 'yes', handling: 'auto', receivingNumber: '0664123', accountSid: 'AC123', authTokenRef: 'plain-token-value', publicUrl: 'http://x.example', routeId: 'short', port: 80, language: 'fr', provider: 'sip', hours: { from: '08:00', to: '08:00' }, token: 'x' })) {
    assert.equal(check({ ...valid, [key]: value }), `calls.phone.${key}`, key);
  }
  const merged = deepMerge<{ calls: CallSettings }>({ calls: { audioPort: false, phone: valid } }, { calls: { phone: { hours: null, answer: false } } });
  assert.equal(merged.calls.phone?.hours, undefined);
  assert.equal(merged.calls.phone?.answer, false);
  assert.equal(merged.calls.phone?.receivingNumber, valid.receivingNumber);
  assert.equal(travels('calls.phone'), false);
  assert.equal(travels('calls.floor'), true);
});

test('calls.phone validates the carrier timer and advice limits', () => {
  for (const ringSeconds of [5, 10, 15, 20, 25, 30]) assert.equal(check({ ringSeconds, guidance: 'a'.repeat(2000) }), 'ok');
  for (const ringSeconds of [0, 7, 12.5, 35, '20']) assert.equal(check({ ringSeconds }), 'calls.phone.ringSeconds');
  for (const guidance of [false, 'a'.repeat(2001)]) assert.equal(check({ guidance }), 'calls.phone.guidance');
});

test('carrier codes: GSM no-answer with timer, busy, unreachable, each with check and erase as tel: links', () => {
  const codes = forwardCodes('+12025550100', 22)!;
  assert.deepEqual(codes.map((code) => code.set), ['**61*0012025550100**20#', '**67*0012025550100#', '**62*0012025550100#'], 'a + inside a code is dropped by a prefilled dialer: 00 form');
  assert.deepEqual(codes.map((code) => code.check), ['*#61#', '*#67#', '*#62#']);
  assert.deepEqual(codes.map((code) => code.erase), ['##61#', '##67#', '##62#']);
  assert.equal(codes[0].setLink, 'tel:**61*0012025550100**20%23');
  assert.equal(codes[0].checkLink, 'tel:*%2361%23');
  assert.equal(codes[0].eraseLink, 'tel:%23%2361%23');
  assert.equal(forwardCodes('+12025550100', 99)![0].set.endsWith('**30#'), true);
  assert.equal(forwardCodes('0664 123'), undefined);
  assert.equal(telLink('##002#'), 'tel:%23%23002%23');
});

function fakeServices(t: TestContext, initial: PhoneAnswerSettings = {}) {
  let settings: { calls: CallSettings } = { calls: { audioPort: false, phone: initial } };
  const { db, bus, org } = harness();
  t.after(() => db.close());
  const mia = org.add(agent('agent-1', 'Mia'));
  org.add(agent('old', 'Old', { archivedAt: 1 }));
  const updates: unknown[] = [];
  return {
    updates,
    services: {
      settings: { get: () => settings, update: (patch: unknown) => { updates.push(patch); settings = deepMerge(settings, patch); check(settings.calls.phone) === 'ok' || (() => { throw new Error('invalid'); })(); return settings; } },
      db, org, numbers: phoneNumbers(bus, mia),
      secrets: { list: () => [{ id: 'twilio-auth' }] },
      clock: { now: () => Date.parse('2026-12-10T10:00:00') },
      log: { info() {}, warn() {} },
    },
  };
}
const run = async (args: Record<string, unknown>, services: unknown) => {
  const result = await callPhone.run(args as never, { services, agent: { id: 'agent-1' } } as never) as { content?: Array<{ text?: string }>; isError?: boolean };
  const text = result.content?.[0]?.text ?? '';
  try { return { error: result.isError, value: JSON.parse(text) as Record<string, unknown> }; } catch { return { error: result.isError, value: { text } }; }
};

test('old answering lines keep the message-only contract until explicitly changed; switch back independently of ringing', async (t) => {
  const { services } = fakeServices(t, valid);
  for (const patch of [{}, { ringSeconds: 10 }, { answer: false }, { answer: true }]) {
    const { value } = await run({ action: 'set', ...patch, language: 'de' }, services);
    assert.equal(value.handling, 'message-only');
    assert.match(String(value.upgrade), /transcript/);
  }
  assert.equal(services.settings.get().calls.phone?.handling, undefined);
  const changed = await run({ action: 'set', handling: 'agent' }, services);
  assert.equal(changed.value.handling, 'agent');
  assert.equal(changed.value.upgrade, undefined);
  const back = await run({ action: 'set', handling: 'message-only' }, services);
  assert.equal(back.value.ringSeconds, 10);
  assert.equal(back.value.handling, 'message-only');
});

test('call.phone previews without saving, keeps advice private and offers a standalone provider fallback', async (t) => {
  const { services, updates } = fakeServices(t, { receivingNumber: valid.receivingNumber, language: 'de', routeId: valid.routeId, port: valid.port });
  const first = await run({}, services);
  assert.equal(first.value.ringSeconds, 20);
  assert.equal(first.value.hasGuidance, false);
  const fallback = first.value.fallback as { setOn: string; twiml: string };
  assert.match(fallback.setOn, /Primary handler fails/);
  assert.match(fallback.twiml, /<Response><Say language="de-DE">[^<]+<\/Say><Hangup\/><\/Response>$/);
  for (const args of [{ ringSeconds: 11 }, { action: 'set', ringSeconds: 31 }, { action: 'set', guidance: 'a'.repeat(2001) }]) {
    assert.equal((await run(args, services)).error, true);
  }
  assert.equal(updates.length, 0);
  const guidance = 'Ask for the order number';
  const saved = await run({ action: 'set', ringSeconds: 15, guidance }, services);
  assert.equal(saved.value.ringSeconds, 15);
  assert.equal(saved.value.previewRingSeconds, null);
  assert.equal(saved.value.hasGuidance, true);
  assert.equal(services.settings.get().calls.phone?.guidance, guidance);
  const preview = await run({ ringSeconds: 25 }, services);
  assert.equal(preview.value.ringSeconds, 15);
  assert.equal(preview.value.previewRingSeconds, 25);
  const code = (value: Record<string, unknown>) => (value.forwarding as { codes: { set: string }[] }).codes[0].set;
  assert.equal(code(preview.value), '**61*0012025550100**25#');
  assert.equal(code((await run({}, services)).value), '**61*0012025550100**15#');
  assert.equal(updates.length, 1);
  assert.equal(JSON.stringify([saved, preview]).includes(guidance), false);
  assert.equal((await run({ action: 'set', guidance: '' }, services)).value.hasGuidance, false);
  assert.equal(services.settings.get().calls.phone?.guidance, undefined);
});

test('call.phone: status says what is missing; set makes the route once, checks agent and handle; only set needs the setup switch', async (t) => {
  const fresh = fakeServices(t);
  const before = await run({}, fresh.services);
  assert.deepEqual(before.value.missing, ['provider', 'receivingNumber', 'accountSid', 'authTokenRef', 'publicUrl', 'routeId']);
  assert.deepEqual(before.value.answersNow, { no: 'answering is off' });
  assert.equal(before.value.forwarding, null);
  assert.match((before.value.publicAddress as { say: string }).say, /^No public address yet – Twilio cannot reach this PC\. Fix: /);
  assert.equal((await run({ action: 'set', agent: 'old' }, fresh.services)).error, true);
  assert.equal((await run({ action: 'set', authTokenRef: 'secret://nope' }, fresh.services)).error, true);
  const { routeId: _r, answer: _o, agentId: agent, ...fields } = valid;
  const set = await run({ action: 'set', ...fields, agent, answer: true }, fresh.services);
  assert.equal(set.error, undefined);
  assert.equal(set.value.handling, 'agent');
  const route = (fresh.services.settings.get().calls.phone as PhoneAnswerSettings).routeId!;
  assert.match(route, /^[A-Za-z0-9_-]{22}$/);
  const port = (fresh.services.settings.get().calls.phone as PhoneAnswerSettings).port!;
  assert.ok(Number.isInteger(port) && port >= 1024 && port !== valid.port, 'Autark picks the port; set takes none');
  assert.equal(set.value.missing, undefined);
  assert.deepEqual(set.value.webhook, { url: `https://phone.example.org/t/${route}/voice`, method: 'POST', setOn: 'the receiving number: Voice › A call comes in › Webhook (Twilio API: VoiceUrl, VoiceMethod=POST)' });
  assert.deepEqual(set.value.answersNow, { no: 'no live voice can open now (a ChatGPT plan with Live voice on, or GPT-Live on an OpenAI key)' });
  assert.equal(((set.value.forwarding as { codes: Array<{ setLink: string }> }).codes[0].setLink), 'tel:**61*0012025550100**20%23');
  await run({ action: 'set', answer: false }, fresh.services);
  assert.equal((fresh.services.settings.get().calls.phone as PhoneAnswerSettings).routeId, route, 'the route stays');
  assert.equal((fresh.services.settings.get().calls.phone as PhoneAnswerSettings).port, port, 'and so does the port');
  assert.equal('port' in (callPhone.inputSchema.properties as object), false);
  const needs = callPhone.needs!;
  assert.deepEqual(needs.more!({ action: 'set' }, { agentId: 'a' }), [{ capability: 'setup' }]);
  assert.deepEqual(needs.more!({}, { agentId: 'a' }), []);
  assert.equal(needs.gate, undefined);
  assert.match(callPhone.description, /take their calls/);
});
