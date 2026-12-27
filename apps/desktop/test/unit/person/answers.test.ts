// The recipient may be waiting in a different window by the time an answer arrives.
// Drive the 45-second clock without sleeping; check that a stray wait buys no time.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Answers } from '../../../src/runtime/person/companies/answers.ts';
import type { Load } from '../../../src/runtime/person/companies/ask.ts';
import type { Handler } from '../../../src/runtime/person/talk.ts';

function line() {
  let now = 0, id = '', current = true;
  const hear = new Map<string, Handler>();
  const timers = new Set<() => void>();
  const abort = new AbortController();
  const answers = new Answers({ on: (kind, fn) => { hear.set(kind, fn); return () => { hear.delete(kind); }; } }, {
    set: (fn) => { timers.add(fn); return fn; }, clear: (fn) => { timers.delete(fn as () => void); },
  }, () => now);
  const loads = () => answers.ask({
    holder: 'Office', signal: abort.signal, ms: 300_000, current: () => current,
    make: (next) => ({ id: next } as Load), send(load) { id = load.id; return true; },
  });
  const reply = (kind = 'loaded', from = 'Office', request = id, ask = false) =>
    hear.get(kind)!({ from, ask, body: { id: request, grant: {}, holder: {} } });
  const tick = (ms: number) => {
    now += ms;
    for (const fn of [...timers]) { timers.delete(fn); fn(); }
  };
  return { loads, reply, tick, abort, timers, id: () => id, end: () => { current = false; } };
}

test('unsolicited, wrong holder, wrong request and a question are never an answer', async () => {
  const { loads, reply, tick, timers, id } = line();
  reply();
  const pending = loads();
  const old = id();
  tick(44_999);
  reply('loaded', 'Other');
  reply('loaded', 'Office', 'old');
  reply('loaded', 'Office', id(), true);
  reply('wait', 'Other');
  reply('wait', 'Office', 'old');
  tick(1);
  assert.equal(timers.size, 0);
  assert.equal(await pending, 'silent');
  const next = loads();
  reply('loaded', 'Office', old);
  tick(45_000);
  assert.equal(await next, 'silent');
});

test('each wait extends silence, not the total deadline', async () => {
  const { loads, reply, tick, timers } = line();
  const p = loads();
  for (let i = 0; i < 10; i++) { tick(15_000); reply('wait'); }
  tick(44_999);
  reply();
  assert.deepEqual(await p, { grant: {}, holder: {} });
  const q = loads();
  for (let i = 0; i < 20; i++) { tick(15_000); reply('wait'); }
  assert.equal(timers.size, 0);
  assert.equal(await q, 'ended');
});

test('no delayed answer after Stop, a line change or removal', async () => {
  for (const stopped of [false, true]) {
    const { loads, reply, abort, end } = line();
    const p = loads();
    if (stopped) abort.abort(); else end();
    reply();
    assert.equal(await p, 'ended');
  }
});
