// The calendar's data in the client (B-041 §6; Quests round 20.11.2026: the Tasks page's calendar): the window the
// page shows (calendar.list for a range – connected calendars' events, the person's to-dos with a time and the ones
// done in it, the agents' to-dos on the AI lane, the agents' notes as runs, the zone the runtime does day math in) and
// the day clock. After store.loadAll, Electron loads each mounted selection. Other clients load their shared window
// (today and the six days after it by default). wireDay keeps them fresh with calendar.upserted/removed, collected
// and applied once per frame (a sync sends a burst). The client reports visibility and focus with calendar.view.
// When range sync is off, focus still calls calendar.sync before reloading the window.
// Every call is gated with can(): a connection that may not call a method gets an
// empty value, never a refused call. The day clock is one timeout to the next block start or end or the next local
// midnight in the day's zone, re-armed when the window changes – never an interval.
// Owns: these signals, their loader (and listEvents, a range read beside the window), the event apply, the clock and
// what the runtime is told about the screen.
// Never: renders, decides what the page shows (ui/tasks/calendar-model.ts), writes (the page's calls do), imports
// the store (store.ts imports this) or polls.

import { batch, computed, effect, signal } from '@preact/signals';
import type { CalendarEvent, CalendarList } from '../../shared/model/calendar.ts';
import type { EventMap, EventName } from '../../shared/api/events.ts';
import { addDays, wallOf, wallTime } from '../../shared/text/when.ts';
import type { LoadCall } from './load.ts';
import { desktopPort, rpc } from './rpc.ts';
import { can } from './session.ts';
import { NEXT_FRAME, calendarBuffer, inDayScope, withChanges, type CalendarWindow, type DayRange } from './day-window.ts';

export type { CalendarWindow, DayRange };
/** The window's pure updates (lib/day-window.ts). */
export { withChanges, withEvent, withoutEvent } from './day-window.ts';

/** The calendar range shown now and what calendar.list returned for it (null: not loaded or not allowed here). */
export const calendarWindow = signal<CalendarWindow | null>(null);
/** The time the page reads blocks at: moved at the next block start or end and at local midnight. */
export const dayClock = signal(Date.now());

/** The device's zone, until calendar.list (or the profile, via loadDay's options) names the runtime's. */
const deviceZone = (): string => {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
};

/** `tz` when Intl knows it (a profile may hold anything), else undefined. */
function knownZone(tz: unknown): string | undefined {
  if (typeof tz !== 'string' || !tz) return undefined;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz; } catch { return undefined; }
}
const zone = signal(deviceZone());
/** The zone of all day math (settings.profile.timezone as the runtime reports it). */
export const dayZone = computed(() => calendarWindow.value?.list.tz || zone.value);

const DAY_DAYS = 7;
/** setTimeout's longest reliable delay is ~24.8 days; the clock re-arms after a day at most. */
const MAX_CLOCK_DELAY = 86_400_000;

// ------------------------------------------------------------------ pure helpers (tested directly)

/** The local date (YYYY-MM-DD) of `at` in `tz`. */
export function localDate(at: number, tz: string): string {
  return wallOf(at, tz).date;
}

/** The first instant of the local day after the one `now` is in (DST-correct). */
export function nextMidnight(now: number, tz: string): number {
  return wallTime(addDays(localDate(now, tz), 1), 0, tz);
}

/** Local midnight of `date` up to local midnight `days` days later. */
export function dayRange(date: string, tz: string, days = 1): DayRange {
  return { from: wallTime(date, 0, tz), to: wallTime(addDays(date, days), 0, tz) };
}

/** The next moment a block starts or ends after `now`, or the next local midnight, whichever is first. */
export function nextDayChange(events: readonly CalendarEvent[], now: number, tz: string): number {
  let next = nextMidnight(now, tz);
  for (const event of events) {
    if (event.startAt > now && event.startAt < next) next = event.startAt;
    else if (event.endAt > now && event.endAt < next) next = event.endAt;
  }
  return next;
}

/** A calendar.list answer the page can read (an older runtime or a fake may answer anything). */
function readList(value: unknown, tz: string): CalendarList | null {
  const list = value as Partial<CalendarList> | null;
  if (!list || typeof list !== 'object' || !Array.isArray(list.events)) return null;
  return {
    events: list.events.filter(inDayScope),
    tasks: Array.isArray(list.tasks) ? list.tasks : [], agentRuns: Array.isArray(list.agentRuns) ? list.agentRuns : [],
    tz: knownZone(list.tz) ?? tz, staleSources: Array.isArray(list.staleSources) ? list.staleSources : [],
  };
}

// ------------------------------------------------------------------ loading

// The shared offline window stays the default. Electron has one destination per mounted selection,
// even for identical ranges. The destination itself is the lifetime of its loads and buffered frames.
type DaySession = () => boolean;
type DayOwner = { current: DaySession };
export const daySession = desktopPort && signal<DayOwner | null>(null);
const views = desktopPort && signal<DayView[]>([]);
let flushFrame = NEXT_FRAME;

export function setDaySession(current: DaySession | null): void {
  if (!daySession || !views) return;
  batch(() => {
    for (const view of views.peek()) view.close();
    daySession.value = current && { current };
  });
}

export function setDayZone(tz?: string): void {
  const next = knownZone(tz) ?? deviceZone();
  if (!daySession || zone.peek() === next) return;
  batch(() => {
    // Keep the authentication check, but replace the owner even if the zone changes back before render.
    setDaySession(daySession.peek()?.current ?? null);
    zone.value = next;
  });
}

export function createDayView(range: DayRange, owner: DayOwner | null) {
  const window = signal<CalendarWindow | null>(null);
  const tz = zone.peek();
  let mounted = false;
  const current = () => mounted && zone.peek() === tz && owner === daySession?.peek() && !!owner?.current() && can('calendar.list');
  const newBuffer = () => calendarBuffer(() => current() ? window.peek() : null, (next) => { window.value = next; }, (apply) => flushFrame(apply));
  let buffer = newBuffer();
  // A delta can arrive and flush while the full answer is in flight. Replay it over that answer too.
  let reading: { upserts: Map<string, CalendarEvent>; removed: Set<string> } | undefined;
  const view = {
    range, window, current,
    mount() {
      if (!views || !owner?.current() || owner !== daySession?.peek() || zone.peek() !== tz) return;
      mounted = true;
      views.value = [...views.peek(), view];
      void loadDay(range, { view });
      return view.close;
    },
    close() {
      if (!mounted || !views) return;
      mounted = false;
      reading = undefined;
      buffer.dispose();
      views.value = views.peek().filter((other) => other !== view);
      window.value = null;
    },
    begin() {
      const request = { upserts: new Map<string, CalendarEvent>(), removed: new Set<string>() };
      reading = request;
      return (answer: CalendarWindow | null | undefined) => {
        if (reading !== request || !current()) return;
        reading = undefined;
        if (answer === undefined) return; // a failed refresh of this same view
        if (answer && answer.list.tz !== tz) { setDayZone(answer.list.tz); return; }
        // Earlier queued frames predate this answer. Changes since the request are already folded in below.
        buffer.dispose();
        buffer = newBuffer();
        window.value = answer && withChanges(answer, request.upserts, request.removed);
      };
    },
    upsert(event: CalendarEvent) {
      if (!current()) return;
      reading?.removed.delete(event.id);
      reading?.upserts.set(event.id, event);
      buffer.upsert(event);
    },
    remove(id: string) {
      if (!current()) return;
      reading?.upserts.delete(id);
      reading?.removed.add(id);
      buffer.remove(id);
    },
  };
  return view;
}
export type DayView = ReturnType<typeof createDayView>;

export interface LoadDayOptions {
  view?: DayView;
  /** The runtime's day zone when known before calendar.list answers (store.loadAll: settings.profile.timezone). */
  tz?: string;
  call?: LoadCall;
  now?: number;
}

let calendarRequest = 0;
/** The range the page asked for last: a reconnect (loadDay without a range) loads it again. */
let lastRange: DayRange | undefined;

// ------------------------------------------------------------------ what the runtime is told about the screen

/** The calendars mounted now (ui/tasks/TaskCalendar.tsx). */
const showing = new Set<{ view?: DayView }>();

const pageHidden = (): boolean => typeof document !== 'undefined' && document.visibilityState === 'hidden';

/** calendar.view: on screen with the page's range, or not. `front`: the window just came to the front. Never rejects. */
async function tell(call: LoadCall, front = false, hidden = pageHidden()): Promise<void> {
  const owner = daySession?.peek();
  if (!can('calendar.view') || (daySession && !owner?.current())) return;
  const tz = dayZone.peek();
  const range = [...showing].findLast(({ view }) => view?.current())?.view?.range ?? lastRange ?? dayRange(localDate(Date.now(), tz), tz, DAY_DAYS);
  const params = showing.size > 0 && !hidden ? { visible: true, from: range.from, to: range.to, front } : { visible: false, front };
  try {
    const scheduled = await call('calendar.view', params);
    if (daySession && (daySession.peek() !== owner || !owner?.current())) return;
    if (front && scheduled === false && can('calendar.sync')) await call('calendar.sync', {});
  } catch { /* a reconnect loads the window again */ }
}

/**
 * The calendar is on screen until the returned function is called: the runtime reads the connected calendars often while
 * it is, and follows the range the page shows (loadDay).
 */
export function showCalendar(call: LoadCall = rpc.call, view?: DayView): () => void {
  const selection = { view };
  showing.add(selection);
  tell(call);
  return () => {
    showing.delete(selection);
    tell(call);
  };
}

/**
 * Loads the calendar for `range` (default: the range the page asked for last, else today and the six days after it in
 * the day's zone); only the newest request is applied. Never rejects; what may not be read is empty.
 */
export async function loadDay(range?: DayRange, options: LoadDayOptions = {}): Promise<void> {
  const { view } = options;
  if (desktopPort && !view?.current()) return; // never queue a read under the desktop's assumed owner
  const call = options.call ?? rpc.call;
  const known = knownZone(options.tz);
  if (known) zone.value = known;
  const now = options.now ?? Date.now();
  const tz = dayZone.peek();
  if (range && !view) lastRange = range;
  const shown = view?.range ?? range ?? lastRange ?? dayRange(localDate(now, tz), tz, DAY_DAYS);
  const request = view ? 0 : ++calendarRequest;
  if (!view && showing.size) tell(call);
  if (!can('calendar.list')) { calendarWindow.value = null; return; }
  const finish = view?.begin();
  try {
    const list = readList(await call('calendar.list', { from: shown.from, to: shown.to }), zone.peek());
    const answer = list ? { ...shown, list } : null;
    if (finish) finish(answer);
    else if (request === calendarRequest) calendarWindow.value = answer;
  } catch { finish?.(undefined); } // keep what is shown on a failed refresh
}

/**
 * calendar.list for a range beside the window – the small month's dots on the Tasks page: its events, or none. Never
 * touches the window the page shows; never rejects.
 */
export async function listEvents(range: DayRange, call: LoadCall = rpc.call): Promise<CalendarEvent[]> {
  if (desktopPort || !can('calendar.list')) return []; // Electron mounts the month's range like any other view
  try { return readList(await call('calendar.list', { from: range.from, to: range.to }), zone.peek())?.events ?? []; } catch { return []; }
}

// ------------------------------------------------------------------ events and the clock

/** What wireDay listens on (rpc in the app, a fake in unit tests). */
export interface DayEvents { on<E extends EventName>(event: E, fn: (data: EventMap[E]) => void): () => void }

/** The one timeout of the day clock (the window's timers in the app, a fake in unit tests). */
export interface DayTimers { set(fn: () => void, ms: number): unknown; clear(handle: unknown): void }

const WINDOW_TIMERS: DayTimers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** Moves dayClock now and arms its one timeout for the next block start or end or local midnight; re-armed when the window changes. */
function wireDayClock(timers: DayTimers, now: () => number): () => void {
  let timer: unknown;
  const tick = () => {
    if (timer !== undefined) timers.clear(timer);
    const at = now();
    dayClock.value = at;
    const events = views ? views.peek().flatMap((view) => view.window.peek()?.list.events ?? []) : calendarWindow.peek()?.list.events ?? [];
    const next = nextDayChange(events, at, dayZone.peek());
    timer = timers.set(tick, Math.max(0, Math.min(next - at + 25, MAX_CLOCK_DELAY)));
  };
  const stop = effect(() => {
    if (views) {
      void dayZone.value;
      for (const view of views.value) void view.window.value;
    } else void calendarWindow.value; // re-armed at every change of the window
    tick();
  });
  return () => { stop(); if (timer !== undefined) timers.clear(timer); };
}

/** Where wireDay hears that the window came to the front (window focus, page visible) or `hidden`; a fake in unit tests. */
export interface DayFront { on(fn: (hidden?: boolean) => void): () => void }

const WINDOW_FRONT: DayFront = {
  on: (fn) => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};
    const focused = () => fn();
    const turned = () => fn(document.visibilityState === 'hidden');
    window.addEventListener('focus', focused);
    document.addEventListener('visibilitychange', turned);
    return () => { window.removeEventListener('focus', focused); document.removeEventListener('visibilitychange', turned); };
  },
};

/** Focus and visibilitychange fire together: one run per 30 s (the runtime reads what is older than that). */
const FRONT_GAP_MS = 30_000;

/**
 * On coming to the front: the runtime hears it (calendar.view), then the window again (the range the page showed last).
 * Not while the connection is down (19.11.2026, D2): the calls would only wait and fail, and the reconnect loads it
 * anyway. A page that gets hidden says so while a calendar is on it.
 */
function wireFront(front: DayFront, call: () => LoadCall, now: () => number, connected: () => boolean): () => void {
  let last = -Infinity;
  let running = false;
  let previous: DaySession | undefined;
  return front.on((hidden) => {
    const owner = daySession?.peek()?.current;
    if (daySession && !owner?.()) return;
    if (previous !== owner) { previous = owner; running = false; last = -Infinity; }
    if (hidden) {
      last = -Infinity;
      if (showing.size && connected()) tell(call(), false, true);
      return;
    }
    const at = now();
    if (running || at - last < FRONT_GAP_MS || !connected()) return;
    last = at;
    running = true;
    const current = call();
    const targets = views?.peek();
    const synced = tell(current, true);
    void synced.then<unknown>(() => targets
      ? Promise.all(targets.map((view) => loadDay(view.range, { view, call: current })))
      : loadDay(undefined, { call: current })).finally(() => { if (previous === owner) running = false; });
  });
}

export interface WireDayOptions {
  /** rpc.call at the time of each load (store tests point rpc.call at a fake). */
  call?: LoadCall;
  timers?: DayTimers;
  now?: () => number;
  /** The window's focus and visibility in the app. */
  front?: DayFront;
  /** The connection is open (rpc.status in the app). */
  connected?: () => boolean;
  /** Runs the buffered calendar changes once (default: the next animation frame, or a short timeout while hidden). */
  flush?: (apply: () => void) => void;
}

/** Called once from store-events.wireEvents: applies the calendar's events and starts the clock. Returns the disposer. */
export function wireDay(source: DayEvents = rpc, options: WireDayOptions = {}): () => void {
  const now = options.now ?? Date.now;
  if (views) flushFrame = options.flush ?? NEXT_FRAME;
  const calendar = views ? {
    upsert(event: CalendarEvent) { for (const view of views.peek()) view.upsert(event); },
    remove(id: string) { for (const view of views.peek()) view.remove(id); },
    dispose() { setDaySession(null); },
  } : calendarBuffer(() => calendarWindow.peek(), (window) => { calendarWindow.value = window; }, options.flush ?? NEXT_FRAME);
  const offs = [
    source.on('calendar.upserted', (event) => calendar.upsert(event)),
    source.on('calendar.removed', ({ id }) => calendar.remove(id)),
    () => calendar.dispose(),
    wireDayClock(options.timers ?? WINDOW_TIMERS, now),
    wireFront(options.front ?? WINDOW_FRONT, () => options.call ?? rpc.call, now, options.connected ?? (() => rpc.status.peek() === 'open')),
  ];
  return () => { for (const off of offs) off(); };
}
