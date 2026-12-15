// Owns: the local, read-only view of sibling personal events.
// A view, not a copy. Only a local desktop request gets this overlay. No task,
// company event, hidden calendar, source address or login crosses company boundaries.
import { DatabaseSync } from 'node:sqlite';
import { HUMAN_ID } from '../../shared/ids.ts';
import { LOCAL_SOURCE_ID, type CalendarList } from '../../shared/model/calendar.ts';
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import { companyFolder, listCompanies } from '../root/companies.ts';
import { profileEntries } from '../root/profiles.ts';
import { databasePath } from '../system/paths.ts';
import { SHOWN, toEvent } from './repo.ts';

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
      using db = new DatabaseSync(databasePath({ data }), { readOnly: true });
      const rows = db.prepare(`SELECT e.* FROM calendar_events e WHERE e.owner_id = ? AND e.kind = 'event'
        AND e.start_at < ? AND e.end_at > ? AND ${SHOWN}`).all(HUMAN_ID, to, from);
      for (const row of rows) {
        const event = toEvent(row);
        if (event.externalId && seen.has(event.externalId)) continue;
        if (event.externalId) seen.add(event.externalId);
        events.push({ ...event, id: 'profile:' + entry.folder + ':' + event.id, sourceId: LOCAL_SOURCE_ID,
          readOnly: true, notes: [event.notes, 'Edit in ' + entry.label].filter(Boolean).join('\n\n') });
      }
    } catch { /* a new, older or unavailable database does not take this company's calendar down */ }
  }
  return { ...list, events: events.sort((a, b) => a.startAt - b.startAt || a.id.localeCompare(b.id)) };
}
