// Piece C: what the agent reads of a part that stays with a task or chat: the part itself in its section, the main part in
// "My parts" (always by name, also from an old or a big group), in "My chats" and in its quest's thread. A part without a
// stay reads how it comes back and that it can take a place itself; it is read as before.
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitThread } from '../../../src/shared/model/splits.ts';
import { activeSplitsLine, GROUPS_NAMED, shownParts, splitFacts, splitSection } from '../../../src/runtime/context/split-section.ts';
import { chatOverview } from '../../../src/runtime/context/chat-overview.ts';
import { questSnapshot } from '../../../src/runtime/context/quest-text.ts';
import { AVA, DAY, resting, stayWorld, type StayWorld } from './stay-world.ts';

const section = (w: StayWorld, splitId: string) => splitSection(splitFacts(w.s, splitThread(splitId))!);
const mine = (w: StayWorld) => activeSplitsLine(w.s, AVA, 'elsewhere');
const lineOf = (text: string, title: string) => text.split('\n').find((line) => line.startsWith('- #') && line.includes(title));
const TOLD = 'What would change another\'s piece I tell them as soon as I see it (`agents.split_tell`).';

test('the staying part reads where it stays, how it answers there and how it ends', () => {
  const w = stayWorld();
  const { id } = resting(w);
  const text = section(w, id);
  assert.ok(text.includes(`${TOLD} I stay with “Backups” (${w.task}) since Thu 29 Oct: new lines there come to me and not to my origin, and my answer goes out there with \`chat.send\`, because nobody reads my last words. Whoever writes there writes to all of me, and only I see it. So a line beside my piece gets its answer too, also when my brief holds me to one job: I give it myself, or where I cannot, I ask my origin (\`agents.split_tell\` {to: "origin", text}) and say there what comes of it. When a turn is over I rest until something new comes. How that task and the to-dos around it stand I read with \`tasks.list\` {id: "${w.task}"}. When the work there is over I end myself: \`agents.split_tell\` {to: "origin", end, text}, end "wake" when my origin can start or decide something with it now, else "quiet"; text is my result and names the lines there that hold for longer.`), text);
  assert.doesNotMatch(text, /My last step is/);
});

test('in a chat that belongs to no task it reads of none', () => {
  const w = stayWorld();
  const { id } = w.row(w.split([{ title: 'Questions', brief: 'Answer what they ask.' }]));
  w.splits.stayWith(id, { conversationId: w.s.chats.create({ agentIds: [AVA], createdBy: 'human', title: 'Questions' }).id });
  const text = section(w, id);
  assert.match(text, /I stay with “the CEO · Questions”/);
  assert.doesNotMatch(text, /tasks\.list/);
});

test('beyond a full group a part is told only the parts that have not ended', () => {
  const w = stayWorld();
  const { group, split } = w.splits.get(w.row(w.split([{ title: 'Backups', brief: 'Look after the backups.' }])).id)!;
  const others = (count: number) => Array.from({ length: count }, (_, at) => ({ ...split, id: `spl_${at + 2}`, idx: at + 2, title: `Helper ${at + 2}`, status: at < 2 ? 'done' as const : 'running' as const }));
  const told = (count: number) => splitSection({ split, group: { ...group, splits: [split, ...others(count)] } });
  assert.match(told(3), /#2 Helper 2; #3 Helper 3; #4 Helper 4/);
  assert.doesNotMatch(told(101), /Helper 2;|Helper 3;/);
  assert.match(told(101), /#4 Helper 4/);
});

test('a part without a stay reads how it comes back, and in one sentence that it can take a place itself', () => {
  const w = stayWorld();
  const groupId = w.split([{ title: 'Release', brief: 'Check the release.' }]);
  const text = section(w, w.row(groupId).id);
  assert.ok(text.includes(`${TOLD} My result goes back to my origin the moment I end, also while my other parts still work: finished, with what shows it, or not finished, with what is missing. My last step is \`agents.split_tell\` {to: "origin", end, text}: end "wake" when my result lets my origin start or decide something now, "quiet" when it only counts beside the others. What a chat should see now I post there myself. Only when my piece goes on in one task or chat for days do I stay there instead of ending: \`agents.split_tell\` {to: "origin", stay: "<its id>"}, and new lines there come to me.`), text);
  assert.equal(text.split('stay').length - 1, 2, 'nothing else about staying');
  const facts = { split: w.splits.get(w.row(groupId).id)!.split, group: w.splits.get(w.row(groupId).id)!.group };
  assert.equal(splitSection(facts), text);
});

test('"My parts" says where a part stays, since when, that it rests and what it said there last', () => {
  const w = stayWorld();
  const groupId = w.split([{ title: 'Backups', brief: 'Look after the backups.' }]);
  const id = w.row(groupId).id;
  w.splits.stayWith(id, { conversationId: w.task, taskId: w.task });
  assert.match(lineOf(mine(w), 'Backups')!, new RegExp(`^- #1 Backups – stays with “Backups” \\(${w.task}\\) since Thu 29 Oct, works now`));
  w.s.chats.send({ conversationId: w.task, authorId: AVA, authorKind: 'agent', body: 'All four backups ran.', runId: w.lanes.lanes.get(id)!.runId });
  w.s.chats.send({ conversationId: w.task, authorId: AVA, authorKind: 'agent', body: 'A line of the main part.', runId: 'run_parent' });
  w.lanes.end(id, 'done', { answer: 'I set them up.' });
  const line = lineOf(mine(w), 'Backups')!;
  assert.match(line, /since Thu 29 Oct, rests/);
  assert.match(line, /last said there: "All four backups ran\."/);
  assert.doesNotMatch(line, /waiting to start|not started/);
  assert.match(mine(w), /0 of 1 done, 0 running, 1 at rest:/);
  assert.doesNotMatch(mine(w), /not started yet/);
});

test('a staying part keeps its line in an old group behind many newer ones', () => {
  const w = stayWorld({ partsAtOnce: 100 });
  const { groupId } = resting(w);
  for (let n = 0; n < GROUPS_NAMED + 5; n++) { w.clock.advance(DAY); w.split([{ title: `Step ${n}`, brief: 'Do it.' }]); }
  const text = mine(w);
  assert.match(lineOf(text, 'Backups')!, /since Thu 29 Oct, rests/);
  assert.ok(text.includes(`Group ${groupId} "`), 'under its own group');
  assert.match(text, /\+ \d+ more groups/);
});

test('a staying part keeps its line in a big group, where the others are a number', () => {
  const w = stayWorld({ partsAtOnce: 1 });
  const parts = Array.from({ length: 16 }, (_, n) => ({ title: n ? `Check ${n}` : 'Backups', brief: 'Do it.' }));
  const { groupId } = resting(w, parts);
  const text = mine(w);
  assert.match(lineOf(text, 'Backups')!, /stays with “Backups”/);
  assert.match(text, /more: \d+ not started yet/);
  const view = w.splits.list({ groupId })[0]!.splits;
  assert.ok(!shownParts(view).full.some((part) => part.title === 'Backups'), 'without its stay it is one of the number');
});

test('"My chats" says who stays in a chat in place of its new lines, and only there', () => {
  const w = stayWorld();
  const group = w.s.chats.create({ agentIds: [AVA], createdBy: 'human', title: 'Launch' }).id;
  const other = w.s.chats.create({ agentIds: [AVA], createdBy: 'human', title: 'Office' }).id;
  w.s.chats.send({ conversationId: group, authorId: 'human', authorKind: 'human', body: 'Is it out?' });
  w.s.chats.send({ conversationId: other, authorId: 'human', authorKind: 'human', body: 'Who has the key?' });
  const id = w.row(w.split([{ title: 'Launch care', brief: 'Answer there.' }])).id;
  w.splits.stayWith(id, { conversationId: group });
  const lines = chatOverview(w.s, AVA).split('\n');
  const of = (chat: string) => lines.find((line) => line.includes(chat))!;
  assert.match(of(group), / · part “Launch care” stays here$/);
  assert.doesNotMatch(of(group), /new/);
  assert.match(of(other), /1 new · newest/);
});

test('a quest\'s thread says who stays there in place of its lines', () => {
  const w = stayWorld();
  const { id } = resting(w);
  w.says('And the new disk?');
  const quest = () => questSnapshot(w.s, w.s.tasks.get(w.task)!, AVA, 'UTC').join('\n');
  assert.match(quest(), /Thread since my last line: part “Backups” stays here\./);
  assert.doesNotMatch(quest(), /And the new disk\?/);
  w.splits.stayWith(id); // the part had that line; what comes after its stay is the main part's again
  w.says('And who has the key?');
  assert.match(quest(), /And who has the key\?/);
  assert.doesNotMatch(quest(), /And the new disk\?|stays here/);
});
