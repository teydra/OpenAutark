// Hash router for the single shell. Views:
//   #/tasks[/<taskId>][?date=<YYYY-MM-DD>][&owner=<agentId>] (the default) · #/chats · #/chat/<id> · #/calls (the Calls page)
//   · #/dashboard[/<plugin>] (that plugin's dashboard, else the first in the bar, or the ways to one: plugins/DashboardView.tsx)
//   · #/team[/<agentId>] · #/team/<agentId>/activity · #/team/<agentId>/split/<splitId> · #/team/person/<personId>
//   · #/team/person/new (F13: Add person – a page, person ids are 'per_…')
//   · #/settings[/<page>]  (a split's page under its agent; a Settings page, or an older name mapped to the page that
//     holds those rows, see settingsPage) · #/settings/plugins/discover (new ones) · #/settings/plugins/<id> (one plugin)
// The Tasks page: `task` is the open task – its room's chat in the main zone, 04.12.2026 (a task id in the path; an older
// ?task= still opens it), `date` the calendar's day (none: today), `owner` narrows "AI at work" to one agent (an agent's
// "All tasks"). Any other address opens the Tasks page.
// 'chats' is the phone list view; on desktop it shows the last chat or the empty main slot. F11 16.11.2026: an agent's
// `work` page – what it does now, its active tasks and its log.
// '#/chat/<id>?call=1' (owner 18.11.2026, the Android app's bubble) opens the chat and notes its call (callLink);
// '#/chat/<id>?answer=<callId>&autoAudio=1' (the Android app's Accept, 07.12.2026) answers that call (answerRequest).
// A chat route to a task's room ('#/chat/<task id>' – a search hit, a notification tap) opens the task, its one address
// (so the sidebar and tab stay on Tasks): as soon as the store knows the chat is a task's room (ConversationSummary.task –
// the runtime's mark, rebuild tasks P1; never the id's form) – roomOpensTask, applied by lib/store-events.ts.
// '#/calls/<chatId>/settings' and '#/meeting/<chatId>/settings' (owner 18.12.2026) are that meeting's own settings, over the
// Meetings list or the meeting they were opened from – an address, so every Back closes them and nothing else.
// Back is the browser's history (back): every screen the person was on stays behind the next one, so one Back – the system's,
// a header arrow – shows the screen they came from. Only with none behind (a link into a page just opened, a restart) Back
// walks one step up instead (upFrom), in place, until the Tasks page, where nothing is left. A screen whose thing is gone (a
// deleted chat) leaves the history right behind too (leaveGone), and one further back is stepped over when Back reaches it
// (thingGone, foundGone).
// Owns: the current route signal, parsing/formatting, navigation, in-app link clicks and back.
// Never: loads data – views react to the route themselves.

import { signal } from '@preact/signals';
import { isId } from '../../shared/ids.ts';
import { isStamp } from '../../shared/stamp.ts';
import { isLocalDate } from '../../shared/model/calendar.ts';
import { SETTINGS_PAGES, type SettingsPage } from '../../shared/model/settings-pages.ts';

export type Route =
  | { view: 'chats' }
  | { view: 'dashboard'; id?: string }
  | { view: 'calls'; chat?: string; settings?: string }
  | { view: 'meeting'; chat: string; messages?: true; settings?: true }
  | { view: 'chat'; id: string }
  | { view: 'tasks'; task?: string; date?: string; owner?: string }
  | { view: 'team'; agentId?: string; personId?: string; splitId?: string; activity?: true | 'context' }
  | { view: 'settings'; section?: string; entry?: string };

export type RouteView = Route['view'];

/** The Settings pages, in nav order (shared/model/settings-pages.ts says what each holds). */
export { SETTINGS_PAGES, type SettingsPage };
export const DEFAULT_SETTINGS_PAGE: SettingsPage = 'general';

/** Other Settings names (older sections, the one-page groups) → the page that holds those rows now. */
const PAGE_OF: Readonly<Record<string, SettingsPage>> = {
  agents: 'team', // Legacy Settings › Agents address: the directory is on Team.
  accounts: 'models', providers: 'models', routing: 'models', usage: 'models', abilities: 'models',
  voice: 'models', speech: 'models', // B-078: the Voice page joined Models
  knowledge: 'skills', memory: 'skills',
  permissions: 'security', access: 'security', // owner 16.11.2026: Settings › Security holds the PC access
  remote: 'devices', phone: 'devices', android: 'devices',
  calls: 'models', 'audio-port': 'pc', library: 'skills',
  appearance: 'general', customize: 'general', notifications: 'general', profile: 'general',
  advanced: 'about', updates: 'about', privacy: 'about', backup: 'about',
};

/** The Settings page a section name opens: itself when it is one, the nearest page for an older name, else undefined (the first page). */
export function settingsPage(section: string | undefined): SettingsPage | undefined {
  if (!section) return undefined;
  const name = section.toLowerCase();
  const page = SETTINGS_PAGES.find((entry) => entry === name);
  return page ?? (Object.hasOwn(PAGE_OF, name) ? PAGE_OF[name] : undefined);
}

/** A settings route for a section name, mapped to its page; `entry`: the one plugin the Plugins page opens at. */
function settingsRoute(section: string | undefined, entry?: string): Route {
  const page = settingsPage(section);
  if (!page) return { view: 'settings' };
  return { view: 'settings', section: page, ...(entry && page === 'plugins' ? { entry } : {}) };
}

/** The Team directory has one destination. Legacy person and agent details keep their own routes. */
export function teamDirectory(): Extract<Route, { view: 'settings' }> {
  return { view: 'settings', section: 'team' };
}

export function parseRoute(hash: string): Route {
  const [path, query = ''] = hash.replace(/^#\/?/, '').split('?');
  const parts = path.split('/').filter(Boolean).map((part) => decodeURIComponent(part));
  switch (parts[0]) {
    case 'chat': return parts[1] ? { view: 'chat', id: parts[1] } : { view: 'chats' };
    case 'chats': return { view: 'chats' };
    case 'meeting': return !parts[1] ? { view: 'calls' } : { view: 'meeting', chat: parts[1], ...(parts[2] === 'chat' ? { messages: true as const } : parts[2] === 'settings' ? { settings: true as const } : {}) }; // 3.1.184: a room's meeting screen
    case 'dashboard': return parts[1] ? { view: 'dashboard', id: parts[1] } : { view: 'dashboard' };
    case 'calls': return parts[1] && parts[2] === 'settings' ? { view: 'calls', settings: parts[1] } : parts[1] ? { view: 'calls', chat: parts[1] } : { view: 'calls' }; // Calls rebuilt 07.12.2026: the Calls page; 3.1.91: a chat opened from it
    case 'tasks': {
      const search = new URLSearchParams(query);
      // A task's id is task_… or, for a new one, a stamp (04.12.2026) – without it a reload, a Back or a #/tasks/<id> link lost the task.
      const task = isId(parts[1]) || isStamp(parts[1]) ? parts[1] : search.get('task') || undefined; // an older link's ?task=; an old filter name is no task
      const owner = search.get('owner') || undefined;
      const date = search.get('date') ?? undefined;
      return { ...tasksRoute(isLocalDate(date) ? date : undefined), ...(task ? { task } : {}), ...(owner ? { owner } : {}) };
    }
    case 'team':
      if (parts[1] === 'person') return parts[2] && parts[2] !== 'new' ? { view: 'team', personId: parts[2] } : teamDirectory();
      if (parts[1] && parts[2] === 'split' && parts[3]) return { view: 'team', agentId: parts[1], splitId: parts[3] }; // B-057
      if (parts[1] && parts[2] === 'context') return { view: 'team', agentId: parts[1], activity: 'context' };
      if (parts[1] && (parts[2] === 'activity' || parts[2] === 'work')) return { view: 'team', agentId: parts[1], activity: true }; // 'work': the old bookmark
      return parts[1] ? { view: 'team', agentId: parts[1] } : teamDirectory();
    case 'settings': return settingsRoute(parts[1], parts[2]);
    default: return { view: 'tasks' };
  }
}

const VIEWS: ReadonlySet<string> = new Set(['chat', 'chats', 'meeting', 'calls', 'tasks', 'team', 'settings', 'dashboard']);

/**
 * An address of this app that someone else wrote (a page's wf.open) as its route; undefined when it is no address of the app
 * at all but a website's. parseRoute opens Tasks for whatever it does not know; here that is an error, so the writer hears of it.
 */
export function appAddress(address: string): Route | undefined {
  if (!address.startsWith('#')) return undefined;
  const [, view = '', rest = ''] = /^#\/([^/?]*)(?:\/([^/?]*))?/.exec(address) ?? [];
  let to: Route | undefined;
  try { to = VIEWS.has(view) ? parseRoute(address) : undefined; } catch { /* a broken %-escape */ }
  if (to?.view === 'tasks' && rest && !to.task) throw new Error(`${address} is no address in Autark: ${rest} is no task id, one looks like 1.1.56.`);
  if (!to) throw new Error(`${address} is no address in Autark. A chat is #/chat/<id>, a task #/tasks/<id>.`);
  return to;
}

export function formatRoute(route: Route): string {
  const enc = encodeURIComponent;
  switch (route.view) {
    case 'chat': return `#/chat/${enc(route.id)}`;
    case 'dashboard': return route.id ? `#/dashboard/${enc(route.id)}` : '#/dashboard';
    case 'tasks': {
      const query = [route.date && `date=${enc(route.date)}`, route.owner && `owner=${enc(route.owner)}`].filter(Boolean).join('&');
      return `#/tasks${route.task ? `/${enc(route.task)}` : ''}${query ? `?${query}` : ''}`;
    }
    case 'team':
      if (route.personId) return `#/team/person/${enc(route.personId)}`;
      if (route.agentId && route.splitId) return `#/team/${enc(route.agentId)}/split/${enc(route.splitId)}`;
      if (route.agentId && route.activity) return `#/team/${enc(route.agentId)}/${route.activity === 'context' ? 'context' : 'activity'}`;
      return route.agentId ? `#/team/${enc(route.agentId)}` : formatRoute(teamDirectory());
    case 'settings': return route.section ? `#/settings/${enc(route.section)}${route.entry ? `/${enc(route.entry)}` : ''}` : '#/settings';
    case 'calls': return route.settings ? `#/calls/${enc(route.settings)}/settings` : route.chat ? `#/calls/${enc(route.chat)}` : '#/calls';
    case 'meeting': return `#/meeting/${enc(route.chat)}${route.messages ? '/chat' : route.settings ? '/settings' : ''}`;
    default: return `#/${route.view}`;
  }
}

/** The Tasks page on `date` (none: today). */
function tasksRoute(date: string | undefined): Extract<Route, { view: 'tasks' }> {
  return date ? { view: 'tasks', date } : { view: 'tasks' };
}

export const route = signal<Route>(typeof location === 'undefined' ? { view: 'tasks' } : parseRoute(location.hash));

/** Last non-settings route, so closing Settings returns where the user was. */
let lastWorkRoute: Route = route.value.view === 'settings' ? { view: 'tasks' } : route.value;

/** Keep a workspace fallback even when a live Team profile becomes the Settings return. */
let lastWorkspace: Route = lastWorkRoute.view === 'team' ? { view: 'tasks' } : lastWorkRoute;

/** A chat route to a task's room (`chat.task`: a task has its id) opens that task instead; undefined for any other route. */
export function roomOpensTask(at: Route, chat: { task?: true } | undefined): Route | undefined {
  return at.view === 'chat' && chat?.task ? { view: 'tasks', task: at.id } : undefined;
}

/** What a screen can be about that may go away: a chat (its meeting too), a task, an agent, a person. */
export type Thing = 'chat' | 'task' | 'agent' | 'person';
const goneThings = new Set<string>(); // 'chat:<id>', …: deleted, left or no longer this person's to see

/** True for a screen of a thing this window knows to be gone. */
export function isGoneScreen(at: Route): boolean {
  const is = (kind: Thing, id: string | undefined) => id !== undefined && goneThings.has(`${kind}:${id}`);
  switch (at.view) {
    case 'chat': return is('chat', at.id);
    case 'meeting': return is('chat', at.chat);
    case 'calls': return is('chat', at.chat) || is('chat', at.settings);
    case 'tasks': return is('task', at.task);
    case 'team': return is('agent', at.agentId) || is('person', at.personId);
    default: return false;
  }
}

/** It was removed (the company's word, or this window's own step): Back passes its screens from now on. The one shown stays. */
export function thingGone(kind: Thing, id: string): void { goneThings.add(`${kind}:${id}`); }

/** It is there (again): joined once more, restored, or only now received. */
export function thingHere(kind: Thing, id: string): void { goneThings.delete(`${kind}:${id}`); }

/** A screen asked for it and there is none. News to the window: a Back that has just landed there goes on. */
export function foundGone(kind: Thing, id: string): void {
  if (goneThings.has(`${kind}:${id}`)) return;
  thingGone(kind, id);
  if (cameFrom !== undefined && isGoneScreen(route.value)) passOn();
}

let cameFrom: string | undefined; // the screen the last Back left; undefined after any other way to the screen shown
let passing = false; // a Back is under way over entries that are not to be shown

// popstate itself says nothing about direction. Number the entries this page adds, including layers and
// tapped links. Only follow Forward through a removed screen while another entry of ours is known ahead.
const STEP = 'autark-step';
let step = 0;
let furthest = 0;
let forward = false;
export function nextStep(): Record<string, number> {
  forward = false;
  furthest = ++step;
  return { [STEP]: step };
}

/** The history moved to an entry of ours: show it, unless its thing is gone. */
function traveled(): void {
  const at = parseRoute(location.hash);
  const to = (history.state as Record<string, unknown>)[STEP];
  forward = typeof to === 'number' && to > step;
  step = typeof to === 'number' ? to : 0;
  furthest = Math.max(step, furthest);
  if (leaving !== undefined) { if (!isGoneScreen(at)) route.value = at; return; } // leaveGone takes its own steps
  cameFrom = passing ? cameFrom : formatRoute(route.value);
  // after a step over a gone screen, the screen the Back left would seem like no Back at all
  if (isGoneScreen(at) || (passing && formatRoute(at) === cameFrom)) passOn();
  else { passing = false; route.value = at; }
}

/** One more Back; with nothing behind, the nearest step up that is neither gone nor the screen the Back left. */
function passOn(): void {
  if (forward) {
    if (step < furthest) { passing = true; history.forward(); return; }
    // A removed entry at the end: return to the last live screen, not one before it.
    passing = false;
    cameFrom = undefined;
  }
  if (canGoBack()) { passing = true; history.back(); return; }
  const left = cameFrom;
  let up = upFrom(parseRoute(location.hash));
  while (up && (isGoneScreen(up) || formatRoute(up) === left)) up = upFrom(up);
  navigate(up || { view: 'tasks' }, { replace: true });
}

/** A new screen: its own history entry, so Back returns to this one. `replace` shows it in this entry's place. */
export function navigate(requested: Route, options: { replace?: boolean } = {}): void {
  const next = requested.view === 'settings' ? settingsRoute(requested.section, requested.entry)
    : requested.view === 'team' && !requested.agentId && !requested.personId ? teamDirectory()
    : requested;
  const hash = formatRoute(next);
  const current = route.value;
  cameFrom = undefined;
  passing = false;
  if (current.view !== 'settings') lastWorkRoute = current;
  if (current.view !== 'settings' && current.view !== 'team') lastWorkspace = current;
  // the screen already shown, also by the bare start address: a second entry would make one Back seem dead
  if (location.hash === hash || (formatRoute(current) === hash && formatRoute(parseRoute(location.hash)) === hash)) { route.value = next; return; }
  if (options.replace) history.replaceState(history.state, '', hash); // a replace keeps whether an entry stands behind it
  else history.pushState({ ...nextStep(), [PUSHED]: true, [BEHIND]: formatRoute(current), ...(next.view === 'settings' && current.view !== 'settings' ? { [WORK_BEHIND]: formatRoute(current) } : {}) }, '', hash);
  route.value = next;
}

/** Marks a history entry this page pushed: an entry of ours stands behind it, so Back has somewhere to go. */
const PUSHED = 'autark-pushed'; // a screen of this app lies behind this entry
const ENTRY = 'autark-entry'; // an entry of this app with none behind it: where the page was opened

const BEHIND = 'autark-behind'; // on a PUSHED entry: the address of that screen

/** On an entry that opened Settings from another area: that area's address, kept while the computer's page list replaces the page. */
const WORK_BEHIND = 'autark-settings-work';

/** True when Back from this Settings page shows a screen the person was on; else it goes up, to the settings list. */
export function settingsOriginBehind(current: Route): boolean {
  return current.view === 'settings' && canGoBack();
}

/**
 * True when Back has a screen of this app to return to (an entry pushed by navigate or a link, or a layer on top of one);
 * false on a cold start or a link into a page just opened. history.length alone can't say it (it counts forward entries
 * and other pages too); at 1 there is surely nothing behind, whatever the mark says – a phone app cleared its history.
 * A browser keeps 50 entries: the oldest one left has its mark and nothing behind, which only `navigation` can tell.
 */
export function canGoBack(): boolean {
  const state = typeof history === 'undefined' ? null : (history.state as Record<string, unknown> | null | undefined);
  return !!state && (state[PUSHED] === true || state['autark-layer'] === true) && history.length !== 1
    && (globalThis as { navigation?: { canGoBack?: boolean } }).navigation?.canGoBack !== false;
}

/** One step up the app's own order of screens, for a Back with no screen behind it; false at the Tasks page. */
export function upFrom(at: Route): Route | false {
  switch (at.view) {
    case 'chat': return { view: 'chats' };
    case 'team': return at.agentId && (at.splitId || at.activity) ? { view: 'team', agentId: at.agentId } : teamDirectory();
    case 'tasks': { const { task, ...page } = at; return task ? page : false; }
    case 'settings': return at.section ? { view: 'settings' } : { view: 'tasks' };
    case 'chats':
    case 'dashboard': return { view: 'tasks' };
    case 'calls': return at.settings ? { view: 'calls' } : { view: 'tasks' }; // Calls rebuilt 07.12.2026: a tab root like Chats
    case 'meeting': return at.messages || at.settings ? { view: 'meeting', chat: at.chat } : { view: 'calls' }; // 3.1.184: the meeting goes on
  }
}

/** True for the screens of one chat: its page, its meeting, the chat or settings opened from Meetings. */
export const showsChat = (id: string) => (at: Route): boolean =>
  (at.view === 'chat' && at.id === id) || (at.view === 'meeting' && at.chat === id) || (at.view === 'calls' && (at.chat === id || at.settings === id));

/**
 * What this screen shows is gone (a chat deleted or left, an agent archived): `to` takes its place. The entries right behind
 * that would show it again (`isGone`, or the open details panel's own entry) are left first, and `to` never stands twice.
 */
export function leaveGone(to: Route, isGone: (at: Route) => boolean): void {
  const state = history.state as Record<string, unknown> | null;
  if (state && state === leaving) return; // told twice (the click and the company's update): one step back is under way
  const behind = typeof state?.[BEHIND] === 'string' ? state[BEHIND] : undefined;
  const before = behind === undefined ? undefined : parseRoute(behind);
  const leave = state?.['autark-layer'] === true || (before !== undefined && (behind === formatRoute(to) || isGone(before) || isGoneScreen(before)));
  if (!leave || !canGoBack()) { leaving = undefined; navigate(to, { replace: true }); return; }
  // after the router's and the layers' own listeners: route.value is the entry gone back to
  window.addEventListener('popstate', () => {
    if (formatRoute(route.value) === formatRoute(to)) leaving = undefined;
    else leaveGone(to, isGone);
  }, { once: true });
  leaving = state;
  history.back();
}
export function leaveRemovedMeeting(id: string, at = route.peek()): void {
  if ((at.view === 'meeting' || at.view === 'calls') && showsChat(id)(at)) leaveGone({ view: 'calls' }, showsChat(id));
}
let leaving: unknown; // the entry leaveGone is stepping back from, until it has arrived

/** Removal can finish on the profile or after Back has already opened Settings. */
export function personRemoved(personId: string): void {
  thingGone('person', personId);
  const current = route.value;
  if (current.view === 'team' && current.personId === personId) leaveGone(teamDirectory(), (at) => at.view === 'team' && at.personId === personId);
  if (lastWorkRoute.view === 'team' && lastWorkRoute.personId === personId) lastWorkRoute = lastWorkspace;
}

/** Goes back where that place is right behind: a second entry for it would make its own Back or × open Settings again. */
export function closeSettings(): void {
  if (route.value.view === 'settings' && canGoBack() && (history.state as Record<string, unknown>)[WORK_BEHIND] === formatRoute(lastWorkRoute)) history.back();
  else navigate(lastWorkRoute.view === 'settings' || isGoneScreen(lastWorkRoute) ? { view: 'tasks' } : lastWorkRoute);
}

export function toggleSettings(): void {
  if (route.value.view === 'settings') closeSettings();
  else navigate({ view: 'settings' });
}

/** One Back: to the screen the person came from; with none behind, one step up in place (nothing loops). False: nothing is left. */
export function back(): boolean {
  if (canGoBack()) { history.back(); return true; }
  const up = upFrom(route.value);
  if (up) navigate(up, { replace: true });
  return up !== false;
}

/** True while a meeting's own settings are open, over the Meetings list or the meeting. */
export function meetingSettingsOpen(current: Route): boolean {
  return (current.view === 'calls' || current.view === 'meeting') && !!current.settings;
}

/** Closes a meeting's settings: the list or the meeting under them shows as it was. */
export function closeMeetingSettings(): void {
  if (meetingSettingsOpen(route.value)) back();
}

/** A spoken choice stays bound while the window loads. An ordinary tap has no prior reference. */
export interface CallRequest { conversationId: string; chatRef?: string }
/** Owner 18.11.2026 (the floating to-do button): the chat whose call starts once its header shows (CallHeader.tsx). */
export const callRequest = signal<CallRequest | null>(null);

/** The chat of an address '?call=1' or '?spoken=<chatRef>', until it is clear that the Android app opened it itself (calls/CallPill.tsx takeCallLink); then callRequest. */
export const callLink = signal<CallRequest | null>(null);

/** Calls rebuilt (P3 Android, 07.12.2026): a ring accepted in the phone's own call screen – the chat, the call, and whether the app already let the page play audio without a tap. */
export interface AnswerRequest { conversationId: string; callId: string; autoAudio: boolean }

/** The accept address the call layer takes (calls/CallPill.tsx takeAnswer): answered only when the Android app confirms it. */
export const answerRequest = signal<AnswerRequest | null>(null);

/** '#/chat/<id>?answer=<callId>&autoAudio=1' – the Android app's Accept – as a request; null for any other address. */
export function answerOfRoute(hash: string): AnswerRequest | null {
  const next = parseRoute(hash);
  const query = hash.split('?')[1];
  if (next.view !== 'chat' || !query) return null;
  const search = new URLSearchParams(query);
  const callId = search.get('answer');
  return callId ? { conversationId: next.id, callId, autoAudio: search.get('autoAudio') === '1' } : null;
}

/** Android Call or Accept: ask the app for confirmation (accepted-call.ts) once, never again on Back or reload. */
export function takeCallRoute(hash: string): void {
  const next = parseRoute(hash);
  if (next.view !== 'chat') return;
  const answer = answerOfRoute(hash);
  // A separate address: an older page must not see an ordinary call without the spoken binding.
  const spoken = /^#\/chat\/[A-Za-z0-9._~-]{1,200}\?spoken=([A-Za-z0-9._~:-]{1,200})$/.exec(hash)?.[1];
  if (spoken) callLink.value = { conversationId: next.id, chatRef: spoken };
  else if (/[?&]spoken=/.test(hash)) return;
  else if (answer) answerRequest.value = answer;
  else if (/[?&]call=1(&|$)/.test(hash)) callLink.value = { conversationId: next.id };
  else return;
  history.replaceState(history.state, '', formatRoute(next));
}

/**
 * An address from outside navigate: a phone app's link or a tapped notice of it sets location.hash. `from` is the address it
 * left: Back returns there, to the start screen too. A link the page opens with does not come here: the phone app puts it in
 * the start address's place (PhoneRoutes.opening).
 */
function arrived(from = ''): void {
  const behind = formatRoute(parseRoute(from)); // the bare start address is the Tasks page
  history.replaceState({ ...nextStep(), [PUSHED]: true, [BEHIND]: behind }, '', location.hash);
  // the same screen once more (a call link on the chat already shown): without this, one Back would seem dead
  if (behind === formatRoute(parseRoute(location.hash))) history.back();
}

export function startRouter(): void {
  takeCallRoute(location.hash);
  if (!history.state) history.replaceState({ [ENTRY]: true, [STEP]: 0 }, '', location.hash);
  const initial = (history.state as Record<string, unknown> | null)?.[STEP];
  step = furthest = typeof initial === 'number' ? initial : 0;
  forward = false;
  // an entry without a mark is new (a link); Back and Forward land on marked ones
  window.addEventListener('popstate', () => {
    if (history.state) { traveled(); return; }
    cameFrom = undefined;
    passing = false;
    route.value = parseRoute(location.hash);
  });
  window.addEventListener('hashchange', (event) => {
    takeCallRoute(location.hash);
    const opened = !history.state;
    if (opened) arrived((event as { oldURL?: string } | undefined)?.oldURL?.match(/#.*/)?.[0]);
    const at = parseRoute(location.hash);
    // what a tap opens is shown, gone or not (the screen says so); a gone entry of the history is not
    if (opened || (!passing && !isGoneScreen(at))) route.value = at;
  });
}

/** Convenience helpers used across the app. */
export const go = {
  chat: (id: string) => navigate({ view: 'chat', id }),
  calls: () => navigate({ view: 'calls' }),
  agent: (agentId: string) => navigate({ view: 'team', agentId }),
  /** B-057: a split's page under its agent. */
  split: (agentId: string, splitId: string) => navigate({ view: 'team', agentId, splitId }),
  /** What an agent does: its Activity page (its steps, newest first, and the context it is sent). */
  context: (agentId: string) => navigate({ view: 'team', agentId, activity: 'context' }),
  work: (agentId: string) => navigate({ view: 'team', agentId, activity: true }),
  /** A person's page in Team (F-52 people: 'per_…'). */
  person: (personId: string) => navigate({ view: 'team', personId }),
  settings: (section?: string) => navigate(section ? { view: 'settings', section } : { view: 'settings' }),
  /** The Tasks page; `owner` narrows "At work" to that agent (an older first argument, a Work filter, means nothing now). */
  tasks: (_filter?: string, owner?: string) => navigate({ view: 'tasks', ...(owner ? { owner } : {}) }),
};
