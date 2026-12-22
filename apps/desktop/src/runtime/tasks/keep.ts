// A line from the bubble or the float bar that asks nobody to do anything is kept instead of given (wish C22, owner:
// "dass wirklich selbst entscheidet, hey, wo geht das hin? … sie kann es vielleicht in Notizen geben oder … irgendeine
// Datei kreieren"): the router (tasks/give.ts pickOwner) sees one more target, and when it picks it
//  - words alone become a note in the company's memory (company/notes/), words with files a folder with both
//    (<workspace>/inbox/<where it came from>/): the words as text.md, every file beside them;
//  - the row is closed as done with the link to it, and the person is told once. Reopen (the task's menu) makes it a task:
//    `ledger.kept` stays, so the router is not offered keeping a second time.
// The row stands before any of this (row first, owner after) and is closed last. Paths come from the task's id, so a repeat
// after a crash writes the same place again and never touches another note. Whatever fails leaves a task.
// Owns: when keeping is offered, its card, the writing and the closing.
// Never: decides, shortens the person's words, or keeps a line with a time, a quest or a team, a colleague's line, files
// without a word, or a line somebody already had.

import { copyFile, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { ORIGINS } from '../../shared/model/origin.ts';
import { giverOf, isFinished, type Task, type TaskView } from '../../shared/model/tasks.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import type { RuntimeServices } from '../contracts.ts';
import { clean } from '../devices/landing.ts';
import { slugOf } from '../knowledge/memory-tree.ts';
import { writeAtomic } from '../root/text-doc.ts';
import type { Target } from '../router/context.ts';
import type { TaskServiceImpl } from './service.ts';

/** The router's answer "nobody acts, keep it", with its one-line why. */
export interface Keep { kind: 'keep'; why: string }

const RULE = 'Only when the words plainly ask nobody to do anything: a thought, a fact, something to look up later. A request, a question, a wish, a bug, an appointment, something to buy, answer or check, or any doubt: not this one, but whoever does it.';

const services = (t: TaskServiceImpl) => t.s as TaskServiceImpl['s'] & Partial<Pick<RuntimeServices, 'knowledge' | 'files' | 'paths' | 'secrets'>>;

/** The target that keeps this line, when it may be kept at all (see the header). */
export function keepTarget(t: TaskServiceImpl, task: Task): Target | undefined {
  const { source } = task.origin ?? {};
  const { kept, team, routed, givers } = task.ledger;
  if (source !== ORIGINS.phone.source && source !== ORIGINS.float.source) return undefined;
  if (task.createdBy !== HUMAN_ID || giverOf(task) !== HUMAN_ID || task.parentId || task.at !== undefined || kept || team || routed || givers?.length) return undefined;
  const s = services(t);
  const files = task.files ?? [];
  if (!s.paths || (files.length ? !s.files : !s.knowledge)) return undefined;
  if (files.length && !task.notes.trim() && task.title === excerpt(files[0].name, 120)) return undefined; // no word of theirs (tasks/quick.ts): nothing says it is only to be kept
  return files.length
    ? { id: 'keep', kind: 'keep', label: 'File – nothing to do, just keep it', description: `no person or agent: puts the words and the files into one folder, nobody acts on them\n${RULE} Files I cannot read or hear may hold a request: then only when the words themselves say it is to be kept.` }
    : { id: 'keep', kind: 'keep', label: 'Note – nothing to do, just keep it', description: `no person or agent: writes the words down as a note, nobody acts on them\n${RULE}` };
}

/** The person's whole words: the notes when the title is only their cut beginning, else title and notes (tasks/line-words.ts restNotes). */
function wordsOf(task: Pick<Task, 'title' | 'notes'>): string {
  const notes = task.notes.trim();
  if (task.title.endsWith('…') && excerpt(notes.split(/\r?\n/)[0], 120) === task.title) return notes;
  return notes ? `${task.title}\n${notes}` : task.title;
}

function writeNote(t: TaskServiceImpl, row: Task, name: string): string {
  const { knowledge, paths } = services(t);
  const note = knowledge!.memoryWrite({ path: `company/notes/${name}.md`, title: row.title, text: wordsOf(row), description: 'The person\'s own words from the bubble, kept as a note.', source: `task:${row.id}`, by: HUMAN_ID });
  return path.join(paths!.data, 'memory', ...note.path.split('/'));
}

/** The folder with the words and every file, whole or not there at all. */
async function writeFolder(t: TaskServiceImpl, row: Task, name: string): Promise<string> {
  const { files, paths, secrets } = services(t);
  const dir = path.join(paths!.workspace, 'inbox', clean(row.origin!.label, 'bubble'), name);
  try {
    await mkdir(dir, { recursive: true });
    const taken = new Set(['text.md']);
    for (const [index, file] of (row.files ?? []).entries()) {
      const plain = clean(file.name, 'file');
      let own = plain;
      for (let n = index + 1; taken.has(own.toLowerCase()); n++) own = `${n}-${plain}`;
      taken.add(own.toLowerCase());
      await copyFile(await files!.local(file.fileId), path.join(dir, own));
    }
    const words = wordsOf(row);
    writeAtomic(path.join(dir, 'text.md'), `${secrets?.redact(words) ?? words}\n`);
    return dir;
  } catch (error) {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

/** Keeps the line and closes its row; undefined when it was not kept (it changed meanwhile, or the writing failed): then it is a task. */
export async function keepLine(t: TaskServiceImpl, row: Task, why: string): Promise<TaskView | undefined> {
  const line = (task: Task) => JSON.stringify([task.title, task.notes, task.files ?? []]);
  const same = () => {
    const now = t.repo.get(row.id);
    return Boolean(now && now.assigneeKind === 'team' && !isFinished(now.status) && keepTarget(t, now) && line(now) === line(row));
  };
  if (!same()) return undefined;
  const as = row.files?.length ? 'file' : 'note';
  const name = `${slugOf(row.title)}-${row.id}`;
  try {
    const ref = as === 'file' ? await writeFolder(t, row, name) : writeNote(t, row, name);
    if (!same()) { // only a folder takes long enough for that
      if (as === 'file') await rm(ref, { recursive: true, force: true });
      return undefined;
    }
    t.mutate(row.id, (draft) => { draft.ledger = { ...draft.ledger, kept: as }; });
    const view = t.finish(row.id, {
      status: 'done', summary: `Kept as a ${as}: ${excerpt(row.title, 60)}\n${why ? `${why}\n` : ''}Reopen makes it a task.`,
      evidence: [{ kind: as, label: as === 'file' ? 'Open the folder' : 'Open the note', ref }],
    }, SYSTEM_ID);
    t.s.notifications?.notify({ kind: 'done', title: `Kept as a ${as}`, body: excerpt(row.title, 160), taskId: row.id });
    return view;
  } catch (error) {
    t.s.log?.warn('a line was not kept – it becomes a task', { taskId: row.id, as, error: String(error) });
    return undefined;
  }
}
