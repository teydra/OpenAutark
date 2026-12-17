// tools/builtin/chat-joins.ts namedOne (R85 C, D): who a member name stands for.
// C: an agent whose full name looks like an id (qa_lena) is that agent, not Lena after the prefix; ag_lena still falls back to Lena.
// D: two spellings of the owner (profile name "Ceo" and the alias "CEO") are one person; two different people stay refused.
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { namedOne } from '../../../src/runtime/tools/builtin/chat-joins.ts';

function lookup(raw: string, profile = 'Alex', extra: Array<{ id: string; name: string }> = []) {
  const team = [{ id: 'p1', name: 'qa_lena' }, { id: 'p2', name: 'Lena' }, ...extra];
  const ctx = {
    services: {
      org: { list: () => team, get: (id: string) => team.find((a) => a.id === id) },
      db: { all: () => [] },
      settings: { get: () => ({ profile: { name: profile } }) },
    },
  } as unknown as ToolContext;
  return namedOne(ctx, raw);
}

test('C: an exact full agent name wins over stripping an id-like prefix', () => {
  assert.equal(lookup('qa_lena'), 'p1');
  assert.equal(lookup('ag_lena'), 'p2', 'the guessed id still finds Lena by the name after its prefix');
});

test('D: two aliases of the owner are one person; two different people are still refused', () => {
  assert.equal(lookup('CEO', 'Ceo'), 'human');
  const two = lookup('CEO', 'Alex', [{ id: 'p3', name: 'CEO' }]);
  assert.equal(typeof two, 'object');
  assert.match((two as { refused: string }).refused, /fits .*: name one by id/);
});
