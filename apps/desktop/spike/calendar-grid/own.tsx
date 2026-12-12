/** @jsxImportSource preact */
// Candidate 1: our own grid, finished far enough to judge. Day / 3 days / week, all-day row, now line, and the touch
// rules a calendar needs: a short touch scrolls; a tap on empty time makes 30 minutes; hold on empty time and drag
// makes a span; hold on an event and drag moves it (a hold alone selects it, then its dots resize it). With a mouse
// the same things start at once. Month and list are not built (spike).
// A dragged event stays in the DOM (faded): a finger's touchmoves go to the node it came down on, and a removed node
// no longer bubbles them to the scroll blocker – the page scrolls and the drag is cancelled.
import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { CAL_COLOR, SAMPLE, params, type SampleEvent } from './sample.ts';
import { shell, type View } from './shell.ts';
import './page.css';
import './own.css';

const HOUR = 48; // px; own.css reads it as --hour
const SNAP = 15;
const NEW_MIN = 30;
const HOLD_MS = 400;
const SLOP = 10; // a finger that moves further before the hold is a scroll
const EDGE = 44; // px at the top and bottom of the scroller that scroll while dragging
const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const TODAY = '2026-12-12';

const shift = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
const minutesOf = (at: string) => Number(at.slice(11, 13)) * 60 + Number(at.slice(14, 16));
const clock = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const stamp = (date: string, min: number) => (min >= 1440 ? `${shift(date, 1)}T00:00` : `${date}T${clock(min)}`);
const snap = (min: number) => Math.round(min / SNAP) * SNAP;
const floor = (min: number) => Math.floor(min / SNAP) * SNAP;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const dayLabel = (date: string) => `${WEEKDAY[weekday(date)]} ${Number(date.slice(8))}`;

function daysOf(view: View, anchor: string): string[] {
  if (view === 'week') {
    const monday = shift(anchor, -((weekday(anchor) + 6) % 7));
    return Array.from({ length: 7 }, (_, i) => shift(monday, i));
  }
  return Array.from({ length: view === 'day' ? 1 : 3 }, (_, i) => shift(anchor, i));
}

/** Side-by-side lanes for overlapping blocks (the rule of calendar-model.ts lanes()). */
function lanes(items: { ev: SampleEvent; from: number; to: number }[]) {
  const out: { ev: SampleEvent; from: number; to: number; lane: number; of: number }[] = [];
  let cluster: typeof out = [];
  let ends: number[] = [];
  let until = -1;
  const close = () => { for (const e of cluster) e.of = ends.length; cluster = []; ends = []; };
  for (const item of [...items].sort((a, b) => a.from - b.from || b.to - a.to)) {
    const end = Math.max(item.to, item.from + 20);
    if (item.from >= until && cluster.length) close();
    let lane = ends.findIndex((e) => e <= item.from);
    if (lane === -1) { lane = ends.length; ends.push(end); } else ends[lane] = end;
    const placed = { ...item, lane, of: 1 };
    cluster.push(placed);
    out.push(placed);
    until = Math.max(until, end);
  }
  if (cluster.length) close();
  return out;
}

type Mode = 'create' | 'move' | 'start' | 'end';
interface Drag { mode: Mode; id?: string; day: number; from: number; to: number; grab: number }
interface Gesture { pointer: number; touch: boolean; x: number; y: number; day: number; minute: number; target: Mode | 'empty' | 'event'; id?: string; active: boolean; timer: number }

function Grid(props: { view: View; anchor: string; log: (line: string, changed?: boolean) => void }) {
  const [events, setEvents] = useState<SampleEvent[]>(SAMPLE);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const days = daysOf(props.view, props.anchor);
  const scroller = useRef<HTMLDivElement>(null);
  const columns = useRef<(HTMLDivElement | null)[]>([]);
  const gesture = useRef<Gesture | null>(null);
  const live = useRef<Drag | null>(null);
  const eventsRef = useRef(events);
  eventsRef.current = events;
  const last = useRef({ x: 0, y: 0 });
  const nextId = useRef(1000);

  const locate = (x: number, y: number) => {
    const rects = columns.current.slice(0, days.length).map((el) => el!.getBoundingClientRect());
    let day = rects.findIndex((r) => x >= r.left && x < r.right);
    if (day === -1) day = x < rects[0].left ? 0 : rects.length - 1;
    return { day, minute: clamp(((y - rects[0].top) / HOUR) * 60, 0, 1440) };
  };
  const set = (next: Drag | null) => { live.current = next; setDrag(next); };

  const activate = () => {
    const g = gesture.current;
    if (!g || g.active) return;
    g.active = true;
    try { scroller.current!.setPointerCapture(g.pointer); } catch { /* the finger already left */ }
    const ev = eventsRef.current.find((e) => e.id === g.id);
    if (!ev) {
      const from = floor(g.minute);
      set({ mode: 'create', day: g.day, from, to: from + NEW_MIN, grab: from });
      return;
    }
    const from = minutesOf(ev.start);
    const to = ev.end.slice(0, 10) === ev.start.slice(0, 10) ? minutesOf(ev.end) : 1440;
    setSelected(ev.id);
    set({ mode: g.target === 'start' || g.target === 'end' ? g.target : 'move', id: ev.id, day: days.indexOf(ev.start.slice(0, 10)), from, to, grab: g.minute - from });
  };

  const update = (x: number, y: number) => {
    const d = live.current;
    const g = gesture.current;
    if (!d || !g) return;
    const at = locate(x, y);
    if (d.mode === 'create') {
      const a = floor(g.minute);
      const b = snap(at.minute);
      set(b >= a ? { ...d, from: a, to: Math.max(b, a + SNAP) } : { ...d, from: b, to: a + SNAP });
    } else if (d.mode === 'move') {
      const length = d.to - d.from;
      const from = clamp(snap(at.minute - d.grab), 0, 1440 - length);
      set({ ...d, day: at.day, from, to: from + length });
    } else if (d.mode === 'end') set({ ...d, to: clamp(snap(at.minute), d.from + SNAP, 1440) });
    else set({ ...d, from: clamp(snap(at.minute), 0, d.to - SNAP) });
  };

  const create = (day: number, from: number, to: number) => {
    const ev: SampleEvent = { id: `n${nextId.current++}`, title: 'New event', cal: 'private', start: stamp(days[day], from), end: stamp(days[day], to) };
    setEvents((list) => [...list, ev]);
    setSelected(ev.id);
    props.log(`created ${dayLabel(days[day])} ${clock(from)}–${clock(to)}`, true);
  };

  const commit = () => {
    const d = live.current;
    set(null);
    if (!d) return;
    if (d.mode === 'create') return create(d.day, d.from, d.to);
    const ev = eventsRef.current.find((e) => e.id === d.id)!;
    const start = stamp(days[d.day], d.from);
    const end = stamp(days[d.day], d.to);
    if (start === ev.start && end === ev.end) return props.log(`selected “${ev.title}”`);
    setEvents((list) => list.map((e) => (e.id === d.id ? { ...e, start, end } : e)));
    props.log(`${d.mode === 'move' ? 'moved' : 'resized'} “${ev.title}” to ${dayLabel(days[d.day])} ${clock(d.from)}–${clock(d.to)}`, true);
  };

  useEffect(() => {
    const el = scroller.current!;
    el.scrollTop = 7.75 * HOUR;
    // A scroll can only be stopped from a non-passive touchmove that was listening before the finger came down.
    const block = (e: TouchEvent) => { if (gesture.current?.active) e.preventDefault(); };
    const menu = (e: Event) => e.preventDefault();
    el.addEventListener('touchmove', block, { passive: false });
    el.addEventListener('contextmenu', menu);
    let frame = 0;
    const autoscroll = () => {
      if (gesture.current?.active) {
        const r = el.getBoundingClientRect();
        const over = last.current.y < r.top + EDGE ? last.current.y - (r.top + EDGE) : last.current.y > r.bottom - EDGE ? last.current.y - (r.bottom - EDGE) : 0;
        const step = Math.sign(over) * Math.ceil(Math.min(EDGE, Math.abs(over)) / 8);
        if (step) { el.scrollTop += step; update(last.current.x, last.current.y); }
      }
      frame = requestAnimationFrame(autoscroll);
    };
    frame = requestAnimationFrame(autoscroll);
    return () => { cancelAnimationFrame(frame); el.removeEventListener('touchmove', block); el.removeEventListener('contextmenu', menu); };
  }, [props.view, props.anchor]);

  const down = (e: PointerEvent) => {
    if (gesture.current || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const target = e.target as HTMLElement;
    const block = target.closest<HTMLElement>('[data-ev]');
    const handle = target.closest<HTMLElement>('[data-handle]');
    const at = locate(e.clientX, e.clientY);
    const g: Gesture = { pointer: e.pointerId, touch: e.pointerType !== 'mouse', x: e.clientX, y: e.clientY, ...at, target: handle ? (handle.dataset.handle as Mode) : block ? 'event' : 'empty', id: block?.dataset.ev, active: false, timer: 0 };
    gesture.current = g;
    last.current = { x: e.clientX, y: e.clientY };
    if (handle) activate();
    else if (g.touch) g.timer = window.setTimeout(() => { activate(); navigator.vibrate?.(12); }, HOLD_MS);
  };
  const move = (e: PointerEvent) => {
    const g = gesture.current;
    if (!g || e.pointerId !== g.pointer) return;
    last.current = { x: e.clientX, y: e.clientY };
    if (!g.active) {
      const far = Math.hypot(e.clientX - g.x, e.clientY - g.y);
      if (g.touch) { if (far > SLOP) { clearTimeout(g.timer); gesture.current = null; } return; }
      if (far <= 4) return;
      activate();
    }
    update(e.clientX, e.clientY);
  };
  const up = (e: PointerEvent) => {
    const g = gesture.current;
    if (!g || e.pointerId !== g.pointer) return;
    clearTimeout(g.timer);
    if (g.active) commit();
    else if (g.id) {
      setSelected(g.id);
      props.log(`open “${eventsRef.current.find((x) => x.id === g.id)?.title}”`);
    } else if (selected) setSelected(null);
    else create(g.day, floor(g.minute), floor(g.minute) + NEW_MIN);
    gesture.current = null;
  };
  const cancel = () => { const g = gesture.current; if (g) clearTimeout(g.timer); gesture.current = null; set(null); };

  const nowDay = days.indexOf(new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Vienna' }));
  const nowMin = minutesOf(new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Vienna' }).replace(' ', 'T'));
  const allDay = events.filter((e) => e.allDay && e.start < shift(days[days.length - 1], 1) && e.end > days[0]);

  return (
    <div class="own" style={{ '--days': days.length, '--hour': `${HOUR}px` }}>
      <div class="own-head">
        <span />
        {days.map((d) => <span key={d} class={d === TODAY ? 'today' : ''}>{dayLabel(d)}</span>)}
      </div>
      <div class="own-allday">
        <span />
        {allDay.map((e) => {
          const first = Math.max(0, days.findIndex((d) => d >= e.start));
          const after = days.findIndex((d) => d >= e.end);
          return <div key={e.id} class="own-chip" style={{ gridColumn: `${first + 2} / ${after === -1 ? days.length + 2 : after + 2}`, '--c': CAL_COLOR[e.cal] }}>{e.title}</div>;
        })}
      </div>
      <div class="own-scroll" ref={scroller} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel}>
        <div class="own-body">
          <div class="own-hours">{Array.from({ length: 24 }, (_, h) => <span key={h} style={{ top: `${h * HOUR}px` }}>{h ? clock(h * 60) : ''}</span>)}</div>
          {days.map((date, index) => {
            const items = events
              .filter((e) => !e.allDay && e.start.slice(0, 10) === date)
              .map((e) => ({ ev: e, from: minutesOf(e.start), to: e.end.slice(0, 10) === date ? minutesOf(e.end) : 1440 }));
            const ghost = drag && drag.day === index ? drag : null;
            const ghostTitle = ghost?.id ? events.find((e) => e.id === ghost.id)?.title : 'New event';
            return (
              <div key={date} class={`own-col${date === TODAY ? ' today' : ''}`} ref={(el) => { columns.current[index] = el; }}>
                {lanes(items).map(({ ev, from, to, lane, of }) => (
                  <div key={ev.id} data-ev={ev.id} tabIndex={0} role="button" class={`own-ev${selected === ev.id && !drag ? ' selected' : ''}${drag?.id === ev.id ? ' origin' : ''}${to - from < 40 ? ' short' : ''}`}
                    style={{ '--c': CAL_COLOR[ev.cal], top: `${(from / 60) * HOUR}px`, height: `${Math.max(((to - from) / 60) * HOUR - 2, 16)}px`, left: `calc(${(lane / of) * 100}% + 1px)`, width: `calc(${100 / of}% - 3px)` }}
                    onKeyDown={(k) => { if (k.key === 'Enter') props.log(`open “${ev.title}”`); }}>
                    <b>{ev.title}</b><small>{clock(from)}–{clock(to)}</small>
                    {selected === ev.id && <i class="own-dot top" data-handle="start" />}
                    <i class={`own-dot ${selected === ev.id ? 'bottom' : 'edge'}`} data-handle="end" />
                  </div>
                ))}
                {ghost && (
                  <div class="own-ev ghost" style={{ '--c': 'var(--wf-c1)', top: `${(ghost.from / 60) * HOUR}px`, height: `${Math.max(((ghost.to - ghost.from) / 60) * HOUR - 2, 16)}px`, left: '1px', width: 'calc(100% - 3px)' }}>
                    <b>{ghostTitle}</b><small>{clock(ghost.from)}–{clock(ghost.to)}</small>
                  </div>
                )}
                {index === nowDay && <div class="own-now" style={{ top: `${(nowMin / 60) * HOUR}px` }} />}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

let anchor = params.get('date') ?? '';
const page = shell('Own grid', ['day', '3day', 'week'], {
  view: () => draw(),
  go: (step) => { anchor = step === 0 ? TODAY : shift(anchor, step * (page.view === 'week' ? 7 : page.view === '3day' ? 3 : 1)); draw(); },
});
anchor ||= page.view === 'week' ? '2026-12-07' : page.view === 'day' ? '2026-12-10' : '2026-12-09';
function draw() {
  const days = daysOf(page.view, anchor);
  page.setTitle(days.length === 1 ? `${dayLabel(days[0])} Dec` : `${Number(days[0].slice(8))} – ${Number(days[days.length - 1].slice(8))} Dec`);
  render(<Grid view={page.view} anchor={anchor} log={page.log} />, page.body);
}
draw();
