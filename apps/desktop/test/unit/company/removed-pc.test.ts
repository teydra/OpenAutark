// A PC that another device removed from the company hears it (Stanislaus 23.12.2026; before, it went on alone: its agents
// ran and its window showed the company as if nothing had happened). Over its link, or – it was off – as the refusal of its
// next dial. Here: what it does then, whom it believes, who is told nothing, and that it can be added again.
// Owns: these assertions. Never: a leave or a goodbye (removal.test.ts and its neighbours), or the window's line (ui/removed-notice.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KEEP_MS, READS_REFUSAL, type Removed } from '../../../src/runtime/company/removed.ts';
import { commOnlyDevice, toolRefusal } from '../../../src/runtime/devices/comm-only.ts';
import { b64url, fingerprintOf, fromB64url } from '../../../src/runtime/devices/keys.ts';
import { removedHere } from '../../../src/runtime/devices/removed-here.ts';
import { removalText, type Removal } from '../../../src/shared/company/index.ts';
import { apart, company as companyOf, join, level, makePc, pair, type Pc } from './pcs.ts';
import { phoneKeys } from './phone.ts';
import { World, settle, type HandTimers } from './rig.ts';

const id = (pc: Pc) => pc.dev.identity.deviceId;
const key = (pc: Pc) => pc.dev.company.selfKey;
const out = (pc: Pc) => removedHere(pc.dev.db);
/** The removal it believes, without what the mark keeps beside it: whose word it was first and when it was heard. */
const word = (pc: Pc) => { const { key: of, at, by } = out(pc) ?? {}; return { key: of, at, by }; };
/** What the side that refuses or removes does (company/removed.ts). */
const texts = (pc: Pc) => (pc.dev.company as typeof pc.dev.company & { removed: Pick<Removed, 'refusal' | 'pins' | 'hear'> }).removed;
/** What `by` answers a dial of the removed `pc`. */
const said = (by: Pc, pc: Pc) => texts(by).refusal(key(pc), READS_REFUSAL) as { removed: Removal } | undefined;

/** The PC runs this version, and says when its agents are stopped. */
function runs(pc: Pc, version = READS_REFUSAL): string[] {
  const halted: string[] = [];
  pc.dev.mesh.updateSelf({ caps: { version } });
  Object.assign(pc.s.dispatcher, { haltAll: (reason: string) => { halted.push(reason); return { runIds: [], settled: Promise.resolve() }; } });
  return halted;
}
/** `by` takes `pc` out of the company, a second after whatever was before. */
async function remove(by: Pc, pc: Pc): Promise<void> {
  by.clock.advance(1000);
  by.dev.company.remove(key(pc));
  await settle(30);
}
/** `pc` dials `to`, as it does by itself every half minute; whether they are linked then. */
async function dials(pc: Pc, to: Pc): Promise<boolean> {
  await pc.dev.mesh.connect(id(to)).catch(() => undefined);
  await settle(20);
  return pc.dev.mesh.online(id(to));
}
async function two(version?: string): Promise<{ world: World; a: Pc; b: Pc; halted: string[] }> {
  const world = new World({ realNumbers: true });
  const { a, b } = await companyOf(world);
  return { world, a, b, halted: runs(b, version) };
}

test('a linked PC that is removed hears it at once: its agents stop, it links with nobody, and nothing of it is deleted', async () => {
  const { a, b, halted } = await two();
  assert.equal(toolRefusal(b.dev.db), undefined, 'before: agents may work here');
  const before = b.dev.numbers.devices({ withRemoved: true }).length;
  await remove(a, b);
  assert.equal(out(b)?.by, key(a));
  assert.deepEqual(halted, ['This device was removed from the company.']);
  assert.match(toolRefusal(b.dev.db) ?? '', /was removed from the company/);
  assert.ok(commOnlyDevice(b.dev.db)?.self, 'no agent is placed here either');
  assert.ok(!b.dev.mesh.online(id(a)) && !a.dev.mesh.online(id(b)), 'the link ended');
  b.dev.refused.length = 0;
  assert.equal(await dials(b, a), false);
  assert.deepEqual(b.dev.refused, [], 'it does not even dial any more');
  assert.equal(b.dev.numbers.devices({ withRemoved: true }).length, before, 'its lists stay');
  assert.ok(b.dev.company.keys.pub(), 'its company key stays');
});

test('a PC that was off hears it at its next dial, from any PC of the company', async () => {
  const { world, a, b, halted } = await two();
  const c = await makePc(world, 'Gamma', 'http://10.0.0.3:47812');
  await join(c, a);
  await level(a, b, c);
  await apart(a, b);
  if (b.dev.mesh.online(id(c))) await apart(c, b);
  b.dev.off = true;
  await remove(a, b);
  await level(a, c);
  assert.equal(out(b), undefined, 'it was off');
  b.dev.off = false;
  assert.equal(await dials(b, c), false);
  const kept = a.dev.company.state.removals()[0]!;
  assert.deepEqual(word(b), { key: key(b), at: kept.at, by: key(c) }, 'the CEO\'s other PC says it in its own name, with the time it happened');
  assert.equal(kept.by, key(a));
  assert.equal(halted.length, 1);
});

test('a member\'s PC passes a CEO\'s removal on as it is, and waits for the removed one at the meeting server too', async () => {
  const { world, a, b } = await two();
  const c = await makePc(world, 'Gamma', 'http://10.0.0.3:47812');
  await join(c, b); // the member's second PC: PCs of two members never link (mesh.ts linkable), so this one hears it there
  await level(a, b, c);
  if (c.dev.mesh.online(id(a))) await apart(a, c);
  await apart(b, c);
  c.dev.off = true;
  runs(c);
  await remove(a, c);
  await level(a, b);
  assert.deepEqual(said(b, c)?.removed, a.dev.company.state.removals()[0]);
  assert.deepEqual([texts(a).pins().length, texts(b).pins().length], [1, 1]);
  c.dev.off = false;
  await dials(c, b);
  assert.equal(out(c)?.by, key(a));
});

test('a CEO\'s new PC removes one, and only a member\'s PC is there to say so: a PC that does not know the new one yet has it out too, and so does the removed one', async () => {
  const { world, a, b } = await two();
  const c = await makePc(world, 'Gamma', 'http://10.0.0.3:47812'); // the member's second PC, which hears only the member's first
  await join(c, b);
  const t = await makePc(world, 'Tau', 'http://10.0.0.4:47812'); // the member's third PC: the one that is removed
  await join(t, b);
  await level(a, b, c, t);
  for (const pc of [c, t]) for (const other of [a, b, c, t]) if (other !== pc && pc.dev.mesh.online(id(other))) await apart(pc, other);
  for (const pc of [c, t]) { pc.dev.off = true; runs(pc); }
  const d = await makePc(world, 'Delta', 'http://10.0.0.5:47812'); // the CEO's second PC, made while both are off
  await join(d, a);
  await level(a, b, d);
  await remove(d, t);
  await level(a, b, d);
  const kept = b.dev.company.state.removals()[0]!;
  assert.deepEqual([kept.key, kept.by], [key(t), key(d)], 'the member\'s PC keeps it as the new PC signed it');
  for (const pc of [a, d]) pc.dev.off = true;
  for (const pc of [a, d]) if (b.dev.mesh.online(id(pc))) await apart(b, pc);
  for (const pc of [c, t]) assert.equal(pc.dev.numbers.deviceByKey(key(d)), undefined, `${pc.dev.name} does not know the new PC`);

  t.dev.off = false;
  assert.equal(await dials(t, b), false);
  assert.deepEqual(word(t), { key: key(t), at: kept.at, by: key(b) }, 'the removed one believes the member\'s PC');

  // what the member's PC says at a link-up, before any list of it is taken
  const heard = await c.dev.company.state.receive(b.dev.company.state.message(undefined, (removal) => b.dev.company.passedOn(removal)), key(b));
  assert.equal(heard.removed, 1);
  assert.equal(c.dev.numbers.deviceByKey(key(t))?.removedAt, kept.at, 'out at the time it happened');
  assert.deepEqual(c.dev.company.state.removals()[0], b.dev.company.passedOn(kept).vouched);
  assert.deepEqual(b.dev.company.passedOn(kept).removed, kept, 'an app from before gets the CEO\'s own, as ever');
});

test('taken out by a PC that joined while it was off: it hears it from the one it knows, and no text of a refused dial changes its lists', async () => {
  const { world, a, b } = await two();
  await apart(a, b);
  b.dev.off = true;
  const c = await makePc(world, 'Gamma', 'http://10.0.0.3:47812');
  await join(c, a); // the CEO's second PC
  await remove(c, b);
  await level(a, c);
  const by = a.dev.company.state.removals()[0]!;
  assert.equal(by.by, key(c));
  assert.deepEqual(Object.keys(said(a, b)!), ['removed', 'words'], 'nothing but the removal and whose word it was before Alpha\'s: the removed one may know that PC to be out itself');
  const lists = () => [b.dev.numbers.devices({ withRemoved: true }), b.dev.company.state.rows(), b.repo.list({ includeRevoked: true })];
  const before = lists();
  const row = a.dev.company.state.rows().find((entry) => entry.device.key === key(c))!;
  assert.equal(await texts(b).hear({ removed: by, row }), false, 'by a device it does not know, with a true row of that one beside it');
  assert.equal(await texts(b).hear({ removed: { ...by, at: by.at + 1 }, row }), false);
  assert.deepEqual([lists(), out(b)], [before, undefined]);
  b.dev.off = false;
  await dials(b, a);
  assert.deepEqual(word(b), { key: key(b), at: by.at, by: key(a) });
});

test('taken out by a PC that was out itself by then: a PC that has not heard that yet refuses the dial, and it is not believed', async () => {
  const { world, a, b, halted } = await two();
  const c = await makePc(world, 'Gamma', 'http://10.0.0.3:47812');
  const r = await makePc(world, 'Rho', 'http://10.0.0.4:47812');
  for (const pc of [c, r]) await join(pc, a);
  await level(a, b, c, r);
  for (const [one, other] of [[a, c], [b, c], [a, r], [b, r]] as const) if (one.dev.mesh.online(id(other))) await apart(one, other);
  runs(r);
  for (const pc of [a, b, c, r]) pc.clock.advance(3_600_000);
  await remove(a, r);
  await level(a, b);
  assert.notEqual(b.dev.numbers.deviceByKey(key(r))?.removedAt, undefined, 'Beta knows that Rho is out');
  assert.deepEqual([out(r), c.dev.numbers.deviceByKey(key(r))?.removedAt], [undefined, undefined], 'Rho and Gamma do not');
  for (const pc of [a, b, c, r]) pc.clock.advance(3_600_000);
  await remove(r, b);
  await level(c, r);
  const text = said(c, b) as { removed: Removal; words?: unknown[] };
  assert.equal(text.removed.by, key(c), 'Gamma says it in its own name');
  assert.ok(Buffer.byteLength(JSON.stringify(text)) < 2048, 'well within what a refusal holds (shared/link/refusal.ts)');
  assert.equal(await texts(b).hear(text), false, 'it was Rho\'s word first');
  // Rho's own word, with an early time beside it that only another device could vouch for
  const [own] = r.dev.company.state.removals().filter((one) => one.key === key(b));
  const { addedAt } = b.dev.numbers.deviceByKey(key(b))!;
  assert.equal(own?.by, key(r));
  assert.equal(await texts(b).hear({ removed: own, words: [{ key: key(b), at: own!.at, heard: addedAt + 1 }] }), false);
  assert.equal(await dials(b, c), false);
  assert.deepEqual([out(b), halted], [undefined, []]);
});

test('taken out by a PC whose clock runs behind: it is believed all the same, and an old removal still is not', async () => {
  const { a, b } = await two();
  await apart(a, b);
  b.dev.off = true;
  const { addedAt } = a.dev.numbers.deviceByKey(key(b))!;
  a.clock.advance(-3_600_000);
  await remove(a, b);
  const { removed } = said(a, b)!;
  assert.ok(removed.at > addedAt && a.s.clock.now() < addedAt, 'its time lies behind the day it was added');
  const old = { key: key(b), at: addedAt, by: key(a) };
  assert.equal(await texts(b).hear({ removed: { ...old, sig: b64url(a.dev.identity.sign(Buffer.from(removalText(old), 'utf8'))) } }), false);
  b.dev.off = false;
  await dials(b, a);
  assert.equal(out(b)?.at, removed.at);
});

test('an app from before gets the plain refusal it knows, and an unknown PC no reason at all', async () => {
  const { a, b } = await two('0.3.76-beta.7');
  assert.equal(a.dev.company.state.removals().length, 0);
  await apart(a, b);
  b.dev.off = true;
  await remove(a, b);
  b.dev.off = false;
  assert.equal(texts(a).refusal(key(b), '0.3.76-beta.7'), undefined);
  assert.equal(texts(a).refusal(key(b), undefined), undefined);
  assert.ok(said(a, b));
  assert.equal(await dials(b, a), false);
  assert.deepEqual(b.dev.refused, ['Alpha']);
  assert.equal(out(b), undefined);
  const stranger = await makePc(new World({ realNumbers: true }), 'Other', 'http://10.0.0.9:47812', { setUp: true });
  assert.equal(said(a, stranger), undefined, 'never in the company');
});

test('a CEO\'s PC that a member\'s PC takes out hears it at once as well', async () => {
  const { a, b } = await two();
  const halted = runs(a);
  await remove(b, a);
  assert.equal(out(a)?.by, key(b));
  assert.equal(halted.length, 1);
  assert.ok(!a.dev.mesh.online(id(b)) && !b.dev.mesh.online(id(a)), 'the link ended');
  assert.notEqual(b.dev.numbers.deviceByKey(key(a))?.removedAt, undefined, 'and it is out of the list');
});

test('a removal counts by its signature alone: not with a wrong one, not by a stranger, not about another device', async () => {
  const { a, b, halted } = await two();
  const signed = (by: Pc, about: string, at = a.s.clock.now() + 5000) => {
    const body = { key: about, at, by: key(by) };
    return { ...body, sig: b64url(by.dev.identity.sign(Buffer.from(removalText(body), 'utf8'))) };
  };
  const hear = async (value: unknown, believed = false) => { assert.equal(await texts(b).hear(value), believed); };
  const stranger = await makePc(new World({ realNumbers: true }), 'Other', 'http://10.0.0.9:47812', { setUp: true });
  await hear({ removed: { ...signed(a, key(b)), sig: signed(b, key(b)).sig } });
  await hear({ removed: signed(a, key(a)) });
  await hear({ removed: signed(stranger, key(b)) });
  await hear({ removed: signed(a, key(b), b.dev.numbers.deviceByKey(key(b))!.addedAt) }); // no later than it was added: an old one
  for (const value of [undefined, null, 'removed', {}, { removed: null }, { removed: { key: key(b) } }]) await hear(value);
  assert.equal(out(b), undefined);
  assert.deepEqual(halted, []);
  await hear({ removed: signed(a, key(b)) }, true);
  assert.equal(out(b)?.by, key(a), 'the CEO\'s own word counts');
});

test('its folder does not come back into that company, and works again once it is in another one', async () => {
  const { world, a, b, halted } = await two();
  await remove(a, b);
  await assert.rejects(join(b, a, 'Bea'), /in a company already/, 'it still lists that company\'s devices: the way back is a new folder (company-offers.test.ts)');
  b.dev.mesh.revoke(id(a)); // unless its person took them off the list
  await assert.rejects(join(b, a, 'Bea'), /declined/);
  assert.match(b.dev.remote.state().outgoing?.reason ?? '', /does not come back with the same key/);
  assert.equal(out(b)?.by, key(a), 'the mark stands');
  const other = await makePc(world, 'Other', 'http://10.0.0.9:47812', { setUp: true });
  const heard: boolean[] = []; // as the dispatcher hears it: work that waited goes on when a change of the devices finds this one free
  const off = b.s.bus.on('numbers.changed', (change) => { if (change?.list === 'devices') heard.push(commOnlyDevice(b.dev.db) === undefined); });
  await join(b, other, 'Bea');
  off();
  assert.equal(out(b), undefined, 'the mark is over');
  assert.equal(toolRefusal(b.dev.db), undefined);
  assert.equal(heard.at(-1), true, 'what waited for the agents here runs now');
  assert.ok(b.dev.mesh.online(id(other)));
  assert.equal(halted.length, 1);
  // a dial that failed is made again by itself, as on any PC
  await apart(b, other);
  other.dev.off = true;
  assert.equal(await dials(b, other), false);
  other.dev.off = false;
  const { pending } = (b.dev.mesh as unknown as { deps: { timers: HandTimers } }).deps.timers;
  for (const [n, timer] of [...pending]) { pending.delete(n); timer.fn(); }
  await settle(30);
  assert.ok(b.dev.mesh.online(id(other)), 'linked again without anybody\'s doing');
});

test('each PC of the CEO waits for the removed one at the meeting server, for 30 days', async () => {
  const { world, a, b } = await two();
  const c = await makePc(world, 'Gamma', 'http://10.0.0.3:47812');
  await join(c, a);
  await level(a, b, c);
  const pins = (pc: Pc) => texts(pc).pins();
  assert.deepEqual(pins(a), []);
  await remove(a, b);
  await level(a, c);
  const { at } = a.dev.company.state.removals()[0]!;
  const waits = (heard: number) => [{ fp: b.dev.identity.fingerprint, pub: key(b), until: heard + KEEP_MS }];
  assert.deepEqual([pins(a), pins(c)], [waits(at), waits(c.s.clock.now())], 'also the one that did not remove it, from when it heard that by its own clock');
  assert.deepEqual(pins(b), [], 'the removed one waits for nobody');
  a.clock.advance(at + KEEP_MS - a.s.clock.now());
  assert.deepEqual(pins(a), []);
  a.clock.advance(-2 * KEEP_MS);
  assert.deepEqual(pins(a), [], 'a removal far ahead of this clock does not hold it longer');
});

test('a removed phone is waited for at the meeting server too, for 30 days or until it is paired again', async () => {
  const { a, b } = await two();
  const keys = phoneKeys();
  const phone = a.dev.numbers.device(await pair(a, { keys }))!;
  await level(a, b);
  assert.deepEqual([texts(a).pins(), texts(b).pins()], [[], []]);
  a.clock.advance(1000);
  a.dev.company.remove(phone.key);
  await level(a, b);
  const at = a.dev.numbers.deviceByKey(phone.key)!.removedAt!;
  const waits = [{ fp: fingerprintOf(fromB64url(phone.key)), pub: phone.key, until: at + KEEP_MS }];
  assert.deepEqual([texts(a).pins(), texts(b).pins()], [waits, waits], 'on each PC: the phone may know only one of them');
  b.clock.advance(at + KEEP_MS - b.s.clock.now());
  assert.deepEqual(texts(b).pins(), []);
  a.clock.advance(1000);
  await pair(a, { keys });
  assert.deepEqual(texts(a).pins(), [], 'paired again: its new row says it');
});

test('a phone whose row ended for another one of the same phone is not waited for', async () => {
  const { a } = await two();
  const old = a.dev.numbers.device(await pair(a))!;
  a.clock.advance(3_600_000); // a phone in use a moment ago is not replaced
  await pair(a, { replace: true });
  assert.notEqual(a.dev.numbers.deviceByKey(old.key)!.removedAt, undefined);
  assert.deepEqual(texts(a).pins(), []);
});
