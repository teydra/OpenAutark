// Human to-do flows of the TaskService. Agent ask blocks become to-dos only when important ("todo": true, timers –
// catalog.ts becomesTodo), idempotent per message + block index; a block "id" replaces its author's earlier open one.
// An answer stores the result, completes the to-do quietly, posts the person's own line (a click reads as what they
// picked; stored files ride on it – answer-files.ts, answer-receipt.ts) and wakes the author as for a typed line; a
// decline drops the to-do (decline.ts). "Later" moves `at`; a repeating timer's Done moves `at` to its next time (the
// author hears only the first). Every widget goes through timers.ts. A to-do needs no chat; a chat-free answer is
// stored on its row. Every ```app todo=true fence of an agent becomes a to-do (ingestApps, same key), finished by the
// app's wf.complete; its stored files ride on the answer, the rest are released (app-files.ts). In a chat with people an
// agent's ask goes to the human who wrote last. A security request's to-do is answered by the security service; one
// another PC holds is answered there. What an agent asks of a person (tasks.save) is its asker's line too, with or without
// a widget, and anchors to it (postAsk); a block with
// neither question nor context is no to-do; at start every open agent ask without a line gets one (quiet).
// Owns: those flows. Never: puts agent work on the list.

import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { APP_TODO_TITLE, appTodoWidget, appWidgetOf } from '../../shared/blocks/app-todo.ts';
import { askProblem, becomesTodo, deadlineAnswer, isImportantAsk, type UiBlock } from '../../shared/blocks/catalog.ts';
import { appTodosOf, textOutsideBlocks, uiBlocksOf } from '../../shared/blocks/parse.ts';
import { blockId } from '../../shared/blocks/validate.ts';
import type { Message } from '../../shared/model/chat.ts';
import { isFinished, ownerOf, type Task, type TaskView } from '../../shared/model/tasks.ts';
import { checkAnswer, tickRow, type DesktopTick } from '../../shared/model/task-check.ts';
import { repeatWord } from '../../shared/model/repeat.ts';
import { isHumanActor } from '../../shared/model/people.ts';
import { isPrivatePhoneCall } from '../../shared/text/chat-names.ts';
import { ringAt } from '../../shared/model/day-settings.ts';
import { dayZone, daySettings } from '../day/clock.ts';
import type { TaskService } from '../contracts.ts';
import type { FinishInput, TaskServiceImpl } from './service.ts';
import { answerText, bringsWork, oneLine } from '../../shared/blocks/answer-text.ts';
import { answerFiles, fileNames } from './answer-files.ts';
import { releaseAppFiles } from './app-files.ts';
import { askerOf, evidenceFor, postAnswer } from './answer-receipt.ts';
import { blockTodo } from './block-todo.ts';
import { askChanged, earlierTodo, otherAsk, takeAsked, type OtherAsk } from './earlier-ask.ts';
import { threadOf } from './thread.ts';
import { declineFrom, declineTodo } from './decline.ts';
import { prepareWidget } from './timers.ts';
import { isAskBlock, titleForBlock } from './widgets.ts';
import { parseWhen } from '../tools/builtin/util.ts';
import { askTarget } from '../people/ask-target.ts';
import { approvalAnswer, approvalIdOf, asksClick } from './approval-todo.ts'; // Sicher-Runde: security requests as to-dos
import { tapRefusal } from '../security/person-click.ts';
import { answerAs } from '../security/rpc-guard.ts'; // FX1 H1: who may answer how
import { refuseWaiting, relayAnswer } from '../security/answer-relay.ts'; // Umzug H2: an answer for a request another PC holds
import { currentCaller } from '../rpc/caller.ts';
import type { ApprovalAnswer } from '../../shared/model/security-settings.ts';
import type { RuntimeServices } from '../contracts.ts';
import { toTask } from '../../shared/model/from-row.ts';

const DAY_MS = 86_400_000;
/** The context a chat block's to-do keeps from its message (A3 rule 2). */
const NOTES_MAX = 1000;
/** Two Dones on a repeating to-do within this are one tap (each tap has its own clientId, and the row stays open). */
const DOUBLE_TAP_MS = 5_000;
type AnswerInput = Parameters<TaskService['answer']>[0];

/** A chat block's notes: its `why`, then the message's text outside its blocks – at most NOTES_MAX characters. */
function askNotes(block: UiBlock, around: string): string {
  const why = typeof block.why === 'string' ? block.why.trim() : '';
  const text = [why, around.trim()].filter(Boolean).join('\n\n');
  return text.length > NOTES_MAX ? `${text.slice(0, NOTES_MAX - 1).trimEnd()}…` : text;
}

type AskLineDeps = Pick<RuntimeServices, 'db' | 'chats' | 'tasks'> & Partial<Pick<RuntimeServices, 'org' | 'log'>>;

/** The ask's block id as a message's reader gives it back: a task's number 2.1.2 is read as "2-1-2" (22.12.2026: compared as written, no ask of a company with numbered tasks got its line). */
const blockIdOf = (task: Task, widget: UiBlock): string => blockId(typeof widget.id === 'string' && widget.id ? widget.id : task.id);

/** The asker's words for a to-do: its notes over the ask's block, or its title over its notes (22.12.2026, 2.1.103: a plain to-do is a line too). Undefined for a widget no message can carry. */
function askBody(task: Task): string | undefined {
  const notes = task.notes.trim();
  if (!task.widget) return [`**${task.title}**`, notes].filter(Boolean).join('\n\n');
  const id = blockIdOf(task, task.widget);
  const fence = `\`\`\`ui\n${JSON.stringify({ ...task.widget, id }, null, 2)}\n\`\`\``;
  // notes that would swallow the block (an open fence in them) stay on the to-do
  return [[notes, fence].filter(Boolean).join('\n\n'), fence].find((body) => uiBlocksOf(body).some((item) => item.block.id === id));
}

/**
 * 22.12.2026 (2.1.103): the chat is the one place a person reads a to-do, so new words of an agent for it go into the line
 * postAsk wrote (marked "edited"); a person's rename leaves the agent's words as they are. 30.12.2026 (3.1.84): a changed
 * question too. Another agent than the line's asks in a line of its own, because the answer goes to the one who asked; the
 * old line keeps its words without the question.
 */
export function renewAsk(s: AskLineDeps, before: Task, task: Task, by: string): void {
  const asked = askChanged(before, task);
  if ((!asked && before.title === task.title && before.notes === task.notes) || isHumanActor(by) || isFinished(task.status)) return;
  const line = task.messageId ? s.chats.message(task.messageId) : undefined;
  // a line the agent wrote itself keeps its words, also one that asks again in the to-do's room: a line it wrote names its level (agents/chat-line.ts markedLine), postAsk's does not
  const own = line?.taskId === task.id && line.meta.level === undefined;
  const moves = asked && task.widget !== undefined && by !== SYSTEM_ID && (!own || line?.authorId !== by);
  const body = own ? askBody(moves ? { ...before, widget: undefined } : task) : undefined;
  if (line && body) s.chats.edit(line.id, body, line.authorId);
  if (moves) postAsk(s, task.id, by, undefined, { again: true });
}

/**
 * A3 rule 1 (04.12.2026): an ask always has a line in a room. The ask `taskId` an agent made with tasks.add {ask} (a
 * person's to-do with a widget, no line yet) gets its asker's message in its room – its quest's room for a part, else its
 * own (tasks/thread.ts): the notes, then the ```ui block with an id (the to-do's own when the agent set none); a normal
 * line, not quiet – except `quiet` (04.12.2026: the repair at start, TaskWatcher.recover, gives an ask that has no line its
 * line without a push: silent). The to-do is anchored to it (messageId – the line names its room), so the one chat-block path
 * serves it: blockTodo, the answer as the person's line there (postAnswer with a chat), receipts, snooze, the
 * cards. Its message is not ingested (ingestBlocks finds the same to-do by its block id when it is). Undefined when no line
 * could be posted (logged): the to-do stays as it is and its answer still reaches the asker (answer() tries its room again).
 */
export function postAsk(s: AskLineDeps, taskId: string, by: string, runId?: string, options: { quiet?: boolean; again?: boolean } = {}): Message | undefined {
  const t = s.tasks as unknown as TaskServiceImpl;
  if (typeof t.mutate !== 'function') return undefined; // a task service without rows of its own: nothing to anchor
  try {
    const task = t.repo.get(taskId);
    if (!task || (task.messageId && !options.again) || task.assigneeKind !== 'human') return undefined;
    const body = askBody(task);
    if (!body) return undefined;
    const room = threadOf(s, task.id, by).id;
    const message = s.chats.send({ // a plain to-do's line is silent: tellGiven rings for it
      clientId: `ask:${task.id}:${by}${options.again ? `:${task.rev}` : ''}`, // cut off before the to-do names it, the repair finds this line instead of writing a second (3.1.32)
      conversationId: room, body, authorId: by, authorKind: 'agent', taskId: task.id, priority: 'normal', silent: !task.widget || options.quiet === true, ...(runId ? { runId } : {}),
      ...(options.quiet ? { deliver: false } : {}), // 22.12.2026: the repair writes every old to-do's line at once – an @name in old notes rings nobody and wakes no agent
    });
    // Only the message is kept: it names its room (the task's own or its quest's – roomOf). The row's chat stays unset – a
    // task never lives in a chat (create.ts), and one whose chat were its own room would name itself without end.
    t.emit(t.mutate(task.id, (draft) => {
      if (draft.widget) draft.widget = { ...draft.widget, id: blockIdOf(draft, draft.widget) };
      draft.messageId = message.id;
    }));
    return message;
  } catch (error) {
    s.log?.warn('the ask\'s line was not posted', { taskId, error: String(error) });
    return undefined;
  }
}

export class HumanTodos {
  private readonly t: TaskServiceImpl;
  constructor(tasks: TaskServiceImpl) { this.t = tasks; }

  ingestBlocks(message: Message, blocks: UiBlock[], indexes?: number[]): TaskView[] {
    // A question asked in a private phone call stays in its chat: a to-do is the company's to read.
    if (isPrivatePhoneCall(this.t.s.chats?.get(message.conversationId)?.settings)) return [];
    const out: TaskView[] = [];
    const zone = dayZone(this.t.s);
    let around: string | undefined; // the message's text outside its blocks, read once
    const context = () => (around ??= textOutsideBlocks(message.body));
    blocks.forEach((block, position) => {
      if (!isAskBlock(block) || block.todo === false) return;
      const index = indexes?.[position] ?? position; // parse index = the chat's blockIndex
      const clientId = `blk:${message.id}:${index}`;
      const existing = this.t.repo.byClientId(clientId);
      if (existing) { out.push(this.t.views([existing])[0]); return; }
      const title = titleForBlock(block);
      // A later block with the same "id" in the same chat replaces the open one – only the same author's.
      const previous = typeof block.id === 'string' && block.id ? this.t.repo.openByBlockId(message.conversationId, block.id, message.authorId) : undefined;
      // 04.12.2026: the same message again (an ask's own room line, tasks.add – postAsk) finds its to-do as it stands, open or answered.
      const anchored = typeof block.id === 'string' && block.id ? this.anchoredTo(message.id, block.id) : undefined;
      if (anchored) { out.push(this.t.views([anchored])[0]); return; }
      // B-078 D9: an ordinary quick reply stays in the message (blocks.answer answers it there); only an important
      // one, "todo": true or a timer becomes a to-do – and a block that updates an open to-do keeps it current.
      if (!previous && !becomesTodo(block)) return;
      // A3 rule 3: a to-do needs its question and context – without them the block is invalid (agents/repair-notes.ts tells the agent).
      if (becomesTodo(block) && askProblem(block, context())) return;
      const notes = askNotes(block, context()); // A3 rule 2: the row holds the whole ask
      if (previous) {
        const armed = prepareWidget(block, message.createdAt, message.authorId, zone);
        const updated = this.t.mutate(previous.id, draft => {
          draft.widget = armed.widget; draft.title = title; draft.messageId = message.id;
          if (notes) draft.notes = notes;
          if (armed.at !== undefined && armed.at !== draft.at) { draft.at = armed.at; delete draft.ledger.repeatFrom; } // a timer's time is the to-do's
        });
        out.push(this.t.emit(updated));
        return;
      }
      const asked = askTarget(this.t.s.db, message.conversationId, message.seq, block); // the person who wrote last, else the owner
      const view = this.t.create({
        conversationId: message.conversationId, title, ...(notes ? { notes } : {}), assigneeKind: 'human', ...(asked ? { assigneeId: asked } : {}), widget: block,
        createdBy: message.authorId, priority: isImportantAsk(block) ? 1 : 0, at: parseWhen(block.due, message.createdAt, zone),
        parentId: this.openParent(message),
      }, { anchor: message, clientId });
      out.push(view);
    });
    out.push(...this.ingestApps(message));
    return out;
  }

  /**
   * ```app todo=true fences of an agent's message → mini-app to-dos, idempotent per message +
   * parse index (create keeps the first to-do of a client id). Title from title= ('Mini-app'),
   * reason from reason= ('taste'); the widget is the runtime's own (not validated as a block).
   * A fence that cannot become one is logged and skipped (own savepoint): it never fails the turn.
   */
  ingestApps(message: Message): TaskView[] {
    if (message.authorKind !== 'agent' || message.meta?.via === 'bridge') return [];
    const out: TaskView[] = [];
    for (const { index, attrs } of appTodosOf(message.body)) {
      try {
        const asked = askTarget(this.t.s.db, message.conversationId, message.seq);
        out.push(this.t.s.db.tx(() => this.t.create({
          conversationId: message.conversationId, title: attrs.title?.trim() || APP_TODO_TITLE, assigneeKind: 'human', ...(asked ? { assigneeId: asked } : {}),
          // Task.widget is still typed UiBlock; the stored value is an AppTodoWidget (shared/model/tasks.ts).
          widget: appTodoWidget(message.id, index, attrs) as unknown as UiBlock,
          createdBy: message.authorId, parentId: this.openParent(message),
        }, { anchor: message, clientId: `blk:${message.id}:${index}`, runtimeWidget: true })));
      } catch (error) {
        this.t.s.log?.warn('mini-app to-do failed', { messageId: message.id, index, error: String(error) });
      }
    }
    return out;
  }

  /** The person's to-do of block id `blockId` anchored to message `messageId` (as tasks/block-todo.ts reads it), open or finished. */
  private anchoredTo(messageId: string, blockId: string): Task | undefined {
    const row = this.t.s.db.get<Record<string, unknown>>(
      `SELECT * FROM tasks WHERE message_id = ? AND assignee_kind = 'human' AND json_extract(widget, '$.id') = ? ORDER BY created_at DESC LIMIT 1`,
      [messageId, blockId]);
    return row ? toTask(row) : undefined;
  }

  /** The open top task of the task the message is about (a part's line: its top task's, P4): a to-do from its blocks becomes a part of it. */
  private openParent(message: Message): string | undefined {
    const about = message.taskId ? this.t.repo.get(message.taskId) : undefined;
    const parent = about?.parentId ? this.t.repo.get(about.parentId) : about;
    return parent && !isFinished(parent.status) && !parent.parentId ? parent.id : undefined;
  }

  /** Called inside the desktop check's write transaction. Even creating a missing answer room must wait for commit. */
  prepareTick(task: Task, row: DesktopTick, by: string, readOn?: string): { input: FinishInput; post?: () => void } {
    const s = this.t.s;
    if (by !== HUMAN_ID || task.assigneeKind !== 'human' || ownerOf(task) !== by) {
      throw new WorkforceError('forbidden', 'Only your own to-dos can be checked.');
    }
    const current = tickRow(task);
    if (task.kind !== 'todo' || (task.status !== 'open' && task.status !== 'waiting')
        || row.id !== current.id || row.rev !== current.rev || row.at !== current.at || row.repeat !== current.repeat
        || row.repeatFrom !== current.repeatFrom || row.doneCount !== current.doneCount
        || (current.repeat !== null && (current.at === null || !repeatWord(current.repeat)))) {
      throw new WorkforceError('conflict', 'This to-do changed. Refresh and try again.');
    }
    const check = checkAnswer(task);
    // Other people's non-timer widgets are ask cards on the Tasks page.
    if (!check || (task.widget && task.widget.type !== 'timer' && task.createdBy !== by) || approvalIdOf(s.db, task.id)) {
      throw new WorkforceError('forbidden', 'Open this to-do to answer it.');
    }
    if (!task.widget && !askerOf(s, task)) return { input: { status: 'done', summary: 'Done' } };
    if (this.doubleTap(task, by)) throw new WorkforceError('conflict', 'Already checked.');
    const input = { by, readOn, clientId: row.clientId, answer: check.answer ?? { done: true } };
    const { message, blockKey, room } = this.answerTarget(input, task);
    const answer = this.prepareAnswer(input, task, message, blockKey);
    return { input: answer.finishInput(), post: () => answer.post(room()) };
  }

  private doubleTap(task: Task, by: string): boolean {
    return Boolean(task.ledger.repeat && by !== SYSTEM_ID && this.t.s.clock.now() - (task.ledger.answeredAt ?? 0) < DOUBLE_TAP_MS);
  }

  private answerTarget(input: AnswerInput, task?: Task) {
    const messageId = input.messageId ?? task?.messageId;
    const message = messageId ? this.t.s.chats.message(messageId) : undefined;
    const id = task?.widget?.id;
    const blockKey = typeof id === 'string' && id ? id
      : messageId && input.blockIndex !== undefined ? `${messageId}:${input.blockIndex}` : task?.id ?? messageId!;
    const room = () => message?.conversationId ?? task?.conversationId ?? (task ? this.askRoom(task, input.by) : undefined);
    return { message, blockKey, room };
  }

  answer(given: AnswerInput): TaskView | undefined {
    const s = this.t.s;
    const { answer: said, asked } = takeAsked(given.answer);
    const input: AnswerInput = { ...given, answer: said };
    let task: Task | undefined = input.taskId ? this.t.repo.get(input.taskId) : undefined;
    if (!task && input.messageId && input.blockIndex !== undefined) task = blockTodo(s, input.messageId, input.blockIndex) ?? earlierTodo({ chats: s.chats, tasks: this.t.repo }, input.messageId);
    if (input.taskId && !task) throw new WorkforceError('not_found', 'To-do not found.', { details: { taskId: input.taskId } });
    if (!task && !input.messageId) throw new WorkforceError('bad_request', 'An answer needs a taskId or a messageId.');
    const other = task ? otherAsk(task, said, asked, input.by) : undefined; // 30.12.2026: given to a question that changed since (earlier-ask.ts)
    const late = other?.known === true && bringsWork(other.block, said);
    if (task && isFinished(task.status) && task.result?.answer !== undefined && !late) return this.t.views([task])[0]; // a second tap, or another device's: the first answer stands
    if (task && this.doubleTap(task, input.by)) return this.t.views([task])[0]; // a repeating one stays open: the same tap again, not the next round
    const approval = task ? approvalIdOf(s.db, task.id) : undefined; // a security request: its answer goes to the service, no chat line
    if (task && approval) return this.answerApproval(task, approval, approvalAnswer(input.answer, declineFrom(input, task) !== undefined));
    const { message, blockKey, room } = this.answerTarget(input, task);
    // The message's own chat (P6); an agent's ask whose line could not be posted (the start's repair, watch.ts recover, tries
    // again) answers into its own room (A3 rule 1); B-054: none for the person's own chat-free to-do.
    const conversationId = room();
    if (!task && !message) throw new WorkforceError('not_found', 'Message not found.');
    const block = other ? other.block : task?.widget;
    // "Can't do this…" (F06): the to-do is cancelled and its author hears why (tasks/decline.ts);
    // the entry point decides – a mini-app's own data never declines (declineFrom).
    const declined = declineFrom(input, task);
    if (declined) {
      const cancelled = declineTodo(this.t, { task, message, conversationId, blockKey, by: input.by, clientId: input.clientId, readOn: input.readOn }, declined);
      releaseAppFiles(s, block, []); // a mini-app's stored takes go to the clean-up
      return cancelled;
    }
    // 22.12.2026: its agent ended it itself – the tap gets what stands, with no late "Done" line and no wake; what the person
    // typed, filled in or recorded still reaches the agent as their line (3.1.32).
    const ended = task && isFinished(task.status) ? this.t.views([task])[0] : undefined;
    if (ended && !bringsWork(block, input.answer)) {
      releaseAppFiles(s, block, []);
      return ended;
    }
    if (task && other) { this.postOther(input, task, other, conversationId); return this.t.views([task])[0]; }
    const answer = this.prepareAnswer(input, task, message, blockKey);
    const view = task && !ended ? this.t.finish(task.id, answer.finishInput(), input.by) : ended;
    answer.post(conversationId);
    return view;
  }

  /** An answer to another question than the open one: the person's line to the agent that asked it; the to-do stays as it is. */
  private postOther(input: AnswerInput, task: Task, other: OtherAsk, room?: string): void {
    const s = this.t.s;
    const message = other.messageId ? s.chats.message(other.messageId) : undefined;
    const files = answerFiles(s, input.answer, other.block);
    const text = answerText(other.block, input.answer, fileNames(files));
    postAnswer({ ...s, tasks: this.t }, { conversationId: message?.conversationId ?? room, text, summary: oneLine(text), question: other.question, by: input.by, message, task, blockKey: other.key, receiptKey: other.key, clientId: input.clientId, readOn: input.readOn, files, wake: true });
  }

  private prepareAnswer(input: AnswerInput, task: Task | undefined, message: Message | undefined, blockKey: string) {
    const s = this.t.s;
    const block = task?.widget;
    // A block without a to-do ("todo": false) is read from its message, so its line says what was picked too.
    const asked = block ?? (message && input.blockIndex !== undefined ? uiBlocksOf(message.body).find((item) => item.index === input.blockIndex)?.block : undefined);
    const files = answerFiles(s, input.answer, asked); // stored files only: attached to the person's line
    const picked = answerText(asked, input.answer, fileNames(files)); // the person's line: what they picked, in full
    const summary = oneLine(picked);
    const text = input.by === SYSTEM_ID && asked?.deadline // tasks/due.ts: the deadline answered it
      ? `No answer by the deadline, so the recommended option counts: ${picked}. Reply here to change it.` : picked;

    let receiptKey = blockKey;
    let first = true;
    if (task?.ledger.repeat) { // done for now (service.ts nextRound): each Done has its own receipt, the author wakes on the first
      const count = (task.ledger.doneCount ?? 0) + 1;
      first = count === 1;
      receiptKey = `${blockKey}@${count}`;
    }
    const post = (conversationId?: string) => {
      const question = asked ? titleForBlock(asked) : task?.title;
      postAnswer({ ...s, tasks: this.t }, { conversationId, text, summary, question, by: input.by, message, task, blockKey, receiptKey, clientId: input.clientId, readOn: input.readOn, files, wake: first });
      releaseAppFiles(s, block, files.map((file) => file.attachment.fileId));
    };
    const finishInput = (): FinishInput => ({ status: 'done', summary, evidence: evidenceFor(summary, files, input.answer), answer: input.answer });
    return { finishInput, post };
  }

  /**
   * The room an agent's message-less ask is answered in: its own (a part's: its top task's – tasks/thread.ts), made now;
   * undefined for a to-do no agent asked, or when the room cannot be made (postAnswer's chat-free branch, the fallback).
   */
  private askRoom(task: Task, by: string): string | undefined {
    if (task.messageId || !askerOf(this.t.s, task)) return undefined;
    try { return threadOf({ ...this.t.s, tasks: this.t }, task.id, by).id; } catch (error) {
      this.t.s.log?.warn('the ask\'s room was not made', { taskId: task.id, error: String(error) });
      return undefined;
    }
  }

  /** Sicher-Runde: the person's answer to a security request (tasks/approval-todo.ts); the service ends the to-do. */
  private answerApproval(task: Task, requestId: string, answer: ApprovalAnswer | undefined): TaskView {
    if (!answer) throw new WorkforceError('bad_request', 'Answer with one of the request\'s options.');
    const security = (this.t.s as Partial<Pick<RuntimeServices, 'security'>>).security;
    if (!security) throw new WorkforceError('unavailable', 'Security requests are not available.');
    const given = answerAs(currentCaller()?.scope, answer); // FX1 H1: a to-do-only phone's 'Always …' counts as 'once'
    // the PC that holds the request hears no session with a relayed answer (answer-relay.ts), so the click is looked at here
    const refused = given !== 'decline' && asksClick(task) ? tapRefusal(currentCaller()?.scope) : undefined;
    if (refused) throw new WorkforceError('forbidden', refused);
    try { security.answer(requestId, given); } catch (error) {
      if (!(error instanceof WorkforceError) || error.code !== 'not_found') throw error;
      const drop = () => { const now = this.t.repo.get(task.id); if (now && !isFinished(now.status)) this.t.finish(task.id, { status: 'dropped', summary: 'No longer waiting', quiet: true, answer: { choice: given } }, HUMAN_ID); };
      // Umzug 21.11.2026 (H2): the request is held on the PC that asked – the answer goes there (security/answer-relay.ts)
      const relayed = isFinished(task.status) ? 'none' : relayAnswer(this.t.s as RuntimeServices, requestId, given, drop);
      refuseWaiting(relayed);
      if (relayed === 'none') drop(); // answered elsewhere or gone
    }
    return this.t.views([this.t.require(task.id)])[0];
  }

  /**
   * "Later": the to-do (by id, or the to-do of a chat block) moves to `until` – its `at`, so it rings then; no receipt,
   * nobody woken (the person's Undo takes it back).
   */
  snooze(ref: string | { messageId: string; blockIndex: number }, until: number): TaskView {
    const s = this.t.s;
    const found = typeof ref === 'string' ? this.t.repo.get(ref) : blockTodo(s, ref.messageId, ref.blockIndex);
    if (!found) throw new WorkforceError('not_found', 'To-do not found.');
    const task = found;
    const id = task.id;
    if (task.assigneeKind !== 'human') throw new WorkforceError('bad_request', 'Only to-dos can be snoozed.');
    if (isFinished(task.status)) throw new WorkforceError('conflict', 'This to-do is already finished.');
    const now = s.clock.now();
    if (!Number.isFinite(until) || until < now + 60_000 || until > now + 30 * DAY_MS) throw new WorkforceError('bad_request', 'Snooze for at least a minute and at most 30 days.');
    const repeatFrom = task.ledger.repeat ? task.ledger.repeatFrom ?? task.at : undefined; // the rounds keep their clock time
    // 16.12.2026: a card's deadline holds – "Later" reminds before it and never goes past it (an overdue one answers now)
    const end = deadlineAnswer(task.widget) ? Date.parse(String(task.widget!.deadline)) : undefined;
    return this.t.update(id, { at: end ? Math.min(until, Math.max(end, now)) : until, repeatFrom }, HUMAN_ID);
  }

  /** "Stop repeating": the repeating to-do ends and is done. */
  stopRepeating(id: string, by: string): TaskView {
    const task = this.t.require(id);
    if (task.assigneeKind !== 'human' || !task.ledger.repeat) throw new WorkforceError('bad_request', 'This to-do does not repeat.');
    this.t.mutate(id, (draft) => {
      draft.ledger = { ...draft.ledger, repeat: undefined };
      if (draft.widget?.type === 'timer') { const { repeat: _ended, ...widget } = draft.widget; draft.widget = widget as UiBlock; }
    });
    return this.t.finish(id, { status: 'done', summary: 'Stopped repeating', evidence: [{ kind: 'note', label: 'Stopped repeating' }] }, by);
  }


}
