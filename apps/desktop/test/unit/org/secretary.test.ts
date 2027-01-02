// The secretary a step apart from the company (O3): the template says `reportsTo: human`; the
// service keeps a hire from it out of every branch (no managerId even when the Manager hires
// it), lets only managers hire it and keeps the template's role, mode and instructions when an
// agent hires it; what an agent of a private space remembers stays in that space unless it
// names another scope – the real knowledge store shows it to her, agents of her space and the
// person, never to the space-less seed Manager or a company agent.
// Owns: these assertions only. Never: real engines, timers or sleeps.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { Org } from '../../../src/runtime/org/service.ts';
import { parseTemplate } from '../../../src/runtime/org/templates.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { clock, memoryDb, recordingBus, RESOURCES } from '../store/helpers.ts';

function setup() {
  const db = memoryDb();
  const org = new Org({ db, bus: recordingBus().bus, clock: clock(), templatesDir: path.join(RESOURCES, 'agents') });
  return { org, db, manager: org.ensureSeed()! };
}

test('hired by the Manager, the secretary has no manager and lives in Private', () => {
  const { org, manager } = setup();
  const secretary = org.create({ template: 'secretary', managerId: manager.id, createdBy: manager.id });
  assert.equal(secretary.managerId, undefined);
  assert.equal(org.spaces().find((space) => space.id === secretary.spaceId)?.kind, 'private');
  assert.equal(org.canManage(manager.id, secretary.id), false);
  assert.equal(org.canManage(HUMAN_ID, secretary.id), true, 'the person manages it');
  assert.ok(org.tree().some((node) => node.agent.id === secretary.id), 'a root of the org tree');
});
