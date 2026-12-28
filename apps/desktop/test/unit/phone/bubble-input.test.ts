// 3.4.13: the person's line from the phone bubble goes at once, with dispatcher.tell, to the ONE run that holds the phone – the part
// that does, never the main run beside it – and a line the run ended without reading is posted into the agent's 1:1; the answer is
// that run's own phone.say (a test run on an S9 10.12.2026: the line went to the main chat and the part holding the phone never read it).
// Owns: these assertions only. Never: a real phone, engine or dispatcher (a fake tell stands for dispatcher.tell).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from '../context/fixture.ts';
import { recordingBus } from '../devices/fakes.ts';
import { AppPhones } from '../../../src/runtime/phone/app-driver.ts';
import { lineDeps, MOONWALK } from '../../../src/runtime/phone/bubble-input.ts';
import { phoneTools } from '../../../src/runtime/phone/tools.ts';
import { findOrCreateDirect } from '../../../src/runtime/chat/direct.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { PhoneUseRequest } from '../../../src/shared/api/methods-phone.ts';
import { LINE_TEXT_MAX } from '../../../src/shared/model/task-center.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';

const PHONE = 'dev_phone0000001';
const OTHER = 'dev_phone0000002';
const SEEN = { interactive: true, locked: false, biometric: false, pkg: 'org.example.notes', title: 'Notes' };

interface Told { agentId: string; runId: string; text: string; onLost: () => void }

/** `running`: the runs this PC works on now (main lane and parts) – dispatcher.tell answers 'held' for any other. */
function rig(running: string[] = ['run_a', 'run_b'], stateResult: () => unknown = () => SEEN) {
  const f = fixture();
  const { bus } = recordingBus();
  const told: Told[] = [];
  const posted: Array<[string, string]> = [];
  const lines = {
    tell: async (agentId: string, runId: string, text: string, onLost: () => void) => {
      if (!running.includes(runId)) return 'held' as const;
      told.push({ agentId, runId, text, onLost });
      return 'all' as const;
    },
    post: (agentId: string, text: string) => { posted.push([agentId, text]); },
  };
  const phones = new AppPhones({ bus, devices: () => [{ id: PHONE, name: 'Pixel 8' }, { id: OTHER, name: 'Pixel 7' }] as never, lines });
  const requests: PhoneUseRequest[] = [];
  bus.on('phoneUse.request', (request) => {
    requests.push(request);
    queueMicrotask(() => bus.emit('phoneUse.reply', { deviceId: request.deviceId, id: request.id, result: request.op === 'state' ? stateResult() : {} }));
  });
  bus.emit('phoneUse.attached', { deviceId: PHONE, on: true, model: 'Pixel 8', ready: true });
  bus.emit('phoneUse.attached', { deviceId: OTHER, on: true, model: 'Pixel 7', ready: true });
  (f.services as { phones?: unknown }).phones = { useOf: (id: string) => phones.useOf(id), inputs: phones.inputs };
  (f.services as { runs?: unknown }).runs = { item: () => undefined, get: () => undefined };
  const tools = phoneTools(phones as never);
  const ctxOf = (runId: string) => ({ agent: f.vid, runId, services: f.services, signal: new AbortController().signal, status() {} }) as unknown as ToolContext;
  const run = async (runId: string, name: string, args: Record<string, unknown>) => {
    const out = await tools.find((tool) => tool.name === name)!.run(args, ctxOf(runId)) as ToolOutput;
    return out.content.map((part) => (part as { text: string }).text).join('\n');
  };
  const ended = (id: string) => bus.emit('run.upserted', { id, status: 'done' } as never);
  return { f, phones, bus, requests, run, told, posted, ended, say: () => requests.filter((request) => request.op === 'say') };
}

const tap = (r: ReturnType<typeof rig>, runId: string) => r.run(runId, 'phone.tap', { x: 1, y: 2, serial: PHONE });
const accept = (r: ReturnType<typeof rig>, job: string, id: string, text: string, device = PHONE) => r.phones.inputs.accept(device, { job, id, text });

test('MUST 1: a line is told to the run at once – no further phone call needed – and nothing goes to a chat', async () => {
  const r = rig();
  await tap(r, 'run_a');
  await accept(r, 'run_a', 'c1', ' take the second link ');
  assert.equal(r.told.length, 1, 'handed over without a next phone.* result');
  assert.deepEqual([r.told[0].agentId, r.told[0].runId], [r.f.vid.id, 'run_a']);
  assert.match(r.told[0].text, /The person wrote from the phone bubble: "take the second link"/);
  assert.match(r.told[0].text, new RegExp(`phone\\.say \\{text\\} \\(serial ${PHONE}\\)`));
  assert.deepEqual(r.posted, [], 'the line was told, so no chat line');
  assert.doesNotMatch(await tap(r, 'run_a'), /second link/, 'a phone result carries no line any more');
});

test('MUST 1: the run ended without reading the line – it is posted as the person’s line into the agent’s 1:1', async () => {
  const r = rig();
  await tap(r, 'run_a');
  await accept(r, 'run_a', 'c1', 'are you done?');
  r.told[0].onLost();
  assert.deepEqual(r.posted, [[r.f.vid.id, 'are you done?']]);
});

test('MUST 1: no such run on this PC (a linked PC’s run) is not_found, so the bubble says not sent', async () => {
  const r = rig(['run_other']);
  await tap(r, 'run_a');
  await assert.rejects(accept(r, 'run_a', 'c1', 'hi'), { code: 'not_found' });
  assert.deepEqual([r.told.length, r.posted.length], [0, 0]);
});

test('SHOULD 2: main run and its part both run, the part holds the phone: only the part gets the line', async () => {
  const r = rig(['run_main', 'run_part']);
  await r.phones.state(PHONE, { job: 'run_main' }, true); // the main run only reads the phone – it does not hold it
  await tap(r, 'run_part');
  await accept(r, 'run_part', 'c1', 'use the other app');
  assert.deepEqual(r.told.map((item) => item.runId), ['run_part'], 'tell called with the part’s run id, never the main’s');
  await assert.rejects(accept(r, 'run_main', 'c2', 'x'), { code: 'not_found' });
  assert.equal(r.told.length, 1);
});

test('lines for a run that holds another phone, never held one, or ended are refused; a read does not hold', async () => {
  const r = rig();
  await tap(r, 'run_a');
  await r.phones.state(PHONE, { job: 'run_state' }, true);
  const refuse = (device: string, job: string) => assert.rejects(accept(r, job, `${device}${job}`, 'x', device), { code: 'not_found' });
  await refuse(PHONE, 'run_never');
  await refuse(PHONE, 'run_state');
  await refuse(OTHER, 'run_a'); // run_a holds PHONE, not OTHER
  r.ended('run_a');
  await refuse(PHONE, 'run_a');
  assert.equal(r.told.length, 0);
});

test('a resend of the same client id is handed over once – also while the first is under way', async () => {
  const r = rig();
  await tap(r, 'run_a');
  await Promise.all([accept(r, 'run_a', 'c1', 'hello'), accept(r, 'run_a', 'c1', 'hello')]);
  await accept(r, 'run_a', 'c1', 'hello');
  assert.equal(r.told.length, 1);
  await accept(r, 'run_a', 'c2', 'hello');
  assert.equal(r.told.length, 2, 'another client id is another line');
});

test('the person\'s own Moonwalk job takes no line: the bubble says so instead of "the AI is finished"', async () => {
  const r = rig();
  await r.phones.tap(PHONE, 1, 2, { job: 'moonwalk:1', by: MOONWALK });
  await assert.rejects(accept(r, 'moonwalk:1', 'l1', 'take the second one'), { code: 'not_found', message: /^Moonwalk takes no lines while it works/ });
  await assert.rejects(accept(r, 'moonwalk:1', 'l2', 'take the second one', OTHER), { code: 'not_found', message: /is finished/ });
  assert.deepEqual([r.told, r.posted], [[], []]);
});

test('with phone use off, and for an empty or too long line, nothing is handed over', async () => {
  const r = rig();
  await tap(r, 'run_a');
  await assert.rejects(accept(r, 'run_a', 'e', '  '), { code: 'bad_request' });
  await assert.rejects(accept(r, 'run_a', 'l', 'x'.repeat(LINE_TEXT_MAX + 1)), { code: 'bad_request' });
  r.bus.emit('phoneUse.attached', { deviceId: PHONE, on: false, model: 'Pixel 8', ready: true });
  await assert.rejects(accept(r, 'run_a', 'c', 'x'), { code: 'not_found' });
  assert.equal(r.told.length, 0);
});

test('SHOULD 1: the answer is the run’s own phone.say – it shows in that run’s bubble; there is no pb_ route', async () => {
  const r = rig();
  await tap(r, 'run_a');
  await accept(r, 'run_a', 'c1', 'which link?');
  await r.run('run_a', 'phone.say', { text: 'The second one.', serial: PHONE });
  assert.deepEqual([r.say()[0].args.text, r.say()[0].job, r.say()[0].deviceId], ['The second one.', 'run_a', PHONE]);
  assert.doesNotMatch(r.told[0].text, /pb_/);
});

test('phone.wait ends when the app flags that the person wrote', async () => {
  const r = rig(['run_a'], () => ({ ...SEEN, wrote: true }));
  await tap(r, 'run_a');
  const out = await r.run('run_a', 'phone.wait', { for: 'app', value: 'org.example.other', timeoutS: 30, serial: PHONE });
  assert.match(out, /Stopped waiting: the person wrote from the phone bubble\./);
});

test('lineDeps: tell is the dispatcher’s (held when it cannot tell); post is the person’s line into their 1:1 with the agent, via phone', async () => {
  const f = fixture();
  const direct = findOrCreateDirect(f.services, HUMAN_ID, f.vid.id);
  const sent: unknown[] = [];
  const asked: unknown[][] = [];
  const services = Object.assign(f.services, { dispatcher: { tell: async (...args: unknown[]) => { asked.push(args); return 'refused'; } }, chats: { send: (input: unknown) => { sent.push(input); } } }) as unknown as RuntimeServices;
  const deps = lineDeps(() => services);
  const lost = () => undefined;
  assert.equal(await deps.tell('agent_1', 'run_1', 'hi', lost), 'refused');
  assert.deepEqual(asked, [['agent_1', 'run_1', 'hi', lost]]);
  deps.post(f.vid.id, 'hello', PHONE);
  assert.deepEqual(sent, [{ conversationId: direct, body: 'hello', authorId: HUMAN_ID, authorKind: 'human', meta: { via: 'phone' }, readOn: PHONE }]);
  assert.equal(await lineDeps(() => ({ dispatcher: {} }) as unknown as RuntimeServices).tell('a', 'r', 't', lost), 'held');
});
