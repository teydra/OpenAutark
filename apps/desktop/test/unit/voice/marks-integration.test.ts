// B-082 integration: the hidden marks reach the agent on every path that shows a person's whole line – a line folded
// into a running turn (agents/dispatch-steer.ts, MARKS_LEGEND once) – and never sit on words they were not made for
// (a condensed line, context/ledger/marks.ts); a person's recording whose hearing failed can be heard again
// (people/rpc-voice.ts) and a call line goes `live`. c1 (08.12.2026): a line dictated whole reads ⟦Diktat⟧…⟦/Diktat⟧ once.
// Owns: these assertions only. Never: real timers, engines, audio or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from '../context/fixture.ts';
import { peopleRig } from '../people/rig.ts';
import { steerInput } from '../../../src/runtime/agents/dispatch-steer.ts';
import { agentBody, renderMessages } from '../../../src/runtime/context/render.ts';
import { renderContext } from '../../../src/runtime/context/delta.ts';
import { register as calls } from '../../../src/runtime/rpc/handlers/calls.ts';
import { DICTATION_CLOSE, DICTATION_OPEN, MARKS_LEGEND, markedForAgent, type TextMarks } from '../../../src/shared/voice/marks.ts';

const SAID = 'Send the offer to Teydra by three';
const MARKS: TextMarks = { dictated: [{ start: 0, end: SAID.length, notes: ['"Teydra" 55 %, maybe "Tedra" 30 %'] }] };

test('steer: a person\'s line folded into a running turn carries its notes, the legend once', () => {
  const f = fixture();
  const chat = f.chats.create({ agentIds: [f.vid.id], createdBy: 'human' });
  const start = f.chats.send({ conversationId: chat.id, body: 'Start', authorId: 'human' });
  f.chats.send({ conversationId: chat.id, body: SAID, authorId: 'human', speech: { source: 'endpoint' }, marks: MARKS });
  f.chats.send({ conversationId: chat.id, body: SAID, authorId: 'human', marks: MARKS });
  const steered = steerInput(f.services, f.vid.id, chat.id, start.seq)!;
  const inline = markedForAgent(SAID, MARKS);
  assert.notEqual(inline, SAID);
  assert.equal(steered.text.split(inline).length - 1, 2, 'both lines with their notes');
  assert.equal(steered.text.split(MARKS_LEGEND).length - 1, 1, 'the legend once');
  const plain = f.chats.send({ conversationId: chat.id, body: 'Typed', authorId: 'human' });
  assert.doesNotMatch(steerInput(f.services, f.vid.id, chat.id, plain.seq - 1)!.text, /⟦/, 'no marks, no legend');
});

test('person: a call line goes `live`; a recording whose hearing failed can be asked once more', async () => {
  const rig = peopleRig({ modules: [calls] });
  try {
    const { client } = await rig.join('Pat');
    const asked: unknown[] = [];
    let fail = true;
    Object.assign(rig.extras, { voice: { transcribe: async (input: unknown) => { asked.push(input); if (fail) throw new Error('down'); return { text: 'hallo' }; } } });
    const ref = await client.call<{ id: string }>('files.upload', { name: 'Utterance.wav', mime: 'audio/wav', dataBase64: Buffer.from('RIFF0000WAVE').toString('base64') });
    await assert.rejects(client.call('voice.transcribe', { fileId: ref.id, live: true }));
    fail = false;
    assert.deepEqual(await client.call('voice.transcribe', { fileId: ref.id, live: true }), { text: 'hallo' });
    assert.deepEqual(asked.at(-1), { fileId: ref.id, language: undefined, live: true });
    await assert.rejects(client.call('voice.transcribe', { fileId: ref.id }), /once/, 'heard: not again');
  } finally { rig.cleanup(); }
});

test('person: a recording asked for while the last one is still heard is refused, not used up', async () => {
  const rig = peopleRig({ modules: [calls] });
  try {
    const { client } = await rig.join('Pat');
    const asked: string[] = [];
    let finish = () => {};
    const first = new Promise<void>((resolve) => { finish = resolve; });
    Object.assign(rig.extras, { voice: { transcribe: async (input: { fileId: string }) => { asked.push(input.fileId); if (asked.length === 1) await first; return { text: 'hallo' }; } } });
    const upload = (bytes: string) => client.call<{ id: string }>('files.upload', { name: 'Utterance.wav', mime: 'audio/wav', dataBase64: Buffer.from(bytes).toString('base64') });
    const one = await upload('RIFF0001WAVE');
    const two = await upload('RIFF0002WAVE');
    const hearing = client.call('voice.transcribe', { fileId: one.id });
    await assert.rejects(client.call('voice.transcribe', { fileId: two.id }), /still being transcribed/);
    finish();
    assert.deepEqual(await hearing, { text: 'hallo' });
    assert.deepEqual(await client.call('voice.transcribe', { fileId: two.id }), { text: 'hallo' });
    assert.deepEqual(asked, [one.id, two.id]);
  } finally { rig.cleanup(); }
});

test('c1: a line dictated whole carries one dictation mark and the legend; typed, mixed and live lines as before', () => {
  const f = fixture();
  const chat = f.chats.create({ agentIds: [f.vid.id], createdBy: 'human' });
  const send = (body: string, extra: Record<string, unknown> = {}) => f.chats.send({ conversationId: chat.id, body, authorId: 'human', ...extra });
  const spoken = send('Mach mir einen Würfel für den Elternabend', { speech: { source: 'endpoint' } });
  assert.equal(agentBody(spoken), `${DICTATION_OPEN}Mach mir einen Würfel für den Elternabend${DICTATION_CLOSE}`);
  const lines = renderMessages(renderContext(f.services, f.vid.id), [spoken], { images: false }).lines.join('\n');
  assert.ok(lines.includes(`${DICTATION_OPEN}Mach mir einen Würfel für den Elternabend${DICTATION_CLOSE}`), lines);
  assert.equal(lines.split(MARKS_LEGEND).length - 1, 1, 'the legend explains the mark');

  const unsure = send(SAID, { speech: { source: 'endpoint' }, marks: MARKS }); // whole and unsure: one tag around, the note under it
  assert.equal(agentBody(unsure), `${DICTATION_OPEN}${SAID}${DICTATION_CLOSE}\n⟦Heard: "Teydra" 55 %, maybe "Tedra" 30 %⟧`);
  const mixed = send('Hallo Felix, bitte den Würfel', { speech: { source: 'endpoint' }, marks: { dictated: [{ start: 13, end: 29 }] } });
  assert.equal(agentBody(mixed), `Hallo Felix, ${DICTATION_OPEN}bitte den Würfel${DICTATION_CLOSE}`, 'a partly typed line keeps its own tag');
  const heard = send('Ruf Lena an', { meta: { dictation: { fileId: 'f1' } } }); // a recording heard into its body
  assert.equal(agentBody(heard), `${DICTATION_OPEN}Ruf Lena an${DICTATION_CLOSE}`);

  assert.equal(agentBody(send('Mach mir einen Würfel')), 'Mach mir einen Würfel', 'typed: no mark');
  assert.equal(agentBody(send('Ja, mach das', { speech: { source: 'endpoint', live: true } })), 'Ja, mach das', 'a live call line has its call note');
  assert.equal(agentBody(send('Ruf Lena an', { meta: { dictation: { fileId: 'f2', failed: true } } })), 'Ruf Lena an', 'not heard: no mark');
});
