// Schedules known to the UI (follow-up chips under task results, an agent's own schedules, Settings › Scheduled, a chat's
// details): ONE liveList (lib/use-load.ts, Einfach-Runde 2 point 15) of `schedules.list` – read once asked for, kept fresh by
// schedule events and read again after every reconnect; a chat's details filter it by chat instead of loading its own. ONE
// menu per schedule (scheduleMenu: Pause or Resume, Edit where the editor can open, Cancel) for every place a schedule is drawn.
// Owns: the schedules list, the pause/resume/cancel actions and that menu. Never: polls or fires schedules
// itself (the runtime scheduler owns timing).

import type { Schedule } from '../../shared/model/tasks.ts';
import { rpc } from '../lib/rpc.ts';
import { liveList } from '../lib/use-load.ts';
import type { MenuSection } from '../lib/popover.tsx';
import { confirm } from '../lib/dialog.tsx';
import { toastError } from '../lib/toasts.ts';

export const scheduleList = liveList<'schedules.list', Schedule>({ method: 'schedules.list', upsert: ['schedule.upserted'], remove: ['schedule.removed'] });
export const schedules = scheduleList.items;
export const schedulesLoaded = scheduleList.loaded;

let held = false;

/** Reads the schedules once asked for and follows them from then on (idempotent). */
export function ensureSchedules(): void {
  if (held) return;
  held = true;
  scheduleList.hold();
}

export async function setScheduleActive(item: Schedule, active: boolean): Promise<void> {
  try { scheduleList.put(await rpc.call('schedules.update', { id: item.id, active })); } catch (error) { toastError(error, active ? 'Could not resume' : 'Could not pause'); }
}

export async function deleteSchedule(item: Schedule): Promise<void> {
  const ok = await confirm({ title: 'Cancel this schedule?', body: item.title, confirmLabel: 'Cancel schedule', danger: true });
  if (!ok) return;
  try {
    await rpc.call('schedules.delete', { id: item.id });
    scheduleList.drop(item.id);
  } catch (error) { toastError(error, 'Could not cancel the schedule'); }
}

/** `onEdit`: where the schedule editor can open (the agent page), the menu offers Edit too. */
export function scheduleMenu(item: Schedule, onEdit?: () => void): MenuSection[] {
  return [{ items: [
    { label: item.active ? 'Pause' : 'Resume', onSelect: () => void setScheduleActive(item, !item.active) },
    ...(onEdit ? [{ label: 'Edit', onSelect: onEdit }] : []),
    { label: 'Cancel', danger: true, onSelect: () => void deleteSchedule(item) },
  ] }];
}
