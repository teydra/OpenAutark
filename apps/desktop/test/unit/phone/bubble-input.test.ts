// 3.4.13: the person's line from the phone bubble reaches the ONE run that holds the phone, in its next phone.* result, and only
// the answer addressed to that line (pb_…) shows in the same bubble – once, from that run, no chat line either way
// (Sara's S9 run 10.12.2026: the line went to the main chat and the part holding the phone never read it).
// Owns: these assertions only. Never: a real phone, engine or dispatcher.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from '../context/fixture.ts';
import { recordingBus } from '../devices/fakes.ts';
import { AppPhones } from '../../../src/runtime/phone/app-driver.ts';
import { phoneTools } from '../../../src/runtime/phone/tools.ts';
import { ChatOutbox } from '../../../src/runtime/agents/chat-out.ts';
import { chatTools } from '../../../src/runtime/tools/builtin/chat.ts';
import type { PhoneUseRequest } from '../../../src/shared/api/methods-phone.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';

const PHONE = 'dev_phone0000001';
const OTHER = 'dev_phone0000002';
const SEEN = { interactive: true, locked: false, biometric: false, pkg: 'org.example.notes', title: 'Notes' };

function rig(stateResult: () => unknown = () => SEEN) {
  const f = fixture();
  const { bus } = recordingBus();
  const phones = new AppPhones({ bus, devices: () => [{ id: PHONE, name: 'Pixel 8' }, { id: OTHER, name: 'Pixel 7' }] as never });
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
  const said = () => requests.filter((request) => request.op === 'say');
  const inputOf = (text: string) => /pb_[A-Za-z0-9_-]+/.exec(text)?.[0];
  const ended = (id: string) => bus.emit('run.upserted', { id, status: 'done' } as never);
  return { f, phones, bus, requests, run, said, inputOf, ended, ctxOf };
}

/** A `<chat to>` block of a run goes through the real outbox. */
async function blockFrom(r: ReturnType<typeof rig>, runId: string, to: string, body: string): Promise<void> {
  const out = new ChatOutbox(r.f.services, { agentId: r.f.vid.id, runId });
  out.text(`<chat to="${to}">${body}</chat>`);
  await out.done();
}

const tap = (r: ReturnType<typeof rig>, runId: string) => r.run(runId, 'phone.tap', { x: 1, y: 2, serial: PHONE });

test('a line reaches only the run that holds the phone, in its next phone result, once', async () => {
  const r = rig();
  await tap(r, 'run_a');
  await tap(r, 'run_b');
  const first = r.phones.inputs.accept(PHONE, { job: 'run_a', id: 'c1', text: ' take the second link ' });
  assert.match(first.input, /^pb_/);
  assert.doesNotMatch(await tap(r, 'run_b'), /second link/, 'another run on the same phone never reads it');
  const forA = await tap(r, 'run_a');
  assert.match(forA, /The person wrote from the phone bubble: "take the second link"/);
  assert.equal(r.inputOf(forA), first.input);
  assert.doesNotMatch(await tap(r, 'run_a'), /second link/, 'given out once');
});

test('a resend of the same client id is the same line: the same id, nothing queued twice', async () => {
  const r = rig();
  await tap(r, 'run_a');
  const one = r.phones.inputs.accept(PHONE, { job: 'run_a', id: 'c1', text: 'hello' });
  assert.equal(r.phones.inputs.accept(PHONE, { job: 'run_a', id: 'c1', text: 'hello' }).input, one.input);
  const out = await tap(r, 'run_a');
  assert.equal(out.split('"hello"').length - 1, 1, out);
  assert.equal(r.phones.inputs.accept(PHONE, { job: 'run_a', id: 'c1', text: 'hello' }).input, one.input, 'also after it was read');
  assert.doesNotMatch(await tap(r, 'run_a'), /hello/);
});

test('a run that never used this phone, another phone and an ended run get no line', async () => {
  const r = rig();
  await tap(r, 'run_a');
  const refuse = (device: string, job: string) => assert.throws(() => r.phones.inputs.accept(device, { job, id: `${device}${job}`, text: 'x' }), { code: 'not_found' });
  refuse(PHONE, 'run_never');
  refuse(OTHER, 'run_a'); // run_a holds PHONE, not OTHER
  r.ended('run_a');
  refuse(PHONE, 'run_a');
});

test('a read of the phone does not make its run the holder', async () => {
  const r = rig();
  await r.phones.state(PHONE, { job: 'run_state' }, true);
  assert.throws(() => r.phones.inputs.accept(PHONE, { job: 'run_state', id: 'c', text: 'x' }), { code: 'not_found' });
});

test('with phone use off nothing is accepted', async () => {
  const r = rig();
  await tap(r, 'run_a');
  r.bus.emit('phoneUse.attached', { deviceId: PHONE, on: false, model: 'Pixel 8', ready: true });
  assert.throws(() => r.phones.inputs.accept(PHONE, { job: 'run_a', id: 'c', text: 'x' }), { code: 'not_found' });
});

test('an empty or too long line is refused', async () => {
  const r = rig();
  await tap(r, 'run_a');
  assert.throws(() => r.phones.inputs.accept(PHONE, { job: 'run_a', id: 'e', text: '  ' }), { code: 'bad_request' });
  assert.throws(() => r.phones.inputs.accept(PHONE, { job: 'run_a', id: 'l', text: 'x'.repeat(8001) }), { code: 'bad_request' });
});

test('the answer to the line shows in the same bubble once, from the run that read it', async () => {
  const r = rig();
  await tap(r, 'run_a');
  r.phones.inputs.accept(PHONE, { job: 'run_a', id: 'c1', text: 'which link?' });
  const input = r.inputOf(await tap(r, 'run_a'))!;
  await blockFrom(r, 'run_a', input, 'The second one.');
  assert.equal(r.said().length, 1);
  assert.deepEqual([r.said()[0].args.text, r.said()[0].job, r.said()[0].deviceId], ['The second one.', 'run_a', PHONE]);
  await blockFrom(r, 'run_a', input, 'Again.');
  assert.equal(r.said().length, 1, 'one-use');
});

test('an answer from another run, to a guessed or unread id, or after the run ended shows nothing', async () => {
  const r = rig();
  await tap(r, 'run_a');
  await tap(r, 'run_b');
  r.phones.inputs.accept(PHONE, { job: 'run_a', id: 'c1', text: 'hi' });
  await blockFrom(r, 'run_a', 'pb_notyetread', 'early');
  const input = r.inputOf(await tap(r, 'run_a'))!;
  await blockFrom(r, 'run_b', input, 'from b');
  await blockFrom(r, 'run_a', 'pb_guessed12345', 'guess');
  assert.equal(r.said().length, 0);
  r.ended('run_a');
  await blockFrom(r, 'run_a', input, 'too late');
  assert.equal(r.said().length, 0);
});

test('chat.send to the line id answers in the bubble; another run or a second try is refused', async () => {
  const r = rig();
  await tap(r, 'run_a');
  r.phones.inputs.accept(PHONE, { job: 'run_a', id: 'c1', text: 'hi' });
  const input = r.inputOf(await tap(r, 'run_a'))!;
  const send = (runId: string, to: string) => chatTools.find((tool) => tool.name === 'chat.send')!.run({ to, text: 'Hello there' } as never, r.ctxOf(runId));
  assert.equal((await send('run_b', input)).isError, true);
  assert.equal(r.said().length, 0);
  assert.notEqual((await send('run_a', input)).isError, true);
  assert.equal(r.said().length, 1);
  assert.equal((await send('run_a', input)).isError, true, 'one-use');
});

test('phone.wait ends when the app flags the line, and the line is in that very result', async () => {
  const r = rig(() => ({ ...SEEN, wrote: true }));
  await tap(r, 'run_a');
  r.phones.inputs.accept(PHONE, { job: 'run_a', id: 'c1', text: 'stop, use the other app' });
  const out = await r.run('run_a', 'phone.wait', { for: 'app', value: 'org.example.other', timeoutS: 30, serial: PHONE });
  assert.match(out, /Stopped waiting: the person wrote from the phone bubble\./);
  assert.match(out, /stop, use the other app/);
});
