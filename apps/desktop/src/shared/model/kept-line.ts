// A chat line kept in a task's room (runtime tasks/thread.ts keepLine): what both the runtime and the UI read from it.
// "New task from this message" (08.12.2026: the message stood twice, once as the person's own words even when an agent
// wrote it): its quote, under whoever wrote it, is the task's request and is written nowhere else. Nothing is stored for
// that – the task's row names who asked. An agent's task quotes the person's line its turn started from the same way
// (tools/builtin/tasks-util.ts keepPersonLine); that one is no request, so only a task a person made counts.
// Owns: the link-only text and reading a kept line as a request. Never: writes a line.

import type { Message } from './chat.ts';
import { isHumanActor } from './people.ts';
import type { Task } from './tasks.ts';

/** The text of a line kept in a thread whose people do not all read the chat it was written in (its link stays). */
export const LINE_ELSEWHERE = 'Asked in another chat – the words stay there.';

/** The person whose request `line` is: a quote of `task`, shown whole, where a person made that task. Else undefined. */
export function requestOf(task: Pick<Task, 'id' | 'createdBy'>, line: Partial<Pick<Message, 'kind' | 'meta'>>): string | undefined {
  const status = line.kind === 'status' ? line.meta?.status : undefined;
  if (!status?.details?.quote || status.details.taskId !== task.id || status.text === LINE_ELSEWHERE) return undefined;
  return isHumanActor(task.createdBy) ? task.createdBy : undefined;
}
