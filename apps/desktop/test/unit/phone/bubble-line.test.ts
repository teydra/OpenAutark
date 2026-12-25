// The person writes to the agent from the phone's use bubble (owner 08.12.2026). The PC puts the person's 1:1 with the
// holder into each step (the phone never picks an agent), the line that comes back with `via: 'phone'` reads "(from the
// phone bubble)" in the context and in a steer, and a running phone.wait ends when the phone says they wrote.
// Owns: these assertions only. Never: a real phone, engine or dispatcher.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from '../context/fixture.ts';
import { recordingBus } from '../devices/fakes.ts';
import { AppPhones } from '../../../src/runtime/phone/app-driver.ts';
import { phoneTools } from '../../../src/runtime/phone/tools.ts';
import { findOrCreateDirect } from '../../../src/runtime/chat/direct.ts';
import { renderMessages, type RenderContext } from '../../../src/runtime/context/render.ts';
import { PHONE_BUBBLE_NOTE } from '../../../src/runtime/context/via-note.ts';
import { steerInput } from '../../../src/runtime/agents/dispatch-steer.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { PhoneUseRequest } from '../../../src/shared/api/methods-phone.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';

const PHONE = 'dev_phone0000001';
const SEEN = { interactive: true, locked: false, biometric: false, pkg: 'org.example.notes', title: 'Notes' };

function rig(answer: (request: PhoneUseRequest) => unknown) {
  const f = fixture();
  const { bus } = recordingBus();
  const phones = new AppPhones({ bus, devices: () => [{ id: PHONE, name: 'Pixel 8' } as never] });
  const requests: PhoneUseRequest[] = [];
  bus.on('phoneUse.request', (request) => {
    requests.push(request);
    queueMicrotask(() => bus.emit('phoneUse.reply', { deviceId: PHONE, id: request.id, result: answer(request) }));
  });
  bus.emit('phoneUse.attached', { deviceId: PHONE, on: true, model: 'Pixel 8', ready: true });
  const tools = phoneTools(phones as never);
  const run = async (name: string, args: Record<string, unknown>, agent = f.vid) => {
    const ctx = { agent, runId: 'run_phone', services: f.services, signal: new AbortController().signal, status() {} } as unknown as ToolContext;
    const out = await tools.find((tool) => tool.name === name)!.run(args, ctx) as ToolOutput;
    return (out.content[0] as { text: string }).text;
  };
  return { f, requests, run };
}

test('each step carries the person\'s 1:1 with the agent using the phone; an agent unknown here gets none', async () => {
  const { f, requests, run } = rig(() => ({}));
  await run('phone.tap', { x: 1, y: 2 });
  const direct = findOrCreateDirect(f.services, HUMAN_ID, f.vid.id);
  assert.equal(requests[0].chat, direct);
  assert.equal(requests[0].by, f.vid.name);

  await run('phone.tap', { x: 1, y: 2 }, { id: 'ag_elsewhere', name: 'Agent B' } as never);
  assert.equal(requests[1].chat, undefined);
});

test('a line from the phone bubble says so in the context and in a steer', async () => {
  const { f } = rig(() => ({}));
  const direct = findOrCreateDirect(f.services, HUMAN_ID, f.vid.id);
  const typed = f.chats.send({ conversationId: direct, body: 'take the second link', authorId: HUMAN_ID, meta: { via: 'phone' } });
  const plain = f.chats.send({ conversationId: direct, body: 'written in the app', authorId: HUMAN_ID });

  const ctx: RenderContext = { services: f.services, agentId: f.vid.id, humanName: 'Alex', zone: 'UTC', now: Date.now() };
  const shown = renderMessages(ctx, [typed, plain], { images: false }).lines.join('\n').split('\n');
  assert.equal(shown.filter((line) => line.includes(PHONE_BUBBLE_NOTE)).length, 1, shown.join('\n'));
  assert.equal(shown[shown.findIndex((line) => line.includes('take the second link')) + 1], PHONE_BUBBLE_NOTE);
  assert.equal(PHONE_BUBBLE_NOTE, '(from the phone bubble)');

  const steered = steerInput(f.services, f.vid.id, direct, 0)!.text;
  assert.match(steered, /take the second link \(from the phone bubble\)/);
  assert.doesNotMatch(steered, /written in the app \(from the phone bubble\)/);
});

test('a running phone.wait ends when the phone says the person wrote', async () => {
  let reads = 0;
  const { run } = rig(() => (++reads === 2 ? { ...SEEN, wrote: true } : SEEN));
  const out = await run('phone.wait', { for: 'app', value: 'org.example.other', timeoutS: 30 });
  assert.equal(out, 'Stopped waiting: the person wrote from the phone bubble.');
  assert.equal(reads, 2);
});

test('a line typed while phone.say asks ends the ask; the words reach the agent once, as the chat line', async () => {
  const { f, run } = rig(() => ({ wrote: true })); // the phone's reply, sent once Autark has their line
  const direct = findOrCreateDirect(f.services, HUMAN_ID, f.vid.id);
  f.chats.send({ conversationId: direct, body: 'take the second link', authorId: HUMAN_ID, meta: { via: 'phone' } });
  const out = await run('phone.say', { text: 'Which link?', ask: true });
  assert.equal(out, 'The person wrote in the bubble instead of tapping; their line follows.');
  const context = `${out}\n${steerInput(f.services, f.vid.id, direct, 0)!.text}`;
  assert.equal(context.split('take the second link').length - 1, 1, context);
});

test('a tapped button stays the answer of phone.say', async () => {
  const { run } = rig(() => ({ answer: 'Later' }));
  assert.equal(await run('phone.say', { text: 'Send it now?', buttons: ['Later'] }), 'The person tapped "Later".');
});

// 25.12.2026, S23: a question for the phone with ask and "Later" showed only "Later" and ✕, so nobody could say yes.
test('phone.say with ask always offers ✓, also beside my own answers; without ask only mine are offered', async () => {
  const { requests, run } = rig(() => ({ answer: 'yes' }));
  const offered = async (args: Record<string, unknown>) => {
    const out = await run('phone.say', { text: 'May I have the phone?', ...args });
    const { ask, buttons } = requests.at(-1)!.args as { ask?: boolean; buttons?: string[] };
    return { out, ask, buttons };
  };
  const beside = await offered({ ask: true, buttons: ['Later', 'In an hour'] });
  assert.deepEqual(beside.buttons, ['✓', 'Later', 'In an hour']);
  assert.match(beside.out, /answered ✓: the phone is mine/);
  assert.deepEqual((await offered({ ask: true, buttons: ['Later', 'In an hour', ' ✓ '] })).buttons, ['✓', 'Later', 'In an hour'], 'once, and first: the notification shows two');
  assert.deepEqual((await offered({ ask: true, buttons: ['✕'] })).buttons, ['✓', '✕']);
  assert.deepEqual((await offered({ buttons: ['Red', 'Blue'] })).buttons, ['Red', 'Blue']);
  const plain = await offered({ ask: true });
  assert.deepEqual([plain.ask, plain.buttons], [true, undefined], 'the app shows ✓ and ✕ by itself');

  const asked = requests.length;
  const eight = ['1', '2', '3', '4', '5', '6', '7', '8'];
  await assert.rejects(run('phone.say', { text: 'Which one?', ask: true, buttons: eight }), /at most 7 of my own/);
  assert.equal(requests.length, asked, 'no answer of mine falls off unseen');
  assert.deepEqual((await offered({ buttons: eight })).buttons, eight);
  assert.deepEqual((await offered({ ask: true, buttons: [...eight.slice(1), '✓'] })).buttons, ['✓', ...eight.slice(1)], 'seven of mine and ✓ fit');
});
