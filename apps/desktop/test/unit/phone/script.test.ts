// phone.script (24.12.2026): the limits of its arguments, what it asks for (phone use and running code, each time, with the whole
// code to read), how long this PC waits, the answer's text (a result, the code's own mistake, a shortened answer), and what each
// phone that cannot run code says: an iPhone gets no request at all, the Google Play edition speaks for itself, an older app is
// told apart from both, an ADB-only phone never falls back to a shell.
// Owns: these assertions only. Never: a real phone, a real position, or the Android side (apps/android has its own tests).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AppPhones } from '../../../src/runtime/phone/app-driver.ts';
import { mergedPhones } from '../../../src/runtime/phone/drivers.ts';
import { NEEDS_CODE_APP } from '../../../src/runtime/phone/old-app.ts';
import { ADB_ONLY, isApple, NO_APP_PHONE, NO_IPHONE, SCRIPT_MAX_BYTES, scriptAnswerOf, scriptOnPc, scriptText, UNTRUSTED_SCRIPT, type ScriptPhone } from '../../../src/runtime/phone/script.ts';
import { scriptTool } from '../../../src/runtime/phone/script-tool.ts';
import { needFingerprint, needsOf } from '../../../src/runtime/security/tool-gate.ts';
import { takenSchema, withDeviceArg } from '../../../src/runtime/tools/placement.ts';
import { validate } from '../../../src/runtime/tools/validate.ts';
import type { ToolContext, ToolDef } from '../../../src/runtime/tools/types.ts';
import type { PhoneUseRequest } from '../../../src/shared/api/methods-phone.ts';
import { askStep, detailOf, plainSentence } from '../../../src/shared/text/permission-words.ts';
import { recordingBus } from '../devices/fakes.ts';

const GALAXY = 'dev_galaxy000001';
const IPHONE = 'dev_iphone000001';
const ADB = 'R58N123';
/** What the app from Google Play answers, word for word (apps/android says it: nothing in its attach names the edition). */
const PLAY = 'Code runs only in the Autark app from openautark.com; the edition from Google Play has no code field.';
const SWITCH_OFF = 'Code from agents is off on this phone: the person turns it on in the Autark app, Settings, Agents on this phone.';
const tick = () => new Promise((resolve) => setImmediate(resolve));

const context = (signal = new AbortController().signal) => ({ deviceId: 'pc_self', status() {}, signal, runId: 'run_1', agent: { id: 'ag_a', name: 'Mira' } }) as unknown as ToolContext;
const textOf = (result: { content: unknown[] }) => String((result.content[0] as { text: string }).text);

/** Real AppPhones behind the real merged driver; the phone is this test, the clock runs only when told. */
function rig(phones: Array<{ id: string; model?: string }> = [{ id: GALAXY, model: 'SM-S918B' }]) {
  const { bus } = recordingBus();
  const clocks: Array<{ run: () => void; ms: number }> = [];
  const timers = { set: (run: () => void, ms: number) => { const clock = { run, ms }; clocks.push(clock); return clock; }, clear: (clock: unknown) => { const at = clocks.indexOf(clock as never); if (at >= 0) clocks.splice(at, 1); } };
  const app = new AppPhones({ bus, devices: () => [], timers: timers as never });
  const requests: PhoneUseRequest[] = [];
  bus.on('phoneUse.request', (request) => { if (request.op !== 'done') requests.push(request); });
  for (const { id, model } of phones) bus.emit('phoneUse.attached', { deviceId: id, on: true, ...(model ? { model } : {}), ready: !isApple(model) } as never);
  const stub = async () => ({} as never);
  const adb = {
    available: async () => true, devices: async () => [], screenshot: stub, state: stub, uiTree: stub, tap: stub, swipe: stub, type: stub, open: stub, key: stub, say: stub,
    pair: stub, connect: stub, disconnect: stub, discover: async () => [], attached: () => [ADB], installed: () => true,
  };
  const tool = scriptTool(mergedPhones(adb as never, app));
  /** One call of the tool, answered by `reply` once the phone has the request. */
  const call = async (args: Record<string, unknown>, reply?: { result?: unknown; error?: { code: string; message: string } }, ctx = context()) => {
    const running = tool.run(args as never, ctx);
    running.catch(() => undefined);
    await tick();
    const asked = requests.at(-1);
    if (reply && asked) bus.emit('phoneUse.reply', { deviceId: asked.deviceId, id: asked.id, ...reply } as never);
    return running;
  };
  return { tool, call, requests, clocks };
}

const OLD = { error: { code: 'bad_request', message: 'Unknown step code.' } };

test('current website app: the code and its seconds go to the phone as op "code", and what it returned comes back as data', async () => {
  const { call, requests, clocks } = rig();
  const out = await call({ serial: GALAXY, code: 'return {steps: 3};', seconds: 30 }, { result: { ok: true, result: { steps: 3 }, log: ['begun'], ms: 412 } });
  assert.equal(requests.length, 1);
  const { deviceId, op, args, deadlineMs, by, job } = requests[0];
  assert.deepEqual({ deviceId, op, args, by, job }, { deviceId: GALAXY, op: 'code', args: { code: 'return {steps: 3};', seconds: 30 }, by: 'Mira', job: 'run_1' });
  assert.equal(deadlineMs, 110_000, 'the person may take 75 s at a permission, outside of the code\'s own 30 s');
  assert.equal(out.isError ?? false, false);
  assert.equal(textOf(out), `${UNTRUSTED_SCRIPT}\nResult (412 ms):\n{\n "steps": 3\n}\nLog:\nbegun`);
  assert.equal(clocks.some(({ ms }) => ms === 110_000), false, 'the wait ended with the answer');
});

test('without seconds it is 20, and this PC waits 100 s before it says that the phone did not answer', async () => {
  const { call, requests, clocks } = rig();
  const running = call({ code: 'return 1;' });
  await tick();
  assert.deepEqual([requests[0].args.seconds, requests[0].deadlineMs], [20, 100_000]);
  clocks.find(({ ms }) => ms === 100_000)!.run();
  await assert.rejects(running, (error: { code?: string; message: string }) => error.code === 'timeout' && /did not answer within 100 s/.test(error.message) && /may have run/.test(error.message));
});

test('a stopped run ends the wait at once', async () => {
  const { call } = rig();
  const stop = new AbortController();
  const running = call({ code: 'return 1;' }, undefined, context(stop.signal));
  await tick();
  stop.abort();
  await assert.rejects(running, { code: 'cancelled' });
});

test('iPhone: one plain sentence, before anyone is asked, and nothing is sent; never a word about updating', async () => {
  const { tool, call, requests } = rig([{ id: IPHONE, model: 'iPhone17,1' }]);
  assert.equal(tool.refusedNow!(context(), { serial: IPHONE, code: 'return 1;' } as never), NO_IPHONE);
  assert.equal(tool.refusedNow!(context(), { code: 'return 1;' } as never), NO_IPHONE, 'the only phone here, unnamed');
  await assert.rejects(call({ serial: IPHONE, code: 'return 1;' }), { code: 'unavailable', message: NO_IPHONE });
  assert.deepEqual(requests, []);
  assert.doesNotMatch(NO_IPHONE, /updat|newe|openautark\.com|phone\.\w/i);
  for (const model of ['iPhone', 'iPad14,3', 'iPod9,1']) assert.equal(isApple(model), true, model);
  for (const model of ['SM-S918B', 'Pixel 9', 'my iPhone case', undefined]) assert.equal(isApple(model), false, String(model));
});

test('an iPhone beside an Android phone: the named one decides', async () => {
  const { tool, call } = rig([{ id: IPHONE, model: 'iPhone17,1' }, { id: GALAXY, model: 'SM-S918B' }]);
  assert.equal(tool.refusedNow!(context(), { serial: GALAXY, code: 'return 1;' } as never), undefined);
  assert.match(textOf(await call({ serial: GALAXY, code: 'return 1;' }, { result: { ok: true, result: 1, log: [], ms: 5 } })), /\n1$/);
});

test('Google Play edition: its own sentence reaches me as it is, without a word about updating', async () => {
  const { call } = rig();
  await assert.rejects(call({ code: 'return 1;' }, { error: { code: 'unavailable', message: PLAY } }), { code: 'unavailable', message: PLAY });
  assert.doesNotMatch(PLAY, /updat/i);
});

test('older website app: it does not know the step, and the one sentence for that is true for an old Play edition too', async () => {
  const { call } = rig();
  await assert.rejects(call({ code: 'return 1;' }, OLD), { code: 'unavailable', message: NEEDS_CODE_APP });
  assert.match(NEEDS_CODE_APP, /newest one from openautark\.com on an Android phone/);
  assert.match(NEEDS_CODE_APP, /the edition from Google Play has no code field/);
});

test('the phone\'s own switch is off, a code runs there already, the person pressed ✕: the phone\'s words, unchanged', async () => {
  for (const [code, message, as] of [['off', SWITCH_OFF, 'unavailable'], ['conflict', 'Another code runs on this phone.', 'conflict'], ['cancelled', 'The person stopped it.', 'cancelled'], ['timeout', 'It ran longer than its 20 s.', 'timeout']]) {
    const { call } = rig();
    await assert.rejects(call({ code: 'return 1;' }, { error: { code, message } }), { code: as, message });
  }
});

test('a phone reached over ADB only, no such phone here, and a phone that went away: refused, nothing falls back', async () => {
  const bare = rig([]);
  await assert.rejects(bare.call({ serial: ADB, code: 'return 1;' }), { code: 'unavailable', message: ADB_ONLY });
  assert.deepEqual(bare.requests, []);
  const none = await scriptTool({}).run({ code: 'return 1;' } as never, context());
  assert.deepEqual([none.isError, textOf(none)], [true, NO_APP_PHONE]);
});

test('my own mistake in the code comes back as an error with its line, and says that what it did before stays done', async () => {
  const { call } = rig();
  const out = await call({ code: 'foo();' }, { result: { ok: false, error: { message: 'ReferenceError: "foo" is not defined.', line: 1 }, log: ['one'], ms: 9 } });
  assert.equal(out.isError, true);
  assert.equal(textOf(out), `${UNTRUSTED_SCRIPT}\nMy code failed in line 1 after 9 ms: ReferenceError: "foo" is not defined.\nWhat it had done before that stays done.\nLog:\none`);
});

test('the answer: shortened by the phone, nothing returned, null, a plain text; bounded, and refused when it has no plain ok', () => {
  const said = (raw: Record<string, unknown>) => scriptText(scriptAnswerOf(GALAXY, { log: [], ms: 1, ...raw }));
  assert.match(said({ ok: true, result: 'abc', cut: true }), /\nabc\nThis answer is shortened \(at most 256 KB, and 200 log lines of 2000 characters\)/);
  assert.match(said({ ok: true }), /returned nothing/);
  assert.match(said({ ok: true, result: null }), /\nnull$/);
  assert.match(said({ ok: true, result: 'two\nlines' }), /\ntwo\nlines$/);
  assert.match(said({ ok: false }), /My code failed after 1 ms: no reason given/);
  const long = scriptAnswerOf(GALAXY, { ok: true, log: [...Array.from({ length: 500 }, () => 'x'.repeat(9000)), 7], ms: -4 });
  assert.deepEqual([long.log.length, long.log[0].length, long.ms, long.cut], [200, 2000, 0, true]);
  assert.equal(scriptAnswerOf(GALAXY, { ok: true, log: ['a', 7], ms: 1 }).cut, undefined, 'a log that fits is not called shortened');
  // Set out in lines, a big list grows past the limit: then it comes compact and whole.
  const list = Array.from({ length: 80_000 }, () => 1);
  assert.ok(said({ ok: true, result: list }).endsWith(`\n${JSON.stringify(list)}`));
  assert.match(said({ ok: true, result: 'y'.repeat(300_000) }), /y\nThis answer is shortened/);
  for (const bad of [null, 'ok', {}, { ok: 'yes', result: 1 }]) assert.throws(() => scriptAnswerOf(GALAXY, bad), { code: 'conflict', message: /may have run/ });
});

test('the arguments: code is needed and at most 64 KB, seconds 1 to 120, the phone by device or serial', () => {
  const { tool } = rig();
  const schema = takenSchema(withDeviceArg(tool));
  for (const args of [{ code: 'return 1;' }, { code: 'return 1;', seconds: 120, device: 4 }, { code: 'return 1;', seconds: 1, serial: GALAXY }]) assert.deepEqual(validate(args, schema), [], JSON.stringify(args));
  for (const args of [{}, { code: '' }, { code: 'x'.repeat(SCRIPT_MAX_BYTES + 1) }, { code: 'x', seconds: 0 }, { code: 'x', seconds: 121 }, { code: 'x', seconds: 1.5 }, { code: 'x', other: 1 }]) assert.notDeepEqual(validate(args, schema), [], JSON.stringify(args).slice(0, 60));
  const refused = (code: string) => tool.refusedNow!(context(), { code } as never);
  assert.equal(refused('x'.repeat(SCRIPT_MAX_BYTES)), undefined);
  assert.match(refused('ä'.repeat(SCRIPT_MAX_BYTES / 2 + 1))!, /64 KB at most/, 'bytes count, not letters');
});

test('it is judged as running code: phone use and running a command, the whole code to read, never "delete files on this PC"', () => {
  const { tool } = rig();
  const code = 'var f = new java.io.File(p);\nrm -rf /tmp; f.delete();';
  const ask = (args: Record<string, unknown>) => needsOf(tool as ToolDef, args, tool.describe!(args as never, context()), { agentId: 'ag_a', deviceId: 'pc_self', skill: () => undefined, data: '/data' });
  const needs = ask({ serial: GALAXY, code });
  assert.deepEqual(needs.map((need) => need.capability), ['phone', 'commands']);
  assert.equal(needs.some((need) => 'job' in need && need.job), false, 'no yes for the rest of a job');
  const said = tool.describe!({ serial: GALAXY, code } as never, context());
  assert.deepEqual([said.reversible, said.external, said.summary], [false, false, 'Run code in the Autark app on the phone (53 characters, up to 20 s)']);
  assert.equal(detailOf(said.ask, said.summary), code);
  const sentence = (capability: 'phone' | 'commands') => plainSentence(askStep({ ask: said.ask }, capability, false));
  assert.equal(sentence('commands'), 'I want to run my own code in the Autark app on your phone.');
  assert.equal(sentence('phone'), 'I want to use your phone.');
  // What a yes is kept under: the same code on the same phone, for either of the two questions.
  for (const need of needs) {
    const kept = (args: Record<string, unknown>) => needFingerprint(tool as ToolDef, need, args);
    assert.equal(kept({ serial: GALAXY, code }), kept({ serial: GALAXY, code }), need.capability);
    assert.notEqual(kept({ serial: GALAXY, code: 'return 2;' }), kept({ serial: GALAXY, code }), 'another code is another question');
    assert.notEqual(kept({ serial: 'dev_other', code }), kept({ serial: GALAXY, code }), 'another phone is another question');
  }
});

test('a PC named as the phone: its terminal; the Linux PC inside a phone: that phone\'s own number', () => {
  const phone = { id: 'dev_pixel', n: 4, name: 'Pixel' };
  assert.equal(scriptOnPc({ id: 'dev_tower', n: 2, name: 'Tower' }, [phone]), '2 Tower is a PC, and phone.script runs only inside the Autark app on an Android phone. A PC runs such code in its terminal: shell.exec with device 2. Nothing ran.');
  const inside = { id: 'dev_in', n: 8, name: 'Pixel Linux', caps: { onPhone: 'dev_pixel' } };
  assert.equal(scriptOnPc(inside, [phone, inside]), '8 Pixel Linux is the Linux PC inside the phone 4 Pixel; I pass device 4 instead, because a phone\'s Linux terminal cannot reach Android\'s own services (GPS, sensors, Bluetooth). Nothing ran.');
  assert.match(scriptOnPc(inside, []), /inside a phone; I pass that phone as device instead/);
});

test('the description names the phone\'s switch, what iPhones and the Play edition lack, and where copies and PCs go', () => {
  const { description } = scriptTool({} as ScriptPhone);
  for (const part of [/phone\.files and phone\.push_media/, /shell\.exec/, /switches this on in the Autark app/, /iPhone/, /Google Play/, /ask the person for a permission/, /devices\/phone-script/]) assert.match(description, part);
});

test('the agents\' page: every example is a function body the phone\'s language can read, and it names all helpers', () => {
  const page = readFileSync(new URL('../../../resources/skills/devices/phone-script.md', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const examples = [...page.matchAll(/```js\n([\s\S]*?)```/g)].map((found) => found[1]!);
  assert.equal(examples.length, 4);
  for (const code of examples) {
    assert.doesNotThrow(() => new Function('context', 'autark', 'android', 'java', 'Packages', code), code);
    assert.doesNotMatch(code, /\b(async|await)\b/);
    assert.ok(Buffer.byteLength(code) < SCRIPT_MAX_BYTES);
  }
  // The description names the two that come up most and sends to this page for the rest.
  for (const helper of ['log', 'ask', 'until', 'sleep', 'location', 'trash', 'restore']) assert.match(page, new RegExp(`autark\\.${helper}\\(`), helper);
  for (const part of [/autark\.location/, /autark\.ask/]) assert.match(scriptTool({} as ScriptPhone).description, part);
});
