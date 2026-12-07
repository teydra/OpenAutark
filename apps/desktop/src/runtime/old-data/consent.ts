// The person's word on the rest of the old data (product wish 05.12.2026: the AI works on it only if it makes sense for this
// user and after asking – it never runs a task the user did not want). When the takeover (takeover.ts) left something
// behind, the app – not an agent, so the answer wakes nobody – gives the person ONE to-do: a choice "Yes, let my AI try
// carefully" / "No, leave it", with what was taken over, what was not and where the report lies. Code reads the answer
// (the 'task.upserted' hook, and once at every start for an answer given while this PC was off): only the value 'yes'
// gives the Manager one task with the report and the rules for going carefully. A no, a decline or a removed to-do ends it
// – the marker records it and nothing more happens. Until a yes no agent task exists, so no agent can act on it.
// Owns: the question, the reading of its answer and the Manager's task. Never: gives that task without a yes, asks twice,
// or gives it twice (client ids; the marker).

import path from 'node:path';
import type { RuntimeServices } from '../contracts.ts';
import { SYSTEM_ID } from '../../shared/ids.ts';
import { isFinished, type TaskView } from '../../shared/model/tasks.ts';
import { managerAgent } from '../../shared/text/manager-chat.ts';
import { leftOver } from './report.ts';
import { oldDataDir, readMarker, REPORT, takeOverOldData, writeMarker, type Services as TakeoverServices, type Takeover } from './takeover.ts';

export type Services = Pick<RuntimeServices, 'paths' | 'log' | 'tasks' | 'org'> & Partial<Pick<RuntimeServices, 'bus'>>;

export const ORIGIN = { source: 'autark', label: 'Old Autark data' } as const;
export const QUESTION = 'Should your AI try to bring back the rest of your old Autark data?';
export const YES = 'yes';
export const NO = 'no';
export const RECOVER_TITLE = 'Bring back what the person wants from the old Autark data';
/** Waits before the takeover starts, so the app's start and first window come first. */
const START_DELAY_MS = 3000;

function summary(t: Takeover): { taken: string; left: string } {
  const taken = [
    t.memory.copied ? `${t.memory.copied} memory notes` : '', t.skills.copied ? `${t.skills.copied} skills` : '',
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
export function questionNotes(t: Takeover, reportFile: string): string {
  const { taken, left } = summary(t);
  return [
    `Autark started fresh because this version could not open your old data. Nothing was deleted: it is kept in ${t.source}.`,
    `Already taken over: ${taken}.`,
    `Not taken over: ${left}. The full list and what could go wrong: ${reportFile}`,
    'Yes: your main agent reads that list, tells you what it can bring back and what could go wrong, and asks you before each step. It never changes or deletes the old folder.',
    'No: nothing more happens. Your old data stays where it is.',
  ].join('\n\n');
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

/** Asks the person once, when the takeover left something behind; the to-do's id goes into the marker. */
export function askConsent(s: Services): TaskView | undefined {
  const t = readMarker(s.paths.data);
  if (!t || t.consentTaskId || t.answer || !leftOver(t)) return undefined;
  const reportFile = path.join(oldDataDir(s.paths.data), REPORT);
  const todo = s.tasks.create({
    title: QUESTION, notes: questionNotes(t, reportFile), assigneeKind: 'human', createdBy: SYSTEM_ID, origin: { ...ORIGIN },
    widget: { type: 'choice', question: QUESTION, options: [{ label: 'Yes, let my AI try carefully', value: YES }, { label: 'No, leave it', value: NO }] },
  }, { clientId: `old-data:ask:${t.at}`, runtimeWidget: true });
  writeMarker(s.paths.data, { ...t, consentTaskId: todo.id });
  s.log.info('old data: the person is asked', { taskId: todo.id });
  return todo;
}

/** True only for the person's "yes" (a choice's value); anything else – no, a decline, other text – is no. */
export function saidYes(answer: unknown): boolean {
  if (!answer || typeof answer !== 'object') return false;
  const a = answer as Record<string, unknown>;
  const said = Array.isArray(a.choices) ? a.choices : [a.choice ?? a.value];
  return said.length === 1 && said[0] === YES;
}

/** Reads the answer once it is there (see the header); the Manager's task after a yes. */
export function settleConsent(s: Services): void {
  const t = readMarker(s.paths.data);
  if (!t?.consentTaskId || t.answer) return;
  const todo = s.tasks.get(t.consentTaskId);
  if (todo && !isFinished(todo.status)) return;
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
  // After the event, never inside the change that emitted it (an answer finishes its to-do in a transaction).
  const later = (id: string) => setImmediate(() => {
    try { if (readMarker(s.paths.data)?.consentTaskId === id) settleConsent(s); } catch (error) { s.log.warn('old data answer not read', { error: String(error) }); }
  });
  const offs = [
    s.bus?.on('task.upserted', (view) => { if (isFinished(view.status)) later(view.id); }),
    s.bus?.on('task.removed', ({ id }) => later(id)),
  ];
  const timer = setTimeout(() => {
    void takeOverOldData(s).then(() => { askConsent(s); settleConsent(s); })
      .catch((error: unknown) => s.log.warn('old data takeover failed', { error: error instanceof Error ? error.message : String(error) }));
  }, START_DELAY_MS);
  timer.unref?.();
  return () => { clearTimeout(timer); for (const off of offs) off?.(); };
}
