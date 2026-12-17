// Owns: the local, read-only view of sibling personal events.
// A view, not a copy. Only the desktop and its user's secure phone get this overlay. No task,
// company event, hidden calendar, source address or login crosses company boundaries.
import { Db } from '../db/database.ts';
import { isSeat } from '../devices/sync/home.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { LOCAL_SOURCE_ID, type CalendarList } from '../../shared/model/calendar.ts';
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import { companyFolder, listCompanies } from '../root/companies.ts';
import { profileEntries } from '../root/profiles.ts';
import { databasePath } from '../system/paths.ts';
import { CalendarRepo } from './repo.ts';

function siblingEvents(data: string, from: number, to: number) {
  const db = new Db(databasePath({ data }), { readonly: true });
  try {
    db.raw.exec('PRAGMA busy_timeout = 0');
    return isSeat(db, 'ever') ? [] : new CalendarRepo(db).eventsInRange(HUMAN_ID, from, to);
  } finally { db.close(); }
}

export function personalCalendar(app: Pick<AppInfo, 'dataDir' | 'companies'>, list: CalendarList, from: number, to: number): CalendarList {
  const entries = profileEntries(app, listCompanies(app));
  const own = entries.find((entry) => entry.current)?.profile;
  if (!own) return list;
  const events = [...list.events];
  const seen = new Set(events.map((event) => event.externalId).filter(Boolean));
  for (const entry of entries) {
    if (entry.current || entry.profile?.id !== own.id) continue;
    const data = companyFolder(app, entry.id)!;
    try {
      for (const event of siblingEvents(data, from, to)) {
        if (event.kind !== 'event') continue;
        if (event.externalId && seen.has(event.externalId)) continue;
        if (event.externalId) seen.add(event.externalId);
        events.push({ ...event, id: 'profile:' + entry.folder + ':' + event.id, sourceId: LOCAL_SOURCE_ID,
          readOnly: true, notes: [event.notes, 'Edit in ' + entry.label].filter(Boolean).join('\n\n') });
      }
    } catch { /* a new, older or unavailable database does not take this company's calendar down */ }
  }
  return { ...list, events: events.sort((a, b) => a.startAt - b.startAt || a.id.localeCompare(b.id)) };
}
