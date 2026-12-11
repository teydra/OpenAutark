// 3.4.24 fix (10.12.2026: eight agents lost their portraits, five their voices): a PC that hands agents over or takes them back rewrites
// whole agent rows from its own copy and stamps them new – a copy that had not yet received a portrait wiped it on every other PC.
// The face (avatar, voice, look) has its own time, agents.faces_at; the sync keeps the newer face of two rows.
// Owns: these assertions (Org.update's faces_at, the agents table's write in devices/sync/tables.ts, the migration's backfill). Never: a real link.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { harness } from '../chat/harness.ts';
import { Org } from '../../../src/runtime/org/service.ts';
import { TABLE } from '../../../src/runtime/devices/sync/tables.ts';
import { sql as facesAt } from '../../../src/runtime/db/migrations/138-agent-faces-at.ts';
import { RESOURCES } from '../store/helpers.ts';

const PORTRAIT = 'c'.repeat(64);

function rig() {
  const h = harness();
  const org: Org = new Org({ db: h.db, bus: h.bus, clock: h.clock, templatesDir: path.join(RESOURCES, 'agents') });
  (h.services as unknown as { org: Org }).org = org;
  const manager = org.ensureSeed()!;
  const dev = org.create({ name: 'Dev', role: 'Developer', managerId: manager.id, createdBy: manager.id });
  const row = (id: string) => h.db.get<Record<string, unknown>>('SELECT * FROM agents WHERE id = ?', [id])!;
  /** What the sync writes when a row arrives. */
  const arrive = (incoming: Record<string, unknown>) => TABLE.get('agents')!.write!(incoming, { s: h.services, first: false }, true);
  return { h, org, dev, row, arrive };
}

test('setting or clearing the face stamps faces_at; any other edit leaves it', () => {
  const { h, org, dev, row } = rig();
  assert.equal(row(dev.id).faces_at, null, 'a new agent has no face time');
  h.clock.advance(1000);
  org.update(dev.id, { role: 'Writer' });
  assert.equal(row(dev.id).faces_at, null, 'a role change is no face change');
  h.clock.advance(1000);
  org.update(dev.id, { avatar: { kind: 'image', value: PORTRAIT }, voice: { name: 'marin' }, look: 'Tall, grey crew cut.' });
  const stamped = Number(row(dev.id).faces_at);
  assert.equal(stamped, h.clock.now());
  h.clock.advance(1000);
  org.update(dev.id, { name: 'Dev Two' });
  assert.equal(Number(row(dev.id).faces_at), stamped, 'a rename keeps it');
  assert.equal(org.get(dev.id)!.facesAt, stamped, 'the agent shows it');
  h.clock.advance(1000);
  org.update(dev.id, { avatar: { kind: 'initials', value: 'D' } });
  assert.equal(Number(row(dev.id).faces_at), h.clock.now(), 'clearing it on purpose is a face change too');
});

test('a newer row from another PC that lost the face (its copy was behind) keeps the face here and goes back', () => {
  const { h, org, dev, row, arrive } = rig();
  h.clock.advance(1000);
  org.update(dev.id, { avatar: { kind: 'image', value: PORTRAIT }, voice: { name: 'marin' }, look: 'Tall, grey crew cut.' });
  const mine = row(dev.id);
  // the other PC's hand-over wrote its older copy as the newest row: no face, an older face time
  const stale = { ...mine, avatar: JSON.stringify({ kind: 'initials', value: 'D', color: 2 }), voice: null, look: null, faces_at: 1, updated_at: h.clock.now() + 60_000, role: 'Lead' };
  assert.equal(arrive(stale), 'kept', 'what stayed here goes back, so the other PC gets the face too');
  const after = row(dev.id);
  assert.equal(after.avatar, mine.avatar);
  assert.equal(after.voice, mine.voice);
  assert.equal(after.look, mine.look);
  assert.equal(after.faces_at, mine.faces_at);
  assert.equal(after.role, 'Lead', 'the rest of the row is the incoming one');
  assert.equal(org.get(dev.id)!.avatar.kind, 'image');
});

test('a face change made on purpose elsewhere, later than here, wins – also a cleared one', () => {
  const { h, org, dev, row, arrive } = rig();
  h.clock.advance(1000);
  org.update(dev.id, { avatar: { kind: 'image', value: PORTRAIT }, voice: { name: 'marin' } });
  const later = h.clock.now() + 5000;
  assert.equal(arrive({ ...row(dev.id), avatar: JSON.stringify({ kind: 'emoji', value: '🦊' }), voice: null, faces_at: later, updated_at: later }), undefined);
  assert.equal(org.get(dev.id)!.avatar.kind, 'emoji');
  assert.equal(org.get(dev.id)!.voice, undefined);
  assert.equal(org.get(dev.id)!.facesAt, later);
});

test('a row from a release without faces_at wins whole, as before; a first row for an unknown agent is written as it is', () => {
  const { h, org, dev, row, arrive } = rig();
  h.clock.advance(1000);
  org.update(dev.id, { avatar: { kind: 'image', value: PORTRAIT } });
  const { faces_at: _gone, ...old } = row(dev.id);
  arrive({ ...old, avatar: JSON.stringify({ kind: 'initials', value: 'D' }), updated_at: h.clock.now() + 1 });
  assert.equal(org.get(dev.id)!.avatar.kind, 'initials');
  const fresh = { ...row(dev.id), id: 'new.agent', name: 'Newcomer', faces_at: 7 };
  assert.equal(arrive(fresh), undefined);
  assert.equal(Number(row('new.agent').faces_at), 7);
});

test('the migration gives an agent that has a face its row time and leaves a bare one without', () => {
  const { h, org, dev, row } = rig();
  org.update(dev.id, { avatar: { kind: 'image', value: PORTRAIT } });
  h.db.run('UPDATE agents SET faces_at = NULL');
  h.db.run("UPDATE agents SET look = NULL WHERE id <> ?", [dev.id]);
  for (const statement of facesAt.split(';').map((part) => part.trim()).filter((part) => part && !part.startsWith('ALTER'))) h.db.run(statement);
  assert.equal(Number(row(dev.id).faces_at), Number(row(dev.id).updated_at));
  const bare = h.db.all<{ faces_at: number | null }>("SELECT faces_at FROM agents WHERE id <> ?", [dev.id]);
  assert.ok(bare.length > 0 && bare.every((agent) => agent.faces_at === null));
});
