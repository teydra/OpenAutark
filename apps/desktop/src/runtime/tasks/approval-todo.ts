// A security approval request as the person's to-do (Sicher-Runde 19.11.2026): a choice with "Allow once", "Always:
// <switch>", "Always: <place>" (when the request names one) and "Decline", chat-free, so it stands on the Tasks page and is pushed
// like every new to-do (tasks/give.ts tellGiven). Made by the app itself (SYSTEM_ID, FX1 19.11.2026: the asking agent is
// named in the title, but the to-do is not its own to finish or drop) with the runtime's own widget; its client id
// `apr:<request id>` is how an answer finds the request – an agent's own to-do can never carry it. Who may answer how:
// security/rpc-guard.ts answerAs (tasks/human.ts).
// Answering it goes to the security service (security.answer) and posts no chat line; the service then ends the to-do
// quietly with the answer as its result, also when the person answered in Settings › Security.
// Owns: the to-do's shape, finding the request of a to-do, ending it. Never: decides or applies an answer (security/service.ts).

import type { RuntimeServices } from '../contracts.ts';
import type { ApprovalAnswer } from '../../shared/model/security-settings.ts';
import { SECURITY_LABELS } from '../../shared/model/security-settings.ts';
import type { ApprovalRequest } from '../../shared/api/methods-security-mode.ts';
import type { UiBlock } from '../../shared/blocks/catalog.ts';
import type { Db } from '../db/database.ts';
import type { RunItem } from '../../shared/model/runs.ts';
import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { isFinished } from '../../shared/model/tasks.ts';

const PREFIX = 'apr:';
const ANSWERS: readonly ApprovalAnswer[] = ['once', 'setting', 'place', 'decline'];

type TodoServices = Partial<Pick<RuntimeServices, 'tasks' | 'log' | 'devices' | 'runs'>>;

/** The PC whose rules closed it (Umzug 21.11.2026: each PC keeps its own mode; the to-do reaches every PC). */
function pcName(s: TodoServices): string {
  try { return s.devices?.self().name || 'this PC'; } catch { return 'this PC'; }
}

/** The choice the person answers. */
export function approvalWidget(request: Pick<ApprovalRequest, 'agentName' | 'summary' | 'capability' | 'place'>): UiBlock {
  const options = [
    { value: 'once', label: 'Allow once' },
    { value: 'setting', label: `Always: ${SECURITY_LABELS[request.capability]}` },
    ...(request.place ? [{ value: 'place', label: `Always: ${request.place.value}` }] : []),
    { value: 'decline', label: 'Decline' },
  ];
  return { type: 'choice', question: questionOf(request), options } as unknown as UiBlock;
}

/** The question: a new site (web 'chosen', 25.11.2026) in its own words, everything else as "<agent>: <step>". */
export function questionOf(request: Pick<ApprovalRequest, 'agentName' | 'summary' | 'capability' | 'place'>): string {
  if (request.capability === 'web' && request.place?.kind === 'site') return `${request.agentName} wants to open ${request.place.value} for the first time. Allow this site?`;
  return `${request.agentName}: ${request.summary}`;
}

/**
 * The card's own reason (08.12.2026, task 3.4.14: a tester's four held answers never named Secure mode, so the card says it
 * itself): Secure mode is the reason, and where to switch – the labels as the app shows them, with a one-tap link to
 * Settings › Security (the app's own `#` link; Markdown links in notes stay plain text in a push, tasks/give.ts).
 * Settings › Security asks "Change the mode?" before anything switches.
 */
export function secureNotes(pc: string): string {
  return `Secure mode is on for ${pc}, so Autark asks you first. In Trust AI mode the team does this alone – change it in [Settings › Security](#/settings/security).`;
}

/** The notes of an approval to-do: Secure mode's reason when Secure mode holds the step, else the switch that is closed. */
export function approvalNotes(request: Pick<ApprovalRequest, 'capability'>, pc: string, bySecure: boolean): string {
  return bySecure ? secureNotes(pc) : `${SECURITY_LABELS[request.capability]} is closed on ${pc} until you answer.`;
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
  // the client id, the widget is the runtime's, and the room that asked (tasks/create.ts CreateOptions)
  const room = request.chatId ?? request.taskId;
  const work = request.taskId ?? (runId ? madeThisTurn(s, request.agentId, runId) : undefined); // the work that waits – its lists say so while this to-do is open
  const options = { clientId: `${PREFIX}${request.id}`, runtimeWidget: true, ...(room ? { askedIn: room } : {}), ...(work ? { askedFor: work } : {}) };
  const view = s.tasks.create({
    title: (request.place?.kind === 'site' && request.capability === 'web' ? questionOf(request) : `${request.agentName} asks: ${request.summary}`).slice(0, 200), assigneeKind: 'human', widget: approvalWidget(request),
    notes: approvalNotes(request, pcName(s), bySecure), createdBy: SYSTEM_ID, priority: 1,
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
