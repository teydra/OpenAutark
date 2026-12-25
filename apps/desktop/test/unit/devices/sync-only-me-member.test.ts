// Owns: when a company's word beats the newer local version on a member's PC, and when that plan stops being the company's.
// Never: a real account, login or company.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { companyCounts, followed, markOrigin, planFrom } from '../../../src/runtime/devices/sync/employee.ts';
import { at, company, ID, rowOf, save, settled } from './only-me-rig.ts';

test('a company withdrawal cannot overrule a newer plan of the member’s own', () => {
  const { host, lena } = company(undefined, 'member');
  const withdrawal = { id: ID, l: 2, at: 10, by: host.id, s: null };
  assert.equal(companyCounts(lena.h.db, withdrawal, { at: 20, gone: false }), false);
});

test('a company plan inherited from another PC: before the first direct update, compare dates but always honour a withdrawal', () => {
  const { host, lena } = company(undefined, 'member');
  const { db } = lena.h;
  // The other PC passed on where this plan came from, but not its history with the company.
  markOrigin(db, { t: 'accounts', id: ID }, host.id, 10);
  const here = { at: 20, gone: false };
  const change = { id: ID, l: 2, at: 21, by: host.id, s: { label: 'Work' } };
  assert.equal(companyCounts(db, change, here), true);
  assert.equal(companyCounts(db, { ...change, at: 20 }, here), false, 'not a later change');
  assert.equal(companyCounts(db, { ...change, at: 19 }, here), false);
  assert.equal(companyCounts(db, change, { ...here, gone: true }), false, 'taken off this PC');
  assert.equal(companyCounts(db, { ...change, at: 19, s: null }, here), true);
});

test('a plan the member removed stays off for an edit, but can come back after the company withdrew and shared it again', () => {
  const { host, lena } = company(undefined, 'member');
  const { db } = lena.h;
  const shared = { id: ID, l: 2, at: 10, by: host.id, s: { label: 'Work' } };
  followed(db, shared, host.id, 10);
  const removedHere = { at: 50, gone: true };
  const change = { ...shared, l: 4, at: 30, s: { label: 'Team' } };
  assert.equal(companyCounts(db, change, removedHere), false);
  const withdrawal = { ...shared, l: 3, at: 20, s: null };
  assert.equal(companyCounts(db, withdrawal, removedHere), true);
  followed(db, withdrawal, host.id, 20);
  assert.equal(companyCounts(db, change, removedHere), true);
});

test('a delayed withdrawal leaves the shared plan and its origin intact; a newer withdrawal clears both', async () => {
  const { net, host, lena } = company(undefined, 'member');
  await settled();
  net.up = false; // deliver the company's lines in our order, with no replies from the other PCs
  save(host, {});
  const { home: _home, ...row } = rowOf(host);
  const shared = { k: 'accounts', id: ID, l: 5, at: host.h.clock.now(), by: host.id, s: row };
  await lena.sync.receive([shared], host.id);
  assert.ok(at(lena));
  assert.equal(planFrom(lena.h.db, ID), host.id);

  // The older version even has a later wall clock.
  const withdrawal = { ...shared, l: 4, at: shared.at + 1, s: null };
  await lena.sync.receive([withdrawal], host.id);
  assert.ok(at(lena), 'the company has since shared it again');
  assert.equal(planFrom(lena.h.db, ID), host.id, 'still a company plan');

  await lena.sync.receive([{ ...withdrawal, l: 6 }], host.id);
  await settled();
  assert.equal(at(lena), undefined);
  assert.equal(planFrom(lena.h.db, ID), undefined);
});
