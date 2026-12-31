// One calendar entry as a form in the page's side area: a new appointment or to-do at the clicked time, or an entry's
// details. An own or company entry is changed and deleted here; a connected calendar's entry is read only (with its
// place, join link and invited people) – it is changed in that calendar, or by asking an agent. The link of one meeting
// (Google Meet, Teams, Zoom) has its own field; the entry keeps it as a line of its notes (meeting-addresses.ts splitNotes).
// Owns: the form. Never: the calls themselves (page-actions.ts).

import type { Signal } from '@preact/signals';
import { useState } from 'preact/hooks';
import { wallOf, wallTime, addDays } from '../../shared/text/when.ts';
import { COMPANY_CALENDAR, LOCAL_SOURCE_ID, type CalendarEvent } from '../../shared/model/calendar.ts';
import { firstMeetingUrl, joinLink, LINK_PROBLEM, splitNotes, withNotesLink } from '../../shared/model/meeting-addresses.ts';
import { isShared } from '../lib/people.ts';
import { can } from '../lib/session.ts';
import { IconButton } from '../lib/ui.tsx';
import { hhmm, minuteOf } from './calendar-model.ts';
import { sources } from './calendar-sources.ts';
import { addEntry, moveRow, removeRow } from './page-actions.ts';
import type { Draft } from './page-state.ts';

const DAY_MS = 24 * 60 * 60_000;

interface PaneProps { zone: string; editing: Signal<Draft | null>; row?: CalendarEvent }

function Form(props: PaneProps & { draft: Draft }) {
  const { draft, zone, editing, row } = props;
  const start = draft.entry ? wallOf(row!.startAt, zone) : { date: draft.date, minutes: draft.minute };
  const end = row ? wallOf(row.endAt, zone).minutes : Math.min(start.minutes + 60, 24 * 60 - 1);
  // whole days between the entry's start date and end date (0 for a new entry)
  const spanDays = row ? Math.round((Date.parse(wallOf(row.endAt, zone).date) - Date.parse(start.date)) / DAY_MS) : 0;
  const readOnly = !!row && (row.readOnly === true || row.sourceId !== LOCAL_SOURCE_ID);
  const written = row?.notes ?? '';
  const kept = readOnly || row?.kind === 'todo' ? { link: '', notes: written } : splitNotes(written);
  const [title, setTitle] = useState(row?.title ?? '');
  const [notes, setNotes] = useState(kept.notes);
  const [date, setDate] = useState(start.date);
  const [from, setFrom] = useState(hhmm(start.minutes));
  const [to, setTo] = useState(hhmm(end));
  const [allDay, setAllDay] = useState(row?.allDay === true);
  const [kind, setKind] = useState<'event' | 'todo'>('event');
  const [company, setCompany] = useState(row?.ownerId === COMPANY_CALENDAR);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState(kept.link);
  const [badLink, setBadLink] = useState(false);

  const linked = !readOnly && (row ? row.kind : kind) !== 'todo'; // a to-do is no meeting
  const join = row?.meeting?.joinUrl ?? firstMeetingUrl(written);
  // only this form's own draft is closed: a Save or Delete answering late must not close the entry opened since
  const close = () => { if (editing.value === draft) editing.value = null; };

  /** start and end as instants; undefined while a field is not filled in. */
  const span = (): { startAt: number; endAt: number } | undefined => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return undefined;
    if (allDay) {
      const days = row?.allDay ? Math.max(1, Math.round((row.endAt - row.startAt) / DAY_MS)) : 1;
      return { startAt: wallTime(date, 0, zone), endAt: wallTime(addDays(date, days), 0, zone) };
    }
    const a = minuteOf(from);
    const b = minuteOf(to);
    if (a === undefined || b === undefined) return undefined;
    if (row && !row.allDay && date === start.date && a === start.minutes && b === end) return { startAt: row.startAt, endAt: row.endAt };
    const startAt = wallTime(date, a, zone);
    // the end keeps the days the entry spans; an end at or before the start is on the next day
    let endAt = wallTime(addDays(date, spanDays), b, zone);
    if (endAt <= startAt) endAt = wallTime(addDays(date, spanDays + 1), b, zone);
    return { startAt, endAt };
  };

  const save = async (event: Event) => {
    event.preventDefault();
    const times = span();
    if (!times || !title.trim() || busy || readOnly) return;
    const joined = !linked || !link.trim() ? '' : link === kept.link ? link : joinLink(link);
    if (joined === undefined) { setBadLink(true); return; }
    const text = link === kept.link && notes === kept.notes ? written.trim() : withNotesLink(notes.trim(), joined);
    setBusy(true);
    const done = row
      ? await moveRow(row, times.startAt, times.endAt, { title: title.trim(), notes: text, allDay })
      : await addEntry({ title: title.trim(), notes: text, ...times, allDay, kind, company: kind === 'event' && company });
    setBusy(false);
    if (done) close();
  };

  const source = row && row.sourceId !== LOCAL_SOURCE_ID ? sources.value.find((one) => one.id === row.sourceId) : undefined;
  return (
    <form class="event-pane" onSubmit={(event) => void save(event)} aria-label={row ? 'Entry' : 'New entry'}>
      <div class="event-head">
        <h3>{row ? (source?.label ?? (company && isShared() ? 'Company calendar' : 'My calendar')) : 'New entry'}</h3>
        <IconButton icon="x" size="small" label="Close" onClick={close} />
      </div>
      <input type="text" class="event-title" aria-label="Title" placeholder="Title" value={title} disabled={readOnly} readOnly={busy} autoFocus={!row}
        onInput={(event) => setTitle(event.currentTarget.value)} />
      <div class="event-when">
        <input type="date" aria-label="Date" value={date} disabled={readOnly} readOnly={busy} onInput={(event) => setDate(event.currentTarget.value)} />
        {!allDay && <input type="time" aria-label="From" value={from} disabled={readOnly} readOnly={busy} onInput={(event) => setFrom(event.currentTarget.value)} />}
        {!allDay && <input type="time" aria-label="To" value={to} disabled={readOnly} readOnly={busy} onInput={(event) => setTo(event.currentTarget.value)} />}
        <label><input type="checkbox" checked={allDay} disabled={readOnly || busy} onChange={(event) => setAllDay(event.currentTarget.checked)} />All day</label>
      </div>
      {!row && (
        <div class="event-kind">
          <label><input type="radio" name="kind" checked={kind === 'event'} disabled={busy} onChange={() => setKind('event')} />Appointment</label>
          <label><input type="radio" name="kind" checked={kind === 'todo'} disabled={busy} onChange={() => setKind('todo')} />To-do</label>
          {kind === 'event' && isShared() && <label><input type="checkbox" checked={company} disabled={busy} onChange={(event) => setCompany(event.currentTarget.checked)} />Company calendar</label>}
        </div>
      )}
      {row?.meeting?.location && <p class="event-fact">{row.meeting.location}</p>}
      {join && <p class="event-fact"><a href={join} target="_blank" rel="noreferrer">Join the meeting</a></p>}
      {row?.meeting?.attendees?.length ? <p class="event-fact">{row.meeting.attendees.join(', ')}</p> : null}
      {linked && <input type="text" aria-label="Meeting link" placeholder="Meeting link (Meet, Teams, Zoom)" value={link} readOnly={busy}
        onInput={(event) => { setLink(event.currentTarget.value); setBadLink(false); }} />}
      {linked && badLink && <p class="event-fact event-problem" role="alert">{LINK_PROBLEM}</p>}
      {(!readOnly || notes) && <textarea aria-label="Notes" placeholder="Notes" rows={4} value={notes} disabled={readOnly} readOnly={busy} onInput={(event) => setNotes(event.currentTarget.value)} />}
      {!readOnly && (
        <div class="event-actions">
          <button type="submit" class="facts-act" disabled={busy || !title.trim() || !span()}>Save</button>
          {row && can('calendar.remove') && (
            <button type="button" class="facts-act" disabled={busy} onClick={() => { void removeRow(row).then((done) => { if (done) close(); }); }}>Delete</button>
          )}
        </div>
      )}
    </form>
  );
}

/** The open form follows the current row. A new revision starts its fields afresh. */
export function EventPane(props: PaneProps) {
  const { row, editing } = props;
  const draft = editing.value;
  if (!draft || (draft.entry && !row)) return null;
  const key = draft.entry ? `${row!.id}:${row!.rev}` : `${draft.date}:${draft.minute}`;
  return <Form key={key} {...props} draft={draft} />;
}
