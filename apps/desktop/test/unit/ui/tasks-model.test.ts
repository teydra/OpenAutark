// Who owns a task (src/ui/tasks/work-model.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ownerOf } from '../../../src/ui/tasks/work-model.ts';

test('a task owner: an agent, or the team while it has none', () => {
  assert.deepEqual(ownerOf({ assigneeKind: 'agent', assigneeId: 'ag_x' }), { kind: 'agent', id: 'ag_x' });
  assert.deepEqual(ownerOf({ assigneeKind: 'agent' }), { kind: 'team' });
});
