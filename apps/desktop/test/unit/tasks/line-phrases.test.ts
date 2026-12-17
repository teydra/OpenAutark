// Round 56 E + F: tasks.addLine with several time phrases. E: the same words on two lines ("Call 9 Uhr", "Shop 9 Uhr") are two
// phrases with two keys – "9 uhr" and "9 uhr#2" – so the second pick reaches the second line; a unique text key still works.
// F: a phrase never crosses a line – "…tomorrow" / "10 Uhr…" are two phrases, each in its own line, on LF and CRLF alike.
// Owns: these assertions only. Never: the phrase finder (text/when.test.ts) or the page's rendering.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { dayZone } from '../../../src/runtime/day/clock.ts';
import type { AddLineResult } from '../../../src/shared/model/task-center.ts';
import { findTimes } from '../../../src/shared/text/when.ts';
import { OWNER, TestClient, rpcFixture } from '../rpc/s1-helpers.ts';

function setup() {
  const f = rpcFixture({ table: createHandlerTable() });
  const send = async (text: string, extra: Record<string, unknown> = {}) => {
    const result = await new TestClient(f.server, OWNER).call<AddLineResult>('tasks.addLine', { text, clientId: `s${Math.random()}`, ...extra });
    return result.tasks.map((task) => [task.title, f.tasks.get(task.id)!.at ?? null] as const);
  };
  const at = (text: string) => findTimes(text, f.clock.now(), dayZone(f.services))[0].at;
  return { f, send, at };
}

test('E: the second "9 Uhr" gives the time to the second line; the first key and an unkeyed send keep their old meaning', async (t) => {
  const { f, send, at } = setup();
  t.after(f.cleanup);
  const text = 'Call 9 Uhr\nShop 9 Uhr';
  assert.deepEqual(await send(text, { picked: '9 uhr#2' }), [['Call 9 Uhr', null], ['Shop', at('9 Uhr')]], 'picked "9 uhr#2": Shop, not Call');
  assert.deepEqual(await send(text, { picked: '9 uhr' }), [['Call', at('9 Uhr')], ['Shop 9 Uhr', null]], 'the unique text key still picks the first');
  assert.deepEqual(await send(text), [['Call 9 Uhr', null], ['Shop 9 Uhr', null]], 'two phrases: none is used until one is picked');
});

test('E: × on the second keeps the first pickable; a dropped single phrase stays dropped', async (t) => {
  const { f, send, at } = setup();
  t.after(f.cleanup);
  assert.deepEqual(await send('Call 9 Uhr\nShop 9 Uhr', { picked: '9 uhr#2', dropped: ['9 uhr'] }), [['Call 9 Uhr', null], ['Shop', at('9 Uhr')]], 'a drop of the first does not drop the second');
  assert.deepEqual(await send('Call 9 Uhr', { dropped: ['9 uhr'] }), [['Call 9 Uhr', null]], 'one phrase, dropped: its words stay');
});

for (const [name, eol] of [['LF', '\n'], ['CRLF', '\r\n']] as const) {
  test(`F (${name}): "…tomorrow" and "10 Uhr…" are two phrases, each in its own line – either can be picked`, async (t) => {
    const { f, send, at } = setup();
    t.after(f.cleanup);
    const text = `Report tomorrow${eol}10 Uhr Einkauf`;
    assert.deepEqual(await send(text), [['Report tomorrow', null], ['10 Uhr Einkauf', null]], 'two phrases: neither is used on its own');
    assert.deepEqual(await send(text, { picked: '10 uhr' }), [['Report tomorrow', null], ['Einkauf', at('10 Uhr')]], 'the clock phrase of the second line');
    assert.deepEqual(await send(text, { picked: 'tomorrow' }), [['Report', at('tomorrow')], ['10 Uhr Einkauf', null]], 'the day of the first line');
  });
}
