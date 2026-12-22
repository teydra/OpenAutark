// Work with a spoken line starts from its better words (2.1.114): the to-do stands at once with the plain service's words; while
// the hearing model writes its line anew (voice/retake.ts), whoever places the to-do (give.ts placeTask) and the steps its line
// lists (quick.ts eachAsk) wait for that, as a chat message's delivery does and as long. Else a wrong name picks the owner, and
// stands in the wake that starts the work.
// Owns: that wait. Never: starts a hearing, writes words, or holds back a line without a recording.

import type { RuntimeServices } from '../contracts.ts';
import { awaitRetakes, retakeOf } from '../voice/retake.ts';
import { TaskRepo } from './repo.ts';

type Deps = Pick<RuntimeServices, 'db'>;

/** The words of the to-do's first line once nothing writes them anew any more; undefined: it has no recording, or no line. */
export async function lineHeard(s: Deps, taskId: string): Promise<string | undefined> {
  if (!new TaskRepo(s.db).get(taskId)?.files?.some((file) => /^(audio|video)\//i.test(file.mime))) return undefined;
  await new Promise((resolve) => { setTimeout(resolve, 0); }); // the row is made first, its line right after it (quick.ts)
  const line = () => s.db.get<{ id: string; body: string }>(`SELECT id, body FROM messages WHERE task_id = ? AND author_kind = 'human' AND kind = 'text' ORDER BY seq LIMIT 1`, [taskId]);
  const id = line()?.id;
  if (id) await awaitRetakes([new Promise<void>((resolve) => { if (!retakeOf(s)?.whenDone(id, () => resolve())) resolve(); })]);
  return line()?.body;
}
