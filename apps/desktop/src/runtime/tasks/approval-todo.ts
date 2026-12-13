// A security approval request as the person's to-do (Sicher-Runde 19.11.2026): a choice with "Allow once", "Always:
// <switch>", "Always: <place>" (when the request names one) and "No" – the two "Always" behind the card's "More"
// (11.12.2026) –, chat-free, so it stands on the Tasks page and is pushed
// like every new to-do (tasks/give.ts tellGiven). It leads with one plain sentence and speaks the person's language
// (10.12.2026, shared/text/permission-words.ts); the exact step is behind "Details" (the to-do's askDetail). Made by the app itself (SYSTEM_ID, FX1 19.11.2026: the asking agent is
// named in the title, but the to-do is not its own to finish or drop) with the runtime's own widget; its client id
// `apr:<request id>` is how an answer finds the request – an agent's own to-do can never carry it. Who may answer how:
// security/rpc-guard.ts answerAs (tasks/human.ts).
// Answering it goes to the security service (security.answer) and posts no chat line; the service then ends the to-do
// quietly with the answer as its result, also when the person answered in Settings › Security.
// Owns: the to-do's shape, finding the request of a to-do, ending it. Never: decides or applies an answer (security/service.ts).

import type { RuntimeServices } from '../contracts.ts';
import type { ApprovalAnswer } from '../../shared/model/security-settings.ts';
import { answerWords, closedWords, moreWords, permissionLang, secureWords, type PermissionLang } from '../../shared/text/permission-words.ts';
import type { ApprovalRequest } from '../../shared/api/methods-security-mode.ts';
import type { UiBlock } from '../../shared/blocks/catalog.ts';
import type { Db } from '../db/database.ts';
import type { RunItem } from '../../shared/model/runs.ts';
import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { isFinished } from '../../shared/model/tasks.ts';
import { linkedPcs } from '../context/setup-facts.ts';

const PREFIX = 'apr:';
const ANSWERS: readonly ApprovalAnswer[] = ['once', 'setting', 'place', 'decline'];

type TodoServices = Partial<Pick<RuntimeServices, 'tasks' | 'log' | 'devices' | 'runs' | 'settings'>>;

function langOf(s: TodoServices): PermissionLang {
  try { return permissionLang(s.settings?.get().profile.language); } catch { return 'en'; }
}

/**
 * The PC whose rules closed it (Umzug 21.11.2026: each PC keeps its own mode; the to-do reaches every PC). The to-do's text
 * is one stored line that every device shows, so it cannot say "this" for one viewer only: while this is the person's only
 * computer the line says "your computer" (3.1.230: a tester's Linux PC showed its raw host name); with another PC linked it
 * keeps the name, which is what tells them apart. Undefined = "your computer" (permission-words.ts pcWords).
 */
function pcName(s: TodoServices): string | undefined {
  try {
    const name = s.devices?.self().name;
    return name && linkedPcs(s as RuntimeServices).length > 0 ? name : undefined; // the one rule for "other linked PCs" (context/setup-facts.ts)
  } catch { return undefined; }
}

/** The lasting answers: they stand behind the card's "More" (11.12.2026, task 24.1.16 – the card shows Allow once, No, More). */
const LASTING: ReadonlySet<ApprovalAnswer> = new Set(['setting', 'place']);

/** The choice the person answers. */
export function approvalWidget(request: Pick<ApprovalRequest, 'agentName' | 'sentence' | 'capability' | 'place'>, lang: PermissionLang): UiBlock {
  const answers: ApprovalAnswer[] = ['once', 'setting', ...(request.place ? ['place' as const] : []), 'decline'];
  const options = answers.map((value) => ({ value, label: answerWords(request, value, lang), ...(LASTING.has(value) ? { more: true } : {}) }));
  return { type: 'choice', question: questionOf(request), options, moreLabel: moreWords(lang) } as unknown as UiBlock;
}

/** The question and the to-do's title: who asks, then the plain sentence (one that already starts with the name stands alone). */
export function questionOf(request: Pick<ApprovalRequest, 'agentName' | 'sentence'>): string {
  return request.sentence.startsWith(`${request.agentName} `) ? request.sentence : `${request.agentName}: ${request.sentence}`;
}

/**
 * The card's own reason (08.12.2026, task 3.4.14: a tester's four held answers never named Secure mode, so the card says it
 * itself): Secure mode is the reason, and where to switch – the app's names as it shows them, with a one-tap link to
 * Settings › Security (the app's own `#` link; Markdown links in notes stay plain text in a push, tasks/give.ts).
 * Settings › Security asks "Change the mode?" before anything switches. Else the switch that is closed.
 */
export function approvalNotes(request: Pick<ApprovalRequest, 'capability'>, pc: string | undefined, bySecure: boolean, lang: PermissionLang): string {
  return bySecure ? secureWords(pc, lang) : closedWords(request.capability, pc, lang);
}

/** The task a journaled tasks.add result names (its JSON part; another text line may stand in front); undefined when it cannot be read. */
function addedId(item: RunItem): string | undefined {
  const content = (item.data.output as { content?: Array<{ text?: unknown }> } | undefined)?.content ?? [];
  for (const part of content) {
    if (typeof part.text !== 'string') continue;
    try { const { taskId } = JSON.parse(part.text) as { taskId?: unknown }; if (typeof taskId === 'string') return taskId; } catch { /* not the JSON part */ }
  }
  return undefined;
}

/**
 * The work a step held in a chat turn is for – such a turn has no task of its own (10.12.2026, task 24.1.16, Sara's Gerda
 * case on 0.3.44: "make yourself a task and list my Documents" – the step was held in the chat turn, and the to-do the agent
 * had just made said only "open"): the one unfinished to-do this turn added for its own agent (open, or already waiting).
 * Read from the turn's journal, not by time: split parts run beside it under the same agent id. None or several: no guess.
 */
function madeThisTurn(s: TodoServices, agentId: string, runId: string): string | undefined {
  try {
    const made = (s.runs?.items(runId) ?? []).flatMap((item) => {
      if (item.kind !== 'tool_result' || item.name !== 'tasks.add' || !item.data.ok) return [];
      const id = addedId(item);
      const task = id ? s.tasks!.get(id) : undefined;
      return task && !isFinished(task.status) && task.assigneeId === agentId && task.kind !== 'quest' ? [task.id] : [];
    });
    return new Set(made).size === 1 ? made[0] : undefined;
  } catch (error) {
    s.log?.warn('held step not linked to a to-do', { agentId, error: String(error) });
    return undefined;
  }
}

/** Makes the to-do; its id, or undefined where there is no task service (tests, a headless start before it). `bySecure`: Secure mode itself holds the step; `runId`: the turn that was held. */
export function openApprovalTodo(s: TodoServices, request: ApprovalRequest & { taskId?: string }, bySecure = false, runId?: string): string | undefined {
  if (!s.tasks) return undefined;
  const lang = langOf(s);
  // the client id, the widget is the runtime's, and the room that asked (tasks/create.ts CreateOptions)
  const room = request.chatId ?? request.taskId;
  const work = request.taskId ?? (runId ? madeThisTurn(s, request.agentId, runId) : undefined); // the work that waits – its lists say so while this to-do is open
  const options = { clientId: `${PREFIX}${request.id}`, runtimeWidget: true, askDetail: request.detail, ...(room ? { askedIn: room } : {}), ...(work ? { askedFor: work } : {}) };
  const question = questionOf(request);
  const view = s.tasks.create({
    title: question.length > 300 ? `${question.slice(0, 299)}…` : question, assigneeKind: 'human', widget: approvalWidget(request, lang),
    notes: approvalNotes(request, pcName(s), bySecure, lang), createdBy: SYSTEM_ID, priority: 1,
    origin: { source: 'security', label: 'Security request' },
  }, options);
  return view.id;
}

/** Ends the to-do quietly with the answer, or – 'ended' – because its job ended unanswered (dropped by the app, no answer recorded); nothing when it is already finished or gone. */
export function closeApprovalTodo(s: TodoServices, todoId: string, answer: ApprovalAnswer | 'ended', label: string): void {
  try {
    const todo = s.tasks?.get(todoId);
    if (!todo || todo.status === 'done' || todo.status === 'dropped') return;
    if (answer === 'ended') { s.tasks!.finish(todoId, { status: 'dropped', summary: label, quiet: true }, SYSTEM_ID); return; }
    s.tasks!.finish(todoId, { status: answer === 'decline' ? 'dropped' : 'done', summary: label, answer: { choice: answer }, quiet: true }, HUMAN_ID);
  } catch (error) {
    s.log?.warn('security request to-do not closed', { todoId, error: String(error) });
  }
}

/** The request id of an approval to-do: its client id apr:<id> (undefined for every other to-do). */
export function approvalIdOf(db: Pick<Db, 'get'>, taskId: string): string | undefined {
  let clientId: string | null | undefined;
  try { clientId = db.get<{ client_id: string | null }>('SELECT client_id FROM tasks WHERE id = ?', [taskId])?.client_id; } catch { return undefined; }
  return clientId?.startsWith(PREFIX) ? clientId.slice(PREFIX.length) : undefined;
}

/** The answer a to-do answer carries ({choice}, {value}, {choices:[…]}, a declined to-do → 'decline'). */
export function approvalAnswer(answer: unknown, declined: boolean): ApprovalAnswer | undefined {
  if (declined) return 'decline';
  const a = (answer && typeof answer === 'object' && !Array.isArray(answer) ? answer : { value: answer }) as Record<string, unknown>;
  const raw = Array.isArray(a.choices) ? a.choices[0] : a.choice ?? a.value;
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return ANSWERS.find((item) => item === value);
}
