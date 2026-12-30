// The one route table: for every route what the desktop frame's side and main zones show and what the phone stack shows.
// Shell.tsx, Sidebar.tsx and MobileShell.tsx draw the zones from it; nothing else switches on the route.
//   side  – the sidebar's content and its header as data (Chats, Settings, the Calls list); a meeting has none.
//   main  – the main zone's content; `header` when the route hands its header row over as data, else the view draws its
//           own top row with lib/header.tsx.
//   phone – tab root or pushed (no tab bar; the body draws its own top row with Back: a chat, an agent, a person), the
//           title, the body and the nav's header data.
// The Tasks page is the default route (the first-run layer while it is open); an open task (#/tasks/<id>) is its room's
// chat (tasks/TaskChat.tsx). A connection that may not read chats gets the Tasks page instead (shell/gates.ts).
// Owns: route → view mapping, the phone's title and push rule. Never: layout chrome, header markup or view content.

import { h } from 'preact';
import type { ComponentChildren } from 'preact';
import { Header } from '../lib/header.tsx';
import type { HeaderProps, HeaderZone } from '../lib/header.tsx';
import type { Route } from '../lib/router.ts';
import { DESTINATIONS } from '../lib/vocab.ts';
import type { NavKey } from '../lib/vocab.ts';
import { ChatView } from '../chat/ChatView.tsx';
import { ChatList, chatListHeader } from '../chat/ChatList.tsx';
import { FirstRun } from '../onboarding/FirstRun.tsx';
import { bareWindow, beforeUser, firstRunActive } from '../onboarding/first-run.ts';
import { StartHold } from '../onboarding/HomeCards.tsx';
import { FIRST_RUN_TITLE } from '../onboarding/first-run-model.ts';
import { TasksPage } from '../tasks/TasksPage.tsx';
import { TaskChat } from '../tasks/TaskChat.tsx';
import { roomOf, settings } from '../lib/store.ts';
import { taskViews } from '../lib/task-map.ts';
import { TeamNav } from '../team/TeamNav.tsx';
import { AgentView } from '../team/AgentView.tsx';
import { AgentActivity } from '../team/AgentActivity.tsx'; // #/team/<agentId>/activity
import { PersonView } from '../team/PersonView.tsx';
import { SplitView } from '../splits/SplitView.tsx'; // B-057: #/team/<agentId>/split/<splitId>
import { Settings, settingsSectionTitle } from '../settings/Settings.tsx';
import { homeSettingsHeader, SettingsNav, settingsNavHeader } from '../settings/SettingsNav.tsx';
import { isMobile } from '../lib/platform.ts';
import { DashboardView, dashboardHeading, dashboardTitle } from '../plugins/DashboardView.tsx'; // #/dashboard: a plugin's dashboard
import { chatRouteAllowed } from './gates.ts';
import { MeetingView } from '../meeting/MeetingView.tsx'; // 3.1.184: #/meeting/<chatId>
import { CallsPage, MeetingsEmpty, callsListHeader } from '../calls/CallsPage.tsx'; // Calls rebuilt 07.12.2026: #/calls; 3.1.91: the list beside the chat it opens

/** A zone's header row as data (lib/header.tsx props; the frame sets the zone). */
export type HeaderSource = () => HeaderProps;

export interface ZoneView {
  /** The frame remounts the zone's content (and header) when this changes. */
  key: string;
  body: ComponentChildren;
  /** The zone's header row as data; absent = the body draws its own top row (main zone only). */
  header?: HeaderSource;
}

export interface DesktopViews {
  side: ZoneView & { header: HeaderSource };
  main: ZoneView;
}

export interface PhoneView {
  key: string;
  body: ComponentChildren;
  /** Pushed on top of a tab: no tab bar, and no row of the frame – the body draws its own with Back (lib/header.tsx backCell). */
  pushed: boolean;
  /** The top row's title ('' when the body's own heading names it); a dashboard's opens its menu. */
  title: ComponentChildren;
  /** The frame's row has Back (lib/router.ts back): to the screen before, else to the Tasks page (the settings list) or to all settings (a page); pushed screens draw their own row with Back. */
  back?: 'tasks' | 'settings';
  /** The body's header data – a nav's (Chats) or the Tasks page's: its search takes the place of the palette search. */
  header?: HeaderSource;
}

/** Draws a zone's header row from its source (keyed by the zone's key in the frame). */
export function ZoneHeader(props: { read: HeaderSource; zone: HeaderZone }) {
  return h(Header, { ...props.read(), zone: props.zone });
}

/** The chat route's view: the chat, or the Tasks page where this connection may not read chats. */
function chatBody(id: string): { key: string; body: ComponentChildren } {
  return chatRouteAllowed() ? { key: `chat:${id}`, body: h(ChatView, { key: id, conversationId: id }) } : { key: 'tasks', body: h(TasksPage, null) };
}

function sideView(current: Route): DesktopViews['side'] {
  switch (current.view) {
    case 'settings': return { key: 'settings', body: h(SettingsNav, null), header: settingsNavHeader };
    case 'calls': return { key: 'calls', body: h(CallsPage, null), header: callsListHeader };
    default: return { key: 'chats', body: h(ChatList, null), header: chatListHeader };
  }
}

/** The team route's page: a person, a split of an agent (B-057) or an agent; plain #/team is Settings › Team (lib/router.ts). */
function teamBody(current: Extract<Route, { view: 'team' }>): { key: string; body: ComponentChildren } {
  if (current.personId) return { key: `person:${current.personId}`, body: h(PersonView, { key: current.personId, personId: current.personId }) };
  if (current.agentId && current.splitId) return { key: `split:${current.splitId}`, body: h(SplitView, { key: current.splitId, agentId: current.agentId, splitId: current.splitId }) };
  if (current.agentId && current.activity) return { key: `activity:${current.agentId}`, body: h(AgentActivity, { key: current.agentId, agentId: current.agentId, context: current.activity === 'context' }) };
  if (current.agentId) return { key: `agent:${current.agentId}`, body: h(AgentView, { key: current.agentId, agentId: current.agentId }) };
  return { key: 'team', body: h(TeamNav, null) };
}

const EMPTY_CHATS: HeaderSource = () => ({ title: '' });

/** 3.1.184: a room's meeting screen (the Tasks page where this connection may not read chats); a phone's meeting chat. */
function meetingBody(current: Extract<Route, { view: 'meeting' }>, phone: boolean): { key: string; body: ComponentChildren } {
  if (!chatRouteAllowed()) return { key: 'tasks', body: h(TasksPage, null) };
  if (current.messages && phone) return chatBody(current.chat);
  return { key: `meeting:${current.chat}`, body: h(MeetingView, { key: current.chat, conversationId: current.chat, phone }) };
}

function mainView(current: Route): ZoneView {
  switch (current.view) {
    case 'chat': return chatBody(current.id);
    case 'meeting': return meetingBody(current, false);
    case 'chats': return { key: 'chats', body: h('div', { class: 'main-empty' }), header: EMPTY_CHATS };
    case 'team': return teamBody(current);
    case 'dashboard': return { key: 'dashboard', body: h(DashboardView, null), header: () => ({ title: dashboardHeading(false) }) };
    case 'settings': return { key: 'settings', body: h(Settings, null) };
    case 'calls': return current.chat ? chatBody(current.chat) : { key: 'calls', body: h(MeetingsEmpty, null), header: EMPTY_CHATS }; // 3.1.91: the chat a call opened
    default: return current.task && chatRouteAllowed() ? { key: 'tasks', body: h(TasksPage, { task: current.task }) } : tasksBody(); // its chat beside the list
  }
}

/** The Tasks page: the first-run layer while it is open, else the page. */
function tasksBody(): ZoneView {
  if (bareWindow() && !settings.value) return { key: 'start-hold', body: h(StartHold, null) };
  return firstRunActive() ? { key: 'first-run', body: h(FirstRun, null) } : { key: 'tasks', body: h(TasksPage, null) };
}

/** An open task on a phone: its room's chat, keyed by the room (peeked – the frame does not redraw on task changes); else the page. */
function taskBody(id: string): ZoneView {
  if (!chatRouteAllowed()) return tasksBody();
  const task = taskViews.peek().get(id);
  const room = task ? roomOf(task) : id;
  return { key: `task:${room}`, body: h(TaskChat, { key: room, taskId: id }) };
}

/** The settings of a user without a company: the list beside the page, in a narrow window one after the other as on a phone. */
function homeSettings(section: string | undefined): DesktopViews {
  const list = h(SettingsNav, { home: true });
  const side = { key: 'settings', body: list, header: settingsNavHeader };
  if (isMobile.value && !section) return { side, main: { key: 'settings-list', body: list, header: homeSettingsHeader } };
  return { side, main: { key: 'settings', body: h(Settings, { home: true }) } };
}

/** The desktop frame's side and main zones for a route. */
export function desktopViews(current: Route): DesktopViews {
  if (current.view === 'settings' && bareWindow() && !beforeUser()) return homeSettings(current.section);
  // A user without a company has one screen and the settings: a link into a chat or a dashboard leads to that screen. Before
  // there is a user, so does one into the settings.
  return { side: sideView(current), main: beforeUser() || (bareWindow() && current.view !== 'settings') ? tasksBody() : mainView(current) };
}

/** The top row's title of a tab: the destination's name, Settings for the settings list. */
export function tabTitle(current: Route): string {
  if (current.view === 'settings') return 'Settings';
  if (current.view === 'tasks' && firstRunActive()) return FIRST_RUN_TITLE; // the computer's header says the same
  if (current.view === 'dashboard') return dashboardTitle();
  const key: NavKey = current.view === 'chat' ? 'chats' : current.view === 'meeting' ? 'calls' : current.view;
  return DESTINATIONS[key];
}

/** 3.1.184: a meeting takes the whole width – the desktop shell draws no side zone for it. */
export function fullWidth(current: Route): boolean {
  return current.view === 'meeting';
}

/** Pushed screens: a chat, a meeting, an open task (its chat), an agent and a person. */
export function isPushed(current: Route): boolean {
  if (current.view === 'chat') return chatRouteAllowed();
  if (current.view === 'meeting') return chatRouteAllowed(); // 3.1.184: its own screen, no tab bar
  if (current.view === 'calls') return !!current.chat && chatRouteAllowed(); // 3.1.91: a chat opened from Calls, Back returns there
  if (current.view === 'tasks') return !!current.task && chatRouteAllowed();
  return current.view === 'team' && !!(current.agentId || current.personId);
}

/** The phone stack for a route. */
export function phoneView(current: Route): PhoneView {
  const pushed = isPushed(current);
  switch (current.view) {
    case 'chat': return { ...chatBody(current.id), pushed, title: pushed ? '' : tabTitle({ view: 'tasks' }) };
    case 'chats': return { key: 'chats', body: h(ChatList, null), pushed, title: tabTitle(current), header: chatListHeader };
    case 'meeting': return { ...meetingBody(current, true), pushed, title: pushed ? '' : tabTitle({ view: 'tasks' }) };
    case 'calls': return pushed && current.chat
      ? { ...chatBody(current.chat), pushed, title: '' }
      : { key: 'calls', body: h(CallsPage, null), pushed, title: tabTitle(current), header: callsListHeader };
    case 'tasks': return pushed && current.task
      ? { ...taskBody(current.task), pushed, title: '' } // the task's chat: its own row with Back
      : { ...tasksBody(), pushed, title: tabTitle(current) };
    case 'settings': return current.section
      ? { key: 'settings', body: h(Settings, null), pushed, title: settingsSectionTitle(current.section), back: 'settings', header: settingsNavHeader } // F20: the settings search, not the palette
      : { key: 'settings-list', body: h(SettingsNav, null), pushed, title: tabTitle(current), back: 'tasks', header: settingsNavHeader };
    case 'dashboard': return { key: 'dashboard', body: h(DashboardView, null), pushed, title: dashboardHeading(true) };
    case 'team': return { ...teamBody(current), pushed, title: pushed ? '' : tabTitle({ view: 'settings' }) };
  }
}
