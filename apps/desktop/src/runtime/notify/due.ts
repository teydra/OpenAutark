// The "due" notice (17.11.2026, the owner: three stacked "Due: …" cards that stay far too long; Einfach-Runde 2 point 17,
// 30.11.2026): the to-dos of one person that fall due are ONE notice, built here once – "Due: Call the tax office" for one,
// "3 to-dos due" with their titles for several – under the tag "due" and with closeAfterMs. Every receiver (the window's
// toasts, the phone web app's worker, the Android app, the iPhone app) only replaces the notice open under that tag and
// closes it after closeAfterMs; none of them reads the title any more. To-dos that fall due while the notice is still
// open (within DUE_SHOW_MS) join it: each title once, the newest five, oldest first.
// Owns: the due notice's text, tag, route and how long it stays. Never: decides what fell due (tasks/due.ts does)
// or sends it (tasks/give.ts tell does).

import type { NotificationInput } from '../contracts.ts';

/** The one tag every due notice is shown under. */
export const DUE_TAG = 'due';
/** How long a due notice stays before it closes by itself. */
export const DUE_SHOW_MS = 6_000;
/** Titles one notice names. */
const DUE_ITEMS = 5;

/** A to-do that fell due now, for whom (HUMAN_ID or a colleague's per_… id). */
export interface DueItem { who: string; title: string; body: string; taskId?: string; lead?: string } // lead: an appointment's, instead of "Due"

export class DueNotices {
  /** Per person: the titles the notice open now names, and when it closes. */
  private readonly open = new Map<string, { items: string[]; until: number }>();

  /** One notice per person for `due` (in the order they fell due), joined with the titles of the notice still open. */
  notices(due: readonly DueItem[], now: number): Array<{ who: string; notice: NotificationInput }> {
    const out: Array<{ who: string; notice: NotificationInput }> = [];
    for (const who of new Set(due.map((item) => item.who))) {
      const mine = due.filter((item) => item.who === who);
      const before = this.open.get(who);
      const kept = before && before.until > now ? before.items : [];
      const fresh = mine.map((item) => item.title);
      const items = [...kept.filter((title) => !fresh.includes(title)), ...fresh.filter((title, at) => fresh.indexOf(title) === at)].slice(-DUE_ITEMS);
      this.open.set(who, { items, until: now + DUE_SHOW_MS });
      const one = items.length === 1 ? mine[mine.length - 1] : undefined;
      out.push({
        who,
        notice: {
          kind: 'todo', tag: DUE_TAG, closeAfterMs: DUE_SHOW_MS, route: '#/tasks',
          ...(one ? { title: `${one.lead ?? 'Due'}: ${one.title}`, body: one.body, ...(one.taskId ? { taskId: one.taskId } : {}) }
            : { title: `${items.length} ${mine.some((item) => item.lead) ? 'items' : 'to-dos'} due`, body: items.join(' · ') }),
        },
      });
    }
    return out;
  }
}
