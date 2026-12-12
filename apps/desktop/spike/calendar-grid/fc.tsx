/** @jsxImportSource preact */
// Candidate 2: FullCalendar standard 7 (MIT), its native Preact package, classic theme with our tokens (fc.css).
import { render } from 'preact';
import FullCalendar from '@fullcalendar/preact';
import classic from '@fullcalendar/preact/themes/classic';
import dayGrid from '@fullcalendar/preact/daygrid';
import timeGrid from '@fullcalendar/preact/timegrid';
import list from '@fullcalendar/preact/list';
import interaction from '@fullcalendar/preact/interaction';
import enGb from '@fullcalendar/preact/locales/en-gb';
import '@fullcalendar/preact/skeleton.css';
import '@fullcalendar/preact/themes/classic/theme.css';
import '@fullcalendar/preact/themes/classic/palette.css';
import { CAL_COLOR, SAMPLE, params } from './sample.ts';
import { shell, type View } from './shell.ts';
import './page.css';
import './fc.css';

const VIEW: Record<View, string> = { day: 'timeGridDay', '3day': 'timeGrid3', week: 'timeGridWeek', month: 'dayGridMonth', list: 'listWeek' };
const HOLD_MS = 400;
let api: any;

const events = SAMPLE.map((e) => ({ id: e.id, title: e.title, start: e.start, end: e.end, allDay: !!e.allDay, color: CAL_COLOR[e.cal] }));
const clock = (d: Date | null) => (d ? d.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Vienna' }) : '?');
let made = 0;

const page = shell('FullCalendar 7', ['day', '3day', 'week', 'month', 'list'], {
  view: (v) => api.changeView(VIEW[v]),
  go: (step) => { if (step === 0) api.gotoDate('2026-12-12'); else if (step < 0) api.prev(); else api.next(); },
});

const create = (start: Date, end: Date | null, allDay: boolean) => {
  api.addEvent({ id: `n${made++}`, title: 'New event', start, end: end ?? new Date(start.getTime() + 30 * 60_000), allDay, color: CAL_COLOR.private });
  page.log(`created ${clock(start)}–${clock(end)}`, true);
};

const host = document.createElement('div');
host.className = 'fc-host';
page.body.append(host);

render(
  <FullCalendar
    ref={(c: any) => { if (c) api = c.getApi(); }}
    plugins={[classic, dayGrid, timeGrid, list, interaction]}
    initialView={VIEW[page.view]}
    initialDate={params.get('date') ?? (page.view === 'week' || page.view === 'month' || page.view === 'list' ? '2026-12-07' : page.view === 'day' ? '2026-12-10' : '2026-12-09')}
    views={{ timeGrid3: { type: 'timeGrid', duration: { days: 3 } } }}
    locale={enGb}
    timeZone="Europe/Vienna"
    firstDay={1}
    height="100%"
    headerToolbar={false}
    nowIndicator
    editable
    selectable
    selectMirror
    longPressDelay={HOLD_MS}
    eventLongPressDelay={HOLD_MS}
    selectLongPressDelay={HOLD_MS}
    slotDuration="00:30"
    snapDuration="00:15"
    scrollTime="07:45"
    scrollTimeReset={false}
    slotEventOverlap={false}
    events={events}
    datesSet={(info: any) => page.setTitle(info.view.title)}
    dateClick={(info: any) => create(info.date, null, info.allDay)}
    select={(info: any) => { if (info.end - info.start > 30 * 60_000) create(info.start, info.end, info.allDay); api.unselect(); }}
    eventClick={(info: any) => page.log(`open “${info.event.title}”`)}
    eventDrop={(info: any) => page.log(`moved “${info.event.title}” to ${clock(info.event.start)}–${clock(info.event.end)}`, true)}
    eventResize={(info: any) => page.log(`resized “${info.event.title}” to ${clock(info.event.start)}–${clock(info.event.end)}`, true)}
  />,
  host,
);
