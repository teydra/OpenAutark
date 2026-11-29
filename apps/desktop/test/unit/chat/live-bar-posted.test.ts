// Which chats a running run works for (runtime/chat/live.ts chatsOf – one rule, each part with the case it serves):
// its own chat for as long as it runs; a chat whose person's line was folded into it (one context per agent: the work
// goes on for that person there); a run with no chat of its own – a schedule's – the chat of its last post. A chat a run
// only posted into shows nothing (its message is there; three minutes of "working" there read as stale).
// Owns: these assertions only. Never: real timers (the clock is node's mock).

import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentActivity } from '../../../src/shared/model/runs.ts';
import { SAID_HOLD_MS, chatLiveOf, chatsOf } from '../../../src/runtime/chat/live.ts';
import { agent, harness } from './harness.ts';

const MIN = 60_000;

function setup(t: { after(fn: () => void): void }) {
  mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 });
  t.after(() => mock.timers.reset());
  const h = harness();
  h.org.add(agent('ag_tom', 'Tom'));
  const home = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human', title: 'Invoices' });
  const press = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human', title: 'Press' });
  const video = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human', title: 'Video' });
  const active = (list: AgentActivity[]) => h.bus.emit('agent.activity', { active: list });
  const run = (extra: Partial<AgentActivity> = {}): AgentActivity => ({ agentId: 'ag_tom', runId: 'run_tom', conversationId: home.id, note: '', startedAt: 100, ...extra });
  const post = (chatId: string, runId = 'run_tom') => h.chats.postAgentMessage(chatId, 'ag_tom', runId, { body: 'done' });
  const shows = (chatId: string) => chatLiveOf(h.bus)!.of(chatId).map((entry) => entry.runId);
  return { h, home, press, video, active, run, post, shows };
}

test('the rule as data: own chat, folded-in chats, the chat it was given from; a chatless run its last post', () => {
  assert.deepEqual(chatsOf({ conversationId: 'c1' }, undefined), ['c1']);
  assert.deepEqual(chatsOf({ conversationId: 'c1' }, { steered: new Set(['c2', 'c1']), handed: 'c3', lastPosted: 'c4' }), ['c1', 'c2', 'c3'], 'a post never adds a chat to a run that has its own');
  assert.deepEqual(chatsOf({}, { lastPosted: 'c4' }), ['c4']);
  assert.deepEqual(chatsOf({}, undefined), [], 'no chat yet: none');
});

test('the origin chat counts for as long as the run runs; a chat it only posted into shows nothing', (t) => {
  const { home, press, active, run, post, shows } = setup(t);
  active([run()]);
  post(press.id);
  assert.deepEqual(shows(press.id), [], 'its message is there, it works for its own chat');
  mock.timers.tick(60 * MIN);
  assert.deepEqual(shows(home.id), ['run_tom'], 'the origin chat stays an hour later');
  active([]);
  assert.deepEqual(shows(home.id), [], 'and leaves with its run');
});

test('a run with no chat of its own shows in the chat of its last post only, for as long as it runs', (t) => {
  const { h, home, press, video, active, run, post, shows } = setup(t);
  active([run({ conversationId: undefined })]);
  assert.deepEqual([home.id, press.id, video.id].flatMap((id) => shows(id)), [], 'no chat yet: nowhere');
  const heard = h.of('agent.activity').length;
  post(press.id);
  assert.deepEqual(shows(press.id), ['run_tom']);
  assert.ok(h.of('agent.activity').length > heard, 'windows hear where it works now');
  post(video.id);
  assert.deepEqual(shows(video.id), ['run_tom'], 'the last post');
  assert.deepEqual(shows(press.id), [], 'not the one before');
  mock.timers.tick(60 * MIN);
  assert.deepEqual(shows(video.id), ['run_tom'], 'it still works there an hour later');
  active([]);
  assert.deepEqual(shows(video.id), [], 'and leaves with its run');
});

test('an ended run leaves no timer behind', (t) => {
  const { h, press, active, run, post } = setup(t);
  active([run()]);
  post(press.id);
  active([]);
  const heard = h.of('agent.activity').length;
  mock.timers.tick(10 * MIN);
  assert.equal(h.of('agent.activity').length, heard);
});

// Owner 19.11.2026: with one context per agent the person's line of another chat is folded into the running turn – that
// chat shows the work for as long as the run runs.
test('a chat whose line was folded into the running turn shows the run until it ends', (t) => {
  const { h, press, active, run, shows } = setup(t);
  active([run()]);
  assert.deepEqual(shows(press.id), []);
  h.bus.emit('run.item', { id: 'ri_s', runId: 'run_tom', seq: 2, kind: 'note', data: { steered: { lines: 1, upToSeq: 4, fromSeq: 3, conversationId: press.id } }, createdAt: 1 });
  assert.deepEqual(shows(press.id), ['run_tom'], 'the person there sees it work');
  assert.ok(h.of('agent.activity').length > 0, 'announced');
  mock.timers.tick(30 * MIN);
  assert.deepEqual(shows(press.id), ['run_tom'], 'still, half an hour later');
  active([]);
  assert.deepEqual(shows(press.id), [], 'and leaves with its run');
});

test('the agent\'s own sentence holds its step against tool steps for SAID_HOLD_MS, then the tools show again', (t) => {
  const { h, home, active, run } = setup(t);
  active([run()]);
  const step = () => chatLiveOf(h.bus)!.of(home.id)[0]?.step;
  h.bus.emit('run.item', { id: 'ri_u', runId: 'run_tom', seq: 1, kind: 'note', name: 'Update', data: { text: 'Checking the March invoices now.' }, createdAt: 1 });
  assert.equal(step(), 'Checking the March invoices now');
  const read = (seq: number, file: string) => h.bus.emit('run.item', { id: `ri_${seq}`, runId: 'run_tom', seq, kind: 'tool_call', name: 'Read', data: { callId: `c${seq}`, args: { file_path: `C:/data/${file}` } }, createdAt: 1 });
  read(2, 'march.pdf');
  assert.equal(step(), 'Checking the March invoices now', 'its own words first');
  mock.timers.tick(SAID_HOLD_MS);
  read(3, 'april.pdf');
  assert.match(step() ?? '', /april\.pdf/, 'a minute later the tool step shows');
});
