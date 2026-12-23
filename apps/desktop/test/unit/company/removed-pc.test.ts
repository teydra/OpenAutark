// A PC that another device removed from the company hears it (Stanislaus 23.12.2026; before, it went on alone: its agents
// ran and its window showed the company as if nothing had happened). Over its link, or – it was off – as the refusal of its
// next dial. Here: what it does then, whom it believes, who is told nothing, and that it can be added again.
// Owns: these assertions. Never: a leave or a goodbye (removal.test.ts and its neighbours), or the window's line (ui/removed-notice.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KEEP_MS, READS_REFUSAL } from '../../../src/runtime/company/removed.ts';
import { commOnlyDevice, toolRefusal } from '../../../src/runtime/devices/comm-only.ts';
import { b64url } from '../../../src/runtime/devices/keys.ts';
import { removedHere } from '../../../src/runtime/devices/removed-here.ts';
import { removalText } from '../../../src/shared/company/index.ts';
import { apart, company as companyOf, join, level, makePc, type Pc } from './pcs.ts';
import { World, settle } from './rig.ts';

const id = (pc: Pc) => pc.dev.identity.deviceId;
const key = (pc: Pc) => pc.dev.company.selfKey;
const out = (pc: Pc) => removedHere(pc.dev.db);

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
  assert.equal(out(b)?.by, key(a), 'the PC that did not sign the removal passes it on');
  assert.equal(halted.length, 1);
});

test('it believes a device that joined while it was off, by the row that comes with the removal', async () => {
  const { world, a, b } = await two();
  await apart(a, b);
  b.dev.off = true;
  const c = await makePc(world, 'Gamma', 'http://10.0.0.3:47812');
  await join(c, a); // the CEO's second PC
  await remove(c, b);
  await level(a, c);
  assert.equal(b.dev.numbers.deviceByKey(key(c)), undefined, 'never heard of it');
  b.dev.off = false;
  await dials(b, a);
  assert.equal(out(b)?.by, key(c));
});

test('an app from before gets the plain refusal it knows, and an unknown PC no reason at all', async () => {
  const { a, b } = await two('0.3.76-beta.7');
  assert.equal(a.dev.company.state.removals().length, 0);
  await apart(a, b);
  b.dev.off = true;
  await remove(a, b);
  b.dev.off = false;
  const mesh = a.dev.company as typeof a.dev.company & { removed: { refusal(key: string, app?: string): object | undefined } };
  assert.equal(mesh.removed.refusal(key(b), '0.3.76-beta.7'), undefined);
  assert.equal(mesh.removed.refusal(key(b), undefined), undefined);
  assert.ok(mesh.removed.refusal(key(b), READS_REFUSAL));
  assert.equal(await dials(b, a), false);
  assert.deepEqual(b.dev.refused, ['Alpha']);
  assert.equal(out(b), undefined);
  const stranger = await makePc(new World({ realNumbers: true }), 'Other', 'http://10.0.0.9:47812', { setUp: true });
  assert.equal(mesh.removed.refusal(key(stranger), READS_REFUSAL), undefined, 'never in the company');
});

test('a removal counts by its signature alone: not by a member, not with a wrong one, not about another device', async () => {
  const { a, b, halted } = await two();
  const said = (by: Pc, about: string, at = a.s.clock.now() + 5000) => {
    const body = { key: about, at, by: key(by) };
    return { ...body, sig: b64url(by.dev.identity.sign(Buffer.from(removalText(body), 'utf8'))) };
  };
  const hear = (value: unknown) => (b.dev.company as typeof b.dev.company & { removed: { hear(said: unknown): Promise<void> } }).removed.hear(value);
  const stranger = await makePc(new World({ realNumbers: true }), 'Other', 'http://10.0.0.9:47812', { setUp: true });
  await hear({ removed: said(b, key(b)) }); // a member's device
  await hear({ removed: { ...said(a, key(b)), sig: said(b, key(b)).sig } });
  await hear({ removed: said(a, key(a)) });
  await hear({ removed: said(stranger, key(b)) });
  await hear({ removed: said(stranger, key(b)), row: stranger.dev.company.state.rows()[0] }); // a row nobody here signed
  await hear({ removed: said(a, key(b), b.dev.numbers.deviceByKey(key(b))!.addedAt) }); // no later than it was added: an old one
  for (const value of [undefined, null, 'removed', {}, { removed: null }, { removed: { key: key(b) } }]) await hear(value);
  assert.equal(out(b), undefined);
  assert.deepEqual(halted, []);
  await hear({ removed: said(a, key(b)) });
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
  await join(b, other, 'Bea');
  assert.equal(out(b), undefined, 'the mark is over');
  assert.equal(toolRefusal(b.dev.db), undefined);
  assert.ok(b.dev.mesh.online(id(other)));
  assert.equal(halted.length, 1);
});

test('only the PC that signed the removal waits for the removed one at the meeting server, for 30 days', async () => {
  const { world, a, b } = await two();
  const c = await makePc(world, 'Gamma', 'http://10.0.0.3:47812');
  await join(c, a);
  await level(a, b, c);
  const pins = (pc: Pc) => (pc.dev.company as typeof pc.dev.company & { removed: { pins(): { fp: string; pub: string }[] } }).removed.pins();
  assert.deepEqual(pins(a), []);
  await remove(a, b);
  await level(a, c);
  assert.deepEqual(pins(a), [{ fp: b.dev.identity.fingerprint, pub: key(b) }]);
  assert.deepEqual(pins(c), []);
  assert.deepEqual(pins(b), [], 'the removed one waits for nobody');
  a.clock.advance(KEEP_MS + 1000);
  assert.deepEqual(pins(a), []);
});
