// 5.1.25: two CEOs and a member with their own PCs. Sign-in, removal and the sign-out to-do.
// Owns: these assertions. Never: real accounts, sign-ins, devices or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { CEO_SCOPES } from '../../../src/shared/model/people.ts';
import { Relogin } from '../../../src/runtime/accounts/relogin.ts';
import { anothersPlan } from '../../../src/runtime/accounts/switches.ts';
import type { Numbers, UserEntry } from '../../../src/runtime/numbers/types.ts';
import { PeopleRepo } from '../../../src/runtime/people/repo.ts';
import { harness as work } from '../chat/harness.ts';
import { ACCOUNTS, harness, row } from './harness.ts';

const LENA = 'per_lena000001';
const MEMBER = 'per_anna000001';

function pc(user: number): Numbers {
  const users: UserEntry[] = ['human', LENA, MEMBER].map((ref, i) => ({
    n: i + 1, kind: 'human', ref, name: ref, role: i === 2 ? 'member' : 'ceo', status: 'active',
  }));
  return {
    self: () => ({ user, device: user }),
    users: () => users,
    user: (n: number) => users.find((item) => item.n === n),
    userOf: (ref: string) => users.find((item) => item.ref === ref),
    devices: () => users.map(({ n }) => ({ kind: 'pc', n, user: n })),
  } as unknown as Numbers;
}

test('removal: two CEOs remain, but the former CEO who shared the plan is now a member with a PC', () => {
  assert.equal(anothersPlan({ onlyFor: { was: MEMBER, at: 5 } }, pc(1)), false);
  assert.equal(anothersPlan({ onlyFor: { was: LENA, at: 5 } }, pc(1)), true);
});

test('removal: on a member’s PC the rule reserving removal to another CEO does not apply', () => {
  assert.equal(anothersPlan({ onlyFor: { was: LENA, at: 5 } }, pc(3)), false);
});

test('adding a plan leaves the other CEO’s unfinished entry alone and retries my own', async (t) => {
  const h = harness({ numbers: pc(1) });
  t.after(() => h.service.dispose());
  const pending = row('acc_pending', {
    provider: 'codex', auth: 'cli', state: 'needs_login', home: path.join(ACCOUNTS, 'codex', 'acc_pending'),
    thisPcOnly: true, onlyFor: { was: LENA, at: 5 },
  });
  h.repo.save(pending);
  const added = await h.service.add({ provider: 'codex', label: 'Mine' });
  assert.notEqual(added.id, pending.id);
  assert.notEqual(added.home, pending.home);
  assert.equal(added.onlyFor?.ref, 'human');
  assert.equal(h.signIns[0].options.env?.CODEX_HOME, added.home);
  assert.equal(h.repo.get(pending.id)?.label, pending.label);
  assert.equal((await h.service.add({ provider: 'codex' })).id, added.id);
  assert.equal(h.signIns.length, 1);
});

test('the second CEO’s private plan signs out: the to-do goes to her and names only its provider', (t) => {
  const h = work();
  t.after(() => h.db.close());
  new PeopleRepo(h.db).save({
    id: LENA, name: 'Lena', title: 'CEO', avatar: { kind: 'initials', value: 'L' }, owner: false,
    role: 'ceo', scopes: CEO_SCOPES, status: 'active', createdAt: 1, updatedAt: 1, joinedAt: 1,
  });
  const plan = row('acc_private', {
    provider: 'codex', auth: 'cli', state: 'needs_login', label: 'Orchard', email: 'lena@example.com',
    thisPcOnly: true, onlyFor: { ref: LENA, at: 5 },
  });
  Object.assign(h.services, { numbers: pc(2), accounts: { list: () => [plan], get: (id: string) => id === plan.id ? plan : undefined } });
  const relogin = new Relogin({ services: () => h.services });
  relogin.signedOut(plan);
  const todo = relogin.openWork(plan.id);
  assert.ok(todo);
  assert.equal(todo.assigneeKind, 'human');
  assert.equal(todo.assigneeId, LENA);
  assert.equal(todo.title, 'Sign in to Codex again');
  assert.match(todo.notes, /Codex/);
  assert.doesNotMatch(todo.notes, /Orchard|lena@example\.com/);
});
