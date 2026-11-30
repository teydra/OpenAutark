// The connected calendars (Google, ICS; calendar.sources): ONE liveList (lib/use-load.ts, Einfach-Runde 2 point 15) for the
// Tasks page and Settings › Calendar – read while a view shows them, again on the owner's 'calendar.sources' event and after
// a reconnect – and which of them the person switched off (their events stay out of the calendar). The Tasks page leaves a
// room's calendar out (it is listed in Settings › Calendar only).
// Owns: the list, its views and the show/hide call. Never: connects a calendar (the AI does, from the quest column's
// "Connect a calendar…") or renders.

import { computed } from '@preact/signals';
import type { CalendarSource } from '../../shared/model/calendar.ts';
import { rpc } from '../lib/rpc.ts';
import { toastError } from '../lib/toasts.ts';
import { liveList } from '../lib/use-load.ts';

/** Every connected calendar, a room's too (empty where they may not be read). */
export const calendarSourceList = liveList<'calendar.sources', CalendarSource>({ method: 'calendar.sources', reread: ['calendar.sources'] });
/** The connected calendars the Tasks page shows (a room's calendar is Settings' only). */
export const sources = computed(() => calendarSourceList.items.value.filter((source) => !source.ownerId.startsWith('room:')));
/** Sources the person switched off: their events are not shown. */
export const hiddenSources = computed(() => new Set(sources.value.filter((source) => !source.visible).map((source) => source.id)));

/** A view that shows the sources: holds the list until the returned release. */
export const watchSources = calendarSourceList.hold;

/** Shows or hides a connected calendar (owner only: calendar.updateSource). */
export async function setSourceVisible(source: CalendarSource, visible: boolean): Promise<void> {
  calendarSourceList.put({ ...source, visible }); // at once; the answer (and the event) confirm it
  try {
    calendarSourceList.put(await rpc.call('calendar.updateSource', { id: source.id, visible }));
  } catch (error) {
    calendarSourceList.put(source);
    toastError(error, 'Could not change the calendar');
  }
}
