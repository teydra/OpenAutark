// The PC's real phone call table and sync engine, with a controllable phone on the encrypted channel's boundary.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PhoneLinks } from '../../../src/runtime/devices/phones/link.ts';
import { followPhones } from '../../../src/runtime/devices/sync/service.ts';
import { isCall, type SecureChannel } from '../../../src/shared/link/index.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { Device } from '../../../src/shared/model/devices.ts';
import type { Timers } from '../../../src/shared/flow/timers.ts';
import { makePc, Net, record, type Pc } from './sync-net.ts';

// Drain the immediate call/cancel/reply work, not the held response or retry timeout.
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise<void>((done) => setImmediate(done)); };

/** LinkRetry's timers by hand: advance() runs what falls due, in order, on the PC's clock. */
function manualTimers(clock: { now(): number; advance(ms: number): void }) {
  const due: Array<{ at: number; fn: () => void }> = [];
  const timers: Timers = {
    set: (fn, ms) => { const timer = { at: clock.now() + ms, fn }; due.push(timer); return timer; },
    clear: (handle) => { const at = due.indexOf(handle as (typeof due)[number]); if (at >= 0) due.splice(at, 1); },
  };
  const advance = async (ms: number) => {
    const end = clock.now() + ms;
    for (;;) {
      due.sort((a, b) => a.at - b.at);
      const next = due[0];
      if (!next || next.at > end) break;
      due.shift();
      clock.advance(next.at - clock.now());
      next.fn();
      await settle();
    }
    clock.advance(end - clock.now());
    await settle();
  };
  return { timers, advance };
}

function rig() {
  const net = new Net();
  const pc = makePc(net, 'dev_pc');
  const { bus, services } = pc.h;
  const phones = new PhoneLinks({ bus, log: services.log, scope: () => ({} as ClientScope), rpc: { attach: () => () => {} } });
  services.devices.call = phones.call.bind(phones);
  services.devices.online = phones.online.bind(phones);
  const manual = manualTimers(pc.h.clock);
  pc.sync.engine.linkRetry.timers = manual.timers;
  const off = followPhones(services, { engine: pc.sync.engine, refresh: () => {} });

  const addPhone = (id: string, n: number) => {
    pc.repo.upsert(record(id, { kind: 'phone' }));
    pc.numbers.know({ list: 'devices', entry: { n, user: 1, kind: 'phone', name: id, key: 'key_' + id, commOnly: false, addedAt: pc.h.clock.now() } });
    net.pcs.set(id, { id } as Pc);
    let deliver = (_: unknown) => {};
    let closed = () => {};
    const calls: number[] = [];
    const cancels: unknown[] = [];
    let awake = false; // a page in front answers the lists at once; a sleeping one never sees them
    const wire = {
      closed: false,
      onMessage: (fn: typeof deliver) => { deliver = fn; },
      onClose: (fn: typeof closed) => { closed = fn; },
      close: () => { wire.closed = true; closed(); },
      send: async (frame: unknown) => {
        if (isCall(frame)) {
          if (frame.method === 'sync.lists') {
            assert.equal(typeof frame.id, 'number');
            calls.push(Number(frame.id));
            if (awake) queueMicrotask(() => deliver({ id: frame.id, result: {} }));
          } else queueMicrotask(() => deliver({ id: frame.id, result: { seen: {}, all: {} } }));
        } else if (frame && typeof frame === 'object' && 'cancel' in frame) cancels.push(frame.cancel);
      },
    };
    assert.ok(phones.add(wire as unknown as SecureChannel, id));
    bus.emit('device.upserted', pc.repo.get(id) as unknown as Device);
    return {
      calls, cancels, deliver: (frame: unknown) => deliver(frame),
      page: (gen: number, front: boolean) => deliver({ t: 'sync.page', gen, front, ready: front }),
      /** The page comes to the front: it answers from now on, then says it is ready (its app's probe). */
      wake: (gen: number) => { awake = true; deliver({ t: 'sync.page', gen, front: true, ready: true }); },
      hop: (call: number, phase: 'posted' | 'page', gen: number, front: boolean) => deliver({ t: 'sync.lists-hop', id: call, phase, gen, front }),
      reply: (call: number, result = {}) => deliver({ id: call, result }),
    };
  };
  return { pc, addPhone, advance: manual.advance, stop: () => { off(); pc.sync.engine.stop(); phones.closeAll(); } };
}

test('a resumed page retries only its stalled lists call immediately, never applying the late reply', async (t) => {
  const { pc, addPhone, stop } = rig();
  t.after(stop);
  const a = addPhone('dev_phone_a', 2);
  const b = addPhone('dev_phone_b', 3);
  a.page(2, false);
  await settle();
  assert.equal(a.calls.length, 1);
  assert.equal(b.calls.length, 1);
  // A fast ready signal should leave a healthy in-flight exchange alone: the page reported the call.
  a.hop(a.calls[0], 'posted', 2, true);
  a.hop(a.calls[0], 'page', 2, true);
  a.page(2, true);
  await settle();
  assert.equal(a.calls.length, 1);
  a.page(2, false);
  pc.h.clock.advance(25_000); // pass the slow milestone without waiting for its real timer or the deadline
  a.page(1, true); // an obsolete port is not a new readiness transition
  await settle();
  assert.equal(a.calls.length, 1);

  a.page(2, true);
  a.page(2, true); // a duplicate signal for this transition
  await settle();
  assert.equal(a.calls.length, 2, 'the new lists call starts before the old call settles or its deadline expires');
  assert.deepEqual(a.cancels, [a.calls[0]]);
  assert.equal(b.calls.length, 1);
  a.reply(a.calls[1]);
  await settle();
  assert.ok(pc.sync.engine.steady('dev_phone_a'));

  // The old reply finally arrives once its page resumes. It must not be used, even to merge lists.
  a.reply(a.calls[0], { users: [{ n: 9, ref: 'from-late-reply' }] });
  await settle();
  assert.equal(pc.numbers.user(9), undefined);
  assert.ok(!pc.sync.engine.steady('dev_phone_b'));
});

test('fresh page readiness skips the failed catch-up backoff, without retrying a steady link', async (t) => {
  const { pc, addPhone, stop } = rig();
  t.after(stop);
  const phone = addPhone('dev_phone', 2);
  await settle();
  phone.deliver({ id: phone.calls[0], error: { code: 'unavailable', message: 'No page' } });
  await settle();
  assert.ok(!pc.sync.engine.linked('dev_phone'));
  phone.page(1, true);
  await settle();
  assert.equal(phone.calls.length, 2);
  phone.reply(phone.calls[1]);
  await settle();
  assert.ok(pc.sync.engine.steady('dev_phone'));
  phone.page(1, true);
  await settle();
  assert.equal(phone.calls.length, 2);
});

// Live trace 06.12.2026: a phone in the background never sees the lists call; when its page comes to the front, the
// catch-up must end within 2 s – not when the lost call's 120 s deadline runs out.
test('a phone that ignores the lists until its page is in front catches up within 2 s of saying so', async (t) => {
  const { pc, addPhone, advance, stop } = rig();
  t.after(stop);
  const phone = addPhone('dev_phone', 2);
  phone.page(1, false);
  await settle();
  assert.equal(phone.calls.length, 1); // the sleeping page never gets it
  pc.h.clock.advance(5_000); // well before the link-up's slow mark (SLOW_MS) and the call's deadline
  phone.wake(1);
  await advance(2_000);
  assert.ok(pc.sync.engine.steady('dev_phone'), 'caught up within 2 s of the page coming to the front');
  assert.equal(phone.calls.length, 2);
  assert.deepEqual(phone.cancels, [phone.calls[0]]);
});

test('a ready page keeps a lists call it reported or that crossed its probe; one sent to an older page goes again at once', async (t) => {
  const { pc, addPhone, advance, stop } = rig();
  t.after(stop);
  const phone = addPhone('dev_phone', 2);
  phone.page(1, false);
  await settle();
  phone.page(1, true); // ready – and the call crossed the probe: the page reports it within moments
  phone.hop(phone.calls[0], 'page', 1, true);
  await advance(2_000);
  assert.equal(phone.calls.length, 1);
  phone.reply(phone.calls[0]);
  await settle();
  assert.ok(pc.sync.engine.steady('dev_phone'));

  const other = addPhone('dev_other', 3);
  other.page(1, false);
  await settle();
  other.hop(other.calls[0], 'posted', 1, false); // handed to page 1, which then reloaded
  other.wake(2);
  await settle(); // no grace: the new page can never answer it
  assert.equal(other.calls.length, 2);
  assert.ok(pc.sync.engine.steady('dev_other'));
});

test('a phone whose page sleeps is not asked every 30 s: its wake links at once, a safety round stays', async (t) => {
  const { pc, addPhone, advance, stop } = rig();
  t.after(stop);
  const lines: Array<[string, unknown]> = [];
  const info = pc.h.services.log.info.bind(pc.h.services.log);
  pc.h.services.log.info = (message, data) => { lines.push([message, data]); info(message, data); };
  const timeout = { code: 'timeout', message: 'The phone did not answer in time.' }; // what the call's own deadline says
  const phone = addPhone('dev_phone', 2);
  phone.page(1, false); // this app says when its page wakes
  await settle();
  phone.deliver({ id: phone.calls[0], error: timeout });
  await settle();
  assert.ok(!pc.sync.engine.linked('dev_phone'));
  await advance(4 * 60_000);
  assert.equal(phone.calls.length, 1, 'no new 120 s call while the page sleeps');
  assert.ok(lines.some(([message]) => message === 'sync waits for the phone\'s page'));
  await advance(61_000);
  assert.equal(phone.calls.length, 2, 'a safety round after PACE.asleep.first');
  phone.deliver({ id: phone.calls[1], error: timeout });
  await settle();
  await advance(9 * 60_000);
  assert.equal(phone.calls.length, 2, 'the safety round doubles');
  phone.wake(1);
  await advance(2_000);
  assert.equal(phone.calls.length, 3);
  assert.ok(pc.sync.engine.steady('dev_phone'));

  // An app that never says when its page wakes (before 0.3.31) keeps the link pace: its waiting call is what reaches it.
  const old = addPhone('dev_old', 3);
  await settle();
  old.deliver({ id: old.calls[0], error: timeout });
  await settle();
  await advance(1_000);
  assert.equal(old.calls.length, 2);
});

test('phone catch-up logs bounded anonymous phases and only accepts hops for its pending lists call', async (t) => {
  const { pc, addPhone, stop } = rig();
  t.after(stop);
  const rows: unknown[] = [];
  const info = pc.h.services.log.info.bind(pc.h.services.log);
  pc.h.services.log.info = (message, data) => {
    if (message === 'phone sync') rows.push(data);
    else info(message, data);
  };
  const phone = addPhone('dev_private', 2);
  phone.page(7, false);
  await settle();
  const id = phone.calls[0];
  const hop = (call: number, phase: string) => phone.deliver({ t: 'sync.lists-hop', id: call, phase, gen: 7, front: false, extra: 'private' });
  pc.h.clock.advance(15);
  hop(id + 100, 'posted'); // unrelated request cannot fill in a milestone
  hop(id, 'untrusted phase');
  assert.equal(rows.length, 2);
  hop(id, 'posted');
  hop(id, 'posted');
  pc.h.clock.advance(4);
  hop(id, 'page');
  phone.reply(id);
  await settle();
  hop(id, 'page'); // after completion it is no longer a pending request
  const phases = rows as Array<Record<string, unknown>>;
  assert.deepEqual(phases.map((row) => row.phase), ['stamp', 'lists', 'posted', 'page', 'have', 'units', 'claim', 'done']);
  assert.ok(phases.every((row) => row.tag === phases[0].tag && /^p[0-9a-z]+$/.test(String(row.tag))));
  assert.ok(phases.every((row) => Object.keys(row).sort().join(',') === 'front,gen,ms,phase,tag'));
  assert.deepEqual(phases.slice(2, 4).map(({ ms, gen, front }) => ({ ms, gen, front })), [
    { ms: 15, gen: 7, front: false }, { ms: 19, gen: 7, front: false },
  ]);
});
