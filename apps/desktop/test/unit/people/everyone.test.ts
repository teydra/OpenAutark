// Chats with everyone in them (runtime/chat/everyone.ts, 2.1.157) on the real people module: who joins the company later is a
// member too, quietly; who left or was taken out stays out until they are in the company anew; switching it on takes in who is
// there; an older app's mark (defaultRoom) means the same; no agent comes in by itself, nobody who is only invited, and a
// member's PC adds nobody to the company's meetings.
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMPANY_ROOM_ID, createCompanyRoom } from '../../../src/runtime/chat/company-room.ts';
import { keepEveryoneIn } from '../../../src/runtime/chat/everyone.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { peopleRig } from './rig.ts';

function setup(t: { after: (fn: () => void) => void }) {
  const r = peopleRig();
  t.after(() => r.cleanup());
  const start = () => t.after(keepEveryoneIn(r.services));
  const inside = (id: string): string[] => r.chats.members(id).filter((member) => member.leftAt === undefined).map((member) => member.memberId).sort();
  return { ...r, start, inside };
}

test('people who join later are in it too, quietly; an ordinary meeting stays as it is', async (t) => {
  const r = setup(t);
  const anna = (await r.join('Anna Berg')).person.id;
  createCompanyRoom(r);
  const own = r.chats.create({ title: 'Weekly', agentIds: ['ag_research'], createdBy: 'human', settings: { room: true } }).id;
  r.start();
  assert.deepEqual(r.inside(COMPANY_ROOM_ID), ['human', anna].sort(), 'who is here already');
  const ben = (await r.join('Ben Kurz')).person.id;
  assert.deepEqual(r.inside(COMPANY_ROOM_ID), ['human', anna, ben].sort());
  assert.deepEqual(r.inside(own), ['ag_research', 'human']);
  assert.deepEqual(r.chats.messages(COMPANY_ROOM_ID), [], 'no line about it, so nothing rings or counts as unread');
});

test('who was taken out stays out, and so does who left the company – until they are in it anew', async (t) => {
  const r = setup(t);
  createCompanyRoom(r);
  r.start();
  const [anna, ben] = [(await r.join('Anna Berg')).person.id, (await r.join('Ben Kurz')).person.id];
  r.chats.setMembers(COMPANY_ROOM_ID, { remove: [anna] }, anna);
  r.clock.advance(1000);
  r.service.revoke(ben);
  r.service.save({ id: anna, title: 'Design' });
  await r.join('Cleo Frei');
  assert.equal(r.inside(COMPANY_ROOM_ID).includes(anna), false, 'she left it herself');
  assert.equal(r.inside(COMPANY_ROOM_ID).includes(ben), false, 'his access ended');
  r.clock.advance(1000);
  r.db.run("UPDATE people SET status = 'active' WHERE id = ?", [ben]);
  r.service.save({ id: ben, title: 'Back again' });
  assert.equal(r.inside(COMPANY_ROOM_ID).includes(ben), true, 'back in the company, back in its meeting');
  assert.equal(r.inside(COMPANY_ROOM_ID).includes(anna), false);
});

test('any meeting can have it: switched on, everyone comes in; switched off, they stay and later ones do not come', async (t) => {
  const r = setup(t);
  r.start();
  const anna = (await r.join('Anna Berg')).person.id;
  const { id } = await r.owner.call<{ id: string }>('chats.create', { title: 'Friday', agentIds: ['ag_research'], room: true });
  assert.equal(r.inside(id).includes(anna), false);
  await r.owner.call('chats.update', { id, settings: { everyone: true } });
  assert.deepEqual(r.inside(id), ['ag_research', 'human', anna].sort(), 'people only, no further agent');
  await assert.rejects(r.owner.call('chats.update', { id, settings: { everyone: 'yes' } }));
  await r.owner.call('chats.update', { id, settings: { everyone: false } });
  const ben = (await r.join('Ben Kurz')).person.id;
  assert.equal(r.inside(id).includes(anna), true);
  assert.equal(r.inside(id).includes(ben), false);
});

test('the company room of an app up to 0.3.76-beta.2 is such a meeting; on a member\'s PC nobody is added to it, only to their own meetings', async (t) => {
  const r = setup(t);
  const anna = (await r.join('Anna Berg')).person.id;
  createCompanyRoom(r);
  r.db.run('UPDATE conversations SET settings = ? WHERE id = ?', [JSON.stringify({ room: true, defaultRoom: true }), COMPANY_ROOM_ID]);
  assert.deepEqual(r.chats.get(COMPANY_ROOM_ID)!.settings, { room: true, everyone: true });
  r.db.run(`INSERT INTO devices (id, name, kind, role, fingerprint, public_key, status, self, allow) VALUES ('dev_boss', 'Boss', 'pc', 'home', 'fp_boss', 'key_boss', 'online', 0, '{"joinedAs":"employee"}')`);
  new KvRepo(r.db).set('sync.origin', `conversations/${COMPANY_ROOM_ID}`, 'dev_boss', 0); // it came from there
  const own = r.chats.create({ title: 'My own', agentIds: [], createdBy: 'human', settings: { room: true, everyone: true } }).id;
  r.start();
  assert.deepEqual(r.inside(COMPANY_ROOM_ID), ['human'], 'the company\'s PCs decide who is in');
  assert.deepEqual(r.inside(own), ['human', anna].sort(), 'the person\'s own company goes on beside it');
  r.db.run("DELETE FROM devices WHERE id = 'dev_boss'");
  r.start();
  assert.deepEqual(r.inside(COMPANY_ROOM_ID), ['human', anna].sort());
});

test('who is only invited is not in it yet; once they join they are', async (t) => {
  const r = setup(t);
  createCompanyRoom(r);
  r.start();
  const person = await r.owner.call<{ id: string; status: string }>('people.save', { name: 'Dora Lenz' });
  assert.equal(person.status, 'invited');
  assert.deepEqual(r.inside(COMPANY_ROOM_ID), ['human']);
  await r.device(person.id, 'Dora Lenz');
  assert.deepEqual(r.inside(COMPANY_ROOM_ID), ['human', person.id].sort());
});
