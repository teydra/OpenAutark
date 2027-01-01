// A task opens as the normal chat (round 04.12.2026, second pass, DESIGN-2 §2 – owner: "the task view simply takes over
// the normal chat design"): the room is the chat's own view with the chat's whole composer ("+" menu and model cell – the
// pick reaches the room's agent); it starts with a start message drawn from the task's row (chat/task-start.ts startOf –
// the rule table); the task's facts are the first rows of its details panel (tasks/TaskFacts.tsx – everything the old
// head and Details held); "+ › Task" in a task's room makes a part of it through the one door (tasks.addLine); an ask away
// from its line is one card (blocks/AskCard.tsx: who asks, about which task, the whole question, its context, the block
// never bare) and a click turns it into its receipt while the person's line stands in the room; a waiting card that
// changed swaps to the current one.
// The UI's rpc.call goes to a real runtime over the in-memory RPC server; .tsx files are read as source (node cannot load them).
// Owns: these assertions only. Never: renders (the window tests do).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { taskTools } from '../../../src/runtime/tools/builtin/tasks.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { ConversationSummary, Message } from '../../../src/shared/model/chat.ts';
import { askView } from '../../../src/shared/model/ask-view.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { RpcError } from '../../../src/ui/lib/rpc-error.ts';
import { agent } from '../chat/harness.ts';
import { OWNER, TestClient, rpcFixture } from '../rpc/s1-helpers.ts';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const read = (file: string) => readFileSync(path.join(UI, file), 'utf8');

const QUESTION = 'Which certificate should I buy for signing?';
const NOTES = 'The Windows build needs a code-signing certificate; I buy the one you pick today and sign 0.3.22 with it.';

/** A runtime with Tom (an agent); the UI's rpc.call goes to it as the person's window, every call recorded. */
const f = rpcFixture({ table: createHandlerTable() });
const owner = new TestClient(f.server, OWNER);
f.org.add(agent('ag_tom', 'Tom', { role: 'Video editor' }));
const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
(rpc as unknown as { call: unknown }).call = async (method: string, params: Record<string, unknown>) => {
  calls.push({ method, params });
  const response = await owner.request(method, params);
  if (response.error) throw new RpcError(response.error); // as lib/rpc.ts rejects
  return response.result;
};
const { answeredOf, answersInPlace, isAskTask, noteAnswered, overBefore, receiptFor, shownBlock, submitAnswer, youAnswered } = await import('../../../src/ui/blocks/ask.ts');
const { createTaskFromText } = await import('../../../src/ui/chat/composer/slash.ts');
const { partStarts, startIdOf, startOf, startOnItsWay } = await import('../../../src/ui/chat/task-start.ts');
const { session } = await import('../../../src/ui/lib/session.ts');
session.value = { kind: 'owner', capabilities: [], secure: true, allowedMethods: [] };
test.after(() => f.cleanup());

const names = { nameOf: (id: string) => f.org.get(id)?.name ?? id, titleOf: (id: string) => f.tasks.get(id)?.title };

/** Tom asks the person through the tool (tasks.add {ask}): its line stands in its room. */
async function toolAsk(args: Record<string, unknown> = {}): Promise<string> {
  const ctx = { agent: f.org.get('ag_tom')!, runId: 'run_tom', mode: 'general', services: f.services, signal: new AbortController().signal, status: () => {} } as unknown as ToolContext;
  const out = await taskTools.find((tool) => tool.name === 'tasks.save')!.run({ title: QUESTION, for: 'person', notes: NOTES, ask: { type: 'choice', options: ['Sectigo OV', 'DigiCert EV'] }, ...args } as never, ctx);
  const text = (out.content[0] as { text: string }).text;
  assert.notEqual(out.isError, true, text);
  return String((JSON.parse(text) as { taskId: string }).taskId);
}

test('22.12.2026: a pick on an ask its agent already ended comes back with what stands; one that counts comes back with nothing', async () => {
  const pick = { choice: 'Sectigo OV' };
  const late = async (title: string, status: 'done' | 'dropped') => {
    const id = await toolAsk({ title });
    f.tasks.finish(id, { status, summary: 'I took DigiCert' }, 'ag_tom');
    return [
      await submitAnswer({ kind: 'task', taskId: id }, pick),
      await submitAnswer({ kind: 'block', messageId: f.tasks.get(id)!.messageId!, blockIndex: 0 }, pick),
    ];
  };
  assert.deepEqual(await late('Which certificate for the old build?', 'done'), ['I took DigiCert', 'I took DigiCert']);
  assert.deepEqual(await late('Which certificate for the test build?', 'dropped'), ['Dropped by Tom: I took DigiCert', 'Dropped by Tom: I took DigiCert']);
  const open = await toolAsk({ title: 'Which certificate for the new build?' });
  assert.equal(await submitAnswer({ kind: 'task', taskId: open }, pick), undefined);
  assert.equal(f.tasks.get(open)!.result?.summary, 'Sectigo OV');
});

test('3.1.32: "Done" on a plain to-do its agent already ended says what stands; the person\'s own Done says nothing', async () => {
  const add = () => f.tasks.create({ title: 'Call the notary', assigneeKind: 'human', createdBy: 'ag_tom' }).id;
  const tap = async (id: string) => overBefore(await rpc.call('tasks.finish', { id, clientId: `tap-${id}` }));
  const [ended, withdrawn, open] = [add(), add(), add()];
  f.tasks.finish(ended, { status: 'done', summary: 'The notary called back' }, 'ag_tom');
  f.tasks.finish(withdrawn, { status: 'dropped', summary: 'Not needed' }, 'ag_tom');
  assert.equal(await tap(ended), 'The notary called back');
  assert.match(String(await tap(withdrawn)), /Not needed/);
  assert.equal(await tap(open), undefined);
  assert.equal(f.tasks.get(open)!.status, 'done');
  assert.match(read('tasks/TodoWidget.tsx'), /const stands = view && overBefore\(view\);\s+if \(stands !== undefined\) pushToast\(/);
});

test('3.1.32: a jump to a part\'s drawn start waits while its room\'s task is not here yet, and ends once it is', () => {
  assert.equal(startOnItsWay(startIdOf('1.1.4'), false), true);
  assert.equal(startOnItsWay(startIdOf('1.1.4'), true), false);
  assert.equal(startOnItsWay('m_1', false), false, 'a real line does not come with the task');
  assert.match(read('chat/MessageList.tsx'), /if \(!startOnItsWay\(messageId, held\)\) focusMessage\.value = null;/);
});

test('the card of a tool ask says who asks, the whole question and its context; the block under it does not repeat them', async () => {
  const id = await toolAsk();
  const task = f.tasks.get(id)!;
  assert.equal(isAskTask(task), true, 'someone else\'s open to-do with a widget: an ask');
  const view = askView(task, names);
  assert.equal(view.question, QUESTION);
  assert.equal(view.context, NOTES);
  assert.equal(view.from, 'Tom');
  assert.equal(view.line?.conversationId, task.parentId ?? task.id, 'its line stands in its room (a tool ask names no chat)');
  assert.equal(startOf(task, task.parentId ?? task.id), null, 'so the asker\'s line is the room\'s start – no second one');
  const shown = shownBlock(view.block!, view);
  assert.equal(shown.question, undefined, 'the card says the question once');
  assert.deepEqual(shown.options, view.block!.options, 'the answers stay');
  assert.equal((shown.options as unknown[]).length, 2);
  assert.equal(answersInPlace(view.block), true, 'a choice answers in a list row');
  const field = { name: 'when', label: 'When?' };
  assert.equal(answersInPlace({ type: 'form', fields: [field] }), true, 'one field too');
  assert.equal(answersInPlace({ type: 'form', fields: [field, field] }), false, 'several fields open in the chat');
  assert.equal(shownBlock({ type: 'choice', question: 'Other?', why: 'The old host ends on Friday.' }, { question: QUESTION, context: 'Note. The old host ends on Friday.' }).why, undefined, 'a why the context holds goes');
  // Not asks: the person's own reminder, an answered one, a mini-app.
  assert.equal(isAskTask({ ...task, widget: { type: 'timer', label: 'Stretch' } }), false);
  assert.equal(isAskTask({ ...task, status: 'done' }), false);
  assert.equal(isAskTask({ ...task, createdBy: HUMAN_ID }), false);
  assert.equal(isAskTask({ ...task, widget: { type: 'app', messageId: 'm1', index: 0 } as never }), false);
  // The card itself (source): the whole question, the context folded with "Show all", the block never bare.
  const card = read('blocks/AskCard.tsx');
  assert.match(card, /<p class="ask-card-q">\{view\.question\}<\/p>/);
  assert.doesNotMatch(card, /question\.slice|oneLine\(view\.question/, 'never cut');
  assert.match(card, /<Markdown text=\{props\.text\} \/>/);
  assert.match(card, /'Show all'/);
  assert.match(card, /<AskBlock block=\{shownBlock\(view\.block, view\)\} target=\{target\} authorId=\{view\.fromId\}/);
  assert.match(card, /\{view\.from\} asks/);
  assert.match(card, /openTask\(about\.id\)/, 'about which task – a click opens it (its chat)');
  // 17.12.2026: the card reads as one card – byline, the question as its title, then the options under it, no second box.
  assert.ok(card.indexOf('ask-card-by') < card.indexOf('ask-card-q') && card.lastIndexOf('ask-card-q') < card.indexOf('<AskBlock block'), 'byline, then the title, then the answers');
  const css = read('styles/tasks-detail.css');
  assert.match(css, /\n\.ask-card-q \{[^}]*font-weight: 600/, 'the question is the title: bold');
  assert.match(css, /\n\.ask-card > \.ask-block \{ padding: 0; background: none; \}/, 'the options sit in the card, not in a box of their own');
  assert.doesNotMatch(read('styles/held-step.css'), /\.held-step \.ask-block/, 'one rule for the list row and the held step');
  const code = (file: string) => read(file).split('\n').filter((line) => !line.trimStart().startsWith('//')).join('\n');
  for (const file of ['blocks/AskBlock.tsx', 'blocks/AskCard.tsx', 'tasks/TodoWidget.tsx']) assert.doesNotMatch(code(file), /\bbare\b/, `${file}: no bare variant`);
});

test('an open task is the chat\'s own view: the whole composer – the "+" menu, no model cell (a chat carries no model choice)', async () => {
  const composer = read('chat/Composer.tsx');
  assert.doesNotMatch(composer, /slim/);
  assert.doesNotMatch(composer, /ModelChip/, 'no model cell in any chat');
  assert.match(composer, /<PlusMenu chat=\{chat\} actions=\{\{[^]*makeTask: \(\) => void makeTask\(\),[^]*\.\.\.record\.actions,/);
  assert.match(composer, /<div class="composer-area">/);
  assert.match(read('chat/ChatView.tsx'), /<Composer chat=\{chat\} \/>/);
  assert.match(read('tasks/TaskChat.tsx'), /return <ChatView key=\{room\} conversationId=\{room\} \/>;/, 'no second layout');
  assert.doesNotMatch(read('styles/composer.css'), /\.slim/);
  const work = f.tasks.create({ title: 'Cut the launch video', assigneeKind: 'agent', assigneeId: 'ag_tom', createdBy: HUMAN_ID });
  const room = await owner.call<ConversationSummary>('chats.thread', { taskId: work.id });
  assert.equal(room.task, true);
  const line = await owner.call<Message>('messages.send', { conversationId: room.id, body: 'Keep it under a minute, please.' });
  assert.equal('modelHint' in line.meta, false, 'the room\'s line carries no model tag');
});

/** A task row as the window holds it, for the start rule. */
function row(over: Record<string, unknown> = {}) {
  return {
    id: 'tk_1', kind: 'todo' as const, title: 'Water the plants', notes: '', status: 'open' as const, assigneeKind: 'human' as const,
    createdBy: HUMAN_ID, createdAt: 1_000, ...over,
  } as Parameters<typeof startOf>[0];
}

test('the start message: the person\'s words on their side, an agent\'s title, notes and Done when, files, the own to-do\'s tool; none for an ask\'s line or a part', () => {
  const own = startOf(row(), 'tk_1');
  assert.deepEqual(own && { own: own.own, body: own.body, tool: own.tool, at: own.at }, { own: true, body: 'Water the plants', tool: true, at: 1_000 }, 'the person made it: their bubble with its tool');
  const agents = startOf(row({ createdBy: 'ag_tom', assigneeKind: 'agent', assigneeId: 'ag_tom', notes: 'Cut it to 60 s.', doneWhen: 'It is online' }), 'tk_1');
  assert.equal(agents?.own, false);
  assert.equal(agents?.authorId, 'ag_tom', 'on the left, with Tom\'s name');
  assert.equal(agents?.body, 'Water the plants\n\nCut it to 60 s.\n\n**Done when:** It is online');
  assert.equal(agents?.tool, false, 'not the person\'s: no tool');
  assert.equal(startOf(row({ createdBy: 'ag_tom', messageId: 'm_ask', conversationId: 'tk_1' }), 'tk_1'), null, 'an ask whose line is in the room: that line is the start');
  assert.equal(startOf(row({ createdBy: 'ag_tom', messageId: 'm_ask' }), 'tk_1'), null, 'a tool ask names no chat: its line is in its room too');
  assert.equal(startOf(row({ createdBy: 'ag_tom', messageId: 'm_ask', conversationId: 'ch_other' }), 'tk_1')?.tool, true, 'an ask asked in a chat: its start here carries its tool ("Can\'t do…" writes here)');
  assert.equal(startOf(row({ parentId: 'tk_0', assigneeKind: 'agent', assigneeId: 'ag_tom' }), 'tk_0'), null, 'an agent\'s part: its task\'s chat starts with its task');
  assert.equal(startOf(row({ parentId: 'tk_0', createdBy: 'ag_tom', messageId: 'm_ask' }), 'tk_0'), null, 'a person\'s part with its asker\'s line there: that line');
  assert.equal(startOf(row({ parentId: 'tk_0' }), 'tk_1')?.body, 'Water the plants');
  assert.equal(startOf(row({ parentId: 'tk_0', messageId: 'old' }), 'tk_1', [])?.tool, true, 'legacy question remains actionable in the new room');
  const files = [{ fileId: 'f1', name: 'brief.pdf', mime: 'application/pdf', size: 10 }];
  assert.deepEqual(startOf(row({ files }), 'tk_1')?.files, files, 'the task\'s files as attachments');
  assert.equal(startOf(row({ status: 'done' }), 'tk_1')?.tool, false, 'a finished to-do: its words, no tool');
  // A security request (runtime tasks/approval-todo.ts): the system's ask, with its widget and no chat line.
  const security = { createdBy: 'system', widget: { type: 'approve', question: 'Run it?' } };
  assert.equal(startOf(row({ ...security, status: 'done' }), 'tk_1')?.tool, true, 'an answered security request has no answer line: its tool stays and says it');
  assert.equal(startOf(row({ ...security, status: 'dropped' }), 'tk_1')?.tool, true, 'a declined one too');
  assert.equal(startOf(row({ ...security, status: 'done', messageId: 'm_ask', conversationId: 'ch_other' }), 'tk_1')?.tool, false, 'an answered ask asked in a chat: its line there says the answer');
  assert.equal(startOf(row({ kind: 'quest' }), 'tk_1')?.tool, false, 'a task with parts: no tool');
  // 07.12.2026: the room holds the maker's words (a line typed on the Tasks page) – no second bubble of them.
  const typed = { kind: 'text' as const, authorKind: 'human' as const, authorId: HUMAN_ID, taskId: 'tk_1', state: 'final' as const, createdAt: 1_001 };
  const handedOn = { ...typed, kind: 'status' as const, createdAt: 1_000 };
  const stands = startOf(row({ files }), 'tk_1', [typed]);
  assert.deepEqual(stands && { body: stands.body, files: stands.files, tool: stands.tool }, { body: '', files: [], tool: true }, 'only the own to-do\'s tool stays');
  assert.equal(startOf(row({ status: 'done' }), 'tk_1', [typed]), null, 'nothing more to draw: the stored line is the start');
  assert.equal(startOf(row({ status: 'done' }), 'tk_1', [handedOn, typed]), null, 'a system line before the words is nobody\'s words');
  assert.equal(startOf(row({ status: 'done' }), 'tk_1', [{ ...typed, authorKind: 'agent' as const, authorId: 'ag_tom' }])?.body, 'Water the plants', 'another\'s first line: the start stays');
  assert.equal(startOf(row({ status: 'done' }), 'tk_1', [{ ...typed, taskId: 'tk_9' }])?.body, 'Water the plants', 'a line of another task: the start stays');
  // Drawn as a message of the list (source): first, once the room's first line is loaded; the task's menu on it.
  const list = read('chat/MessageList.tsx');
  assert.match(list, /\{room && start === 0 && complete && <TaskStart taskId=\{conversationId\} roomId=\{conversationId\} lines=\{list\} \/>\}\n\s+\{nodes\}/);
  const start = read('chat/TaskStart.tsx');
  assert.match(start, /<MessageBody message=\{asMessage\(/, 'the chat\'s own message body');
  assert.match(start, /<AttachmentList attachments=/);
  assert.match(start, /useContextMenu\(\(\) => \(task \? menuOfTask\(task\) : \[\]\)/);
});

test('22.12.2026: a person\'s part without a line of its own is read and answered in its task\'s chat, where it was made', async () => {
  const quest = f.tasks.create({ kind: 'quest', title: 'Bakery website', assigneeKind: 'agent', assigneeId: 'ag_tom', createdBy: HUMAN_ID });
  const lines = () => f.chats.messages(quest.id, { limit: 50 });
  const starts = () => partStarts(f.tasks.get(quest.id)!.steps, quest.id, lines());
  // One person gives it to a person: no agent asks, so only the "Part: …" status line names it.
  const given = f.tasks.create({ title: 'Pick the photos', notes: 'Ten are enough.\n\nThe folder is on the big drive.', parentId: quest.id, assigneeKind: 'human', createdBy: HUMAN_ID });
  assert.equal(f.tasks.get(given.id)!.messageId, undefined, 'no line of its own');
  const start = startOf(f.tasks.get(given.id)!, quest.id, lines());
  assert.equal(start?.body, 'Pick the photos\n\nTen are enough.\n\nThe folder is on the big drive.', 'every word of it');
  assert.equal(start?.tool, true, 'with its Done');
  assert.deepEqual(starts(), [{ id: given.id, at: given.createdAt }]);
  // An agent's ask has its line in the room, an agent's part is the agents' work: neither is drawn a second time.
  const logo = await toolAsk({ quest: quest.id, title: 'Which logo goes on the bakery website?', notes: 'Both drafts are ready; I build the header with the one you pick today: blue matches the van, red the shop sign.', ask: { type: 'choice', options: ['Blue', 'Red'] } });
  f.tasks.create({ title: 'Write the texts', parentId: quest.id, assigneeKind: 'agent', assigneeId: 'ag_tom', createdBy: 'ag_tom' });
  assert.deepEqual(starts().map((item) => item.id), [given.id]);
  const room = await owner.call<ConversationSummary>('chats.thread', { taskId: logo });
  assert.equal(room.id, logo);
  const reply = await owner.call<Message>('messages.send', { conversationId: room.id, body: 'Which is clearer?' });
  const reopened = await owner.call<ConversationSummary>('chats.thread', { taskId: logo });
  const own = f.chats.messages(reopened.id, { limit: 50 });
  assert.ok(own.some(line => line.id === f.tasks.get(logo)!.messageId));
  assert.ok(own.some(line => line.id === reply.id));
  assert.ok(!own.some(line => line.body.includes('Write the texts')));
  assert.ok(!lines().some(line => line.id === reply.id));
  assert.equal(startOf(f.tasks.get(logo)!, logo, own), null, 'no duplicate question');
  // Typed into the task's chat with a time of its own: the words are a message there, the tool stands at them.
  await owner.call('tasks.addLine', { text: 'Call the baker\nAsk for the logo.', quest: quest.id, slotAt: Date.now() + 3_600_000, clientId: 'up_typedpart' });
  const typed = f.tasks.get(quest.id)!.steps.find((part) => part.title === 'Call the baker')!;
  const personal = f.chats.messages(typed.id, { limit: 50 });
  const words = personal.find((line) => line.taskId === typed.id && line.kind === 'text')!;
  const drawn = startOf(f.tasks.get(typed.id)!, typed.id, personal);
  assert.deepEqual(drawn && { body: drawn.body, tool: drawn.tool, at: drawn.at }, { body: '', tool: true, at: words.createdAt }, 'no second bubble of the words');
  // Done: the words stay readable, the tool goes.
  f.tasks.finish(given.id, { status: 'done', summary: 'Done' }, HUMAN_ID);
  const over = startOf(f.tasks.get(given.id)!, quest.id, lines());
  assert.deepEqual(over && { body: over.body, tool: over.tool }, { body: start!.body, tool: false });
});

test('22.12.2026: a task is only a chat – its details keep the time, "Only me" and who started it; no parts, no owners, no buttons', () => {
  assert.match(read('chat/ChatDetails.tsx'), /<div class="chat-details">\n\s+\{chat\.task && <TaskFacts roomId=\{chat\.id\} \/>\}/, 'first, above the chat\'s own sections');
  const facts = read('tasks/TaskFacts.tsx');
  for (const piece of ['<TimeField', 'Only me', 'Started by']) assert.ok(facts.includes(piece), `the facts: ${piece}`);
  assert.doesNotMatch(facts, /<TodoWidget|\.steps|<Actions|menuOfTask|<Markdown/, 'what the agents do step by step is theirs');
  // The task opens on its chat, and a panel an older version left open there is closed.
  const room = read('tasks/TaskChat.tsx');
  assert.match(room, /useLayoutEffect\(\(\) => \{ if \(room\) setChatPanel\(room, null\); \}, \[room\]\);/);
  assert.doesNotMatch(room, /setChatPanel\([^)]*'details'/);
  // What the panel offered has its place in the chat: the menu in the header, Done and a part's menu at the to-do's line.
  assert.match(read('chat/ChatHeader.tsx'), /menu: \[\.\.\.menuOfTask\(task\), \.\.\.feedback\]/);
  assert.match(read('chat/MessageItem.tsx'), /<TodoLine message=\{message\} \/>/);
  const line = read('tasks/TodoLine.tsx');
  for (const piece of ['<TodoWidget', 'whenOf(', 'menuOfTask(task)']) assert.ok(line.includes(piece), `the to-do's line: ${piece}`);
  const css = read('styles/tasks-detail.css');
  assert.doesNotMatch(css, /\.task-detail|\.detail-(top|head|body|fold|meta|title|quest|missing)\b/, 'the old view\'s rules went');
  assert.match(css, /\.task-facts \{/);
});

test('"+ › Task" in a task\'s room makes a part of that task through tasks.addLine; in a chat a task from the chat', async () => {
  const quest = f.tasks.create({ title: 'Release 0.3.22', assigneeKind: 'agent', assigneeId: 'ag_tom', createdBy: HUMAN_ID });
  const room = await owner.call<ConversationSummary>('chats.thread', { taskId: quest.id });
  calls.length = 0;
  assert.equal(await createTaskFromText(room, 'Write the release notes'), true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'tasks.addLine', 'the one door, no tasks.create');
  assert.equal(calls[0].params.quest, quest.id, 'a part of the room\'s task');
  assert.deepEqual(calls[0].params.from, { chat: room.id });
  assert.match(String(calls[0].params.clientId), /^up_/);
  const part = f.tasks.list({ status: ['open', 'waiting'], includeSteps: true }).find((task) => task.title === 'Write the release notes');
  assert.equal(part?.parentId, quest.id, 'the runtime made it a part');
  const chat = f.chats.create({ title: 'Launch', agentIds: ['ag_tom'], createdBy: HUMAN_ID });
  calls.length = 0;
  assert.equal(await createTaskFromText({ id: chat.id }, 'Book the hall'), true);
  assert.equal(calls[0].params.quest, undefined, 'a plain chat: no quest');
  assert.deepEqual(calls[0].params.from, { chat: chat.id }, 'the chat is the task\'s origin');
  assert.equal(await createTaskFromText(room, '   '), false, 'nothing to make');
  const slash = read('chat/composer/slash.ts');
  assert.doesNotMatch(slash, /rpc\.call\('tasks\.create'/);
  assert.match(slash, /\{ name: 'task', hint: 'Create a task', needs: \['tasks\.addLine'\] \}/);
});
