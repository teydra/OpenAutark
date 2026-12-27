// The "due" notice (17.11.2026, the owner: three stacked "Due: …" cards that stay far too long; Einfach-Runde 2 point 17,
// 30.11.2026): the to-dos of one person that fall due are ONE notice, built here once – "Due: Call the tax office" for one,
// "3 to-dos due" with their titles for several – under the tag "due" and with closeAfterMs. Every receiver (the window's
// toasts, the PWA's worker, the Android app, the iPhone app) only replaces the notice open under that tag and
// closes it after closeAfterMs; none of them reads the title any more. To-dos that fall due while the notice is still
// open (within DUE_SHOW_MS) join it: each title once, the newest five, oldest first. An appointment that starts soon
// ("Soon: Standup at 10:00") is no to-do: it has a notice of its own (tag soon:<its key>) that stays until it starts – the
// phone apps close it then (Android and iOS at most 10 min, SOON_MS), so the reminder is still there when the phone is looked at.
// A meeting's opens that meeting's screen, where the person joins; any other appointment opens the Tasks page. It names
// no chat: a reminder is no message of it (an open chat must not swallow it, "sound off" there must not mute it).
// Owns: the due and soon notices' text, tag, route and how long they stay. Never: decides what fell due (tasks/due.ts does)
// or sends it (tasks/give.ts tell does).

import type { NotificationInput } from '../contracts.ts';

/** The one tag every due notice is shown under. */
export const DUE_TAG = 'due';
/** How long a due notice stays before it closes by itself. */
export const DUE_SHOW_MS = 6_000;
/** Titles one notice names. */
const DUE_ITEMS = 5;

/** A to-do that fell due now, for whom (HUMAN_ID or a colleague's per_… id). An appointment (tasks/due.ts soon) has `lead`
 *  ("Soon" instead of "Due"), `startsAt` and `key` (calendar/noticed.ts noticeKey), a meeting's also `meetingId` (its chat).
 *  `last`: what the notice says at its end (tasks/tell.ts). */
export interface DueItem { who: string; title: string; body: string; last?: string; taskId?: string; lead?: string; startsAt?: number; key?: string; meetingId?: string }

/** The tag of an appointment's own notice: `soon:` and its notice key. */
export const SOON_TAG = 'soon';

export class DueNotices {
  /** Per person: the titles the notice open now names, and when it closes. */
  private readonly open = new Map<string, { items: string[]; until: number }>();

  /** One notice per person for the to-dos of `due` (in the order they fell due), joined with the titles of the notice still
   *  open; an appointment gets a notice of its own that stays until it starts (4A3, "ich will Benachrichtigungen aufs Handy":
   *  a reminder that closed after 6 s was gone before the phone was looked at). */
  notices(due: readonly DueItem[], now: number): Array<{ who: string; notice: NotificationInput }> {
    const out: Array<{ who: string; notice: NotificationInput }> = [];
    for (const item of due.filter((entry) => entry.startsAt !== undefined)) {
      out.push({
        who: item.who,
        notice: {
          kind: 'todo', tag: `${SOON_TAG}:${item.key ?? item.startsAt}`, closeAfterMs: Math.max(DUE_SHOW_MS, item.startsAt! - now),
          route: item.meetingId ? `#/meeting/${encodeURIComponent(item.meetingId)}` : '#/tasks',
          title: `${item.lead ?? 'Soon'}: ${item.title}`, body: item.body,
        },
      });
    }
    const todos = due.filter((entry) => entry.startsAt === undefined);
    for (const who of new Set(todos.map((item) => item.who))) {
      const mine = todos.filter((item) => item.who === who);
      const before = this.open.get(who);
      const kept = before && before.until > now ? before.items : [];
      const fresh = mine.map((item) => item.title);
      const items = [...kept.filter((title) => !fresh.includes(title)), ...fresh.filter((title, at) => fresh.indexOf(title) === at)].slice(-DUE_ITEMS);
      this.open.set(who, { items, until: now + DUE_SHOW_MS });
      const one = items.length === 1 ? mine[mine.length - 1] : undefined;
      const last = mine.find((item) => item.last)?.last;
      const body = (text: string) => [text, last].filter(Boolean).join(' · ');
      out.push({
        who,
        notice: {
          kind: 'todo', tag: DUE_TAG, closeAfterMs: DUE_SHOW_MS, route: '#/tasks',
          ...(one ? { title: `${one.lead ?? 'Due'}: ${one.title}`, body: body(one.body), ...(one.taskId ? { taskId: one.taskId } : {}) }
            : { title: `${items.length} to-dos due`, body: body(items.join(' · ')) }),
        },
      });
    }
    return out;
  }
}
