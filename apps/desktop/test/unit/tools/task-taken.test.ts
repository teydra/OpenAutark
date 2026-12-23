// task_52zcqqxn (02.12.2026, Demo Workshop: a colleague dropped a to-do 330 ms after its owner's turn started; the turn went on
// for 11 minutes – organisation linked twice, API key created, stored and added through shell.exec `wf call`): once someone
// else ends or gives away the task a turn runs on, the tool registry refuses every call of that turn but its wrap-up –
// reading, thinking, the task and chat tools, closing a window or tab – with who did it and why, journaled as refused; a
// split part is held by its parent's task; the owner's own end or give blocks nothing; and an agent's own `wf` makes no
// change that is not open either (security/rpc-guard.ts).
// Owns: these assertions. Never: a real engine, browser or shell.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { checkCall as guard } from '../../../src/runtime/security/rpc-guard.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';

/** The guard with what each method declares at its registration (Einfach-Runde 2: the need stands on the method). */
const table = createHandlerTable();
const checkCall = (method: string, params: unknown, ctx: Parameters<typeof guard>[3]) => guard(method, table.needOf(method)!, params, ctx);
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { agent } from '../chat/harness.ts';
import { ctxFor, setup, tool } from './helpers.ts';

function rig() {
  const h = setup();
  h.org.add(agent('ag_lea', 'Lea'));
  const journal = new Journal({ db: h.db, bus: h.bus, clock: h.clock });
  h.services.runs = journal;
  journal.start({ id: 'run_1', agentId: 'ag_tom', conversationId: h.chat.id, trigger: 'task' });
  const ran: string[] = [];
  const registry = new Registry({ services: () => h.services as RuntimeServices });
  const tools = [
    tool('shell.exec', 'write_system'), tool('computer.act', 'device'), tool('browser.act', 'device'), tool('browser.open', 'read'),
    tool('accounts.sign_in', 'account'), tool('secrets.export', 'secret'), tool('files.write', 'write_local'), tool('media.image', 'write_local'),
    tool('files.read', 'read'), tool('tools.find', 'think'), tool('tasks.update', 'think'), tool('chat.read', 'read'), tool('browser.tabs', 'read'),
    tool('call.outside', 'communicate'), tool('call.show', 'communicate'),
  ];
  for (const one of tools) registry.register({ ...one, run: async () => { ran.push(one.name); return { content: [{ type: 'text', text: 'ok' }] }; } });
  let n = 0;
  const call = (name: string, args: Record<string, unknown>, ctx: Omit<ToolContext, 'services'>) => registry.call(name, args, ctx, `call_${++n}`);
  const base = (extra: Partial<ToolContext> = {}): Omit<ToolContext, 'services'> => { const { services: _s, ...ctx } = ctxFor(h, extra); return ctx; };
  const task = (title: string) => h.tasks.create({ conversationId: h.chat.id, title, assigneeId: 'ag_tom', createdBy: 'human' });
  return { h, journal, ran, call, base, task };
}

const text = (out: { content: Array<{ type: string; text?: string }> }) => out.content.map((part) => part.text ?? '').join('');

test('a colleague drops the task: outside steps are refused with who and why, wrap-up still runs; journaled as refused', async () => {
  const r = rig();
  const todo = r.task('Set up the monthly API credits');
  const ctx = r.base({ taskId: todo.id });
  assert.equal((await r.call('shell.exec', {}, ctx)).isError, undefined, 'before the drop the turn works as ever');
  r.h.tasks.finish(todo.id, { status: 'dropped', summary: 'Proof-only to-do from the 0.3.27 test' }, 'ag_lea');
  r.ran.length = 0;

  for (const name of ['shell.exec', 'computer.act', 'browser.act', 'browser.open', 'accounts.sign_in', 'secrets.export', 'files.write', 'media.image']) {
    const out = await r.call(name, name === 'computer.act' ? { action: 'click' } : {}, ctx);
    assert.equal(out.isError, true, `${name} is refused`);
    assert.match(text(out), new RegExp(`^Refused: ${name.replace('.', '\\.')} is an outside step\\. ${todo.id} "Set up the monthly API credits" was dropped by Lea: Proof-only to-do from the 0\\.3\\.27 test\\.`));
    assert.match(text(out), /make no further outside step for it/);
  }
  assert.deepEqual(r.ran, [], 'none of them ran');
  const refused = r.journal.items('run_1').filter((item) => item.kind === 'tool_call' && item.data.refused === true).map((item) => item.name);
  assert.deepEqual(refused, ['shell.exec', 'computer.act', 'browser.act', 'browser.open', 'accounts.sign_in', 'secrets.export', 'files.write', 'media.image']);

  for (const [name, args] of [['files.read', {}], ['tools.find', {}], ['tasks.update', {}], ['chat.read', {}], ['browser.tabs', {}], ['computer.act', { action: 'window_close' }]] as const) {
    assert.equal((await r.call(name, args, ctx)).isError, undefined, `${name} still runs`);
  }
  assert.deepEqual(r.ran, ['files.read', 'tools.find', 'tasks.update', 'chat.read', 'browser.tabs', 'computer.act']);

  // several actions in one call: only when every one of them closes or minimizes a window
  const close = { action: 'window_close', window: 7 };
  assert.equal((await r.call('computer.act', { steps: [close, { waitFor: { timeoutMs: 100 } }, { action: 'window_minimize', window: 8 }] }, ctx)).isError, undefined);
  for (const steps of [[close, { action: 'press', key: 'enter' }], [{ waitFor: { timeoutMs: 100 } }], []]) {
    assert.match(text(await r.call('computer.act', { steps }, ctx)), /^Refused: computer\.act is an outside step/, JSON.stringify(steps));
  }
  // an outside meeting: no further step into it, but the way out stays open
  for (const action of ['join', 'share']) assert.equal((await r.call('call.outside', { action }, ctx)).isError, true, `${action} is refused`);
  for (const action of ['stop_sharing', 'leave', 'state']) assert.equal((await r.call('call.outside', { action }, ctx)).isError, undefined, `${action} still runs`);
  // my picture in a call: nothing new in it, but back to my look
  assert.equal((await r.call('call.show', { screen: 0 }, ctx)).isError, true);
  assert.equal((await r.call('call.show', { call: 'c1' }, ctx)).isError, undefined);

  // A chat label does not give a part new authority; the refusal names the safe next step.
  const other = r.task('Independent open work');
  const part = r.base({ taskId: undefined, conversationId: undefined, split: { parentTaskId: todo.id, chat: other.id } as ToolContext['split'] });
  const held = await r.call('shell.exec', {}, part);
  assert.equal(held.isError, true);
  assert.match(text(held), /Start the part from a turn on the open task/);
  assert.doesNotMatch(text(await r.call('shell.exec', {}, ctx)), /Start the part/);
  // the colleague who dropped it, working on it in a turn of its own, is not held
  assert.equal((await r.call('shell.exec', {}, { ...ctx, agent: r.h.org.require('ag_lea') })).isError, undefined);
});

test('given away by a colleague or finished by the person: refused too; my own end or give, or an open task: nothing refused', async () => {
  const r = rig();
  const given = r.task('Post the trailer');
  await r.h.tasks.give(given.id, 'ag_lea', 'ag_lea');
  const out = await r.call('browser.act', {}, r.base({ taskId: given.id }));
  assert.equal(out.isError, true);
  assert.match(text(out), /"Post the trailer" was given to Lea by Lea\./);

  const byPerson = r.task('Render the cut');
  r.h.tasks.finish(byPerson.id, { status: 'done', summary: 'Done it myself' }, 'human');
  assert.match(text(await r.call('shell.exec', {}, r.base({ taskId: byPerson.id }))), /was finished by .+: Done it myself\./);

  const open = r.task('Cut the trailer');
  const mineDone = r.task('Write the caption');
  r.h.tasks.finish(mineDone.id, { status: 'done', summary: 'Written' }, 'ag_tom');
  const mineGiven = r.task('Check the subtitles');
  await r.h.tasks.give(mineGiven.id, 'ag_lea', 'ag_tom');
  r.ran.length = 0;
  for (const id of [open.id, mineDone.id, mineGiven.id]) assert.equal((await r.call('shell.exec', {}, r.base({ taskId: id }))).isError, undefined);
  assert.equal(r.ran.length, 3, 'the owner ending or giving away its own task is no reason to refuse');
});

test('an agent\'s own wf (security/rpc-guard.ts): no change that is not open while its turn\'s task was taken; reads and tasks pass', async () => {
  const r = rig();
  const todo = r.task('Set up the monthly API credits');
  const activity = [{ agentId: 'ag_tom', runId: 'run_1', taskId: todo.id, note: '', startedAt: 0 }];
  const services = r.h.services as RuntimeServices;
  services.dispatcher = { activity: () => activity } as unknown as RuntimeServices['dispatcher'];
  const scope = { kind: 'owner', agentId: 'ag_tom' } as ClientScope;
  const ctx = { scope, services, signal: new AbortController().signal };
  await checkCall('accounts.add', { provider: 'anthropic' }, ctx); // still open work: nothing to refuse (no security service in this rig)
  r.h.tasks.finish(todo.id, { status: 'dropped', summary: 'Proof-only to-do' }, 'ag_lea');
  await assert.rejects(checkCall('accounts.add', { provider: 'anthropic' }, ctx), /Refused: wf accounts\.add is an outside step\. .*was dropped by Lea: Proof-only to-do\./);
  await assert.rejects(checkCall('secrets.save', { name: 'key' }, ctx), /Refused: wf secrets\.save/);
  await checkCall('tasks.update', { id: todo.id }, ctx); // the task and chat methods stay open for the wrap-up
  await checkCall('accounts.list', {}, ctx); // a read
  await checkCall('accounts.add', { provider: 'anthropic' }, { ...ctx, scope: { kind: 'owner', agentId: 'ag_lea' } as ClientScope }); // another agent's wf
});
