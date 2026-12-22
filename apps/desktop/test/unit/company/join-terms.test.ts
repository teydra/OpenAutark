// The terms with a joining PC (remote/accept.ts, remote/grant.ts): a person's further PC gets their acceptance with the
// answer that lets it in, before its first run ends, so it does not ask again; a new person's PC gets none.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { TermsRecord } from '../../../src/shared/model/terms.ts';
import { settle, World, type Dev } from './rig.ts';

function book(records: Record<string, TermsRecord> = {}) {
  const taken: Array<[string, TermsRecord]> = [];
  return { taken, terms: { of: (ref: string) => records[ref], take: (ref: string, record: TermsRecord) => { taken.push([ref, record]); } } };
}

async function join(code: (a: Dev) => string, records: Record<string, TermsRecord>, name?: string) {
  const world = new World();
  const a = await world.add('Alpha', 'http://10.0.0.1:47812', { terms: book(records).terms });
  const mine = book();
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false, terms: mine.terms });
  a.company.ids(); // worked out from the first time they are asked for
  await settle();
  await world.ask(b, code(a), name);
  await a.remote.decide(a.remote.state().incoming[0]!.id, true);
  await settle(20);
  assert.equal(b.remote.state().outgoing?.status, 'accepted');
  return mine.taken;
}

test('a further PC of a person who accepted learns it with the answer that lets it in', async () => {
  assert.deepEqual(await join((a) => a.company.ids().myId!, { human: { version: 1, at: 40 } }), [['human', { version: 1, at: 40 }]]);
});

test('a new person\'s PC gets nobody else\'s acceptance, nor one whose person never accepted', async () => {
  assert.deepEqual(await join((a) => a.company.ids().companyId!, { human: { version: 1, at: 40 } }, 'Bea'), []);
  assert.deepEqual(await join((a) => a.company.ids().myId!, {}), []);
});
