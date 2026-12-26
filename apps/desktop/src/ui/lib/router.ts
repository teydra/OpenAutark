// Hash router for the single shell. Views:
//   #/tasks[/<taskId>][?date=<YYYY-MM-DD>][&owner=<agentId>] (the default) · #/chats · #/chat/<id> · #/calls (the Calls page)
//   · #/dashboard[/<plugin>] (that plugin's dashboard, else the first in the bar, or the ways to one: plugins/DashboardView.tsx)
//   · #/team[/<agentId>] · #/team/<agentId>/activity · #/team/<agentId>/split/<splitId> · #/team/person/<personId>
//   · #/team/person/new (F13: Add person – a page, person ids are 'per_…')
//   · #/settings[/<page>]  (a split's page under its agent; a Settings page, or an older name mapped to the page that
//     holds those rows, see settingsPage) · #/settings/plugins/<id> (that page at one plugin, an installed one or one of the
//     store: it only opens there, settings/plugin-entry.ts)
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
// An entry that opened Settings notes that the place it was opened from is behind it (ORIGIN); leaveSettings goes there.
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
  appearance: 'general', customize: 'general', notifications: 'profile',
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

/** `up`: this step is itself a Back, so it notes no place to return to. */
export function navigate(requested: Route, options: { replace?: boolean; fromGroupInfo?: boolean; up?: boolean } = {}): void {
  const next = requested.view === 'settings' ? settingsRoute(requested.section, requested.entry)
    : requested.view === 'team' && !requested.agentId && !requested.personId ? teamDirectory()
    : requested;
  const hash = formatRoute(next);
  const current = route.value;
  if (current.view !== 'settings') lastWorkRoute = current;
  if (current.view !== 'settings' && current.view !== 'team') lastWorkspace = current;
  if (location.hash === hash) { route.value = next; return; }
  if (options.replace) history.replaceState(history.state, '', hash); // a replace keeps whether an entry stands behind it
  else history.pushState({ [PUSHED]: true, ...(options.fromGroupInfo ? { [GROUP_PROFILE]: hash } : {}), ...(options.up ? {} : originMark(current, next)) }, '', hash);
  route.value = next;
}

/** Marks a history entry this page pushed: an entry of ours stands behind it, so Back has somewhere to go. */
const PUSHED = 'autark-pushed';
const GROUP_PROFILE = 'autark-group-profile';

/** On an entry that opened Settings from another area, or a page from the Settings list: its own address. */
const ORIGIN = 'autark-settings-origin';
/** On an entry that opened Settings from another area: that area's address, kept while the computer's page list replaces the page. */
const WORK_BEHIND = 'autark-settings-work';

function originMark(current: Route, next: Route): Record<string, string> {
  if (next.view !== 'settings' || (current.view === 'settings' && (current.section || !next.section))) return {};
  return { [ORIGIN]: formatRoute(next), ...(current.view === 'settings' ? {} : { [WORK_BEHIND]: formatRoute(current) }) };
}

/** True when the place Settings was opened from is right behind this entry (a replacement keeps history.state, so the address must still match). */
export function settingsOriginBehind(current: Route): boolean {
  return current.view === 'settings' && canGoBack() && (history.state as Record<string, unknown>)[ORIGIN] === formatRoute(current);
}

/**
 * One Back in Settings on a phone: to where it was opened from – any other area, or the Settings list for a page opened
 * there. Without such an entry (a link, a restart) a page goes to the list and the list to the Tasks page.
 */
export function leaveSettings(): void {
  const current = route.value;
  if (current.view !== 'settings') return;
  if (settingsOriginBehind(current)) history.back();
  else navigate(current.section ? { view: 'settings' } : { view: 'tasks' }, { up: true });
}

/** A replacement keeps history.state, so the marker must still match this profile. */
export function fromGroupInfo(current: Route): boolean {
  return current.view === 'team' && canGoBack() && history.state?.[GROUP_PROFILE] === formatRoute(current);
}

/**
 * True when Back has an entry of this app to return to – the current entry was pushed by navigate (or a layer on top of
 * one); false on a cold start or a link straight into this address. history.length alone can't say it: it counts
 * forward entries and other pages too.
 */
export function canGoBack(): boolean {
  const state = typeof history === 'undefined' ? null : (history.state as Record<string, unknown> | null | undefined);
  return !!state && (state[PUSHED] === true || state['autark-layer'] === true);
}

/** This PC's things took other ids (lib/moved-ids.ts): the same page stays open, under the address it has now. */
export function moveRoutes(to: (id: string) => string): void {
  const moved = (at: Route): Route => Object.fromEntries(Object.entries(at).map(([key, value]) => [key, typeof value === 'string' ? to(value) : value])) as Route;
  lastWorkRoute = moved(lastWorkRoute);
  lastWorkspace = moved(lastWorkspace);
  const next = moved(route.value), hash = formatRoute(next);
  const same = hash === formatRoute(route.value);
  if (same && !history.state) return;
  // the marks of this entry (GROUP_PROFILE, ORIGIN, WORK_BEHIND) are addresses too, also on a page without an id (Settings)
  const marks = Object.entries((history.state ?? {}) as Record<string, unknown>).map(([key, value]) => [key, typeof value === 'string' && value.startsWith('#/') ? formatRoute(moved(parseRoute(value))) : value]);
  history.replaceState(Object.fromEntries(marks), '', hash);
  if (!same) route.value = next;
}

/** Removal can finish on the profile or after Back has already opened Settings. */
export function personRemoved(personId: string): void {
  const current = route.value;
  if (current.view === 'team' && current.personId === personId) navigate(teamDirectory(), { replace: true });
  if (lastWorkRoute.view === 'team' && lastWorkRoute.personId === personId) lastWorkRoute = lastWorkspace;
}

/** Goes back where that place is right behind: a second entry for it would make its own Back or × open Settings again. */
export function closeSettings(): void {
  if (route.value.view === 'settings' && canGoBack() && (history.state as Record<string, unknown>)[WORK_BEHIND] === formatRoute(lastWorkRoute)) history.back();
  else navigate(lastWorkRoute.view === 'settings' ? { view: 'tasks' } : lastWorkRoute);
}

export function toggleSettings(): void {
  if (route.value.view === 'settings') closeSettings();
  else navigate({ view: 'settings' });
}

/** Back to where the person came from (an entry of ours behind this one); the Tasks page in place when there is none. */
export function back(): void {
  if (canGoBack()) history.back();
  else navigate({ view: 'tasks' }, { replace: true });
}

/** True while a meeting's own settings are open, over the Meetings list or the meeting. */
export function meetingSettingsOpen(current: Route): boolean {
  return (current.view === 'calls' || current.view === 'meeting') && !!current.settings;
}

/** Closes a meeting's settings: the list or the meeting under them shows as it was. */
export function closeMeetingSettings(): void {
  const current = route.value;
  if (!meetingSettingsOpen(current)) return;
  if (canGoBack()) history.back();
  else navigate(current.view === 'meeting' ? { view: 'meeting', chat: current.chat } : { view: 'calls' }, { replace: true });
}

/** Owner 18.11.2026 (the floating to-do button): the chat whose call starts once its header shows (CallHeader.tsx). */
export const callRequest = signal<string | null>(null);

/** The chat of an address '#/chat/<id>?call=1', until it is clear that the Android app opened it itself (calls/CallPill.tsx takeCallLink); then callRequest. */
export const callLink = signal<string | null>(null);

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

/**
 * '#/chat/<id>?call=1' is the call of the Android app's bubble; '#/chat/<id>?answer=<callId>&autoAudio=1' is its Accept
 * (each taken only when the app confirms it, calls/accepted-call.ts). The request is noted and the address loses its query, so Back or a reload never asks again.
 */
export function takeCallRoute(hash: string): void {
  const next = parseRoute(hash);
  if (next.view !== 'chat') return;
  const answer = answerOfRoute(hash);
  if (answer) answerRequest.value = answer;
  else if (/[?&]call=1(&|$)/.test(hash)) callLink.value = next.id;
  else return;
  history.replaceState(history.state, '', formatRoute(next));
}

export function startRouter(): void {
  takeCallRoute(location.hash);
  window.addEventListener('popstate', () => { route.value = parseRoute(location.hash); });
  window.addEventListener('hashchange', () => { takeCallRoute(location.hash); route.value = parseRoute(location.hash); });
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
