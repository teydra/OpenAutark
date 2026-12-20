// Old data after a set-aside start (owner 17.12.2026: "vereinfachen … einen Task … die KI kann aufräumen"): when
// main/old-profile.ts set the earlier data aside, the app – not an agent, so the answer wakes nobody – gives the person ONE
// to-do: "Yes, let my AI bring back what I want" / "No, leave it", and, while the folder opens (host/aside-profile.ts
// openableAside), "Bring back all my old data". Only a yes gives the Manager one task with the folder and the rules for
// going carefully; the AI reads the old data itself, nothing is copied over by code. Bring back all: main's one-use token and
// a restart, the start swaps the folders (main/old-profile.ts bringBackOld). A swap the start refused is told in one line.
// Owns: the question, the reading of its answer and the Manager's task.
// Never: gives the Manager's task without a yes, asks or gives twice, or brings a folder back without the person's choice.

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { RuntimeServices } from '../contracts.ts';
import { openableAside } from '../../host/aside-profile.ts';
import { SYSTEM_ID } from '../../shared/ids.ts';
import { OLD_DATA_ORIGIN, OLD_PROFILE_FILE, parseOldProfileNote, type OldProfileNote } from '../../shared/model/old-profile.ts';
import { isFinished, type TaskView } from '../../shared/model/tasks.ts';
import { managerAgent } from '../../shared/text/manager-chat.ts';
import { SCHEMA_VERSION } from '../db/migrate.ts';

export type Services = Pick<RuntimeServices, 'paths' | 'log' | 'tasks' | 'org'> & Partial<Pick<RuntimeServices, 'bus'>>
  & { host?: Partial<Pick<RuntimeServices['host'], 'repairBringBack'>> };

export const ORIGIN = OLD_DATA_ORIGIN;
export const QUESTION = 'Should your AI bring back what you want from your old Autark data?';
export const YES = 'yes';
export const NO = 'no';
export const RESTORE = 'restore';
export const RECOVER_TITLE = 'Bring back what the person wants from the old Autark data';
const ASK = 'old-data:ask:';
/** The marker of the takeover before 0.3.70: its question was asked then, so it is not asked again. */
const ASKED_BEFORE = path.join('old-data', 'takeover.json');
/** Waits before asking, so the app's start and first window come first. */
const START_DELAY_MS = 3000;

/** The note of the start that set data aside, or undefined. */
export function oldProfileNote(dataDir: string): OldProfileNote | undefined {
  try { return parseOldProfileNote(readFileSync(path.join(dataDir, OLD_PROFILE_FILE), 'utf8')); } catch { return undefined; }
}

/** The note's folder can be brought back now (the same rule the start checks again before it renames anything). */
export function restorable(dataDir: string, note: OldProfileNote | undefined): note is OldProfileNote {
  return !!note && openableAside(dataDir, note.path, SCHEMA_VERSION);
}

function restoreLabel(reason: string): string {
  return reason === 'restored' ? 'Switch back to the data I set aside' : 'Bring back all my old data';
}

/** The to-do's notes: what it is about and what each answer leads to (the person reads them). */
export function questionNotes(note: OldProfileNote, canRestore: boolean): string {
  return [
    ...(note.restoreProblem ? [note.restoreProblem] : []),
    note.reason === 'restored'
      ? `You brought back your older Autark data. What you did before that is kept in ${note.path}. Nothing was deleted.`
      : `Autark started fresh because this version could not open your old data. Nothing was deleted: it is kept in ${note.path}.`,
    'Yes: your main agent looks at it, tells you what it can bring back and what could go wrong, and asks you before each step. It never changes or deletes the old folder.',
    ...(canRestore ? [`${restoreLabel(note.reason)}: Autark restarts with that data as it was, with its chats, tasks and agents. What you did since then is kept aside in its own folder, and you can switch back the same way. Phones and PCs you linked since then must be linked again.`] : []),
    'No: nothing more happens. Your old data stays where it is.',
  ].join('\n\n');
}

/** The Manager's brief after a yes (in its own voice, like its other briefs). */
export function recoverBrief(note: OldProfileNote): string {
  return [
    `Autark started fresh after this version could not open the old data; it lies in ${note.path}. The person said yes: they want me to bring back what they choose, carefully.`,
    'How I go:',
    `1. I never write, move, rename or delete anything in ${note.path}. To read its database I first copy workforce.db (with its -wal and -shm) into the workspace and read the copy.`,
    '2. I look at what is there – skills, theme.css, settings, secrets, agents, chats, open tasks – and write the person one short message: what I could bring back, what I would leave, and what each step risks. I bring back only what they choose, one step at a time.',
    '3. A secret I cannot decrypt stays unreadable: I ask the person to enter it again. I never copy key files.',
    '4. An old agent: I show the person its SYSTEM.md first and recreate it only on their word, its text brought up to today\'s tools.',
    '5. Nothing of it leaves this PC.',
  ].join('\n\n');
}

/** Asks the person once per set-aside folder (its note's time is the to-do's key). */
export function askConsent(s: Services): TaskView | undefined {
  const note = oldProfileNote(s.paths.data);
  if (!note || existsSync(path.join(s.paths.data, ASKED_BEFORE)) && !note.restoreProblem) return undefined;
  const canRestore = restorable(s.paths.data, note);
  const options = [{ label: 'Yes, let my AI bring back what I want', value: YES },
    ...(canRestore ? [{ label: `${restoreLabel(note.reason)} (Autark restarts; what you did since then is kept aside)`, value: RESTORE }] : []),
    { label: 'No, leave it', value: NO }];
  const todo = s.tasks.create({
    title: QUESTION, notes: questionNotes(note, canRestore), assigneeKind: 'human', createdBy: SYSTEM_ID, origin: { ...ORIGIN },
    widget: { type: 'choice', question: QUESTION, options },
  }, { clientId: `${ASK}${note.at}${note.restoreProblem ? ':problem' : ''}`, runtimeWidget: true });
  s.log.info('old data: the person is asked', { taskId: todo.id, restore: canRestore });
  return todo;
}

/** The one value the person chose (a choice's value), else undefined – a decline or other text chooses nothing. */
export function chosen(answer: unknown): unknown {
  if (!answer || typeof answer !== 'object') return undefined;
  const a = answer as Record<string, unknown>;
  if (a.declined) return undefined;
  const said = Array.isArray(a.choices) ? a.choices : [a.choice ?? a.value];
  return said.length === 1 ? said[0] : undefined;
}

/** True only for the person's single choice of the option value `yes`; a decline, words or several picks are no. */
export function saidYes(answer: unknown): boolean {
  return chosen(answer) === YES;
}

/** A finished question of this note: a yes gives the Manager its task (once); restore only when `live` (the answer just came). */
export function settleConsent(s: Services, todo: TaskView, live: boolean): void {
  const note = oldProfileNote(s.paths.data);
  if (!note || todo.status !== 'done' || todo.origin?.label !== ORIGIN.label) return;
  const answer = chosen(todo.result?.answer);
  if (answer === RESTORE && live) {
    const restore = s.host?.repairBringBack;
    if (!restore) { s.log.warn('old data: bringing the folder back needs the desktop app'); return; }
    s.log.info('old data: the person chose to bring the folder back; Autark restarts');
    void restore(SCHEMA_VERSION).catch((error: unknown) => s.log.warn('old data: could not prepare to bring the folder back', { error: error instanceof Error ? error.message : String(error) }));
    return;
  }
  if (answer !== YES) return;
  const manager = managerAgent(s.org.list().filter((agent) => agent.archivedAt === undefined));
  if (!manager) return; // given at the next start, once there is a Manager
  const task = s.tasks.create({
    title: RECOVER_TITLE, notes: recoverBrief(note), assigneeKind: 'agent', assigneeId: manager.id, createdBy: SYSTEM_ID, origin: { ...ORIGIN },
    doneWhen: 'What the person chose from the old data is back, or they said stop; the result names what came back and what stays in the old folder.',
  }, { clientId: `old-data:recover:${note.at}` });
  s.log.info('old data: the person said yes', { taskId: task.id, to: manager.id });
}

/** main.ts: after the start steps – ask (once) and follow the answer. Returns the stop. */
export function startOldData(s: Services): () => void {
  const offs = [s.bus?.on('task.upserted', (view) => {
    if (isFinished(view.status) && view.origin?.label === ORIGIN.label) setImmediate(() => settleConsent(s, view, true));
  })];
  const timer = setTimeout(() => {
    try {
      askConsent(s);
      for (const todo of s.tasks.list({ status: ['done'], clientIdPrefix: ASK })) settleConsent(s, todo, false);
    } catch (error) { s.log.warn('old data: the question failed', { error: error instanceof Error ? error.message : String(error) }); }
  }, START_DELAY_MS);
  timer.unref?.();
  return () => { clearTimeout(timer); for (const off of offs) off?.(); };
}
