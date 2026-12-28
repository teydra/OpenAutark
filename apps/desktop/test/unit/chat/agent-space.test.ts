// An agent moved into a private space takes its own chats along (runtime/chat/agent-space.ts): the older ones too, on every
// PC, also when a PC on an older release sends the chat's row without the mark.
// Owns: these assertions. Never: who may read a saved run (knowledge/saved-runs.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { harness, tick } from './harness.ts';
import { findOrCreateDirect } from '../../../src/runtime/chat/direct.ts';
import { keepPrivateChats } from '../../../src/runtime/chat/agent-space.ts';
import { openRunPlace } from '../../../src/runtime/knowledge/acl.ts';
import { Org } from '../../../src/runtime/org/service.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { link, makePc, Net, relink, settle } from '../devices/sync-net.ts';

const RESOURCES = path.resolve(import.meta.dirname, '../../../resources');

function withOrg(h: ReturnType<typeof harness>) {
  const org = new Org({ db: h.db, bus: h.bus, clock: h.clock, templatesDir: path.join(RESOURCES, 'agents') });
  (h.services as { org: unknown }).org = org;
  return org;
}

function setup() {
  const h = harness();
  const org = withOrg(h);
  org.ensureSeed();
  const personal = org.saveSpace({ name: 'Personal', kind: 'private' });
  const family = org.saveSpace({ name: 'Family', kind: 'private' });
  const work = org.saveSpace({ name: 'Work', kind: 'company' });
  const mira = org.create({ name: 'Mira', createdBy: HUMAN_ID });
  const tom = org.create({ name: 'Tom', createdBy: HUMAN_ID });
  const services = h.services as RuntimeServices;
  const direct = findOrCreateDirect(services, HUMAN_ID, mira.id)!;
  const old = h.chats.create({ title: 'Last year', agentIds: [mira.id], createdBy: HUMAN_ID }).id;
  h.chats.archive(old);
  const group = h.chats.create({ title: 'Launch', agentIds: [mira.id, tom.id], createdBy: HUMAN_ID }).id;
  const tomDirect = findOrCreateDirect(services, HUMAN_ID, tom.id)!;
  const room = h.chats.create({ title: 'Lounge', agentIds: [mira.id], createdBy: HUMAN_ID }).id;
  h.db.run("UPDATE conversations SET settings = json_set(settings, '$.room', json('true')) WHERE id = ?", [room]);
  const spaceOf = (id: string) => h.chats.get(id)?.spaceId;
  // null is what clears it (org/patch.ts); the patch type names only the string.
  const move = async (spaceId: string | null) => { org.update(mira.id, { spaceId: spaceId as string }); await tick(); };
  const reads = (reader: string, chat: string) => openRunPlace(h.db, reader)(chat, null, null);
  return { ...h, org, services, personal, family, work, mira, tom, direct, old, group, tomDirect, room, spaceOf, move, reads };
}

test('moving into a private space marks the chats where the agent is the only one, the archived one too', async () => {
  const h = setup();
  const off = keepPrivateChats(h.services);
  const before = [h.direct, h.old].map((id) => h.chats.get(id)!.updatedAt);
  assert.ok(h.reads(h.tom.id, h.direct), 'open before the move');

  await h.move(h.work.id);
  assert.equal(h.spaceOf(h.direct), undefined, 'a space that is not private marks nothing');

  h.clock.advance(60_000);
  await h.move(h.personal.id);
  assert.deepEqual([h.direct, h.old].map(h.spaceOf), [h.personal.id, h.personal.id]);
  assert.deepEqual([h.direct, h.old].map((id) => h.chats.get(id)!.updatedAt), before, 'a mark is no edit');
  assert.deepEqual([h.group, h.tomDirect, h.room].map(h.spaceOf), [undefined, undefined, undefined]);
  assert.equal(h.reads(h.tom.id, h.direct), false, 'an outsider no longer reads what was done there');
  assert.equal(h.reads(h.mira.id, h.direct), true);
  off();
});

test('moving out keeps the mark, another private space takes it over', async () => {
  const h = setup();
  const off = keepPrivateChats(h.services);
  await h.move(h.personal.id);
  await h.move(null); // what Profile.tsx sends for no space
  assert.equal(h.spaceOf(h.direct), h.personal.id);
  await h.move(h.family.id);
  assert.equal(h.spaceOf(h.direct), h.family.id);
  off();
});

test('the start marks the chats of an agent that moved before', async () => {
  const h = setup();
  await h.move(h.personal.id);
  assert.equal(h.spaceOf(h.direct), undefined);
  const off = keepPrivateChats(h.services);
  assert.deepEqual([h.direct, h.old].map(h.spaceOf), [h.personal.id, h.personal.id]);
  off();
});

test('a group that is left with the private agent only is marked', async () => {
  const h = setup();
  const off = keepPrivateChats(h.services);
  await h.move(h.personal.id);
  h.chats.setMembers(h.group, { remove: [h.tom.id] }, HUMAN_ID, { quiet: true });
  await tick();
  assert.equal(h.spaceOf(h.group), h.personal.id);
  off();
});

const settled = async () => { for (let i = 0; i < 4; i++) await settle(); };

/** A chat with Mira on `a`, known to `older`, then Mira moved into Personal while the two were apart. */
async function apart() {
  const net = new Net();
  const a = makePc(net, 'dev_a'), older = makePc(net, 'dev_b');
  const org = withOrg(a.h);
  org.ensureSeed();
  const personal = org.saveSpace({ name: 'Personal', kind: 'private' });
  const mira = org.create({ name: 'Mira', createdBy: HUMAN_ID });
  const off = keepPrivateChats(a.h.services as RuntimeServices); // the older PC has no such follower
  const { id } = a.h.chats.create({ title: 'Diary', agentIds: [mira.id], createdBy: HUMAN_ID });
  link(a, older);
  await settled();
  assert.equal(older.h.chats.get(id)?.title, 'Diary');

  net.up = false;
  org.update(mira.id, { spaceId: personal.id });
  await settled();
  assert.equal(a.h.chats.get(id)?.spaceId, personal.id);

  const renamedThere = async () => {
    older.h.clock.advance(60_000);
    older.h.chats.update(id, { title: 'Diary 2' }, HUMAN_ID);
    assert.equal(older.h.chats.get(id)?.spaceId, undefined);
    net.up = true;
    relink(net);
    await settled();
    assert.equal(a.h.chats.get(id)?.title, 'Diary 2', "the older PC's row came in");
    assert.equal(a.h.chats.get(id)?.spaceId, personal.id, 'and the mark stands');
    assert.equal(older.h.chats.get(id)?.title, 'Diary 2', 'the mark did not outrank the rename');
    off();
  };
  return { a, org, mira, renamedThere };
}

test("a PC on an older release sends the chat's row without the mark: the mark stands", async () => {
  const { renamedThere } = await apart();
  await renamedThere();
});

test('moved out again, a row from a PC that never had the mark does not take it away', async () => {
  const { org, mira, renamedThere } = await apart();
  org.update(mira.id, { spaceId: null as unknown as string });
  await settled();
  await renamedThere();
});

test('a space that turns private marks the chats of its agents', async () => {
  const h = setup();
  const off = keepPrivateChats(h.services);
  await h.move(h.work.id);
  h.org.saveSpace({ id: h.work.id, name: 'Work', kind: 'private' });
  await tick();
  assert.equal(h.spaceOf(h.direct), h.work.id);
  off();
});
