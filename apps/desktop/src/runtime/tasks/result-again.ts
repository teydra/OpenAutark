// 3.1.46 (22.12.2026): an agent gave a to-do it had closed a better result, got ok, and the old one stayed: finish() hands a finished
// task back as it is, and a result without a status was read nowhere. Now the result of the one who ended it replaces the old one,
// with a quiet line in the thread and nobody told or woken again; every other case says that nothing changed and what to do instead.
// Owns: who may replace a result, the replacing, and what counts as verified (finish() too). Never: replaces what a person answered
// or ended, changes how a task ended, or opens it.

import { excerpt } from '../../shared/text/chat-names.ts';
import { saidTitle } from '../../shared/text/plugin-label.ts';
import { isPluginAuthor } from '../../shared/model/external-contacts.ts';
import { isFinished, type Task, type TaskResult, type TaskView } from '../../shared/model/tasks.ts';
import type { RuntimeServices } from '../contracts.ts';
import { recordChange } from './changes.ts';
import { nameOf } from './names.ts';
import type { TaskServiceImpl } from './service.ts';

/** What a new result says; what it leaves out stays. */
export interface NewResult { summary?: string; evidence?: TaskResult['evidence']; alsoHandled?: string[] }

/** Verified: a check with its reference is there and every check passed; else it is the agent's word. */
export function agentsWord(status: Task['status'], evidence: TaskResult['evidence']): 'verified' | 'claimed_by_agent' {
  const checks = evidence.filter((item) => item.passed !== undefined);
  return status === 'done' && checks.some((item) => item.kind === 'check' && item.ref?.trim()) && checks.every((item) => item.passed) ? 'verified' : 'claimed_by_agent';
}

/** Why the result of the finished `task` stays although `agentId` gives another (`status`: how it says the task ended); undefined when it may replace it. */
export function resultStands(s: Partial<Pick<RuntimeServices, 'org' | 'settings' | 'people'>>, task: Pick<Task, 'id' | 'title' | 'status' | 'ledger' | 'result' | 'assigneeId' | 'createdBy'>, agentId: string, status?: string): string | undefined {
  // the change log keeps the last ten changes: without the end in it, an agent's result is its owner's; a plugin's says so itself
  const by = task.result?.plugin ?? task.ledger.changes?.findLast((change) => change.kind === 'finish')?.by ?? (task.result?.verification === 'reported_by_human' ? undefined : task.assigneeId);
  const said = `Nothing was changed: ${task.id} ${saidTitle(task.createdBy, task.title, 80)} is already ${task.status}`;
  const instead = 'What I have to add goes into its chat or into a new to-do.';
  if (task.result?.answer !== undefined) return `${said}, and its result is the answer that was given. ${instead}`;
  if (by !== agentId) return `${said}${by ? ` by ${nameOf(s, by)}` : ''}, and that result stays. ${instead}`;
  if (status === undefined || status === task.status) return undefined;
  if (status !== 'done' && status !== 'dropped') return `${said}. Only a person opens it again; more work is a new to-do. Its result I replace with result alone, without status.`;
  return `${said}, and how it ended stays. Its result I replace with result alone, without status.`;
}

/** The new result of a finished task by the one who ended it; the same again changes nothing. */
export function newResult(t: TaskServiceImpl, id: string, input: NewResult, by: string): TaskView {
  const before = t.require(id);
  const old = before.result;
  if (!isFinished(before.status) || !old) return t.views([before])[0];
  const head = /^Dropped by [^:]*:\s*/.exec(old.summary)?.[0] ?? ''; // finish() puts it before the reason; it stays
  const summary = input.summary?.trim() ? `${head}${input.summary.trim()}` : old.summary;
  if (summary === old.summary && !input.evidence?.length && !input.alsoHandled?.length) return t.views([before])[0];
  const evidence = input.evidence?.length ? input.evidence : old.evidence;
  const plugin = summary === old.summary ? old.plugin : isPluginAuthor(by) ? by : undefined; // whose words stand there now
  const { plugin: _was, ...kept } = old;
  const task = t.mutate(id, (draft) => {
    draft.result = {
      ...kept, summary, evidence, ...(plugin ? { plugin } : {}), ...(input.alsoHandled?.length ? { alsoHandled: input.alsoHandled } : {}),
      // an old check says nothing about a new claim
      verification: input.evidence?.length ? agentsWord(before.status, evidence) : summary === old.summary ? old.verification : 'claimed_by_agent',
    };
    recordChange(draft, before, by, 'update', t.s.clock.now());
  });
  t.line(task, { type: 'note', text: `New result · ${excerpt(summary.split('\n')[0]!, 80)}`, details: { taskId: task.id, ...(plugin ? { plugin } : {}) } }, by);
  return t.emit(task);
}
