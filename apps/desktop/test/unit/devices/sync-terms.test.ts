// Who accepted the terms between PCs (sync/kinds/terms.ts): an acceptance reaches the person's own PCs and the CEOs', and
// no other member's; the newer terms and of the same ones the first acceptance win, whichever arrives last; a PC whose
// position an older app saved gets the acceptances that app left out.
// Owns: these assertions only.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PersonTerms } from '../../../src/runtime/people/terms.ts';
import { storedTerms, storeTerms, TERMS_FILE } from '../../../src/runtime/root/terms.ts';
import { POSITION_NS } from '../../../src/runtime/devices/sync/position.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { link, makePc, Net, relink, settle, type Pc } from './sync-net.ts';

const LENA = 'per_lena000001';
const NICO = 'per_nico000001';
const tmp = mkdtempSync(path.join(os.tmpdir(), 'autark-terms-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

/** A PC with a folder of its own, where its person's acceptance lies. */
const pcOf = (net: Net, id: string) => makePc(net, id, { dataDir: mkdtempSync(path.join(tmp, `${id}-`)) });
const terms = (pc: Pc) => new PersonTerms(pc.h.services);

test('an acceptance reaches the person\'s own PCs and the CEOs\', never another member\'s', async () => {
  const net = new Net();
  const [desk, laptop, lena, nico] = ['desk', 'laptop', 'lena', 'nico'].map((id) => pcOf(net, id)) as [Pc, Pc, Pc, Pc];
  link(desk, laptop);
  link(desk, lena, LENA);
  link(desk, nico, NICO);
  await settle();
  terms(lena).take(LENA, { version: 1, at: 50 });
  terms(desk).take('human', { version: 1, at: 40 });
  await settle();
  assert.deepEqual(terms(desk).of(LENA), { version: 1, at: 50 });
  assert.deepEqual(terms(laptop).of(LENA), { version: 1, at: 50 }, 'the CEO\'s other PC, which Lena\'s phone may be linked to');
  assert.deepEqual(storedTerms(laptop.h.services.host.app), { version: 1, at: 40 }, 'the CEO is not asked on their laptop: its file holds the answer for all its companies');
  assert.equal(terms(desk).of(NICO), undefined, 'another person has not accepted by that');
  assert.equal(terms(nico).of(NICO), undefined);
  assert.equal(terms(nico).of(LENA), undefined, 'nothing about a colleague on a member\'s PC');
  assert.equal(terms(nico).of('human'), undefined);
});

test('accepted on the phone at a CEO\'s PC: the person\'s own PC is not asked', async () => {
  const net = new Net();
  const [desk, lena] = ['desk', 'lena'].map((id) => pcOf(net, id)) as [Pc, Pc];
  link(desk, lena, LENA);
  await settle();
  terms(desk).take(LENA, { version: 1, at: 70 }); // the desk answered her phone
  await settle();
  assert.deepEqual(storedTerms(lena.h.services.host.app), { version: 1, at: 70 });
});

test('newer terms win, and of the same terms the first acceptance, whichever arrives last', async () => {
  const net = new Net();
  const [desk, laptop] = ['desk', 'laptop'].map((id) => pcOf(net, id)) as [Pc, Pc];
  storeTerms(desk.h.services.host.app, { version: 2, at: 10 }); // both accepted before they knew each other
  storeTerms(laptop.h.services.host.app, { version: 1, at: 99 });
  link(desk, laptop);
  await settle();
  for (const pc of [desk, laptop]) assert.deepEqual(terms(pc).of('human'), { version: 2, at: 10 }, pc.id);

  net.up = false;
  terms(desk).take(LENA, { version: 1, at: 20 });
  terms(laptop).take(LENA, { version: 1, at: 30 });
  net.up = true;
  relink(net);
  await settle();
  for (const pc of [desk, laptop]) assert.deepEqual(terms(pc).of(LENA), { version: 1, at: 20 }, pc.id);
  const calls = net.calls.length;
  relink(net);
  await settle();
  assert.equal(net.calls.slice(calls).filter((call) => call.method === 'rows').length, 0, 'at rest: nothing goes back and forth');
});

test('after the update a PC asks once for what its older app left out', async () => {
  const net = new Net();
  const [desk, laptop] = ['desk', 'laptop'].map((id) => pcOf(net, id)) as [Pc, Pc];
  terms(desk).take('human', { version: 1, at: 40 });
  link(desk, laptop);
  await settle();
  // As an app from before the kind left it: the line that arrived was dropped, the position went past it, no mark.
  rmSync(path.join(laptop.h.services.host.app.dataDir, TERMS_FILE));
  laptop.h.db.run("DELETE FROM feed WHERE kind = 'terms'");
  const kv = new KvRepo(laptop.h.db);
  const { terms: _asked, ...older } = kv.get<Record<string, unknown>>(POSITION_NS, 'desk')!;
  kv.set(POSITION_NS, 'desk', older, 1);
  laptop.restart();
  assert.equal(terms(laptop).of('human'), undefined);
  relink(net);
  await settle();
  assert.deepEqual(terms(laptop).of('human'), { version: 1, at: 40 });
});
