// The turn's stop reaches the look before it (agents/turn-prepare.ts → subconscious/service.ts beforeTurn → mind.ts): the mind's
// line is cut at the stop, the turn does not wait for it and nothing is set or kept; a look stopped before it began opens no
// conversation and makes no model call at all.
// Owns: these assertions only. Never: real models or engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ledgerSetup } from '../context/ledger-fixture.ts';
import { SubconsciousImpl } from '../../../src/runtime/subconscious/service.ts';
import { planTurn } from '../../../src/runtime/agents/turn-prepare.ts';
import { pendingRoute } from '../../../src/runtime/agents/next-route.ts';
import type { StructuredRunner } from '../../../src/runtime/decision/types.ts';
import { setup } from '../agents/fixture.ts';
import { routable } from './routable.ts';
import { model } from '../context/fixture.ts';
import { KnowledgeStore } from '../../../src/runtime/knowledge/service.ts';

const SAID = 'Die Rechnung an Müller geht morgen per E-Mail raus.';

/** A routing call whose model answers only when its call is cut; one connected work model. */
function stalled(t: ReturnType<typeof ledgerSetup>) {
  const calls: AbortSignal[] = [];
  const brain: StructuredRunner = (input) => {
    calls.push(input.signal!);
    return new Promise((_resolve, reject) => input.signal?.addEventListener('abort', () => reject(new Error('cut')), { once: true }));
  };
  Object.assign(t.services, {
    dispatcher: { activity: () => [] },
    knowledge: new KnowledgeStore({ db: t.db, clock: t.clock }), // the mind opens with what memory holds
  });
  routable(t.services, [model('codex:luna', 'small', 'Luna')]);
  const impl = new SubconsciousImpl({ services: () => t.services, runner: brain });
  return { impl, calls };
}

test('a stop during the mind\'s line cuts it at once: the turn does not wait, nothing is set', async () => {
  const t = ledgerSetup();
  try {
    t.say(SAID);
    const { impl, calls } = stalled(t);
    const stop = new AbortController();
    const started = Date.now();
    const looking = impl.beforeTurn({ agent: t.tom, thread: 'main', conversationId: t.chat.id, said: SAID, signal: stop.signal });
    for (let i = 0; i < 2000 && calls.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 5)); // the mind reads memory first
    assert.equal(calls.length, 1, 'the look asked its model');
    stop.abort();
    assert.equal(await looking, undefined, 'nothing kept, nothing shown');
    assert.ok(Date.now() - started < 5000, 'not the wait of the turn');
    assert.equal(calls[0].aborted, true, 'the model call was cut');
    await impl.settle();
    assert.equal(pendingRoute(t.services.db, t.tom.id, undefined, () => false), undefined);
  } finally { t.cleanup(); }
});

test('stopped before the look began: no model call', async () => {
  const t = ledgerSetup();
  try {
    t.say(SAID);
    const { impl, calls } = stalled(t);
    const stop = new AbortController();
    stop.abort();
    assert.equal(await impl.beforeTurn({ agent: t.tom, thread: 'main', conversationId: t.chat.id, said: SAID, signal: stop.signal }), undefined);
    assert.equal(calls.length, 0);
    await impl.settle();
    assert.equal(calls.length, 0, 'and none later');
  } finally { t.cleanup(); }
});

test('the turn hands its stop to the look', async () => {
  const h = setup();
  const asked: Array<{ signal?: AbortSignal }> = [];
  h.services.subconscious.beforeTurn = (input) => { asked.push(input); return Promise.resolve(undefined); };
  h.chats.send({ conversationId: h.chat.id, authorId: 'human', body: 'Wie heißt unser Steuerberater?' });
  const stop = new AbortController();
  await planTurn(h.services, h.request({ signal: stop.signal }));
  assert.equal(asked[0]?.signal, stop.signal);
});
