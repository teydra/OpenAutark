// 3.4.24 fix (10.12.2026: agents lost portraits, voices, names and settings): a PC that hands agents over or takes them back wrote its own
// copy of the whole agent row (a lease-only patch: deviceId / homes) and stamped it new, so a copy that was behind won every column.
// Now Org.edit keeps updated_at on a lease-only patch (and makes it monotonic), and the sync keeps the newer profile of two rows:
// only device_id and homes come from the incoming one (devices/sync/tables.ts).
// Owns: these assertions (Org.update's updated_at, the agents table's write). Never: a real link.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { harness } from '../chat/harness.ts';
import { Org } from '../../../src/runtime/org/service.ts';
import { TABLE } from '../../../src/runtime/devices/sync/tables.ts';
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
  return { h, org, dev, manager, row, arrive };
}

test('a lease-only patch (takeover, quit, move) keeps updated_at; every profile edit moves it', () => {
  const { h, org, dev, row } = rig();
  h.clock.advance(1000);
  org.update(dev.id, { role: 'Writer' });
  const profile = Number(row(dev.id).updated_at);
  assert.equal(profile, h.clock.now());
  h.clock.advance(5000);
  org.update(dev.id, { deviceId: undefined, homes: [] }, { by: 'system', reason: 'takeover' });
  org.update(dev.id, { homes: [] }, { by: 'system', reason: 'move' });
  assert.equal(Number(row(dev.id).updated_at), profile, 'a lease write is no profile change');
  h.clock.advance(1000);
  org.update(dev.id, { name: 'Dev Two' });
  assert.equal(Number(row(dev.id).updated_at), h.clock.now());
});

test('updated_at is monotonic per row: a PC whose clock runs behind never stamps an older time', () => {
  const { h, org, dev, row } = rig();
  h.clock.advance(1000);
  org.update(dev.id, { role: 'Writer' });
  const first = Number(row(dev.id).updated_at);
  // the clock goes back (skew: an edit made while this PC's clock is five minutes behind another's)
  h.clock.advance(-300_000);
  org.update(dev.id, { role: 'Editor' });
  assert.equal(Number(row(dev.id).updated_at), first + 1, 'one more than the last, not the slow clock');
  org.update(dev.id, { role: 'Lead' });
  assert.equal(Number(row(dev.id).updated_at), first + 2);
});

test('a stale row from a takeover or quit (older updated_at) keeps name, model, avatar and voice here, moves device_id and homes, and goes back', () => {
  const { h, org, dev, row, arrive } = rig();
  h.clock.advance(1000);
  const stale = { ...row(dev.id) }; // what the other PC had before the edits below
  h.clock.advance(1000);
  org.update(dev.id, {
    name: 'Dev Two', avatar: { kind: 'image', value: PORTRAIT }, voice: { name: 'marin' }, look: 'Tall, grey crew cut.',
    modelPolicy: { mode: 'fixed', model: 'claude-opus' } as never,
  });
  const mine = row(dev.id);
  const incoming = { ...stale, device_id: 'pc-b', homes: JSON.stringify(['pc-b']), status: 'idle' }; // takeover on PC B: only the lease is new
  assert.ok(Number(stale.updated_at) < Number(mine.updated_at));
  assert.equal(arrive(incoming), 'kept', 'what stayed here goes back to the other PC');
  const after = row(dev.id);
  for (const column of ['name', 'avatar', 'voice', 'look', 'model_policy', 'updated_at']) assert.equal(after[column], mine[column], column);
  assert.equal(after.device_id, 'pc-b');
  assert.equal(after.homes, JSON.stringify(['pc-b']));
});

test('a stale takeover row does not bring an archived agent back, and keeps the person\'s pause', () => {
  const { h, org, dev, row, arrive } = rig();
  h.clock.advance(1000);
  const stale = { ...row(dev.id) };
  h.clock.advance(1000);
  org.archive(dev.id);
  const archived = row(dev.id);
  assert.ok(archived.archived_at !== null);
  arrive({ ...stale, device_id: 'pc-b' });
  assert.equal(row(dev.id).archived_at, archived.archived_at);
});

test('a profile change made elsewhere later than here wins whole, as any newer row does', () => {
  const { h, org, dev, row, arrive } = rig();
  h.clock.advance(1000);
  org.update(dev.id, { avatar: { kind: 'image', value: PORTRAIT }, voice: { name: 'marin' } });
  const later = h.clock.now() + 5000;
  assert.equal(arrive({ ...row(dev.id), avatar: JSON.stringify({ kind: 'emoji', value: '🦊' }), voice: null, updated_at: later }), undefined);
  assert.equal(org.get(dev.id)!.avatar.kind, 'emoji');
  assert.equal(org.get(dev.id)!.voice, undefined);
  assert.equal(org.get(dev.id)!.updatedAt, later);
});

test('a row that differs only by time, or a first row for an unknown agent, writes plainly and sends nothing back', () => {
  const { h, org, dev, row, arrive } = rig();
  h.clock.advance(1000);
  org.update(dev.id, { avatar: { kind: 'image', value: PORTRAIT } });
  const mine = row(dev.id);
  assert.equal(arrive({ ...mine, updated_at: Number(mine.updated_at) - 10 }), undefined, 'same profile, older time: nothing to send back');
  const fresh = { ...row(dev.id), id: 'new.agent', name: 'Newcomer' };
  assert.equal(arrive(fresh), undefined);
  assert.equal(row('new.agent').name, 'Newcomer');
});
