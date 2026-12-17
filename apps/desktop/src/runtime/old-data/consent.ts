// The person's word on the rest of the old data (product wish 05.12.2026: the AI works on it only if it makes sense for this
// user and after asking – it never runs a task the user did not want). When the takeover (takeover.ts) left something
// behind, the app – not an agent, so the answer wakes nobody – gives the person ONE to-do: a choice "Yes, let my AI try
// carefully" / "No, leave it", with what was taken over, what was not and where the report lies. Code reads the answer
// (the 'task.upserted' hook, and once at every start for an answer given while this PC was off): only the value 'yes'
// gives the Manager one task with the report and the rules for going carefully. A no, a decline or a removed to-do ends it
// – the marker records it and nothing more happens. Until a yes no agent task exists, so no agent can act on it.
// 08.12.2026 (bridge for profiles 0.3.29–0.3.38 set aside): when this app can open the set-aside folder now (one rule:
// host/aside-profile.ts openableAside), the to-do offers a third choice – bring all of it back. Code never swaps by itself:
// the newer folder may hold work only the person can weigh. Their choice stages main's one-use token and Autark restarts;
// the start swaps the folders (main/old-profile.ts bringBackOld). A to-do answered before this choice existed gets it once
// more as its own question (`restoreOffered` in the folder's note); a swap the start refused is told there in one line.
// Owns: the question, the reading of its answer and the Manager's task. Never: gives that task without a yes, asks twice,
// or gives it twice (client ids; the marker), or brings a folder back without the person's choice.

import path from 'node:path';
import type { RuntimeServices } from '../contracts.ts';
import { openableAside } from '../../host/aside-profile.ts';
import { SYSTEM_ID } from '../../shared/ids.ts';
import { OLD_DATA_ORIGIN, type OldProfileNote } from '../../shared/model/old-profile.ts';
import { isFinished, type TaskView } from '../../shared/model/tasks.ts';
import { managerAgent } from '../../shared/text/manager-chat.ts';
import { SCHEMA_VERSION } from '../db/migrate.ts';
import { leftOver } from './report.ts';
import { markRestoreOffered, oldDataDir, oldProfileNote, readMarker, REPORT, takeOverOldData, writeMarker, type Services as TakeoverServices, type Takeover } from './takeover.ts';


export type Services = Pick<RuntimeServices, 'paths' | 'log' | 'tasks' | 'org'> & Partial<Pick<RuntimeServices, 'bus'>>
  & { host?: Partial<Pick<RuntimeServices['host'], 'repairBringBack'>> };

export const ORIGIN = OLD_DATA_ORIGIN;
export const QUESTION = 'Should your AI try to bring back the rest of your old Autark data?';
export const YES = 'yes';
export const NO = 'no';
// bridge: remove once 0.3.38 is more than 3 months old (with restoreOffered) – the choice to bring a set-aside folder back.
export const RESTORE = 'restore';
export const RESTORE_QUESTION = 'Bring back all your old Autark data?';
export const RECOVER_TITLE = 'Bring back what the person wants from the old Autark data';
/** Waits before the takeover starts, so the app's start and first window come first. */
const START_DELAY_MS = 3000;

function summary(t: Takeover): { taken: string; left: string } {
  const taken = [
    t.skills.copied ? `${t.skills.copied} skills` : '',
    t.secrets.taken.length ? `${t.secrets.taken.length} secrets` : '', t.settings.length ? 'your profile settings' : '',
    t.chats.count ? `your ${t.chats.count} chats as readable files` : '', t.tasks ? `your ${t.tasks} open tasks as a readable list` : '',
  ].filter(Boolean);
  const left = [
    t.database === 'unreadable' ? 'the old database (it could not be read)' : '', t.agents.length ? `${t.agents.length} agents` : '',
    t.secrets.unreadable.length ? `${t.secrets.unreadable.length} secrets this PC can no longer decrypt` : '',
    t.workspaceInside ? 'your workspace files' : '', ...t.left.map((item) => item.entry),
  ].filter(Boolean);
  return { taken: taken.join(', ') || 'nothing', left: left.join(', ') || 'only what the report lists' };
}

/** The to-do's notes: what it is about and what each answer leads to (the person reads them). */
export function questionNotes(t: Takeover, reportFile: string, restorable = false): string {
  const { taken, left } = summary(t);
  return [
    t.reason === 'restored'
      ? `You brought back your older Autark data. What you did before that is kept in ${t.source}. Nothing was deleted.`
      : `Autark started fresh because this version could not open your old data. Nothing was deleted: it is kept in ${t.source}.`,
    `Already taken over: ${taken}.`,
    `Not taken over: ${left}. Details and what could go wrong: ${reportFile}`,
    'Yes: your main agent reads that list, tells you what it can bring back and what could go wrong, and asks you before each step. It never changes or deletes the old folder.',
    ...(restorable ? [restoreLine(t.reason)] : []),
    'No: nothing more happens. Your old data stays where it is.',
  ].join('\n\n');
}

/** What the restore choice does, in plain words. */
function restoreLine(reason: string): string {
  return `${restoreLabel(reason)}: Autark restarts with that data as it was, with its chats, tasks and agents. What you did since then is kept aside in its own folder, and you can switch back the same way. Phones and PCs you linked since then must be linked again.`;
}

function restoreLabel(reason: string): string {
  return reason === 'restored' ? 'Switch back to the data I set aside' : 'Bring back all my old data';
}

function restoreOption(reason: string): { label: string; value: string } {
  return { label: `${restoreLabel(reason)} (Autark restarts; what you did since then is kept aside)`, value: RESTORE };
}

/** The note's folder can be brought back now (the same rule the start checks again before it renames anything). */
export function restorable(dataDir: string, note: OldProfileNote | undefined): note is OldProfileNote {
  return !!note && openableAside(dataDir, note.path, SCHEMA_VERSION);
}

/** The Manager's brief after a yes (in its own voice, like its other briefs). */
export function recoverBrief(t: Takeover, reportFile: string): string {
  return [
    `Autark started fresh after this version could not open the old data, and took over what it safely could. The person said yes: they want me to try to bring back the rest, carefully. The old data lies in ${t.source}; what was taken over and what was not stands in ${reportFile}, the old chats and open tasks as readable files beside it.`,
    'How I go:',
    '1. I read the report and the files beside it, then write the person one short message: what I could bring back, what I would leave, and what each step risks. I bring back only what they choose, one step at a time.',
    `2. I never write, move, rename or delete anything in ${t.source}. To read its database I first copy workforce.db (with its -wal and -shm) into the workspace and read the copy.`,
    '3. A secret that could not be decrypted stays unreadable: I ask the person to enter it again. I never copy key files.',
    '4. An old agent: I show the person its SYSTEM.md first and recreate it only on their word, its text brought up to today\'s tools.',
    '5. Old open tasks: I ask which still matter before I add them again.',
    '6. Nothing of it leaves this PC.',
  ].join('\n\n');
}

/**
 * One open question per data set: a new set-aside folder (takeover.ts starts a fresh marker for it – e.g. after bring back and
 * switch back) replaces the question an earlier folder left open in this data. That one names a folder that is gone or
 * renamed, and no marker reads its answer any more – so it is closed before the new one is made, never shown twice.
 */
function retireOpenQuestions(s: Services): void {
  const open = QUESTION_KEYS.flatMap((clientIdPrefix) => s.tasks.list({ status: ['open', 'waiting'], clientIdPrefix }));
  for (const todo of open) {
    try { s.tasks.finish(todo.id, { status: 'dropped', summary: 'Replaced by the question about the data set aside now.', quiet: true }, SYSTEM_ID); } catch (error) {
      s.log.warn('old data: an earlier question could not be closed', { taskId: todo.id, error: error instanceof Error ? error.message : String(error) });
    }
  }
}

/** The dedupe keys of the person's two questions (`<prefix><marker time>…`); the manager's recover to-do is not one of them. */
const QUESTION_KEYS = ['old-data:ask:', 'old-data:restore:'] as const;

/** Asks the person once, when the takeover left something behind; the to-do's id goes into the marker. */
export function askConsent(s: Services): TaskView | undefined {
  const t = readMarker(s.paths.data);
  if (!t) return undefined;
  const note = oldProfileNote(s.paths.data);
  const canRestore = restorable(s.paths.data, note);
  if (t.consentTaskId || t.answer || !leftOver(t)) return askRestore(s, t, note, canRestore);
  retireOpenQuestions(s);
  const reportFile = path.join(oldDataDir(s.paths.data), REPORT);
  const options = [{ label: 'Yes, let my AI try carefully', value: YES }, ...(canRestore ? [restoreOption(t.reason)] : []), { label: 'No, leave it', value: NO }];
  const todo = s.tasks.create({
    title: QUESTION, notes: questionNotes(t, reportFile, canRestore), assigneeKind: 'human', createdBy: SYSTEM_ID, origin: { ...ORIGIN },
    widget: { type: 'choice', question: QUESTION, options },
  }, { clientId: `old-data:ask:${t.at}`, runtimeWidget: true });
  writeMarker(s.paths.data, { ...t, consentTaskId: todo.id });
  if (canRestore && note) markRestoreOffered(s.paths.data, note);
  s.log.info('old data: the person is asked', { taskId: todo.id, restore: canRestore });
  return todo;
}

/**
 * Bridge (remove once 0.3.38 is more than 3 months old, with restoreOffered): a to-do answered – or never needed – before
 * this choice existed gets it once more as its own question, only while the folder can be opened; a swap the start refused
 * is told here in one plain line (asked again when the folder still opens).
 */
function askRestore(s: Services, t: Takeover, note: OldProfileNote | undefined, canRestore: boolean): TaskView | undefined {
  if (!note || note.restoreOffered || (!canRestore && !note.restoreProblem)) return undefined;
  const asked = (t.restoreAsked ?? 0) + 1;
  const notes = [
    ...(note.restoreProblem ? [note.restoreProblem] : []),
    ...(canRestore ? [
      `This Autark can now open the data kept in ${note.path}.`, restoreLine(note.reason),
      'No: nothing changes. That data stays where it is.',
    ] : [`That data stays in ${note.path}.`]),
  ].join('\n\n');
  const todo = s.tasks.create({
    title: canRestore ? RESTORE_QUESTION : note.restoreProblem!, notes, assigneeKind: 'human', createdBy: SYSTEM_ID, origin: { ...ORIGIN },
    ...(canRestore ? { widget: { type: 'choice', question: RESTORE_QUESTION, options: [restoreOption(note.reason), { label: 'No, keep it as it is', value: NO }] } } : {}),
  }, { clientId: `old-data:restore:${t.at}:${asked}`, ...(canRestore ? { runtimeWidget: true } : {}) });
  writeMarker(s.paths.data, { ...t, restoreTaskId: todo.id, restoreAsked: asked, restoreSettled: !canRestore });
  markRestoreOffered(s.paths.data, note);
  s.log.info('old data: offered to bring the folder back', { taskId: todo.id, problem: !!note.restoreProblem });
  return todo;
}

/** The one value the person chose (a choice's value), else undefined – a decline or other text chooses nothing. */
function chosen(answer: unknown): unknown {
  if (!answer || typeof answer !== 'object') return undefined;
  const a = answer as Record<string, unknown>;
  const said = Array.isArray(a.choices) ? a.choices : [a.choice ?? a.value];
  return said.length === 1 ? said[0] : undefined;
}

/** The person chose to bring the folder back: main stages the token and Autark restarts (the start does the swap). */
function bringBack(s: Services): void {
  const restore = s.host?.repairBringBack;
  if (!restore) { s.log.warn('old data: bringing the folder back needs the desktop app'); return; }
  s.log.info('old data: the person chose to bring the folder back; Autark restarts');
  void restore(SCHEMA_VERSION).catch((error: unknown) => s.log.warn('old data: could not prepare to bring the folder back', { error: error instanceof Error ? error.message : String(error) }));
}

/** Reads the answer to the restore-only question once it is there. */
function settleRestore(s: Services, t: Takeover): void {
  if (!t.restoreTaskId || t.restoreSettled) return;
  const todo = s.tasks.get(t.restoreTaskId);
  if (todo && !isFinished(todo.status)) return;
  writeMarker(s.paths.data, { ...t, restoreSettled: true });
  if (todo?.status === 'done' && chosen(todo.result?.answer) === RESTORE) bringBack(s);
}

/** Reads the answer once it is there (see the header); the Manager's task after a yes. */
export function settleConsent(s: Services): void {
  const first = readMarker(s.paths.data);
  if (first) settleRestore(s, first);
  const t = readMarker(s.paths.data);
  if (!t?.consentTaskId || t.answer) return;
  const todo = s.tasks.get(t.consentTaskId);
  if (todo && !isFinished(todo.status)) return;
  if (todo?.status === 'done' && chosen(todo.result?.answer) === RESTORE) {
    writeMarker(s.paths.data, { ...t, answer: RESTORE });
    bringBack(s);
    return;
  }
  const yes = todo?.status === 'done' && saidYes(todo.result?.answer);
  if (!yes) {
    writeMarker(s.paths.data, { ...t, answer: NO });
    s.log.info('old data: the person said no; nothing more happens');
    return;
  }
  const manager = managerAgent(s.org.list().filter((agent) => agent.archivedAt === undefined));
  if (!manager) return; // asked again at the next start or answer event, once there is a Manager
  const reportFile = path.join(oldDataDir(s.paths.data), REPORT);
  const task = s.tasks.create({
    title: RECOVER_TITLE, notes: recoverBrief(t, reportFile), assigneeKind: 'agent', assigneeId: manager.id, createdBy: SYSTEM_ID, origin: { ...ORIGIN },
    doneWhen: 'What the person chose from the old data is back, or they said stop; the result names what came back and what stays in the old folder.',
  }, { clientId: `old-data:recover:${t.at}` });
  writeMarker(s.paths.data, { ...t, answer: YES, recoverTaskId: task.id });
  s.log.info('old data: the person said yes', { taskId: task.id, to: manager.id });
}

/** main.ts: after the start steps – take over (once), ask (once), and follow the answer. Returns the stop. */
export function startOldData(s: Services & TakeoverServices): () => void {
  // A finished or removed to-do: is it one of the two questions'? (after the event – saidYes)
  const off = followTodos(s, (id, view) => {
    if (view && !isFinished(view.status)) return;
    const t = readMarker(s.paths.data);
    if (t?.consentTaskId === id || t?.restoreTaskId === id) settleConsent(s);
  });
  const timer = setTimeout(() => {
    void takeOverOldData(s).then(() => { askConsent(s); settleConsent(s); })
      .catch((error: unknown) => s.log.warn('old data takeover failed', { error: error instanceof Error ? error.message : String(error) }));
  }, START_DELAY_MS);
  timer.unref?.();
  return () => { clearTimeout(timer); off(); };
}

/** True only for the person's single choice of the option value `yes`; a decline, words or several picks are no. */
export function saidYes(answer: unknown): boolean {
  if (!answer || typeof answer !== 'object') return false;
  const a = answer as Record<string, unknown>;
  if (a.declined) return false;
  const said = Array.isArray(a.choices) ? a.choices : [a.choice ?? a.value];
  return said.length === 1 && said[0] === YES;
}

/**
 * Calls `on` for every to-do change – an upsert with its view, a removal with its id alone – after the event, never inside
 * the change that emitted it (an answer finishes its to-do in a transaction). Returns the stop.
 */
export function followTodos(s: Partial<Pick<RuntimeServices, 'bus'>> & Pick<RuntimeServices, 'log'>, on: (id: string, view?: TaskView) => void): () => void {
  const later = (id: string, view?: TaskView) => setImmediate(() => {
    try { on(id, view); } catch (error) { s.log.warn('a to-do answer was not read', { error: error instanceof Error ? error.message : String(error) }); }
  });
  const offs = [
    s.bus?.on('task.upserted', (view) => later(view.id, view)),
    s.bus?.on('task.removed', ({ id }) => later(id)),
  ];
  return () => { for (const off of offs) off?.(); };
}
