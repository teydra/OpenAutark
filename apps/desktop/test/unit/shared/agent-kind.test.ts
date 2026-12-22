// kindOf (shared/model/agent-kind.ts): the one rule for what kind of agent this is.
// - the template decides: manager and head lead, secretary and ceo-assistant assist, whatever mode the agent works in;
// - without a template the mode says (the seed when its template is missing, agents from before templates);
// - a double is a worker in any mode, yet keeps private notes like an assistant does;
// - an active report makes any other agent a manager, an archived one does not; an assistant stays one with reports;
// - the call sites ask this rule: the Manager of the chat layer, who signs in, the lead of a chat;
// - work that names nobody goes to a double last (3.1.33).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAssistant, isManager, keepsPrivateNotes, kindOf } from '../../../src/shared/model/agent-kind.ts';
import { managerAgent } from '../../../src/shared/text/manager-chat.ts';
import { signInAgent } from '../../../src/runtime/accounts/relogin.ts';
import { responsibleManager } from '../../../src/runtime/tasks/owners.ts';
import { systemLead } from '../../../src/runtime/calls/live/calls-chat.ts';
import { pickLead } from '../../../src/runtime/chat/lead.ts';
import type { Agent } from '../../../src/shared/model/org.ts';

const agent = (id: string, extra: Partial<Agent> = {}): Agent => ({
  id, name: id, role: '', avatar: '', mode: 'general', skills: [], modelPolicy: {}, status: 'idle', createdBy: 'human', createdAt: 1, updatedAt: 1, ...extra,
} as Agent);

test('the template decides, a borrowed mode never does', () => {
  assert.equal(kindOf(agent('a', { template: 'manager' }), []), 'manager');
  assert.equal(kindOf(agent('a', { template: 'head', mode: 'general' }), []), 'manager', 'a head leads from the start, in any mode');
  assert.equal(kindOf(agent('a', { template: 'secretary', mode: 'manager' }), []), 'assistant');
  assert.equal(kindOf(agent('a', { template: 'ceo-assistant' }), []), 'assistant');
  assert.equal(kindOf(agent('a', { template: 'researcher', mode: 'manager' }), []), 'worker', 'a worker in manager mode is no manager');
  assert.equal(kindOf(agent('a', { template: 'researcher', mode: 'secretary' }), []), 'worker', 'nor an assistant in secretary mode');
  assert.equal(kindOf(agent('a', { template: 'manager', mode: 'secretary' }), []), 'manager', 'a manager who borrows a screen mode still leads');
});

test('without a template the mode says', () => {
  assert.equal(kindOf(agent('a', { mode: 'manager' }), []), 'manager');
  assert.equal(kindOf(agent('a', { mode: 'secretary' }), []), 'assistant');
  assert.equal(kindOf(agent('a', { mode: 'research' }), []), 'worker');
});

test('a double answers like its person and is not their assistant; its notes stay private in any mode', () => {
  for (const mode of ['general', 'secretary', 'manager']) {
    const double = agent('d', { template: 'double', mode });
    assert.deepEqual([kindOf(double, []), isAssistant(double), keepsPrivateNotes(double)], ['worker', false, true], mode);
  }
  assert.deepEqual([{ template: 'secretary' }, { mode: 'secretary' }, { template: 'head' }, { template: 'writer', mode: 'secretary' }].map((extra) => keepsPrivateNotes(agent('a', extra))),
    [true, true, false, false]);
});

test('an active report makes a manager; an archived one, a missing one and an assistant\'s do not change a kind they should not', () => {
  const boss = agent('boss', { template: 'researcher' });
  const report = agent('r', { managerId: 'boss' });
  assert.equal(kindOf(boss, [boss, report]), 'manager');
  assert.equal(kindOf(boss, [boss, { ...report, archivedAt: 5 }]), 'worker', 'an archived report leads nobody');
  assert.equal(kindOf(boss, [boss]), 'worker');
  const secretary = agent('s', { template: 'secretary' });
  assert.equal(kindOf(secretary, [secretary, agent('r2', { managerId: 's' })]), 'assistant', 'an assistant with reports stays an assistant');
  assert.deepEqual([isManager(boss, [boss, report]), isAssistant(secretary), isAssistant(boss)], [true, true, false]);
});

test('3.1.33: work that names nobody goes to a double only when there is no other agent, although a helper makes it a manager', () => {
  const double = agent('d', { template: 'double', createdAt: 1 });
  const helper = agent('h', { managerId: 'd', createdAt: 2 });
  const writer = agent('w', { template: 'writer', createdAt: 3 });
  const org = (list: Agent[]) => ({ list: () => list, get: (id: string) => list.find((item) => item.id === id), managers: () => list.filter((item) => isManager(item, list)) }) as never;
  assert.equal(isManager(double, [double, helper]), true);
  assert.equal(managerAgent([double, helper, writer]), undefined, 'the Manager is never a double');
  assert.equal(responsibleManager(org([double, helper, writer]))?.id, 'w');
  assert.equal(responsibleManager(org([double]))?.id, 'd', 'the last one takes it');
  const spaced = { ...double, spaceId: 'spc_a' };
  assert.equal(responsibleManager(org([spaced, helper, writer]), 'spc_a')?.id, 'w', 'nor in its own space');
  assert.equal(systemLead({ org: org([double, helper, writer]) }), 'w', 'a call to the whole company');
});

test('every call site asks the same rule', () => {
  const chief = agent('chief', { template: 'manager', createdAt: 1 });
  const head = agent('head', { template: 'head', createdAt: 2 });
  const lead = agent('lead', { template: 'researcher', mode: 'manager', createdAt: 3 }); // borrowed mode: not a manager
  const sub = agent('sub', { template: 'writer', managerId: 'lead', createdAt: 4 }); // but it has a report: a manager
  const all = [lead, sub, head, chief];
  assert.equal(managerAgent(all)?.id, 'chief', 'the Manager: the manager template first');
  assert.equal(managerAgent([lead, head])?.id, 'head', 'else any manager');
  assert.equal(managerAgent([agent('w', { template: 'writer', mode: 'manager' })]), undefined, 'a mode alone is no manager');
  const org = { list: () => all, get: (id: string) => all.find((item) => item.id === id), managers: () => [] } as never;
  assert.equal(signInAgent({ org })?.id, 'lead', 'who signs in: the first manager with no manager of its own (a borrowed mode does not count, a report does)');
  assert.equal(signInAgent({ org: { list: () => [sub, head, chief] } as never })?.id, 'head', 'without its manager, sub is a worker again');
  assert.equal(pickLead({ agentIds: ['sub', 'head'], createdBy: 'human', org }), 'head', 'the lead of a chat: a manager among the members');
});
