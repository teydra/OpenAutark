// Who is working (runtime/chat/live.ts): the running runs are the one source – a run shows in the chat it came from,
// with its model and its current step from the run journal (the agent's own sentence, once it said one, until its
// next); it ends with its run; a step change reaches windows and phones as agent.activity again; a chat's summary carries
// nothing of it. F10: another PC's runs merge in (deviceId) and leave with that PC's next state or its link.
// Owns: these assertions only. Never: engines, timers or sleeps (liveGapMs 0).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentActivity, RunItem } from '../../../src/shared/model/runs.ts';
import { allActivity, chatLiveOf } from '../../../src/runtime/chat/live.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { doingStep, waitingStep } from '../../../src/runtime/tools/journal.ts';
import { agent, harness } from './harness.ts';

function setup() {
  const h = harness();
  h.org.add(agent('ag_tom', 'Tom'));
  h.org.add(agent('ag_lea', 'Lea'));
  const home = h.chats.create({ agentIds: ['ag_tom', 'ag_lea'], createdBy: 'human', title: 'Invoices' });
  const other = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human', title: 'Press' });
  const old = h.chats.create({ agentIds: ['ag_tom', 'ag_lea'], createdBy: 'human', title: 'Weekly video' });
  const active = (list: AgentActivity[]) => h.bus.emit('agent.activity', { active: list });
  const tom: AgentActivity = { agentId: 'ag_tom', runId: 'run_tom', conversationId: home.id, note: 'bash', startedAt: 100, modelName: 'Opus 5.5', effort: 'high' };
  const live = chatLiveOf(h.bus)!;
  /** The runs that work for a chat, as windows and phones hear them. */
  const shows = (chatId: string) => live.of(chatId).map((run) => run.runId);
  return { h, home, other, old, active, tom, live, shows };
}

const call = (runId: string, name: string, args: unknown): RunItem => ({ id: `ri_${name}`, runId, seq: 1, kind: 'tool_call', name, data: { callId: 'c1', args }, createdAt: 1 });

test('a run shows in the chat it came from, with its model and current step; not elsewhere; it ends with its run', () => {
  const { h, home, other, old, active, tom, live, shows } = setup();
  active([tom]);
  assert.deepEqual(live.of(home.id), [{ ...tom, chats: [home.id] }]);
  assert.deepEqual(shows(other.id), [], 'another chat of the agent shows nothing');
  assert.deepEqual(shows(old.id), []);

  const heard = h.of('agent.activity').length;
  h.bus.emit('run.item', call('run_tom', 'Read', { file_path: 'C:/data/invoices.pdf' }));
  assert.match(live.of(home.id)[0]!.step ?? '', /^Reading .*invoices\.pdf$/);
  assert.equal(h.of('agent.activity').length, heard + 1, 'a new step is announced as the running runs again');
  assert.match(allActivity(h.bus, [tom])[0]!.step ?? '', /invoices\.pdf/, 'windows and phones hear the step with the run');

  active([]);
  assert.deepEqual(shows(home.id), []);
  assert.deepEqual(allActivity(h.bus, []), [], 'nothing of it stays');
});

test('the summary carries nothing of who works – no second representation – and a step announces no chat', () => {
  const { h, home, active, tom } = setup();
  active([tom]);
  const summary = h.chats.summary(home.id) as unknown as Record<string, unknown>;
  assert.equal('live' in summary, false);
  assert.equal('working' in summary, false);
  const chats = h.of('conversation.upserted').length;
  h.bus.emit('run.item', call('run_tom', 'Read', { file_path: 'C:/data/a.pdf' }));
  active([]);
  assert.equal(h.of('conversation.upserted').length, chats, 'running work moves no chat summary');
});

test('split parts show as their own runs in the chat they work for, in start order', () => {
  const { home, active, tom, live } = setup();
  const part = (idx: number): AgentActivity => ({ agentId: 'ag_tom', runId: `run_p${idx}`, conversationId: home.id, note: '', startedAt: 200 + idx,
    split: { id: `sp_${idx}`, groupId: 'grp_1', idx, of: 2, parentRunId: 'run_tom', title: `Part ${idx}` } });
  active([part(2), tom, part(1)]);
  assert.deepEqual(live.of(home.id).map((run) => [run.runId, run.split?.title]), [['run_tom', undefined], ['run_p1', 'Part 1'], ['run_p2', 'Part 2']]);
});

test('F10: another PC\'s runs merge in, marked with that PC; they leave with its next state or its link', () => {
  const { h, home, other, active, tom, live, shows } = setup();
  active([tom]);
  const changes: number[] = [];
  live.onChange(() => changes.push(1));
  const lea: AgentActivity = { agentId: 'ag_lea', runId: 'run_lea', conversationId: home.id, note: '', startedAt: 50, modelName: 'GPT-6.1', step: 'Reading a.pdf', chats: [home.id] };
  const heard = h.of('agent.activity').length;
  live.setRemote('pc_b', [lea]);
  assert.deepEqual(live.of(home.id).map((run) => [run.runId, run.deviceId, run.step]), [['run_lea', 'pc_b', 'Reading a.pdf'], ['run_tom', undefined, undefined]]);
  assert.deepEqual(shows(other.id), []);
  assert.equal(h.of('agent.activity').length, heard + 1, 'announced');
  assert.deepEqual(changes, [], 'another PC\'s state is no change of this PC\'s own work');
  assert.deepEqual(live.snapshot().map((run) => run.runId), ['run_tom'], 'only this PC\'s runs travel on');
  assert.deepEqual(allActivity(h.bus, [tom]).map((entry) => [entry.runId, entry.deviceId]), [['run_tom', undefined], ['run_lea', 'pc_b']]);
  active([tom, { ...lea, deviceId: 'pc_b' }]);
  assert.deepEqual(live.snapshot().map((run) => run.runId), ['run_tom'], 'an entry of another PC never counts as this PC\'s');
  const before = h.of('agent.activity').length;
  live.setRemote('pc_b', [lea]);
  assert.equal(h.of('agent.activity').length, before, 'the same state announces nothing');
  live.setRemote('pc_b', undefined);
  assert.deepEqual(shows(home.id), ['run_tom'], 'gone with its link');
  assert.deepEqual(allActivity(h.bus, [tom]).map((entry) => entry.runId), ['run_tom']);
  h.bus.emit('run.item', call('run_tom', 'Read', { file_path: 'C:/x.md' }));
  assert.deepEqual(changes, [1], 'a step of this PC\'s own run is a change');
});

test('a Stop that finds a run over drops it everywhere now and announces it', () => {
  const { h, home, active, tom, live, shows } = setup();
  active([tom]);
  live.setRemote('pc_b', [{ agentId: 'ag_lea', runId: 'run_lea', note: '', startedAt: 50, chats: [home.id] }]);
  const heard = h.of('agent.activity').length;
  live.drop('run_lea');
  live.drop('run_tom');
  assert.deepEqual(shows(home.id), []);
  assert.equal(h.of('agent.activity').length, heard + 2);
});

test('the step says the agent\'s own sentence: the first one of its newest working note, kept until its next one', () => {
  const { h, home, active, tom, live } = setup();
  active([tom]);
  const step = () => live.of(home.id)[0]!.step ?? '';
  const said = (text: string): RunItem => ({ id: `ri_${text.length}`, runId: 'run_tom', seq: 2, kind: 'note', name: 'Update', data: { text, commentary: true }, createdAt: 2 });
  h.bus.emit('run.item', call('run_tom', 'Bash', { command: 'cd "/c/Users/x/project" && npm test' }));
  assert.match(step(), /^Running/, 'before any sentence the running call shows');
  h.bus.emit('run.item', said('Das UI-Typecheck ist sauber. Ich sehe nach den Gates im Snapshot.'));
  assert.equal(step(), 'Das UI-Typecheck ist sauber');
  h.bus.emit('run.item', call('run_tom', 'Read', { file_path: 'C:/data/snapshot.json' }));
  assert.equal(step(), 'Das UI-Typecheck ist sauber', 'a tool label does not replace the sentence');
  h.bus.emit('run.item', said(`Ich schreibe jetzt den Fenstertest für das Voiceover ${'und prüfe jeden Schritt '.repeat(10)}`));
  assert.match(step(), /^Ich schreibe jetzt den Fenstertest/, 'the next sentence replaces it');
  assert.ok(step().length <= 120 && step().endsWith('…'), 'one short line');
  h.bus.emit('run.item', said('<chat to="ch_other" level="quiet">Hallo Lena, ich übernehme das.</chat>'));
  assert.match(step(), /^Ich schreibe jetzt den Fenstertest/, 'a note that is only a chat block leaves the sentence as it is');
  h.bus.emit('run.item', said('<chat to="ch_other">Fertig.</chat> Jetzt baue ich den Rest.'));
  assert.equal(step(), 'Jetzt baue ich den Rest', 'its own words, not its markup');
});

test('b1 G3: a run carries since when its step is its step; the same step again keeps that time', () => {
  const { h, home, active, tom, live } = setup();
  active([tom]);
  const before = Date.now();
  h.bus.emit('run.item', call('run_tom', 'Bash', { command: 'npm test' }));
  const first = live.of(home.id)[0]!;
  assert.ok(first.stepSince !== undefined && first.stepSince >= before, 'a new step has its start time');
  h.bus.emit('run.item', { ...call('run_tom', 'Bash', { command: 'npm test' }), id: 'ri_again', seq: 2 });
  assert.equal(live.of(home.id)[0]!.stepSince, first.stepSince, 'the same command again is still the same step');
  active([]);
});

test('2.1.189: a waiting step shows at once with what it waits for, keeps its time when the same wait goes on, and ends with its result', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const { h, home, active, tom, live } = setup();
  active([tom]);
  const now = () => live.of(home.id)[0]!;
  const waits = (callId: string, summary = 'Waiting for the checks of PR 975 on GitHub'): RunItem => ({ id: `ri_${callId}`, runId: 'run_tom', seq: 1, kind: 'tool_call', name: 'shell.exec', data: { callId, summary, args: '{"wait":"run_7dbaa38e","seconds":600}' }, createdAt: 1 });
  const result = (callId: string): RunItem => ({ id: `rr_${callId}`, runId: 'run_tom', seq: 2, kind: 'tool_result', name: 'shell.exec', data: { callId }, createdAt: 2 });
  h.bus.emit('run.item', { id: 'ri_said', runId: 'run_tom', seq: 1, kind: 'note', name: 'Update', data: { text: 'I fix the login.' }, createdAt: 1 });
  h.bus.emit('run.item', waits('c1'));
  assert.deepEqual([now().step, now().waiting, now().stepSince], ['Waiting for the checks of PR 975 on GitHub', true, 1_000_000], 'not hidden under the sentence before it');
  t.mock.timers.tick(600_000);
  h.bus.emit('run.item', result('c1'));
  assert.equal(now().waiting, undefined, 'the wait is over');
  h.bus.emit('run.item', waits('c2'));
  assert.deepEqual([now().waiting, now().stepSince], [true, 1_000_000], 'the same wait taken up again: since when it really waits');
  h.bus.emit('run.item', result('c1'));
  assert.equal(now().waiting, true, 'another call\'s result ends nothing');
  h.bus.emit('run.item', call('run_tom', 'Read', { file_path: 'C:/data/a.pdf' }));
  assert.deepEqual([now().waiting, now().stepSince], [undefined, 1_600_000], 'a step that works');
  h.bus.emit('run.item', waits('c3'));
  assert.equal(now().stepSince, 1_600_000, 'after other work a wait begins anew');
});

test('2.1.189: a call that waits for memory first says so, and then what it runs', () => {
  const { h, home, active, tom, live } = setup();
  const runs = h.services.runs = new Journal({ db: h.db, bus: h.bus, clock: h.clock });
  const run = runs.start({ id: 'run_real', agentId: 'ag_tom', conversationId: home.id, trigger: 'message' });
  active([{ ...tom, runId: run.id }]);
  const item = runs.item(run.id, { kind: 'tool_call', name: 'shell.exec', data: { callId: 'c1', own: true, summary: 'Run: npm test', args: { command: 'npm test' } } });
  assert.equal(live.of(home.id)[0]!.step, 'Running npm test');
  const waiting = waitingStep(h.services, item.id);
  waiting('Waiting for free memory to start tests');
  assert.deepEqual([live.of(home.id)[0]!.step, live.of(home.id)[0]!.waiting], ['Waiting for free memory to start tests', true]);
  waiting(undefined);
  assert.deepEqual([live.of(home.id)[0]!.step, live.of(home.id)[0]!.waiting], ['Running npm test', undefined]);
  waiting('Waiting for a command: curl https://shop.example/report?token=madeup-7341-made-up');
  assert.match(live.of(home.id)[0]!.step!, /^Waiting for a command: curl /);
  assert.doesNotMatch(live.of(home.id)[0]!.step!, /madeup/, 'masked as every step is');
});

test('2.1.343: a call with steps of its own shows where it is, masked, and its own line again at the end', () => {
  const { h, home, active, tom, live } = setup();
  const runs = h.services.runs = new Journal({ db: h.db, bus: h.bus, clock: h.clock });
  const run = runs.start({ id: 'run_real', agentId: 'ag_tom', conversationId: home.id, trigger: 'message' });
  active([{ ...tom, runId: run.id }]);
  const item = runs.item(run.id, { kind: 'tool_call', name: 'browser.moonwalk', data: { callId: 'c1', own: true, summary: 'Work in the browser', args: {} } });
  const now = () => live.of(home.id)[0]!;
  const usual = now().step;
  const doing = doingStep(h.services, item.id, 'browser');
  doing('reading shop.example');
  assert.deepEqual([now().step, now().waiting], ['reading shop.example', undefined]);
  doing('typing into "Search"');
  assert.equal(now().step, 'typing into "Search"');
  doing('opening https://shop.example/report?token=madeup');
  assert.doesNotMatch(now().step!, /madeup/);
  doing(undefined);
  assert.equal(now().step, usual);
});
