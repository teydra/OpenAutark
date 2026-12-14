import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stopGate, wireGate } from '../../../../src/runtime/calls/live/gate-wiring.ts';
import { createLive, setLive } from '../../../../src/runtime/calls/live/live-wiring.ts';
import { CallTalker } from '../../../../src/runtime/calls/talker.ts';
import type { CallParts } from '../../../../src/runtime/calls/wiring.ts';
import { FakeCallLog, liveSetup } from '../live-fixture.ts';
import { fakeVoice } from '../voice-fake.ts';

function room(t: { after(fn: () => void): void }, route: 'gate only' | 'local' | 'relay', benBids = false) {
  const s = liveSetup();
  s.live.stop();
  const log = Object.assign(new FakeCallLog(), { holder: () => 'pc/device:pc', join: () => {} });
  const voice = fakeVoice(() => '<as name="Ava">Wir liefern am Freitag.');
  // Match createCalls: the talker's relay listener is registered before the live chat tap.
  const talker = new CallTalker({ services: () => s.services, voice: voice.opener, calls: log });
  const live = createLive(s.services, log, s.timers, () => false, undefined, talker);
  setLive(s.services, live);
  const luna = fakeVoice((input) => JSON.stringify({
    live: true, bids: benBids && input.includes('The person now says') ? [{ agentId: 'Ben', about: 'the delivery date' }] : [],
  }));
  wireGate(s.services, { log, talker } as unknown as CallParts, { opener: luna.opener });
  t.after(() => { stopGate(s.services); talker.stop(); live.stop(); });
  log.start(s.call, 'call_1');
  const entry = live.hub.entry('call_1')!;
  assert.equal(entry.state.lead, 'ag_ava');
  assert.equal(entry.state.voice, undefined);
  assert.deepEqual(entry.state.floor, { queue: [], aiChain: 0 });

  const say = async (body: string) => {
    const message = s.chats.send({
      conversationId: s.call, body, authorId: 'human', authorKind: 'human', silent: true,
      speech: { source: 'endpoint', live: true },
      meta: { call: { id: 'call_1', participant: 'device:pc', name: 'Laptop', ...(route === 'relay' ? { relay: true as const } : {}) } },
    });
    if (route === 'local') talker.heard(message); // messages.send does this synchronously, only on the holder
    await s.flush();
  };
  const answers = () => ({
    asks: voice.inputs.length,
    spoken: s.chats.messages(s.call, { limit: 10 }).filter((line) => line.meta.call?.voice === 'talker').map((line) => line.authorId),
  });
  const turns = () => s.executor.calls.map((turn) => turn.request.agentId);
  const name = (agentId: string) => live.hub.floor!.named('call_1', [agentId]);
  return { entry, say, answers, turns, name, inputs: voice.inputs, bus: s.services.bus, hub: live.hub, timers: s.timers, flush: s.flush };
}

test('no voice or hold: one question naming the lead gets exactly one answer', async (t) => {
  for (const route of ['gate only', 'local', 'relay'] as const) {
    const { entry, say, answers, turns } = room(t, route);
    await say('Ava, wann liefern wir?');
    assert.equal(entry.lines.filter((line) => line.who === 'person').length, 1);
    if (route === 'gate only') {
      assert.equal(entry.state.floor?.until, undefined);
      assert.deepEqual(turns(), ['ag_ava'], 'without a talker the gate must still wake Ava');
      assert.deepEqual(answers(), { asks: 0, spoken: [] });
    } else {
      assert.deepEqual(turns(), [], route);
      assert.deepEqual(answers(), { asks: 1, spoken: ['ag_ava'] }, route);
    }
  }
});

test('relay: a later question naming Ava gets its own answer', async (t) => {
  const { say, answers, turns } = room(t, 'relay');
  await say('Ava, wann liefern wir?');
  assert.deepEqual(answers(), { asks: 1, spoken: ['ag_ava'] });
  await say('Ava, und der Preis?');
  assert.deepEqual(answers(), { asks: 2, spoken: ['ag_ava', 'ag_ava'] });
  assert.deepEqual(turns(), []);
});

test('relay: a question during a streaming answer still gets its own turn', async (t) => {
  const { say, answers, turns, inputs, bus } = room(t, 'relay');
  let followUp: Promise<void> | undefined;
  const off = bus.on('message.created', (row) => {
    if (row.meta.call?.voice !== 'talker' || row.state !== 'streaming') return;
    off();
    followUp = say('Ben, und der Preis?');
  });
  await say('Ben, wann liefern wir?');
  await followUp;
  assert.deepEqual(answers(), { asks: 2, spoken: ['ag_ben', 'ag_ben'] });
  assert.match(inputs[1], /und der Preis/);
  assert.deepEqual(turns(), []);
});

test('relay: only the named non-lead answers, even when the voice tags Ava', async (t) => {
  const { say, answers, turns } = room(t, 'relay');
  await say('Ben, wann liefern wir?');
  assert.deepEqual(answers(), { asks: 1, spoken: ['ag_ben'] });
  assert.deepEqual(turns(), []);
});

test('relay: two rows in one sync batch reach one ask without a separate gate wake', async (t) => {
  const { say, answers, turns, inputs, entry } = room(t, 'relay');
  await Promise.all([say('Ben, zum Liefertermin.'), say('Ben, wann liefern wir?')]);
  assert.deepEqual(turns(), []);
  assert.deepEqual(answers(), { asks: 1, spoken: ['ag_ben'] });
  assert.match(inputs[0], /zum Liefertermin.*wann liefern wir/);
  assert.equal(entry.state.floor?.aiChain, 1);
});

test('relay: a late name for Ava leaves the bid of Ben already in the call intact', async (t) => {
  const { say, answers, turns, name, entry, hub, timers, flush } = room(t, 'relay', true);
  hub.setRole('call_1', 'ag_ben', 'in', 'person');
  const answering = say('Wann liefern wir?');
  await Promise.resolve();
  assert.equal(answers().asks, 1);
  name('ag_ava');
  await answering;
  assert.deepEqual(entry.state.floor?.queue.map((bid) => bid.agentId), ['ag_ben']);
  timers.advance(5_000);
  await flush();
  assert.deepEqual(answers(), { asks: 2, spoken: ['ag_ava', 'ag_ben'] });
  assert.equal(entry.state.floor?.aiChain, 2);
  assert.deepEqual(turns(), []);
});

test('a name arriving during an answer gives only a different speaker another turn', async (t) => {
  for (const agentId of ['ag_ava', 'ag_ben']) {
    const { say, answers, name, entry } = room(t, 'local');
    const answering = say('Wann liefern wir?');
    assert.equal(answers().asks, 1);
    name(agentId);
    await answering;
    const spoken = agentId === 'ag_ava' ? ['ag_ava'] : ['ag_ava', 'ag_ben'];
    assert.deepEqual(answers(), { asks: spoken.length, spoken });
    assert.equal(entry.state.floor?.aiChain, spoken.length);
  }
});
