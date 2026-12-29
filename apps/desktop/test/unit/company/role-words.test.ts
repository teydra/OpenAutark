// Who is a CEO reaches a PC that was off from any PC of the company (role-words.ts): the end of the role and its return, from a
// member's PC as from a CEO's; a later line that says otherwise goes back to what was decided; whose word counts and whose does
// not; and a company whose PCs know no such word. PCs as in pcs.ts, with the people service that makes a role decision.
// Owns: these assertions. Never: how the lines of the lists are weighed (sync-lists.test.ts), or giving devices (give.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { b64url } from '../../../src/runtime/devices/keys.ts';
import { Feed } from '../../../src/runtime/devices/sync/feed.ts';
import { PeopleService } from '../../../src/runtime/people/service.ts';
import { apart, company, join, level, makePc, together, type Pc } from './pcs.ts';
import { World } from './rig.ts';

type Role = 'ceo' | 'member';
const selfRef = (pc: Pc): string => pc.dev.numbers.user(pc.dev.numbers.self()!.user)!.ref;
const roleOn = (pc: Pc, ref: string): Role | undefined => pc.dev.numbers.userOf(ref)?.role;
const say = (pc: Pc, id: string, role: Role) => pc.s.people!.save({ id, role });
/** What `pc` signs about a role, brought to `to` by `via` as company.state carries it. */
function signed(pc: Pc, user: string, role: Role, l: number): object {
  const by = pc.dev.company.selfKey;
  return { user, role, l, by, sig: b64url(pc.dev.identity.sign(Buffer.from(`wf-role-v1|${user}|${role}|${l}|${by}`, 'utf8'))) };
}
async function bring(via: Pc, to: Pc, ...roles: object[]): Promise<void> {
  await via.dev.mesh.call(to.dev.identity.deviceId, 'company.state', { roles });
  await level(via, to);
}
/** The line about a role as `from` sends it with its changes. */
async function line(from: Pc, to: Pc, ref: string, role: Role, l: number): Promise<void> {
  const by = from.dev.identity.deviceId;
  await to.sync.core!.apply([{ k: 'assigned', id: `person:${ref}`, l, at: to.s.clock.now(), by, s: { role } }], to.sync.core!.peer(by)!, false);
  await level(from, to);
}

/** Alpha and Gamma are the first user's, Beta is Bea's, a CEO too, and Delta is Dan's, a member. All know each other. */
async function four(): Promise<{ a: Pc; b: Pc; c: Pc; d: Pc; bea: string; dan: string }> {
  const world = new World({ realNumbers: true });
  const { a, b } = await company(world);
  const c = await makePc(world, 'Gamma', 'http://10.0.0.3:47812');
  await join(c, a);
  const d = await makePc(world, 'Delta', 'http://10.0.0.4:47812');
  await join(d, a, 'Dan');
  for (const pc of [a, b, c, d]) {
    const settings = { get: () => ({ profile: { name: 'Alex' } }) } as unknown as RuntimeServices['settings'];
    pc.s.people = new PeopleService({ db: pc.s.db, clock: pc.s.clock, bus: pc.s.bus, log: pc.s.log, settings, services: () => undefined });
  }
  await level(a, b, c, d);
  const [bea, dan] = [selfRef(b), selfRef(d)];
  say(a, bea, 'ceo');
  await level(a, b, c, d);
  for (const pc of [a, b, c, d]) assert.equal(roleOn(pc, bea), 'ceo', `${pc.dev.name}: Bea is a CEO`);
  return { a, b, c, d, bea, dan };
}
/** This PC is off: its links end and no dial reaches it. */
async function sleeps(pc: Pc, ...others: Pc[]): Promise<void> {
  pc.dev.off = true;
  for (const other of others) if (pc.dev.mesh.online(other.dev.identity.deviceId)) await apart(pc, other);
}
async function meets(pc: Pc, other: Pc): Promise<void> {
  pc.dev.off = other.dev.off = false;
  await together(pc, other);
}

test('a PC that was off hears the end of a CEO\'s role from a member\'s PC, and a later line does not undo it', async () => {
  const { a, b, c, d, bea } = await four();
  await sleeps(c, a, b, d);
  await sleeps(b, a, d);
  say(a, bea, 'member');
  await level(a, d);
  assert.equal(roleOn(d, bea), 'member');
  assert.equal(roleOn(c, bea), 'ceo', 'off: it cannot know');
  await sleeps(a, d);
  await meets(c, d);
  assert.equal(roleOn(c, bea), 'member', 'a member\'s PC brought it');

  await meets(b, c);
  assert.equal(roleOn(b, bea), 'member', 'and it goes on from there');
  await line(b, c, bea, 'ceo', 50);
  assert.equal(roleOn(c, bea), 'member');
});

test('a CEO\'s PC that has not heard of the end yet does not bring the role back, and hears it', async () => {
  const { a, b, c, d, bea } = await four();
  await sleeps(b, a, c, d);
  await sleeps(c, a, d);
  say(a, bea, 'member');
  await level(a, d);
  await meets(c, a);
  await line(c, a, bea, 'ceo', 50); // as an app from before sends it, which knows no signed word
  for (const pc of [a, c]) assert.equal(roleOn(pc, bea), 'member', pc.dev.name);
  assert.ok(new Feed(a.s.db, () => a.s.clock.now()).get('assigned', `person:${bea}`)!.l > 50, 'the end goes out above it');
});

test('a CEO again by a later decision: also on a PC that hears it from a member\'s PC', async () => {
  const { a, b, c, d, bea } = await four();
  say(a, bea, 'member');
  await level(a, b, c, d);
  for (const pc of [a, b, c, d]) assert.equal(roleOn(pc, bea), 'member', pc.dev.name);
  await sleeps(c, a, b, d);
  say(a, bea, 'ceo');
  await level(a, b, d);
  await sleeps(a, b, d);
  await sleeps(b, d);
  await meets(c, d);
  assert.equal(roleOn(c, bea), 'ceo');
  await meets(a, c);
  await meets(b, c);
  await level(a, b, c, d);
  for (const pc of [a, b, c, d]) assert.equal(roleOn(pc, bea), 'ceo', pc.dev.name);
});

test('whose word about a role counts', async () => {
  const { a, b, c, d, bea, dan } = await four();
  await sleeps(a, b, c, d);
  await bring(b, c, signed(b, 'human', 'member', 90));
  assert.equal(roleOn(c, 'human'), 'ceo', 'the first user stays a CEO');
  await bring(d, c, signed(d, dan, 'ceo', 90));
  await bring(d, c, signed(d, bea, 'member', 90));
  assert.deepEqual([roleOn(c, dan), roleOn(c, bea)], ['member', 'ceo'], 'a member decides about nobody else, and makes themselves no CEO');
  await bring(d, c, { ...signed(a, bea, 'member', 90), l: 91 });
  assert.equal(roleOn(c, bea), 'ceo', 'another text than the signed one');

  await bring(d, c, signed(a, bea, 'member', 90));
  assert.equal(roleOn(c, bea), 'member', 'who brings it does not matter');
  await bring(b, c, signed(b, dan, 'ceo', 95), signed(b, bea, 'ceo', 95));
  assert.deepEqual([roleOn(c, dan), roleOn(c, bea)], ['member', 'member'], 'signed by one whose own role had ended');
  await bring(d, c, signed(a, bea, 'ceo', 89));
  assert.equal(roleOn(c, bea), 'member', 'an earlier decision');
  await bring(d, c, signed(a, bea, 'ceo', 91));
  assert.equal(roleOn(c, bea), 'ceo', 'a later one');
});

test('a CEO ends their own role; a PC that hears no word at all keeps the lists as they are', async () => {
  const { a, b, c, d, bea } = await four();
  await bring(b, c); // an app from before says nothing about it
  assert.equal(roleOn(c, bea), 'ceo');
  await sleeps(c, a, b, d);
  say(b, bea, 'member');
  await level(a, b, d);
  await sleeps(a, b, d);
  await sleeps(b, d);
  await meets(c, d);
  assert.equal(roleOn(c, bea), 'member');
});

/** All are on again and hear each other. */
async function wake(...pcs: Pc[]): Promise<void> {
  for (const pc of pcs) pc.dev.off = false;
  for (let round = 0; round < 3; round++) {
    for (const pc of pcs) pc.dev.mesh.reconnect();
    await level(...pcs);
  }
}

test('a CEO\'s decision holds after their own role ended, also on a PC that hears both late', async () => {
  const { a, b, c, d, bea, dan } = await four();
  say(a, dan, 'ceo');
  await level(a, b, c, d);
  say(a, dan, 'member');
  await level(a, b, c, d);
  await sleeps(c, a, b, d);
  say(b, dan, 'ceo');
  await level(a, b, d);
  say(a, bea, 'member');
  await level(a, b, d);
  await wake(a, b, c, d);
  for (const pc of [a, b, c, d]) assert.deepEqual([roleOn(pc, dan), roleOn(pc, bea)], ['ceo', 'member'], pc.dev.name);
});

test('such a decision counts from a CEO\'s PC only, and gives nobody a role by their own word', async () => {
  const { a, b, c, d, bea, dan } = await four();
  await sleeps(a, b, c, d);
  await bring(d, c, signed(a, bea, 'member', 90));
  await bring(d, c, signed(b, dan, 'ceo', 95));
  assert.equal(roleOn(c, dan), 'member', 'a member\'s PC brings it');
  await sleeps(c, b, d);
  await meets(a, c);
  await bring(a, c, signed(b, bea, 'ceo', 96), signed(d, dan, 'ceo', 96));
  assert.deepEqual([roleOn(c, bea), roleOn(c, dan)], ['member', 'member'], 'their own word about themselves');
});

test('an end decided on a PC with an app from before is not undone by an older word', async () => {
  const { a, b, c, d, bea } = await four();
  say(a, bea, 'member');
  await level(a, b, c, d);
  await sleeps(c, a, b, d);
  say(a, bea, 'ceo');
  await level(a, b, d);
  const { roles } = a.dev.company as unknown as { roles: { decided?: () => boolean } };
  roles.decided = () => false; // it signs no word
  say(a, bea, 'member');
  await level(a, b, d);
  delete roles.decided;
  await wake(a, b, c, d);
  for (const pc of [a, b, c, d]) assert.equal(roleOn(pc, bea), 'member', pc.dev.name);
});
