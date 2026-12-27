// The AI's tasks after a start that could not carry everything (D2 / 2#6, 20.12.2026) and after an update that changed the
// system (5B12, owner #303: "einen Task geben für jeden User, für die KI … neue Company zu starten oder … die alte Verlauf zu
// räumen, weil das System geändert wurde"). Each quarantine report (quarantine.ts) gives the Manager ONE task with the folder,
// the tables kept there and the rules for going carefully; an update from data older than CLEANUP_SINCE_SCHEMA gives it ONE
// task to suggest a new company or a cleanup of the old history to the person. No question to the person from the app, no
// buttons: the Manager talks with them. Given once there is a Manager (onboarding first), each exactly once (clientId).
// 25.12.2026 (3.1.8): a pre-update copy that keeps failing beside the running app (later-copy.ts) gives it ONE task too, which
// ends by itself once the copy is there.
// Owns: these tasks and the report's taskId. Never: reads, moves or deletes a quarantined file, or gives a task twice.

import type { RuntimeServices } from '../contracts.ts';
import { SYSTEM_ID } from '../../shared/ids.ts';
import { UNFINISHED } from '../../shared/model/tasks.ts';
import { managerAgent } from '../../shared/text/manager-chat.ts';
import { SCHEMA_VERSION } from './migrate.ts';
import { listQuarantine, writeReport, type QuarantineReport } from './quarantine.ts';
import { listUpgradeBackups, pendingCopies, type FailingCopy } from './upgrade.ts';

export type Services = Pick<RuntimeServices, 'paths' | 'log' | 'tasks' | 'org'> & Partial<Pick<RuntimeServices, 'bus'>>;

export const QUARANTINE_ORIGIN = { source: 'autark', label: 'Data kept aside' } as const;
export const CLEANUP_ORIGIN = { source: 'autark', label: 'System changed' } as const;
export const COPY_ORIGIN = { source: 'autark', label: 'Safety copy' } as const;
/** Data from before this schema (Autark 0.3.71) meets a changed system: the Manager suggests a fresh company or a cleanup once. */
export const CLEANUP_SINCE_SCHEMA = 149;
const START_DELAY_MS = 3000;
const COPY_KEY = 'upgrade:copy:';

const REASON: Record<QuarantineReport['reason'], string> = {
  migration_failed: 'updating it to this version failed',
  data_unreadable: 'its file was damaged',
  schema_older: 'it was older than this version can update',
  schema_newer: 'it was saved by a newer version of Autark',
  legacy_folder: 'it is still in the folder of the old name',
};

export function quarantineTitle(report: QuarantineReport): string {
  return report.reason === 'legacy_folder' ? 'Bring back what the person wants from the old Autark folder' : 'Bring back the data Autark kept aside at the start';
}

/** The Manager's brief (its own voice, like its other briefs). */
export function quarantineBrief(report: QuarantineReport): string {
  const where = report.source ?? report.folder;
  const kept = report.quarantined.filter((q) => q.table !== '*').map((q) => `${q.table} (${q.rows < 0 ? '?' : q.rows} rows: ${q.why})`);
  const dropped = report.carried.filter((c) => c.droppedColumns?.length || c.leftOut).map((c) => `${c.table}${c.droppedColumns?.length ? ` without ${c.droppedColumns.join(', ')}` : ''}${c.leftOut ? `, ${c.leftOut} rows left out` : ''}`);
  return [
    report.reason === 'legacy_folder'
      ? `Autark started fresh: the person's earlier data ${REASON[report.reason]}, ${where}. Nothing there was changed.`
      : `At the start on ${new Date(report.at).toISOString().slice(0, 16).replace('T', ' ')} UTC Autark could not open the data as it was (${REASON[report.reason]}; schema ${report.fromSchema}, this version ${report.toSchema}). What still fit came over; the old files are kept whole in ${where} (report.json lists everything).`,
    ...(kept.length ? [`Kept aside, not in the live data: ${kept.join('; ')}.`] : []),
    ...(report.quarantined.some((q) => q.table === '*') && report.reason !== 'legacy_folder' ? ['The old file could not be read at all – nothing came over.'] : []),
    ...(dropped.length ? [`Came over in part: ${dropped.join('; ')}.`] : []),
    'How I go:',
    `1. I never write, move, rename or delete anything in ${where}. To read its database I copy workforce.db (with its -wal and -shm) into the workspace and read the copy.`,
    '2. I tell the person in one short message what was kept aside, what I could bring back and what each step risks; I bring back only what they choose, one step at a time, and check each step.',
    '3. A secret I cannot decrypt stays unreadable: I ask the person to enter it again. I never copy key files.',
    '4. Nothing of it leaves this PC. If the person wants none of it, I close this task and the folder stays as it is.',
  ].join('\n\n');
}

export function cleanupBrief(fromSchema: number): string {
  return [
    `Autark was updated from older data (schema ${fromSchema}) to this version, and the system changed on the way: older chats, tasks and agents were made under rules and tools that no longer hold.`,
    'I suggest two ways to the person in one short message and let them choose: start a new company with a clean history (the old one stays as it is and can be opened any time), or keep this company and let me clean up its old history – archive what is done, close stale tasks, bring agents\' texts up to today\'s tools.',
    'I change nothing before they choose, and nothing they did not choose. If they want neither, I close this task.',
  ].join('\n\n');
}

export function copyBrief(copy: FailingCopy): string {
  return [
    `Autark updated its data, but the copy of the data as it was before the update is still missing: making it beside the running app failed more than once (last: ${copy.error}). It needs about ${copy.needMb} MB free on the disk of ${copy.folder}.`,
    'Nothing is lost and the app works on. But until the copy is there, workforce.db stays as it was and every change collects beside it in workforce.db-wal: that file grows, and the app gets slower with it.',
    'How I go:',
    `1. I look at the free space on that disk and at the lines "pre-update copy" in logs/runtime.log. Autark tries again by itself every 10 to 15 minutes; as soon as ${copy.id}.json stands in that folder, the copy is there and this task closes by itself.`,
    '2. If room is missing, I tell the person in one short message how much and what could go. I delete nothing of theirs without their word.',
    '3. I do not restart Autark to fix this, and I say so to the person: the next start makes the copy before it opens the data, and without the room it stops there.',
    '4. I never open, move or delete workforce.db, its -wal and -shm, or the .pending file: until the copy is there they are the only old state.',
  ].join('\n\n');
}

function manager(s: Services) {
  return managerAgent(s.org.list().filter((agent) => agent.archivedAt === undefined));
}

/** Gives the Manager its task for every report that has none yet; returns how many were given. */
export function giveQuarantineTasks(s: Services): number {
  const reports = listQuarantine(s.paths.data).filter((report) => !report.taskId);
  if (!reports.length) return 0;
  const to = manager(s);
  if (!to) return 0; // given at a later start, once there is a Manager
  let given = 0;
  for (const report of reports) {
    const task = s.tasks.create({
      title: quarantineTitle(report), notes: quarantineBrief(report), assigneeKind: 'agent', assigneeId: to.id, createdBy: SYSTEM_ID, origin: { ...QUARANTINE_ORIGIN },
      doneWhen: 'What the person chose from the kept data is back and checked, or they said leave it; the result names what came back and what stays kept aside.',
    }, { clientId: `quarantine:${report.id}` });
    try { writeReport({ ...report, taskId: task.id }); } catch (error) { s.log.warn('quarantine: report not marked', { id: report.id, error: error instanceof Error ? error.message : String(error) }); }
    s.log.info('quarantine: the Manager has its task', { id: report.id, taskId: task.id });
    given++;
  }
  return given;
}

/** 5B12: after an update from data older than CLEANUP_SINCE_SCHEMA, the Manager suggests a new company or a cleanup (once). */
export function giveCleanupTask(s: Services, version: string): boolean {
  const own = [...listUpgradeBackups(s.paths.data), ...pendingCopies(s.paths.data)].find((info) => info.appVersion === version && info.migratedAt !== undefined);
  if (!own || own.schema >= CLEANUP_SINCE_SCHEMA || CLEANUP_SINCE_SCHEMA > SCHEMA_VERSION) return false;
  const to = manager(s);
  if (!to) return false;
  s.tasks.create({
    title: 'Suggest a new company or a cleanup of the old history', notes: cleanupBrief(own.schema), assigneeKind: 'agent', assigneeId: to.id,
    createdBy: SYSTEM_ID, origin: { ...CLEANUP_ORIGIN },
    doneWhen: 'The person chose a new company, a cleanup or neither, and what they chose is done.',
  }, { clientId: `upgrade:cleanup:${CLEANUP_SINCE_SCHEMA}` });
  return true;
}

/** 3.1.8: a pre-update copy keeps failing beside the running app – the Manager sees to it (once per copy). */
export function giveCopyTask(s: Services, copy: FailingCopy): boolean {
  const to = manager(s);
  if (!to) return false; // the next failed try asks again
  s.tasks.create({
    title: 'Get the safety copy of the last update finished', notes: copyBrief(copy), assigneeKind: 'agent', assigneeId: to.id,
    createdBy: SYSTEM_ID, origin: { ...COPY_ORIGIN },
    doneWhen: `${copy.id}.json stands in ${copy.folder}.`,
  }, { clientId: `${COPY_KEY}${copy.id}` });
  return true;
}

/** Ends that task once its copy is there, however it was finished – or once none can be made any more. */
export function endCopyTasks(s: Services): void {
  const end = (id: string, status: 'done' | 'dropped', summary: string): void => {
    for (const task of s.tasks.list({ clientIdPrefix: `${COPY_KEY}${id}`, status: [...UNFINISHED] })) s.tasks.finish(task.id, { status, summary, quiet: true }, SYSTEM_ID);
  };
  for (const { id } of listUpgradeBackups(s.paths.data)) end(id, 'done', `The copy is there: ${id}.json.`);
  if (!pendingCopies(s.paths.data).length) end('', 'dropped', 'This copy can no longer be made: the old state is gone. logs/runtime.log says why ("pre-update copy").');
}

/** main.ts: after the start steps (and again when a Manager appears) – the tasks above. Returns the stop. */
export function startDataTasks(s: Services, version: string): () => void {
  let cleanupDone = false;
  let pending = true; // reports appear only at a start; once none waits, an agent change has nothing to give
  const run = () => {
    if (!pending && cleanupDone) return;
    try {
      giveQuarantineTasks(s);
      pending = listQuarantine(s.paths.data).some((report) => !report.taskId);
      cleanupDone ||= giveCleanupTask(s, version) || !!manager(s);
      endCopyTasks(s); // finished at the last quit or by this start
    } catch (error) { s.log.warn('data tasks failed', { error: error instanceof Error ? error.message : String(error) }); }
  };
  const timer = setTimeout(run, START_DELAY_MS);
  timer.unref?.();
  const off = s.bus?.on('agent.upserted', () => setImmediate(run));
  return () => { clearTimeout(timer); off?.(); };
}
