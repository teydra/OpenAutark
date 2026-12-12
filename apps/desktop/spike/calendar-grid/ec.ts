// Candidate 3: EventCalendar 5 (vkurko/calendar, MIT) through its ready-made bundle (@event-calendar/build, loaded
// by ec.html before this file – @event-calendar/core ships .svelte sources, which would add a Svelte compiler to our
// build); its CSS variables pointed at our tokens (ec.css).
import { CAL_COLOR, SAMPLE, params } from './sample.ts';
import { shell, type View } from './shell.ts';
import './page.css';
import './ec.css';

const VIEW: Record<View, string> = { day: 'timeGridDay', '3day': 'timeGrid3', week: 'timeGridWeek', month: 'dayGridMonth', list: 'listWeek' };
const HOLD_MS = 400;
let api: any;

const events = SAMPLE.map((e) => ({ id: e.id, title: e.title, start: e.start.replace('T', ' '), end: e.end.replace('T', ' '), allDay: !!e.allDay, color: CAL_COLOR[e.cal] }));
const clock = (d: Date) => d.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Vienna' });
let made = 0;

const page = shell('EventCalendar 5', ['day', '3day', 'week', 'month', 'list'], {
  view: (v) => api.setOption('view', VIEW[v]),
  go: (step) => { if (step === 0) api.setOption('date', '2026-12-12'); else if (step < 0) api.prev(); else api.next(); },
});

const create = (start: Date, end: Date, allDay: boolean) => {
  api.addEvent({ id: `n${made++}`, title: 'New event', start, end, allDay, color: CAL_COLOR.private });
  page.log(`created ${clock(start)}–${clock(end)}`, true);
};

const host = document.createElement('div');
host.className = 'ec-host';
page.body.append(host);

api = (window as any).EventCalendar.create(host, {
  view: VIEW[page.view],
  date: params.get('date') ?? (page.view === 'week' || page.view === 'month' || page.view === 'list' ? '2026-12-07' : page.view === 'day' ? '2026-12-10' : '2026-12-09'),
  views: { timeGrid3: { type: 'timeGridDay', duration: { days: 3 } } },
  timeZone: 'Europe/Vienna',
  firstDay: 1,
  height: '100%',
  headerToolbar: { start: '', center: '', end: '' },
  nowIndicator: true,
  editable: true,
  selectable: true,
  longPressDelay: HOLD_MS,
  eventLongPressDelay: HOLD_MS,
  selectLongPressDelay: HOLD_MS,
  slotDuration: '00:30',
  snapDuration: '00:15',
  scrollTime: '07:45',
  slotEventOverlap: false,
  events,
  datesSet: () => page.setTitle(String(api?.getView?.().title ?? '')),
  dateClick: ({ date, allDay }: any) => create(date, new Date(date.getTime() + 30 * 60_000), allDay),
  select: ({ start, end, allDay }: any) => { if (end - start > 30 * 60_000) create(start, end, allDay); api.unselect(); },
  eventClick: ({ event }: any) => page.log(`open “${event.title}”`),
  eventDrop: ({ event }: any) => page.log(`moved “${event.title}” to ${clock(event.start)}–${clock(event.end)}`, true),
  eventResize: ({ event }: any) => page.log(`resized “${event.title}” to ${clock(event.start)}–${clock(event.end)}`, true),
});
setTimeout(() => page.setTitle(String(api.getView().title)), 0);
