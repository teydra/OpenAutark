// Migration 115 (29.11.2026, every kind of calendar – Microsoft/Teams, CalDAV, Google, ICS): what a connected calendar
// says about an entry beyond its time – place, join link, organizer, invited people, the person's own answer and the
// calendar's write handle – as one JSON text (shared/model/calendar.ts MeetingInfo). NULL for the app's own rows and
// for entries that carry none of it. The connected calendar stays the source; the column is its copy, renewed each sync.
// Owns: the column. Never: data conversions.
export const sql = `ALTER TABLE calendar_events ADD COLUMN meeting TEXT;`;
