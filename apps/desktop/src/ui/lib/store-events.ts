// Event wiring: applies runtime deltas to the store signals and holds the `chat:<id>` topics of the listed chats
// and the open one. Called once from main.tsx.
// A chat's summary event puts its `last` into the chat's line list (store.ts upsertChat) – the conversations signal keeps
// no copy of the line.
// Owns: event → signal mapping, the chat list's `chat:<id>` topics, the one start notice (RC1), when a toast is
// seen already (its chat or the Tasks page open), the For-you clock's timing (F04); the calendar's events are applied
// by lib/day-store.ts (wireDay, called here). Who works arrives through lib/follow-work.ts, from an older PC via agent.activity –
// each running run with its chats and step – into `activity`, the one source for the live bar, the chat list, Team, tasks and the work stop
// (F10: with the runs of the person's other PCs, each with its deviceId); never with a chat's summary. F25: a start notice
// saying an update did not install stays until Dismiss or until its PC says something else (showStart).
// phone-local 02.12.2026: inside a phone app (lib/local-store.ts) a chat, a line, a task and an agent are its local store's – their
// stored-data events change nothing there (the same change arrives as a unit, pwa/local-page.ts), and only the open chat's topic is
// held (its notes, files and mentions); what is live only (who works, notices, calls, settings, accounts) still comes as events.
// 04.12.2026: "the open chat" is the chat on screen (store.ts shownConversationId) – an open task's room too: its topic is held
// here (no view holds one of its own) and a toast from it counts as seen.
// 25.12.2026: a PC that joins a company gives what it made before other ids ('ids.moved'): the open page, the lists and the
// tasks move here, everything else a window keeps under an id follows in lib/moved-ids.ts.
// Never: fetches big snapshots on every event (only on reconnect and after moved ids, see store.loadAll).

import { effect } from '@preact/signals';
import type { TaskView } from '../../shared/model/tasks.ts';
import { rpc } from './rpc.ts';
import {
  accounts, activity, allAgents, chatsLoading, conversationMap, conversations, dropBefore, dropMessage, forgetChat, forgetSignInFailure, fromEvent, loadAll,
  loadingSign, messages, models, signInFailures, putMessage, receiveSettings, removeById, roomOf, route, shownConversationId, systemInfo, todoClock, todos,
  updateState, upsertById, upsertChat, upsertChats, usage,
} from './store.ts';
import { dropTask, moveTasks, putTask, taskViews } from './task-map.ts';
import { openWork } from './working.ts';
import { nextListChange } from '../tasks/todo-time.ts';
import type { EventMap } from '../../shared/api/events.ts';
import type { Topic } from '../../shared/api/protocol.ts';
import { moveRoutes, navigate, roomOpensTask, type Route } from './router.ts';
import { movedIn, moveIds } from './moved-ids.ts';
import { dismissToastsWhere, settleStartNotice, toastNotification, toastStartNotice, type StartedPc } from './toasts.ts';
import { wirePeople } from './people.ts';
import { dayClock, wireDay } from './day-store.ts';
import { wireSplits } from '../splits/split-model.ts';
import { readsLocal } from './local-store.ts';

/** The most chat topics this page holds for the chat list (the PC refuses more than 256 topics per connection). */
const CHAT_TOPICS = 200;

/** A start notice older than this is not news any more (a window opened much later). */
const NOTICE_FRESH_MS = 6 * 60 * 60_000;
const NOTICE_KEY = 'wf.startNotice';

/** The id of the start notice this browser/window already showed (survives reloads). */
function shownNotice(): string | null {
  try { return localStorage.getItem(NOTICE_KEY); } catch { return null; }
}

function rememberNotice(id: string): void {
  try { localStorage.setItem(NOTICE_KEY, id); } catch { /* storage blocked: shown again after a reload */ }
}

/** What system.info says of the PC's start: an old failed line it settles goes, and its notice shows once while it is news. */
export function showStart(info: StartedPc & { notice?: { id: string; text: string; at: number; failed?: true } }, now = Date.now()): void {
  settleStartNotice(info);
  const notice = info.notice;
  if (!notice || now - notice.at > NOTICE_FRESH_MS || shownNotice() === notice.id) return;
  rememberNotice(notice.id);
  toastStartNotice(notice, info);
}

/** The person is where a toast's Open leads (shell/StatusLine.tsx) or sees what it is about: its chat, or the Tasks page
 *  (#/tasks) for a to-do outside a chat and – 17.11.2026, a second line
 *  over the page said the list's rows again – for any to-do its For-you list shows. The route and the list default to
 *  the store's. An open task shows its room's chat: a line there is seen. */
export function atToastTarget(
  item: { conversationId?: string; taskId?: string }, at: Route = route.peek(), list: ReadonlyArray<Pick<TaskView, 'id'>> = todos.peek(),
): boolean {
  if (at.view === 'chat') return item.conversationId === at.id || (item.taskId !== undefined && taskViews.peek().get(item.taskId)?.ledger?.askedIn === at.id); // a held step's to-do: its card stands in this chat (chat/HeldStep.tsx)
  if (at.view !== 'tasks') return false;
  if (at.task && item.conversationId !== undefined) {
    const task = taskViews.peek().get(at.task);
    if (item.conversationId === (task ? roomOf(task) : at.task)) return true;
  }
  return item.taskId !== undefined && (!item.conversationId || list.some((task) => task.id === item.taskId));
}

/** setTimeout's longest reliable delay is ~24.8 days; the clock re-arms after a day at most. */
const MAX_CLOCK_DELAY = 86_400_000;

/**
 * F04: moves the For-you clock (store.todoClock) whenever the to-dos change and at the next
 * moment a row reads differently by time alone – a timer leaving "Later", a countdown minute,
 * "2 minutes ago" moving on, a due time passing, "Tomorrow" at midnight (tasks/todo-time.ts
 * nextListChange). One timeout to that moment, never an interval.
 */
function wireTodoClock(): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = () => {
    clearTimeout(timer);
    timer = undefined;
    const now = Date.now();
    todoClock.value = now;
    const next = nextListChange(todos.peek(), now);
    if (next !== undefined) timer = setTimeout(tick, Math.min(next - now + 25, MAX_CLOCK_DELAY));
  };
  effect(() => {
    void todos.value; void dayClock.value; // re-read at every change of the list and at the profile's midnight (day-store.ts)
    tick();
  });
}

/** Chats that are here sooner show no sign. */
export const SIGN_AFTER_MS = 500;

/**
 * A runtime notification reaches this window. OS notifications and their sound are main's job; in-window we show a toast
 * for what matters (a to-do, a blocker or an important message stays until Open or Dismiss, see below). The runtime's
 * `toast` flag follows the chat's notification level (C3). `clear` with a tag: it ended elsewhere, its toast goes (11.1.30).
 */
export function hearNotice(note: EventMap['notify']): void {
  if (note.clear) { if (note.tag) dismissToastsWhere((shown) => shown.tag === note.tag); return; }
  if (!note.toast) return;
  if (atToastTarget(note) && document.hasFocus()) return; // the person sees it already
  toastNotification(note);
}

export function wireEvents(): void {
  rpc.subscribe(['chats', 'tasks', 'org', 'providers', 'system']);
  rpc.onOpen(() => { openWork.value = []; void loadAll(); }); // who has work open is heard again after each connect (runtime/rpc/server.ts)

  // chats / messages – a phone app's are its local store's (pwa/local-page.ts)
  const stored = (): boolean => !readsLocal();
  rpc.on('conversation.upserted', (chat) => { if (stored()) upsertChat(chat); }); // its `last` goes into the chat's list (store.ts)
  // A linked device's chats come together: one change of the list. The single events after it say nothing new (upsertChat).
  rpc.on('chats.loaded', ({ chats }) => { if (stored()) upsertChats(chats); });
  rpc.on('chats.loading', ({ loading }) => { chatsLoading.value = loading && stored(); });
  rpc.on('ids.moved', ({ sources }) => {
    if (!stored()) return; // a phone app shows its local store's ids
    moveIds(sources, (to) => {
      moveRoutes(to); // before the reload: it keeps the open chat, by its id
      conversations.value = movedIn(conversations.peek(), to);
      allAgents.value = movedIn(allAgents.peek(), to);
      activity.value = movedIn(activity.peek(), to);
      openWork.value = movedIn(openWork.peek(), to);
      moveTasks(to);
      for (const id of [...messages.keys()]) if (to(id) !== id) forgetChat(id); // read again under the new id
    });
    void loadAll();
  });
  effect(() => { if (rpc.status.value !== 'open') chatsLoading.value = false; }); // the next connection is told anew (runtime/rpc/server.ts KEPT)
  effect(() => {
    if (!chatsLoading.value) { loadingSign.value = false; return; }
    const late = setTimeout(() => { loadingSign.value = true; }, SIGN_AFTER_MS);
    return () => clearTimeout(late);
  });
  rpc.on('conversation.removed', ({ id }) => { if (stored()) { fromEvent(() => removeById(conversations, id)); forgetChat(id); } });
  rpc.on('message.created', (message) => { if (stored()) putMessage(message, true); });
  rpc.on('message.updated', (message) => { if (stored()) putMessage(message); });
  rpc.on('message.removed', ({ id, conversationId }) => { if (stored()) dropMessage(conversationId, id); });
  rpc.on('messages.oldRemoved', ({ conversationId, before }) => { if (stored()) dropBefore(conversationId, before); });

  // tasks
  rpc.on('task.upserted', (task) => {
    if (task.status === 'done' || task.status === 'dropped') dismissToastsWhere((toast) => toast.taskId === task.id); // answered elsewhere (phone, an agent): its toast goes
    if (!stored()) return;
    fromEvent(() => {
      putTask(task); // the window's one task map (task-map.ts): the list, the detail and the chat read it
      const room = conversationMap.peek().get(task.id); // its room arrived before it (a sync batch): it is a task's room now (rebuild tasks P1)
      if (room && !room.task) upsertById(conversations, { ...room, task: true });
    });
  });
  rpc.on('task.removed', ({ id }) => { if (stored()) fromEvent(() => dropTask(id)); dismissToastsWhere((toast) => toast.taskId === id); });
  wireDay(); // B-041: calendar.upserted/removed and the day clock

  // org
  rpc.on('agent.upserted', (agent) => { if (stored()) fromEvent(() => upsertById(allAgents, agent)); }); // one list: archived or restored is its `archivedAt`
  rpc.on('agent.removed', ({ id }) => { if (stored()) fromEvent(() => removeById(allAgents, id)); });
  rpc.on('agent.activity', ({ active, open }) => { activity.value = active; openWork.value = open ?? []; }); // an older PC's (lib/follow-work.ts); 04.12.2026: who has work open (lib/working.ts)
  wirePeople(); // F-52: person.upserted
  wireSplits(); // B-057: split.upserted, and an agent's groups read again when its split runs start or end

  // providers
  rpc.on('account.upserted', (account) => { upsertById(accounts, account); if (account.state === 'ok' || account.state === 'cooling') forgetSignInFailure(account.id); });
  rpc.on('account.removed', ({ id }) => { removeById(accounts, id); forgetSignInFailure(id); });
  rpc.on('account.sign_in_failed', ({ id, message }) => { signInFailures.value = { ...signInFailures.value, [id]: { message, at: Date.now() } }; });
  rpc.on('usage.updated', (list) => { usage.value = list; });
  rpc.on('models.updated', (list) => { models.value = list; });

  // system
  rpc.on('settings.updated', receiveSettings);
  rpc.on('update.state', (state) => { updateState.value = state; }); // also right after every (re)connect's subscribe (runtime/rpc/server.ts KEPT): a phone has no other way to read it
  rpc.on('notify', hearNotice);

  // RC1: the start notice ("Updated to X · N tasks continued") once per start, also after a reload. F25: one saying an
  // update did not install stays until Dismiss or until that PC says something else.
  effect(() => { const info = systemInfo.value; if (info) showStart(info); });

  // Einfach-Runde 29.11.2026: the lines of every chat this device lists arrive, not only the open chat's – so a chat's
  // list row and its lines come from the same events and a chat opens with its newest line already here. The open chat
  // counts too (a chat the list leaves out). Newest activity first, at most CHAT_TOPICS (the PC takes 256 per connection).
  const held = new Set<Topic>();
  effect(() => {
    const open = shownConversationId.value;
    const wanted = new Set<Topic>();
    if (open) wanted.add(`chat:${open}`);
    const newest = readsLocal() ? [] : conversations.value.slice().sort((a, b) => (b.lastMessageAt ?? b.updatedAt) - (a.lastMessageAt ?? a.updatedAt)); // a phone app's lines come as units
    for (const chat of newest) {
      if (wanted.size >= CHAT_TOPICS) break;
      wanted.add(`chat:${chat.id}`);
    }
    const gone = [...held].filter((topic) => !wanted.has(topic));
    const fresh = [...wanted].filter((topic) => !held.has(topic));
    for (const topic of gone) held.delete(topic);
    for (const topic of fresh) held.add(topic);
    if (gone.length) rpc.unsubscribe(gone);
    if (fresh.length) rpc.subscribe(fresh);
  });

  // A chat route to a task's room opens its task – as soon as the store knows the chat is one (router.ts roomOpensTask).
  effect(() => { const next = roomOpensTask(route.value, route.value.view === 'chat' ? conversationMap.value.get(route.value.id) : undefined); if (next) navigate(next, { replace: true }); });

  // A toast goes once the person is where its Open leads, also when the window comes back to that view.
  effect(() => { void route.value; void todos.value; dismissToastsWhere(atToastTarget); }); // a to-do reaching the list after its toast too
  window.addEventListener('focus', () => dismissToastsWhere(atToastTarget));

  wireTodoClock();
}
