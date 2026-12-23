// A phone paired again under its key (the app reinstalled, or it left and came back) gets a new row and a new number; its
// earlier row left (pwa/service.ts pairPhone). Every PC has to end with that one phone under its new number, in whatever order
// the rows come: the other PC off meanwhile, its earlier row's end first or last, by a third PC, at a PC that joins later.
// What a person took out on purpose stays out, also when a PC that was off still says otherwise, until somebody pairs it
// again. At the end: a number two PCs gave twice while they were apart, and what was changed on the way there.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sign } from 'node:crypto';
import { b64url } from '../../../src/runtime/devices/keys.ts';
import { startSync } from '../../../src/runtime/devices/sync/service.ts';
import { receiveLists } from '../../../src/runtime/devices/sync/lists.ts';
import { giveUser } from '../../../src/runtime/numbers/index.ts';
import type { DeviceEntry } from '../../../src/runtime/numbers/types.ts';
import { goneText, removalText } from '../../../src/shared/company/index.ts';
import { apart, company as companyOf, join, level, makePc, pair, phonesOf, row, together, type Pc } from './pcs.ts';
import { phoneKeys } from './phone.ts';
import { World } from './rig.ts';

/** This PC is off: it hears nothing and says nothing. */
const off = (pc: Pc): void => pc.sync.stop();
/** It runs again and is told of nobody yet. */
const pcAlone = (pc: Pc): void => { pc.sync = startSync({ s: pc.s, mesh: pc.dev.mesh }); };
/** It is on again and finds these PCs. */
async function on(pc: Pc, ...others: Pc[]): Promise<void> {
  pcAlone(pc);
  for (const other of others) {
    pc.dev.mesh.emit(other.dev.identity.deviceId);
    other.dev.mesh.emit(pc.dev.identity.deviceId);
  }
  await level(pc, ...others);
}
const later = (pcs: Pc[], ms = 60_000): void => { for (const pc of pcs) pc.clock.advance(ms); };
const change = (pc: Pc, n: number, patch: Partial<DeviceEntry>): void => { pc.dev.numbers.put({ list: 'devices', entry: { ...pc.dev.numbers.device(n)!, ...patch } }); };
const everywhere = (pcs: Pc[], phones: number[], what = ''): void => {
  for (const pc of pcs) assert.deepEqual(phonesOf(pc), phones, `${pc.dev.name} ${what}: ${pc.dev.numbers.devices({ withRemoved: true }).filter((device) => device.kind === 'phone').map((device) => `${device.n} ${device.removedAt === undefined ? 'in' : 'out'}`).join(', ')}`);
};
const lists = (pc: Pc) => pc.dev.numbers.devices().map((device) => [device.n, device.user, device.name, device.key]);

/** The CEO's PC, the member Bea's, and the phone in both lists; `paired`: at whose PC it was and is paired. */
async function withPhone(paired: 'ceo' | 'member' = 'ceo') {
  const world = new World({ realNumbers: true });
  const { a, b } = await companyOf(world);
  const [at, other] = paired === 'ceo' ? [a, b] : [b, a];
  const keys = phoneKeys();
  const old = await pair(at, { keys });
  await level(a, b);
  everywhere([a, b], [old], 'before');
  later([a, b]);
  return { world, a, b, at, other, keys, old };
}

for (const paired of ['ceo', 'member'] as const) {
  for (const renamed of [false, true]) {
    test(`paired again at the ${paired === 'ceo' ? 'CEO' : 'member'}'s PC while the other PC is off${renamed ? ', then renamed' : ''}: one phone, its new number on both`, async () => {
      const { a, b, at, other, keys, old } = await withPhone(paired);
      off(other);
      const fresh = await pair(at, { keys });
      assert.notEqual(fresh, old);
      if (renamed) { later([at]); change(at, fresh, { name: 'New name' }); }
      await on(other, at);
      everywhere([a, b], [fresh]);
      assert.equal(other.dev.numbers.device(fresh)?.name, at.dev.numbers.device(fresh)?.name);
      if (renamed) assert.equal(other.dev.numbers.device(fresh)?.name, 'New name');
      // the two still hear each other afterwards
      const desk = a.dev.numbers.self()!.device;
      change(a, desk, { name: 'Front desk' });
      await level(a, b);
      assert.equal(b.dev.numbers.device(desk)?.name, 'Front desk');
    });
  }
}

test('paired again twice while the other PC is off, and once more while it listens', async () => {
  const { a, b, keys } = await withPhone();
  off(b);
  await pair(a, { keys });
  later([a, b]);
  const second = await pair(a, { keys });
  await on(b, a);
  everywhere([a, b], [second]);
  later([a, b]);
  const third = await pair(a, { keys });
  await level(a, b);
  everywhere([a, b], [third]);
});

test('paired again after the clock was set back: the new row still counts as the later one', async () => {
  const { a, b, keys, old } = await withPhone();
  off(b);
  a.clock.advance(-3_600_000);
  const fresh = await pair(a, { keys });
  assert.ok(a.dev.numbers.device(fresh)!.addedAt > b.dev.numbers.device(old)!.addedAt);
  await on(b, a);
  everywhere([a, b], [fresh]);
});

for (const by of ['ceo', 'member'] as const) {
  test(`a PC that joins later, let in at the ${by === 'ceo' ? "CEO's PC, where the phone was paired again" : "member's PC, which heard of it"}, lists the phone under its new number`, async () => {
    const { world, a, b, keys } = await withPhone();
    const fresh = await pair(a, { keys });
    await level(a, b);
    everywhere([a, b], [fresh]);
    const c = await makePc(world, 'Gamma', 'http://10.0.0.3:47812');
    await (by === 'ceo' ? join(c, a, 'Cem') : join(c, b));
    await level(a, b, c);
    everywhere([a, b, c], [fresh]);
  });
}

test('a third PC off for days hears it from a PC that was not there when it was paired', async () => {
  const { world, a, b, keys, old } = await withPhone();
  const c = await makePc(world, 'Gamma', 'http://10.0.0.3:47812');
  await join(c, a); // the CEO's second PC
  await level(a, b, c);
  everywhere([a, b, c], [old]);
  off(c);
  const fresh = await pair(a, { keys });
  await level(a, b);
  later([a, b, c], 5 * 86_400_000);
  off(a);
  await on(c, b);
  await on(a, b, c);
  await level(a, b, c);
  everywhere([a, b, c], [fresh]);
});

// The rows by hand, so that each order is certain: what the CEO's PC holds comes to Bea's PC as lines of its change list.
for (const order of ['its earlier row left, then the new row', 'the new row, then its earlier row left', 'both in one answer, the earlier row first', 'both in one answer, the new row first'] as const) {
  test(`in this order: ${order}`, async () => {
    const { a, b, keys, old } = await withPhone();
    off(b);
    const fresh = await pair(a, { keys });
    pcAlone(b);
    const by = a.dev.identity.deviceId;
    const from = b.sync.core!.peer(by)!;
    let l = 1_000;
    const line = (n: number, patch: Partial<DeviceEntry> = {}) => ({ k: 'devices', id: String(n), l: l++, at: a.s.clock.now(), by, s: JSON.parse(JSON.stringify({ ...a.dev.numbers.device(n)!, ...patch })) as Record<string, unknown> });
    assert.notEqual(a.dev.numbers.device(old)!.removedAt, undefined);
    const [left, came] = [line(old), line(fresh)];
    const newFirst = order.startsWith('the new row') || order.endsWith('new row first');
    const rows = newFirst ? [came, left] : [left, came];
    for (const answer of order.startsWith('both') ? [rows] : rows.map((one) => [one])) await b.sync.core!.apply(answer, from, false);
    everywhere([a, b], [fresh]);
    // an old word that its earlier row is still in use, come late
    await b.sync.core!.apply([line(old, { removedAt: undefined, name: 'Old word' })], from, false);
    everywhere([a, b], [fresh]);
    assert.notEqual(b.dev.numbers.device(fresh)?.name, 'Old word');
    assert.notEqual(row(b, fresh)?.status, 'revoked');
  });
}

// The same by hand and compared whole: whatever order the rows of a phone and the words about it come in, one end.
/** Both PCs hear each other no more; one of them is told row by row. `gap`: how long after the earlier pairing the new one is. */
async function byHand(listener: 'ceo' | 'member' = 'member', gap = 60_000) {
  const { a, b, keys, old: n } = await withPhone();
  for (const pc of [a, b]) off(pc);
  const pc = listener === 'ceo' ? a : b;
  pcAlone(pc);
  const old = { ...pc.dev.numbers.device(n)! };
  const again = { ...old, n: n + 1, ref: old.ref!.slice(0, -4) + (old.ref!.endsWith('aaaa') ? 'bbbb' : 'aaaa'), addedAt: old.addedAt + gap };
  const left = { ...old, removedAt: again.addedAt + 20 };
  let l = 1_000;
  return {
    a, b, pc, old, left, again,
    hear: async (from: Pc, entry: DeviceEntry) => {
      const by = from.dev.identity.deviceId;
      await pc.sync.core!.apply([{ k: 'devices', id: String(entry.n), l: l++, at: pc.s.clock.now(), by, s: JSON.parse(JSON.stringify(entry)) as Record<string, unknown> }], pc.sync.core!.peer(by)!, false);
      await level(pc);
    },
    goodbye: async (entry: DeviceEntry) => {
      const body = { ref: entry.ref!, key: entry.key, at: pc.s.clock.now() };
      assert.equal(await pc.dev.company.takeGone([{ ...body, sig: b64url(sign(null, Buffer.from(goneText(body)), keys.privateKey)) }]), 1, 'a goodbye of a row held here');
      await level(pc);
    },
    removal: async (at: number) => {
      const body = { key: old.key, at, by: a.dev.company.selfKey };
      await pc.dev.company.state.takeRemoval(pc.dev.numbers, { ...body, sig: b64url(a.dev.identity.sign(Buffer.from(removalText(body), 'utf8'))) });
      await level(pc);
    },
    inUse: () => phonesOf(pc),
    phones: () => pc.dev.numbers.devices({ withRemoved: true }).filter((device) => device.key === old.key).map(({ ref, key: _key, addedAt, removedAt, ...rest }) => ({
      ...rest, ref: ref === old.ref ? 'the earlier' : ref === again.ref ? 'the new' : ref, addedAt: addedAt - old.addedAt, left: removedAt === undefined ? undefined : removedAt - old.addedAt, ended: row(pc, rest.n)?.status === 'revoked',
    })),
  };
}

for (const gap of [60_000, 0]) {
  for (const bye of ['nobody', 'the earlier row', 'the new row'] as const) {
    test(`both orders end the same, compared whole${gap ? '' : ', both pairings with one time'}; then a goodbye for ${bye}`, async () => {
      const ends: unknown[][] = [];
      for (const order of ['left first', 'new first'] as const) {
        const { a, b, left, again, hear, goodbye, inUse, phones } = await byHand('member', gap);
        for (const entry of order === 'left first' ? [left, again] : [again, left]) await hear(a, entry);
        await hear(a, again); // once more
        assert.deepEqual(inUse(), [again.n], order);
        later([b]);
        if (bye !== 'nobody') await goodbye(bye === 'the new row' ? again : left);
        assert.deepEqual(inUse(), bye === 'the new row' ? [] : [again.n], `${order}, after the goodbye`);
        ends.push(phones());
      }
      assert.deepEqual(ends[1], ends[0]);
      assert.equal(ends[0]!.length, 2, 'a row per pairing');
    });
  }
}

test('a goodbye for the earlier row that comes before the word that it left does not end the new pairing', async () => {
  const { a, old, left, again, hear, goodbye, inUse } = await byHand();
  await hear(a, again);
  await goodbye(old);
  assert.deepEqual(inUse(), [again.n]);
  await hear(a, left);
  assert.deepEqual(inUse(), [again.n]);
});

for (const [what, by, after, back] of [
  ['paired before it at a CEO\'s PC', 'ceo', -1, false], ['paired at the same moment at a CEO\'s PC', 'ceo', 0, false],
  ['paired after it at a CEO\'s PC', 'ceo', 1, true], ['paired after it at a member\'s PC', 'member', 1, true],
] as const) {
  test(`a phone a CEO took out, ${what}: it ${back ? 'is in again' : 'stays out'}, whichever comes first`, async () => {
    for (const first of ['removal', 'row'] as const) {
      const { a, b, again, hear, removal, inUse } = await byHand();
      const came = { ...again, addedBy: (by === 'ceo' ? a : b).dev.numbers.self()!.device };
      const steps = [() => removal(again.addedAt - after), () => hear(a, came)];
      for (const step of first === 'removal' ? steps : steps.reverse()) await step();
      assert.deepEqual(inUse(), back ? [again.n] : [], `the ${first} first`);
      for (const step of steps) await step(); // the same words once more
      assert.deepEqual(inUse(), back ? [again.n] : [], `the ${first} first, both once more`);
      if (!back) continue;
      await removal(again.addedAt);
      assert.deepEqual(inUse(), [], 'taken out again');
    }
  });
}

test('a phone a CEO took out is in again as the member\'s who paired it later, by the word of their PC', async () => {
  const { b, again, hear, removal, inUse } = await byHand('ceo');
  const { user, device } = b.dev.numbers.self()!;
  await removal(again.addedAt - 1);
  await hear(b, { ...again, user, addedBy: device });
  assert.deepEqual(inUse(), [again.n]);
});

test('a CEO pairs a phone again that they took out, their clock set back meanwhile: it is in again on both PCs', async () => {
  const { a, b, keys, old } = await withPhone();
  a.dev.company.remove(a.dev.numbers.device(old)!.key);
  await level(a, b);
  everywhere([a, b], [], 'taken out');
  a.clock.advance(-3_600_000);
  const fresh = await pair(a, { keys });
  await level(a, b);
  everywhere([a, b], [fresh]);
});

test('a phone that left on its own is paired again at the PC that knows it left, a member\'s too, also as another person\'s', async () => {
  for (const paired of ['ceo', 'member'] as const) {
    const { a, b, at, other, keys, old } = await withPhone(paired);
    const { ref, key } = at.dev.numbers.device(old)!;
    const body = { ref: ref!, key, at: at.s.clock.now() };
    assert.equal(await at.dev.company.takeGone([{ ...body, sig: b64url(sign(null, Buffer.from(goneText(body)), keys.privateKey)) }]), 1);
    await level(a, b);
    everywhere([a, b], [], 'left');
    later([a, b]);
    const fresh = await pair(at, { keys });
    await level(a, b);
    everywhere([a, b], [fresh], 'again');
    const again = { ref: at.dev.numbers.device(fresh)!.ref!, key, at: at.s.clock.now() };
    assert.equal(await at.dev.company.takeGone([{ ...again, sig: b64url(sign(null, Buffer.from(goneText(again)), keys.privateKey)) }]), 1);
    await level(a, b);
    later([a, b]);
    const others = await pair(other, { keys });
    await level(a, b);
    everywhere([a, b], [others], 'at the other PC');
    assert.equal(at.dev.numbers.device(others)!.user, other.dev.numbers.self()!.user);
  }
});

test('a phone a CEO took out is paired again at a member\'s PC, its clock behind: in again on both, then at the CEO\'s', async () => {
  const { a, b, keys, old } = await withPhone('member');
  a.dev.company.remove(a.dev.numbers.device(old)!.key);
  const { at } = a.dev.company.state.removals()[0]!;
  await level(a, b);
  everywhere([a, b], [], 'taken out');
  b.clock.advance(-3_600_000);
  const back = await pair(b, { keys });
  assert.ok(b.dev.numbers.device(back)!.addedAt > at, 'dated after the removal');
  await level(a, b);
  everywhere([a, b], [back], 'by the member');
  // in use it is Bea's, and Accept gives it to nobody else (remote/accept.ts): the CEO takes it out first
  b.clock.advance(3_600_000);
  later([a, b]);
  a.dev.company.remove(a.dev.numbers.device(back)!.key);
  await level(a, b);
  everywhere([a, b], [], 'taken out again');
  const own = await pair(a, { keys });
  await level(a, b);
  everywhere([a, b], [own], 'by the CEO');
  for (const pc of [a, b]) assert.equal(pc.dev.numbers.device(own)!.user, a.dev.numbers.self()!.user, `the CEO's at ${pc.dev.name}`);
});

test('a phone that left before a CEO took it out, that PC\'s clock behind: paired again later than the removal', async () => {
  const { a, b, keys, old } = await withPhone();
  const { ref, key } = a.dev.numbers.device(old)!;
  const removal = { key, at: a.s.clock.now() + 3_600_000, by: a.dev.company.selfKey };
  const body = { ref: ref!, key, at: a.s.clock.now() };
  assert.equal(await a.dev.company.takeGone([{ ...body, sig: b64url(sign(null, Buffer.from(goneText(body)), keys.privateKey)) }]), 1);
  a.dev.company.state.keepRemoval({ ...removal, sig: b64url(a.dev.identity.sign(Buffer.from(removalText(removal), 'utf8'))) }); // its row still says when it left itself
  const fresh = await pair(a, { keys });
  assert.ok(a.dev.numbers.device(fresh)!.addedAt > removal.at);
  await level(a, b);
  everywhere([a, b], [fresh]);
});

test('a CEO whose clock is behind takes out a phone paired again: it is out on both PCs', async () => {
  const { a, b, keys } = await withPhone();
  await pair(a, { keys });
  await level(a, b);
  a.clock.advance(-3_600_000);
  a.dev.company.remove(a.dev.numbers.device(phonesOf(a)[0]!)!.key);
  await level(a, b);
  everywhere([a, b], []);
});

test('a phone of the CEO that left and is Bea\'s now stays hers at a PC that hears only then whose it was', async () => {
  const world = new World({ realNumbers: true });
  const { a, b } = await companyOf(world);
  const c = await makePc(world, 'Gamma', 'http://10.0.0.3:47812');
  await join(c, a); // the CEO's second PC
  await level(a, b, c);
  const keys = phoneKeys();
  const of = (pc: Pc) => pc.dev.numbers.deviceByKey(b64url(keys.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32)));
  off(b);
  off(c); // neither hears of the phone while it is the CEO's
  const old = await pair(a, { keys });
  later([a, b, c]);
  const { ref, key } = a.dev.numbers.device(old)!;
  const body = { ref: ref!, key, at: a.s.clock.now() };
  assert.equal(await a.dev.company.takeGone([{ ...body, sig: b64url(sign(null, Buffer.from(goneText(body)), keys.privateKey)) }]), 1);
  off(a);
  later([a, b, c]);
  await pair(b, { keys });
  const bea = b.dev.numbers.self()!.user;
  await on(c, b);
  assert.equal(of(c)?.user, bea);
  off(b);
  off(c);
  pcAlone(a);
  await on(c, a);
  assert.deepEqual([of(c)?.user, of(c)?.removedAt], [bea, undefined], 'after the word whose it was');
  await on(b, a, c);
  await level(a, b, c);
  for (const pc of [a, b, c]) {
    assert.deepEqual([of(pc)?.user, of(pc)?.removedAt], [bea, undefined], pc.dev.name);
    assert.equal(phonesOf(pc).length, 1, pc.dev.name);
  }
});
test('to another PC its list names a phone paired again once, under its new number; its earlier row goes beside it', async () => {
  const { a, b, keys, old } = await withPhone();
  const fresh = await pair(a, { keys });
  await level(a, b);
  // a PC on a version from before takes two entries of one key for one device and keeps the smaller number
  const sent = await receiveLists(a.sync.core!, { users: b.dev.numbers.users(), devices: b.dev.numbers.devices({ withRemoved: true }) }, b.dev.identity.deviceId) as unknown as { devices: DeviceEntry[]; earlier: DeviceEntry[] };
  assert.deepEqual(sent.devices.filter((device) => device.kind === 'phone').map((device) => device.n), [fresh]);
  assert.deepEqual(sent.earlier.map((device) => device.n), [old]);
});

for (const again of [false, true]) {
  test(`taken out by a CEO on purpose${again ? ' after it was paired again' : ''}, it stays out, also where a PC was off for days and still lists it`, async () => {
    const { a, b, keys, old } = await withPhone('member');
    if (again) { await pair(b, { keys }); await level(a, b); later([a, b]); }
    const last = phonesOf(a)[0]!;
    assert.equal(last !== old, again);
    const entry = { ...a.dev.numbers.device(last)! };
    off(b);
    change(b, last, { name: 'Bea still renames it' });
    a.dev.company.remove(entry.key);
    later([a, b], 5 * 86_400_000);
    await on(b, a);
    everywhere([a, b], []);
    // an old line of it from before the removal, and one of an earlier row of it
    const by = b.dev.identity.deviceId;
    for (const [n, addedAt, ref] of [[last, entry.addedAt, entry.ref], [last + 20, entry.addedAt - 60_000, 'dev_earlier']] as const) {
      await a.sync.core!.apply([{ k: 'devices', id: String(n), l: 5_000 + n, at: b.s.clock.now(), by, s: JSON.parse(JSON.stringify({ ...entry, n, addedAt, ref })) as Record<string, unknown> }], a.sync.core!.peer(by)!, false);
      await level(a, b);
      everywhere([a, b], [], `after an old line of ${n}`);
    }
  });
}

test('a phone that left at one PC of its person and was paired anew at another that had not heard is in again everywhere', async () => {
  const { world, a, b, keys, old } = await withPhone('member');
  const c = await makePc(world, 'Gamma', 'http://10.0.0.3:47812');
  await join(c, b); // Bea's second PC
  await level(a, b, c);
  everywhere([a, b, c], [old]);
  off(c);
  c.dev.off = true; // not even a signed word reaches it
  for (const pc of [a, b]) if (c.dev.mesh.online(pc.dev.identity.deviceId)) await apart(c, pc);
  void b.pwa.revoke(row(b, old)!.id);
  await level(a, b);
  everywhere([a, b], [], 'it left');
  later([a, b, c], 86_400_000);
  everywhere([c], [old], 'it has not heard');
  // the phone reaches Gamma, the other two PCs do not
  a.dev.off = b.dev.off = true;
  c.dev.off = false;
  const fresh = await pair(c, { keys });
  everywhere([a, b], [], 'they have not heard');
  a.dev.off = b.dev.off = false;
  await on(c);
  for (const pc of [a, b]) await together(c, pc);
  await level(a, b, c);
  everywhere([a, b, c], [fresh]);
});

test('one phone paired at two PCs of its person that were apart: the later pairing is its entry on every PC', async () => {
  const world = new World({ realNumbers: true });
  const { a, b } = await companyOf(world);
  const c = await makePc(world, 'Gamma', 'http://10.0.0.3:47812');
  await join(c, b);
  await level(a, b, c);
  const keys = phoneKeys();
  for (const pc of [a, b, c]) off(pc);
  await pair(b);
  await pair(b, { keys });
  later([a, b, c]);
  const { key, addedAt } = c.dev.numbers.device(await pair(c, { keys }))!;
  assert.ok(addedAt > b.dev.numbers.deviceByKey(key)!.addedAt);
  await on(b);
  await on(c, b);
  await on(a, b, c);
  await level(a, b, c);
  assert.deepEqual(lists(b), lists(a));
  assert.deepEqual(lists(c), lists(a));
  assert.equal(phonesOf(a).length, 2, 'this phone and the other one, once each');
  for (const pc of [a, b, c]) assert.equal(pc.dev.numbers.deviceByKey(key)!.addedAt, addedAt, `the later one at ${pc.dev.name}`);
});

/** The CEO's two PCs, level. */
async function twoOfTheCeo(): Promise<{ a: Pc; c: Pc }> {
  const world = new World({ realNumbers: true });
  const a = await makePc(world, 'Alpha', 'http://10.0.0.1:47812', { setUp: true });
  const c = await makePc(world, 'Gamma', 'http://10.0.0.3:47812');
  await join(c, a);
  return { a, c };
}
/** A person added at this PC; their number there. */
const hire = (pc: Pc, id: string): number => {
  pc.s.db.run(`INSERT INTO people (id, name, status, scopes, created_at, updated_at) VALUES (?, ?, 'invited', '{}', 1, 1)`, [id, id]);
  giveUser(pc.s.db, id, 'human', pc.s.clock.now());
  return pc.dev.numbers.userOf(id)!.n;
};

test('two people got one number while two PCs were apart: what one PC changed meanwhile on an entry that did not move is kept', async () => {
  const { a, c } = await twoOfTheCeo();
  const [desk, second] = [a, c].map((pc) => pc.dev.numbers.self()!.device) as [number, number];
  // they do not hear each other, and each notes its own changes
  for (const pc of [a, c]) off(pc);
  for (const pc of [a, c]) pcAlone(pc);
  a.dev.mesh.emit = c.dev.mesh.emit = () => {};
  assert.equal(hire(a, 'per_a'), hire(c, 'per_b'));
  change(a, desk, { name: 'Front desk', commOnly: true });
  for (let i = 0; i < 10; i++) { change(c, second, { name: `Gamma ${i}` }); await level(c); } // Gamma's count of changes is ahead
  await level(a, c);
  for (const pc of [a, c]) { off(pc); delete (pc.dev.mesh as { emit?: unknown }).emit; }
  await on(a);
  await on(c, a);
  await level(a, c);
  for (const pc of [a, c]) {
    assert.deepEqual([pc.dev.numbers.device(desk)?.name, pc.dev.numbers.device(desk)?.commOnly], ['Front desk', true], pc.dev.name);
    assert.equal(pc.dev.numbers.device(second)?.name, 'Gamma 9', pc.dev.name);
  }
  const people = (pc: Pc) => ['per_a', 'per_b'].map((id) => pc.dev.numbers.userOf(id)?.n);
  assert.deepEqual(people(a), people(c));
  assert.equal(new Set(people(a)).size, 2);
});

for (const other of ["CEO's second", "member's"]) test(`the CEO's PC and the ${other} PC gave one number to two phones while they were apart: both list both phones, under the same numbers`, async () => {
  const { a, c } = other === "member's" ? await companyOf(new World({ realNumbers: true })).then(({ a, b }) => ({ a, c: b })) : await twoOfTheCeo();
  for (const pc of [a, c]) off(pc);
  const one = await pair(a);
  later([a, c]);
  assert.equal(await pair(c), one);
  await on(a);
  await on(c, a);
  await level(a, c);
  assert.equal(phonesOf(a).length, 2);
  assert.deepEqual(lists(c), lists(a));
});
