// Item 6 (16.12.2026): an ask answered from its phone notice. A one-tap ask (a single choice of up to three options, or a
// confirm) gives its to-do's notice the answers as `buttons` (shared/blocks/answer-text.ts noticeButtons, tasks/give.ts
// tellGiven); any other ask none. A tap comes back as tasks.finish {id, answer: {choice: label}} – the Android app over its
// link (NoticeAnswer.java), the iPhone app through the page (ui/blocks/ask.ts answerFromNotice) – and lands as the ask's answer.
// A permission ask is the exception (24.12.2026): no buttons, its notice only opens the app.
// Owns: these assertions only. Never: a phone, a notification or a real socket.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { noticeButtons } from '../../../src/shared/blocks/answer-text.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { openApprovalTodo } from '../../../src/runtime/tasks/approval-todo.ts';
import { taskTools } from '../../../src/runtime/tools/builtin/tasks.ts';
import { answerFromNotice } from '../../../src/ui/blocks/ask.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { agent } from '../chat/harness.ts';
import { PHONE, rpcFixture, TestClient } from '../rpc/s1-helpers.ts';
import { peopleRig } from '../people/rig.ts';

function setup() {
  const h = rpcFixture();
  h.org.add(agent('ag_ida', 'Ida', { role: 'QA' }));
  const chat = h.chats.create({ agentIds: ['ag_ida'], createdBy: HUMAN_ID });
  const ctx: ToolContext = {
    agent: h.org.get('ag_ida')!, runId: 'run_1', conversationId: chat.id, mode: 'general',
    services: h.services as RuntimeServices, signal: new AbortController().signal, status: () => {},
  };
  const ask = async (block: Record<string, unknown>, title = 'Which build goes out today?'): Promise<string> => {
    const out = await taskTools.find((tool) => tool.name === 'tasks.save')!.run({
      title, for: 'person', notes: 'I ship the build you pick and tell the testers.', ask: block,
    } as never, ctx);
    const text = String((out.content[0] as { text?: string }).text);
    assert.notEqual(out.isError, true, text);
    return String(JSON.parse(text).taskId);
  };
  const noticeOf = (taskId: string) => h.notified.find((notice) => notice.taskId === taskId);
  return { ...h, ask, noticeOf };
}

test('a single choice of up to three options reaches its notice as buttons – the labels; a bigger or multi choice none', async (t) => {
  const h = setup();
  t.after(h.cleanup);
  const id = await h.ask({ type: 'choice', options: ['0.3.22', { label: '0.3.23 (beta)', value: 'beta' }] });
  assert.deepEqual(h.noticeOf(id)?.buttons, ['0.3.22', '0.3.23 (beta)']);
  const four = await h.ask({ type: 'choice', options: ['A', 'B', 'C', 'D'] }, 'Which of the four channels gets it?');
  assert.notEqual(four, id);
  assert.ok(h.noticeOf(four), 'its notice still goes');
  assert.equal(h.noticeOf(four)?.buttons, undefined, 'four options: the notice only opens the app');
  assert.equal(noticeButtons({ type: 'choice', options: ['A', 'B'], multi: true }), undefined, 'several picks: no one-tap answer');
  assert.deepEqual(noticeButtons({ type: 'confirm', instructions: 'Plug the phone in.', confirmLabel: 'Plugged in' }), ['Plugged in']);
  assert.deepEqual(noticeButtons({ type: 'confirm', instructions: 'Plug the phone in.' }), ['Done']);
  assert.equal(noticeButtons({ type: 'form', fields: [] }), undefined);
});

test('a button\'s answer from the phone (tasks.finish {choice: label}) lands as the ask\'s answer, as a click in the app does', async (t) => {
  const h = setup();
  t.after(h.cleanup);
  const id = await h.ask({ type: 'choice', options: ['0.3.22', { label: '0.3.23 (beta)', value: 'beta' }] });
  const label = h.noticeOf(id)!.buttons![1];
  const phone = new TestClient(h.server, PHONE);
  await phone.call('tasks.finish', { id, answer: { choice: label } }); // what NoticeAnswer.java sends
  const task = h.tasks.get(id)!;
  assert.equal(task.status, 'done');
  assert.deepEqual(task.result?.answer, { choice: label });
  assert.equal(task.result?.summary, label, 'its answer line: the label, as a click in the app gives');
  await phone.call('tasks.finish', { id, answer: { choice: label } }); // a second tap of the same notice
  assert.equal(h.tasks.get(id)!.status, 'done', 'a second tap changes nothing');
});

test('a permission ask gives its notice no buttons: a tap there works on a locked phone too, so only its card in the app answers', (t) => {
  const h = setup();
  t.after(h.cleanup);
  const request = { agentId: 'ag_ida', agentName: 'Ida', sentence: 'I want to look into the folder “Documents”.', detail: 'dir Documents', capability: 'read' as const, createdAt: 1 };
  const place = { kind: 'folder' as const, value: '/var/tmp/x/Documents' };
  for (const [id, more] of [['plain', {}], ['place', { place }], ['paid', { click: 'paid' as const }]] as const) {
    const todo = openApprovalTodo(h.services as RuntimeServices, { ...request, ...more, id: `req_${id}` } as never)!;
    const notice = h.noticeOf(todo);
    assert.ok(notice, `${id}: the notice still goes`);
    assert.equal(notice.urgent, true, `${id}: at once`);
    assert.equal(notice.buttons, undefined, `${id}: no button`);
  }
});

test('handed on to a colleague, a permission ask still brings no buttons; an agent\'s own ask with the same origin keeps them', async (t) => {
  const h = peopleRig();
  t.after(h.cleanup);
  const anna = (await h.join('Anna Berg')).person.id;
  const hers: Array<{ personId: string; taskId?: string; buttons?: string[] }> = [];
  h.bus.on('person.notice', (notice) => { hers.push(notice as never); }); // a colleague's push (tasks/tell.ts)
  const request = { agentId: 'ag_research', agentName: 'Research', sentence: 'I want to look into the folder “Documents”.', detail: 'dir Documents', capability: 'read' as const, createdAt: 1, id: 'req_on' };
  const todo = openApprovalTodo(h.services as RuntimeServices, request as never)!;
  await h.tasks.give(todo, anna, HUMAN_ID);
  assert.deepEqual(hers.map((notice) => [notice.personId, notice.taskId, notice.buttons]), [[anna, todo, undefined]], 'she hears of it, without a button');
  // an agent woken by the answer to a permission ask hands that turn's origin on to what it asks next (security/service.ts wakeWith)
  const own = h.tasks.create({
    title: 'Which build goes out?', assigneeKind: 'human', createdBy: 'ag_research', origin: { source: 'security', label: 'Security request' },
    widget: { type: 'choice', question: 'Which build goes out?', options: ['0.3.22', '0.3.23'] },
  });
  assert.deepEqual(h.notified.find((notice) => notice.taskId === own.id)?.buttons, ['0.3.22', '0.3.23']);
});
test('the iPhone\'s notice.answer {id, answer} goes out as the same tasks.finish; anything else sends nothing', async (t) => {
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const { call } = rpc;
  rpc.call = (async (method: string, params: Record<string, unknown>) => { calls.push({ method, params }); return {}; }) as typeof rpc.call;
  t.after(() => { Object.assign(rpc, { call }); });
  await answerFromNotice({ t: 'notice.answer', id: 'task_1', answer: 'Plugged in' });
  assert.equal(answerFromNotice({ t: 'notice.answer', answer: 'yes' }), undefined, 'no to-do: nothing');
  assert.deepEqual(calls.map(({ method, params }) => [method, params.id, params.answer]), [['tasks.finish', 'task_1', { choice: 'Plugged in' }]]);
});
