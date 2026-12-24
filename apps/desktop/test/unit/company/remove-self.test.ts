// The PC a phone is connected to is removed too (23.12.2026, 5.1.20): it asks a linked PC of the company, which removes it like
// any other. Here: who can take the word, what happens when none can, that a PC asks it for itself alone, and that the
// removal is a full one – the PC hears it, a PC that was off hears it later, and it comes back only with an Accept.
// Owns: these assertions. Never: who may ask here (rpc/s2-handlers.test.ts, devices/own-rights.test.ts), or what a removed PC
// does (removed-pc.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { READS_REFUSAL } from '../../../src/runtime/company/removed.ts';
import { NONE_ANSWERED, NONE_NEW_ENOUGH, NONE_ONLINE, REMOVE_ME_METHOD } from '../../../src/runtime/company/remove-self.ts';
import { EVERY_LINK } from '../../../src/runtime/devices/mesh.ts';
import { removedHere } from '../../../src/runtime/devices/removed-here.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { apart, company as companyOf, join, level, makePc, together, type Pc } from './pcs.ts';
import { World, settle } from './rig.ts';

const id = (pc: Pc) => pc.dev.identity.deviceId;
const key = (pc: Pc) => pc.dev.company.selfKey;
const out = (pc: Pc) => removedHere(pc.dev.db);
const removeSelf = (pc: Pc) => (pc.dev.company as typeof pc.dev.company & { removeSelf(): Promise<void> }).removeSelf();
/** Whether `on` lists `pc` as a device of the company. */
const lists = (on: Pc, pc: Pc) => { const entry = on.dev.numbers.deviceByKey(key(pc)); return entry !== undefined && entry.removedAt === undefined; };
const refused = (text: string) => (error: unknown) => error instanceof WorkforceError && error.code === 'conflict' && error.message === text;

/** The PC runs this version, and says when its agents are stopped. */
function runs(pc: Pc): string[] {
  const halted: string[] = [];
  pc.dev.mesh.updateSelf({ caps: { version: READS_REFUSAL } });
  Object.assign(pc.s.dispatcher, { haltAll: (reason: string) => { halted.push(reason); return { runIds: [], settled: Promise.resolve() }; } });
  return halted;
}
/** What the PC answers to the request instead: an app from before has no such method, another one says no. */
function answers(pc: Pc, how: 'older' | 'no'): void {
  const { entries } = (pc.dev.mesh as unknown as { methods: { entries: Map<string, unknown> } }).methods;
  if (how === 'older') assert.ok(entries.delete(REMOVE_ME_METHOD));
  else pc.dev.mesh.register(REMOVE_ME_METHOD, async () => { throw new WorkforceError('conflict', 'Not now.'); }, EVERY_LINK);
}
async function until(done: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 400 && !done(); i++) await settle(2);
  assert.ok(done(), what);
}
/** Long enough for a removal that must not come. */
const quiet = () => settle(100);

/** The CEO's PC, a member's PC, and the second PC of one of them, a second after they joined. */
async function three(second: 'ceo' | 'member'): Promise<{ a: Pc; b: Pc; c: Pc }> {
  const world = new World({ realNumbers: true });
  const { a, b } = await companyOf(world);
  const c = await makePc(world, 'Gamma', 'http://10.0.0.3:47812');
  await join(c, second === 'ceo' ? a : b);
  await level(a, b, c);
  for (const pc of [a, b, c]) pc.clock.advance(1000);
  return { a, b, c };
}
async function two(): Promise<{ a: Pc; b: Pc }> {
  const pcs = await companyOf(new World({ realNumbers: true }));
  for (const pc of [pcs.a, pcs.b]) pc.clock.advance(1000);
  return pcs;
}

test('a member\'s PC has itself removed: the CEO\'s PC signs it, its agents stop, and nothing of it is deleted', async () => {
  const { a, b } = await two();
  const halted = runs(b);
  const before = b.dev.numbers.devices({ withRemoved: true }).length;
  await removeSelf(b);
  assert.equal(out(b), undefined, 'the answer is there before the removal ends the links');
  await until(() => out(b) !== undefined, 'it hears its removal');
  assert.equal(out(b)?.by, key(a));
  assert.deepEqual(halted, ['This device was removed from the company.']);
  assert.ok(!lists(a, b));
  assert.equal(a.dev.company.state.removals()[0]?.key, key(b), 'a signed removal like any other');
  assert.ok(!a.dev.mesh.online(id(b)) && !b.dev.mesh.online(id(a)), 'the link ended');
  assert.equal(b.dev.numbers.devices({ withRemoved: true }).length, before, 'its lists stay');
  await assert.rejects(removeSelf(b), refused('This PC was removed from the company already.'));
});

test('a CEO\'s PC has itself removed by a member\'s PC', async () => {
  const { a, b } = await two();
  const halted = runs(a);
  await removeSelf(a);
  await until(() => out(a) !== undefined, 'it hears its removal');
  assert.equal(out(a)?.by, key(b));
  assert.equal(halted.length, 1);
  assert.ok(!lists(b, a));
});

test('one person\'s two PCs: the one removes the other', async () => {
  for (const second of ['ceo', 'member'] as const) {
    const { a, b, c } = await three(second);
    const left = second === 'ceo' ? a : b, other = second === 'ceo' ? b : a;
    if (c.dev.mesh.online(id(other))) await apart(c, other);
    other.dev.off = true;
    await removeSelf(c);
    await until(() => out(c) !== undefined, `${second}: it hears its removal`);
    assert.equal(out(c)?.by, key(left), second);
  }
});

test('no other PC of the company is online: refused with what to do, and nothing changed', async () => {
  const { a, b } = await two();
  const halted = runs(b);
  await apart(a, b);
  a.dev.off = true;
  await assert.rejects(removeSelf(b), refused(NONE_ONLINE));
  await quiet();
  assert.deepEqual([out(b), halted, lists(a, b), lists(b, b)], [undefined, [], true, true]);
  a.dev.off = false;
  await together(a, b);
  assert.equal(a.dev.company.state.removals().length, 0, 'nothing waited for the link');
  await removeSelf(b); // and it goes as soon as one is there
  await until(() => out(b) !== undefined, 'it hears its removal');
});

test('the only other PC runs an app from before: refused with what to do, and nothing changed', async () => {
  const { a, b } = await two();
  const halted = runs(b);
  answers(a, 'older');
  await assert.rejects(removeSelf(b), refused(NONE_NEW_ENOUGH));
  await quiet();
  assert.deepEqual([out(b), halted, lists(a, b)], [undefined, [], true]);
  assert.ok(b.dev.mesh.online(id(a)), 'the link stays');
});

test('a CEO\'s PC is asked first, the next one when it cannot, and it is refused when none says yes', async () => {
  for (const [first, by] of [[undefined, 'a'], ['older', 'c'], ['no', 'c']] as const) {
    const { a, b, c } = await three('member');
    if (first) answers(a, first);
    await removeSelf(b);
    await until(() => out(b) !== undefined, `${first}: it hears its removal`);
    assert.equal(out(b)?.by, key(by === 'a' ? a : c), String(first));
  }
  const { a, b, c } = await three('member');
  answers(a, 'older');
  answers(c, 'no');
  await assert.rejects(removeSelf(b), refused(NONE_ANSWERED));
  await quiet();
  assert.equal(out(b), undefined);
});

test('a PC that was off at that moment hears it later', async () => {
  const { a, b, c } = await three('ceo');
  await apart(a, c);
  if (b.dev.mesh.online(id(c))) await apart(b, c);
  c.dev.off = true;
  await removeSelf(b);
  await until(() => out(b) !== undefined, 'it hears its removal');
  assert.ok(lists(c, b), 'it was off');
  c.dev.off = false;
  await together(a, c);
  assert.ok(!lists(c, b));
});

test('it comes back only with an Accept, not with a tap', async () => {
  const { a, b } = await two();
  await removeSelf(b);
  await until(() => out(b) !== undefined, 'it hears its removal');
  await b.dev.mesh.connect(id(a)).catch(() => undefined);
  await settle(20);
  assert.ok(!b.dev.mesh.online(id(a)), 'its own dial does not bring it back');
  b.dev.mesh.revoke(id(a));
  await assert.rejects(join(b, a, 'Bea'), /declined/);
  assert.match(b.dev.remote.state().outgoing?.reason ?? '', /does not come back with the same key/, 'a removal, not a goodbye');
  assert.ok(!lists(a, b));
});

test('a PC asks it for itself alone: another device named in the message is not touched', async () => {
  const { a, b, c } = await three('ceo');
  await b.dev.mesh.call(id(a), REMOVE_ME_METHOD, { key: key(c), id: id(c), deviceId: id(c) });
  await until(() => !lists(a, b), 'the one that asked goes');
  await quiet();
  assert.deepEqual([lists(a, c), out(c)], [true, undefined]);
});

test('two PCs that ask each other at the same time do not take each other out', async () => {
  const { a, b } = await two();
  const asked = await Promise.allSettled([removeSelf(a), removeSelf(b)]);
  await quiet();
  const gone = [a, b].filter((pc) => out(pc) !== undefined).length;
  assert.equal(gone, asked.filter((one) => one.status === 'fulfilled').length);
  assert.ok(gone < 2, 'one PC of the company is left');
});

test('a second tap while the first still waits is the same request', async () => {
  const { a, b } = await two();
  await Promise.all([removeSelf(b), removeSelf(b)]);
  await removeSelf(b);
  await until(() => out(b) !== undefined, 'it hears its removal');
  assert.equal(a.dev.company.state.removals().length, 1);
  const other = await two();
  answers(other.a, 'no');
  const taps = await Promise.allSettled([removeSelf(other.b), removeSelf(other.b)]);
  assert.deepEqual(taps.map((one) => one.status), ['rejected', 'rejected'], 'and both hear the no');
});
