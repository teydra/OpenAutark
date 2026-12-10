// A security approval request as the person's to-do (Sicher-Runde 19.11.2026): a choice with "Allow once", "Always:
// <switch>", "Always: <place>" (when the request names one) and "No", chat-free, so it stands on the Tasks page and is pushed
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
import { answerWords, closedWords, permissionLang, secureWords, type PermissionLang } from '../../shared/text/permission-words.ts';
import type { ApprovalRequest } from '../../shared/api/methods-security-mode.ts';
import type { UiBlock } from '../../shared/blocks/catalog.ts';
import type { Db } from '../db/database.ts';
import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';

const PREFIX = 'apr:';
const ANSWERS: readonly ApprovalAnswer[] = ['once', 'setting', 'place', 'decline'];

type TodoServices = Partial<Pick<RuntimeServices, 'tasks' | 'log' | 'devices' | 'settings'>>;

function langOf(s: TodoServices): PermissionLang {
  try { return permissionLang(s.settings?.get().profile.language); } catch { return 'en'; }
}

/** The PC whose rules closed it (Umzug 21.11.2026: each PC keeps its own mode; the to-do reaches every PC). */
function pcName(s: TodoServices): string {
  try { return s.devices?.self().name || 'this PC'; } catch { return 'this PC'; }
}

/** The choice the person answers. */
export function approvalWidget(request: Pick<ApprovalRequest, 'agentName' | 'sentence' | 'capability' | 'place'>, lang: PermissionLang): UiBlock {
  const answers: ApprovalAnswer[] = ['once', 'setting', ...(request.place ? ['place' as const] : []), 'decline'];
  return { type: 'choice', question: questionOf(request), options: answers.map((value) => ({ value, label: answerWords(request, value, lang) })) } as unknown as UiBlock;
}

/** The question and the to-do's title: who asks, then the plain sentence. */
export function questionOf(request: Pick<ApprovalRequest, 'agentName' | 'sentence'>): string {
  return `${request.agentName}: ${request.sentence}`;
}

/**
 * The card's own reason (08.12.2026, task 3.4.14: a tester's four held answers never named Secure mode, so the card says it
 * itself): Secure mode is the reason, and where to switch – the app's names as it shows them, with a one-tap link to
 * Settings › Security (the app's own `#` link; Markdown links in notes stay plain text in a push, tasks/give.ts).
 * Settings › Security asks "Change the mode?" before anything switches. Else the switch that is closed.
 */
export function approvalNotes(request: Pick<ApprovalRequest, 'capability'>, pc: string, bySecure: boolean, lang: PermissionLang): string {
  return bySecure ? secureWords(pc, lang) : closedWords(request.capability, pc, lang);
}

/** Makes the to-do; its id, or undefined where there is no task service (tests, a headless start before it). `bySecure`: Secure mode itself holds the step. */
export function openApprovalTodo(s: TodoServices, request: ApprovalRequest & { taskId?: string }, bySecure = false): string | undefined {
  if (!s.tasks) return undefined;
  const lang = langOf(s);
  // the client id, the widget is the runtime's, and the room that asked (tasks/create.ts CreateOptions)
  const room = request.chatId ?? request.taskId;
  const options = { clientId: `${PREFIX}${request.id}`, runtimeWidget: true, askDetail: request.detail, ...(room ? { askedIn: room } : {}), ...(request.taskId ? { askedFor: request.taskId } : {}) }; // askedFor: the work task that waits – its lists say so while this to-do is open
  const question = questionOf(request);
  const view = s.tasks.create({
    title: question.length > 300 ? `${question.slice(0, 299)}…` : question, assigneeKind: 'human', widget: approvalWidget(request, lang),
    notes: approvalNotes(request, pcName(s), bySecure, lang), createdBy: SYSTEM_ID, priority: 1,
    origin: { source: 'security', label: 'Security request' },
  }, options);
  return view.id;
}

/** Ends the to-do quietly with the answer (nothing when it is already finished or gone). */
export function closeApprovalTodo(s: TodoServices, todoId: string, answer: ApprovalAnswer, label: string): void {
  try {
    const todo = s.tasks?.get(todoId);
    if (!todo || todo.status === 'done' || todo.status === 'dropped') return;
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
