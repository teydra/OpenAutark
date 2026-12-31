// "## In people's task lists now" (context/people-lists.ts, 22.12.2026, 2.1.103): an agent reads what each person has under
// Tasks at this moment – their to-dos and the work that waits for their answer –, never its own work or an agent's part.
// Owns: these assertions only. The rule itself: tasks-page/person-lists.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { peopleListsSection } from '../../../src/runtime/context/people-lists.ts';
import { agent, harness } from '../chat/harness.ts';
import { peopleRig } from '../people/rig.ts';

const HOUR = 3_600_000;
const HEAD = '## In people\'s task lists now';

function setup() {
  const h = harness(); // clock: Sat 17 Oct 2026 09:00 UTC
  h.org.add(agent('ag_ida', 'Ida'));
  h.org.add(agent('ag_felix', 'Felix'));
  return { ...h, s: h.services as RuntimeServices };
}

test('each to-do of the person with who it comes from and its time; later ones apart; no agent\'s work, no quest', () => {
  const h = setup();
  const quest = h.tasks.create({ kind: 'quest', title: 'New website', assigneeKind: 'agent', assigneeId: 'ag_ida', createdBy: HUMAN_ID });
  const logo = h.tasks.create({ title: 'Which logo?', parentId: quest.id, assigneeKind: 'human', createdBy: 'ag_ida' });
  const call = h.tasks.create({ title: 'Call the printer', assigneeKind: 'human', createdBy: 'ag_felix', at: h.clock.now() + 2 * HOUR });
  const flour = h.tasks.create({ title: 'Buy flour', assigneeKind: 'human', createdBy: HUMAN_ID, at: h.clock.now() + 26 * HOUR });
  h.tasks.create({ title: 'Sort the photos', parentId: quest.id, assigneeKind: 'agent', assigneeId: 'ag_felix', createdBy: 'ag_ida' });
  const offer = h.tasks.create({ title: 'Send the offer', assigneeKind: 'agent', assigneeId: 'ag_felix', createdBy: HUMAN_ID });
  h.tasks.update(offer.id, { status: 'waiting', waitingOn: { on: 'who', who: HUMAN_ID, why: 'the price' } }, 'ag_felix');
  assert.equal(peopleListsSection(h.s, 'ag_ida', 'UTC'), [HEAD,
    'the person, to do:',
    `- ${call.id} · Call the printer · from Felix · Sat 17 Oct 11:00`,
    `- ${logo.id} · Which logo? · from me`,
    `- ${offer.id} · Send the offer · waits for their answer: Felix`,
    'the person, later:',
    `- ${flour.id} · Buy flour · their own · Sun 18 Oct 11:00`,
  ].join('\n'));
});

test('it holds at that moment: an answered to-do is gone from the next turn\'s section', () => {
  const h = setup();
  const logo = h.tasks.create({ title: 'Which logo?', assigneeKind: 'human', createdBy: 'ag_ida' });
  assert.match(peopleListsSection(h.s, 'ag_ida', 'UTC'), /Which logo\?/);
  h.tasks.finish(logo.id, { status: 'done', summary: 'The round one' }, HUMAN_ID);
  assert.equal(peopleListsSection(h.s, 'ag_ida', 'UTC'), `${HEAD}\nNothing.`, 'an empty list is said: nobody has anything in front of them');
});

test('several people: the lists of those the agent works with; for anyone else the call that shows it', async () => {
  const r = peopleRig();
  const s = r.services as RuntimeServices;
  const meral = (await r.join('Meral')).person.id;
  const ben = (await r.join('Ben')).person.id;
  await r.owner.call('people.save', { name: 'Zoe' });
  const own = s.tasks.create({ title: 'Sign the lease', assigneeKind: 'human', createdBy: 'ag_manager' });
  const hers = s.tasks.create({ title: 'Check the menu', assigneeKind: 'human', assigneeId: meral, createdBy: 'ag_research' });
  s.tasks.create({ title: 'Order the chairs', assigneeKind: 'human', assigneeId: ben, createdBy: ben });
  const waits = s.tasks.create({ title: 'Print the menu', assigneeKind: 'agent', assigneeId: 'ag_research', createdBy: meral });
  s.tasks.update(waits.id, { status: 'waiting', waitingOn: { on: 'who', who: meral, why: 'the prices' } }, 'ag_research');
  assert.equal(peopleListsSection(s, 'ag_research', 'UTC').replace(/^.*, to do:$/m, 'owner, to do:'), [HEAD, 'owner, to do:', `- ${own.id} · Sign the lease · from Manager`,
    'Meral, to do:', `- ${hers.id} · Check the menu · from me`, `- ${waits.id} · Print the menu · waits for their answer: me`, 'Nobody else I work with has any; tasks.list {who} shows the list of anyone else.'].join('\n'));
  const chat = s.chats.create({ agentIds: ['ag_research'], people: [ben], createdBy: ben });
  s.chats.send({ clientId: 'c-ben', conversationId: chat.id, body: 'How far is the menu?', authorId: ben, authorKind: 'human' });
  assert.match(peopleListsSection(s, 'ag_research', 'UTC'), /Order the chairs/, 'whoever wrote to it lately is near');
});

test('a colleague whose tasks live on another PC is not said to have nothing', () => {
  const h = setup();
  h.tasks.create({ title: 'Sign the lease', assigneeKind: 'human', createdBy: 'ag_ida' });
  const meral = { id: 'per_meral0001', name: 'Meral', status: 'active' }; // an employee's PC: named by its company, not kept here
  const people = { list: () => [meral], get: () => undefined, nameOf: () => 'Meral' } as unknown as RuntimeServices['people'];
  const text = peopleListsSection({ ...h.s, people }, 'ag_ida', 'UTC');
  assert.doesNotMatch(text, /Meral|Everyone else/);
});

test('a long list is ten lines and a count', () => {
  const h = setup();
  for (let i = 0; i < 13; i++) h.tasks.create({ title: `To-do ${i}`, assigneeKind: 'human', createdBy: 'ag_ida' });
  const lines = peopleListsSection(h.s, 'ag_ida', 'UTC').split('\n');
  assert.equal(lines.filter((line) => line.startsWith('- ')).length, 10);
  assert.equal(lines.at(-1), '(+3 more – tasks.list {who: "person"})');
});
