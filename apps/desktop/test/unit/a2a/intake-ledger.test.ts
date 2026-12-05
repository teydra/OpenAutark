// A2A Felix #427 (05.12.2026): the holders a request's synced ledger names stay classified on every PC, without a silent
// loss. bdc732d9 kept the last 200 (slice(-200)), so a PC that joined later – no kv of its own for the ones that fell out –
// freed the oldest holders. Here a request's row gets 250 holders through the real write boundary (a sync row from another
// PC), and a fresh receiver linked afterwards (its own store, no `held:` kv) gets the row by the real sync: every holder,
// the very first included, is fenced there – also with its kv markers removed, from the row alone.
// Uses only APIs bdc732d9 already had (sync rig, Org, ensureIntake, isIntakeAgent), so the file run there shows it red.
// Owns: these assertions only. Never: a real engine, model or sync channel. All ids are invented.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import * as intake from '../../../src/runtime/a2a/intake.ts';
import { Org } from '../../../src/runtime/org/service.ts';
import { HUMAN_ID, SYSTEM_ID } from '../../../src/shared/ids.ts';
import { link, makePc, Net, settle } from '../devices/sync-net.ts';

const RESOURCES = path.resolve(import.meta.dirname, '../../../resources');
const HOLDERS = Array.from({ length: 250 }, (_, i) => `ag_holder${String(i).padStart(3, '0')}`);
type Pc = ReturnType<typeof makePc>;
const withOrg = (pc: Pc) => { (pc.h.services as { org: unknown }).org = new Org({ db: pc.h.db, bus: pc.h.bus, clock: pc.h.clock, templatesDir: path.join(RESOURCES, 'agents') }); return pc; };
const holdersOf = (pc: Pc, id: string): string[] => JSON.parse(pc.h.db.get<{ ledger: string }>('SELECT ledger FROM tasks WHERE id = ?', [id])?.ledger ?? '{}').a2aHolders ?? [];

test('#427: 250 holders of a request stay on the row, and a fresh receiver without local markers fences every one of them – the oldest too', async () => {
  const net = new Net();
  const a = withOrg(makePc(net, 'dev_a'));
  const b = withOrg(makePc(net, 'dev_b'));
  link(a, b);
  const sa = a.h.services as RuntimeServices;
  intake.ensureIntake(sa);
  await settle();
  const seed = (a.h.tasks as unknown as { create: (input: never) => { id: string } }).create({ title: 'A2A request from KeyQ: Öffnungszeiten', createdBy: SYSTEM_ID, origin: { source: 'a2a:key_q', label: 'A2A agent KeyQ' }, assigneeKind: 'human' } as never);
  await settle();
  const row = { ...a.h.db.get<Record<string, unknown>>('SELECT * FROM tasks WHERE id = ?', [seed.id])! };
  // Another PC's row names 250 past holders (each owned it there at some time) – the real write boundary takes it in.
  const got = await a.sync.receive({ units: [{ k: 'tasks', id: seed.id, v: b.numbers.next(), at: a.h.clock.now() + 60_000, s: { ...row, ledger: JSON.stringify({ a2aHolders: HOLDERS }), updated_at: a.h.clock.now() + 60_000 } }] }, 'dev_b');
  assert.equal(got.failed, undefined, JSON.stringify(got.failed));
  assert.equal(holdersOf(a, seed.id).length, HOLDERS.length, 'the row keeps all 250 holders on the PC that took it in');
  assert.equal(holdersOf(a, seed.id)[0], HOLDERS[0], 'the oldest is not dropped');

  // A fresh receiver joins later: its own store, no kv marker of any holder.
  const c = withOrg(makePc(net, 'dev_c'));
  const sc = c.h.services as RuntimeServices;
  assert.equal(c.h.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM kv WHERE ns = 'a2a' AND key LIKE 'held:%'`)?.n, 0, 'no local markers before the sync');
  assert.equal(intake.isIntakeAgent(sc, HOLDERS[0]), false, 'control: before the row arrives, nothing fences the oldest holder there');
  link(a, c);
  await settle();
  assert.ok(c.h.db.get('SELECT 1 FROM tasks WHERE id = ?', [seed.id]), 'the request reached the fresh receiver');
  assert.equal(holdersOf(c, seed.id).length, HOLDERS.length, 'with all 250 holders');
  c.h.db.run(`DELETE FROM kv WHERE ns = 'a2a' AND key LIKE 'held:%'`); // the classification must hang on the synced row alone
  for (const id of [HOLDERS[0], HOLDERS[49], HOLDERS[50], HOLDERS[249]]) assert.equal(intake.isIntakeAgent(sc, id), true, `${id} is fenced on the fresh receiver`);
  assert.equal(HOLDERS.filter((id) => !intake.isIntakeAgent(sc, id)).length, 0, 'every one of the 250 is fenced there');
  assert.equal(intake.isIntakeAgent(sc, 'ag_never_held'), false, 'control: an agent no row names is not fenced');
  assert.equal(intake.isIntakeAgent(sc, HUMAN_ID), false);
});
