// The page reads only its local store (phone-local 02.12.2026; identity-sync §3.7 and the owner's chat design: "views read only
// the device's local store"). Inside a phone app the store's units (pwa/units.ts – everything this phone took from the
// PCs of the company) are read into the page's signals at start – the chats with their summaries, each chat's lines, the tasks, the
// agents, the people (pwa/unit-views.ts, per kind) – and every change a page of rows brings is applied as it comes; a
// chat's summary is made again when its row, its read mark, its lines or its tasks change. So a reload shows everything without
// a call, a line that arrived while the page was closed is there, and nothing is kept twice. Lines on their way (the outbox's)
// stand in the same lists; the PC's row with the same id replaces them when its unit (or the send's answer) comes. A member's
// phone gets no read marks (they stay on the person's PC): its chats count no unread lines.
// 08.12.2026 (FCMXDOK0, "on the laptop it's gone, on the phone the 1 stays"): a chat read here shows read at once. The one
// read mark stays the PC's 'reads' unit; until it comes back (the phone's sync link can be down for minutes), the line this
// phone named in its chats.markRead stands in for it – the furthest of the two counts, as on the PC (never back), and it
// goes when the unit reaches it or the call fails.
// The PC's old messages go once a day (runtime/chat/old-lines.ts) and its change list does not say so: an event tells of the chat
// on the screen, for the others the phone asks when it links up or comes to the front (install.ts); `dropOld` takes them out here.
// Owns: reading the store into the signals, whether it was filled once, and keeping them current; a phone app's one store.
// Never: writes a unit (the PC stamps every action), calls the PC, or runs outside a phone app.

import { batch, effect } from '@preact/signals';
import { HUMAN_ID } from '../../shared/ids.ts';
import { toAgent, toPerson } from '../../shared/model/from-row.ts';
import type { Message } from '../../shared/model/chat.ts';
import type { Person } from '../../shared/model/people.ts';
import type { TaskView } from '../../shared/model/tasks.ts';
import { activity, allAgents, conversations, removeById, upsertById } from '../lib/store.ts';
import { dropBefore, dropMessage, forgetChat, linesBefore, messages, onListChange, onRead, putMessage, restoreList } from '../lib/chat-lines.ts';
import { isSending } from '../lib/chat-order.ts';
import { storeFilled } from '../lib/local-store.ts';
import { dropTask, isOpenTask, putTasks, runningIds, taskViews } from '../lib/task-map.ts';
import { thingGone } from '../lib/router.ts';
import { takePeople } from '../lib/people.ts';
import { session } from '../lib/session.ts';
import { idbUnitBackend, PhoneUnits, type UnitChange } from './units.ts';
import { PAGE_KINDS, chatOf, chatTitleOf, lineOf, marksOf, taskOf } from './unit-views.ts';
import { onPhoneLink } from './phone-link.ts';
import { rpc } from '../lib/rpc.ts';

type Row = Record<string, unknown>;

export class LocalPage {
  readonly units: PhoneUnits;
  private readonly chats = new Map<string, Row>();
  /** Per chat: member → the last line they read (its 'reads' unit). */
  private readonly marks = new Map<string, Map<string, string>>();
  /** Per chat: the line the person read here, until the PC's 'reads' unit reaches it. */
  private readonly readHere = new Map<string, string>();
  private readonly people = new Map<string, Person>();
  /** A line's chat (a removal names only the line). */
  private readonly lineChat = new Map<string, string>();
  /** Chats whose summary is made again at the next flush. */
  private readonly dirty = new Set<string>();
  private applying = false;
  private queued = false;
  private ready = false;
  private early: UnitChange[] = [];
  private readonly stops: Array<() => void> = [];
  private readonly title = (id: string) => chatTitleOf(this.chats.get(id));

  constructor(units: PhoneUnits) {
    this.units = units;
  }

  /** At start: the store is read into the signals, and every later change is applied. Returns the chats with lines. */
  async start(): Promise<number> {
    this.stops.push(this.units.onChange((changes) => { if (this.ready) this.apply(changes); else this.early.push(...changes); }));
    const chats = await this.read().catch((error: unknown) => { console.warn('[local] the store could not be read', error); return 0; }); // its changes still come: the page fills as units arrive
    await this.units.readFilled().catch(() => undefined); // unknown: the next whole pull says it
    this.ready = true;
    const early = this.early.splice(0);
    if (early.length) this.apply(early);
    this.stops.push(effect(() => { storeFilled.value = this.units.filled.value; })); // after the rows: no list is called empty before they show
    this.stops.push(onListChange((id) => this.touch(id)));
    this.stops.push(onRead((id, lineId) => this.readLocally(id, lineId)));
    this.stops.push(rpc.on('messages.oldRemoved', ({ conversationId, before }) => {
      void this.dropOld(conversationId, before).catch((error: unknown) => { console.warn('[local] old lines stay until the next link', error); });
    }));
    // Who works is live: the running task ids lie over the stored rows (lib/task-map.ts).
    this.stops.push(effect(() => { runningIds.value = new Set(activity.value.flatMap((run) => (run.taskId ? [run.taskId] : []))); }));
    // Whose device this is decides whether read marks reach it (a person's phone gets none): every summary again when it is known.
    this.stops.push(effect(() => { void session.value?.kind; if (this.ready) { for (const id of this.chats.keys()) this.dirty.add(id); this.flush(); } }));
    return chats;
  }

  stop(): void {
    for (const stop of this.stops.splice(0)) stop();
    runningIds.value = null;
  }

  /** Every unit the page reads, into the signals at once. */
  private async read(): Promise<number> {
    // Each kind for itself, read once more when it failed: one failed read must not leave every chat empty.
    const [people, chats, agents, tasks, lines, reads] = await Promise.all(PAGE_KINDS.map((kind) => this.units.read(kind)
      .catch(() => this.units.read(kind))
      .catch((error: unknown) => { console.warn(`[local] ${kind} could not be read`, error); return []; })));
    const byChat = new Map<string, Message[]>();
    for (const unit of lines) {
      const line = lineOf(unit.s!);
      this.lineChat.set(line.id, line.conversationId);
      const list = byChat.get(line.conversationId);
      if (list) list.push(line); else byChat.set(line.conversationId, [line]);
    }
    batch(() => {
      for (const unit of chats) { this.chats.set(unit.id, unit.s!); this.dirty.add(unit.id); }
      for (const unit of reads) this.marks.set(unit.id, marksOf(unit.s));
      for (const unit of people) this.people.set(unit.id, toPerson(unit.s!));
      if (this.people.size) takePeople([...this.people.values()]);
      if (agents.length) allAgents.value = agents.map((unit) => toAgent(unit.s!));
      putTasks(tasks.map((unit) => taskOf(unit.s!, this.title)));
      for (const [id, list] of byChat) this.setLines(id, list);
      this.flush();
    });
    return byChat.size;
  }

  /** A chat's lines from the store: its list as a whole, or line by line into one that holds a PC's rows already. */
  private setLines(id: string, list: Message[]): void {
    if (messages.get(id)?.peek().some((line) => !isSending(line))) for (const line of list) putMessage(line, true, false);
    else restoreList(id, list);
  }

  /** The changes of a page of rows, into the signals. */
  apply(changes: readonly UnitChange[]): void {
    this.applying = true;
    try {
      batch(() => {
        let people = false;
        const put: TaskView[] = [];
        for (const { k, id, s } of changes) {
          if (k === 'messages') {
            if (s) { const line = lineOf(s); this.lineChat.set(id, line.conversationId); putMessage(line, true, false); } // the chat's summary follows (touch)
            else { const chat = this.lineChat.get(id); this.lineChat.delete(id); if (chat) dropMessage(chat, id); }
          } else if (k === 'conversations') {
            if (s) { this.chats.set(id, s); this.dirty.add(id); }
            else { this.chats.delete(id); this.marks.delete(id); this.readHere.delete(id); removeById(conversations, id); forgetChat(id); }
          } else if (k === 'reads') {
            this.marks.set(id, marksOf(s));
            this.dirty.add(id);
          } else if (k === 'tasks') {
            const before = taskViews.peek().get(id)?.conversationId;
            if (before) this.dirty.add(before);
            if (this.chats.has(id)) this.dirty.add(id); // a task's room
            if (s) { const view = taskOf(s, this.title); put.push(view); for (const room of [view.conversationId, view.parentId]) if (room) this.dirty.add(room); } else dropTask(id); // a step's end stands in its quest's room
          } else if (k === 'agents') {
            if (s) upsertById(allAgents, toAgent(s)); else removeById(allAgents, id);
          } else if (k === 'people') {
            if (s) this.people.set(id, toPerson(s)); else { this.people.delete(id); thingGone('person', id); }
            people = true;
          }
        }
        if (put.length) putTasks(put);
        if (people) takePeople([...this.people.values()]);
        this.flush();
      });
    } finally {
      this.applying = false;
    }
  }

  /**
   * The PC removed the chat's lines from before this time as old: they go here too. The store first, so a reader of its
   * changes still finds them in the page's list; without their chat here, `apply` leaves them for the one step at the end.
   */
  async dropOld(id: string, before: number): Promise<void> {
    const ids = linesBefore(id, before);
    for (const line of ids) this.lineChat.delete(line);
    await this.units.drop('messages', ids);
    dropBefore(id, before);
  }

  /** A chat's lines changed (a unit, a line on its way, an action's answer, an older page): its summary follows. */
  private touch(id: string): void {
    if (!this.chats.has(id)) return;
    this.dirty.add(id);
    if (this.applying || this.queued) return;
    this.queued = true;
    queueMicrotask(() => { this.queued = false; this.flush(); });
  }

  /** The person read `id` here up to `lineId` (lib/chat-lines.ts markRead): its count clears now; returns the undo for a failed call. */
  private readLocally(id: string, lineId: string): () => void {
    this.readHere.set(id, lineId);
    this.touch(id);
    return () => { if (this.readHere.get(id) !== lineId) return; this.readHere.delete(id); this.touch(id); };
  }

  /** The person's read mark of a chat: the PC's unit, or the line read here while that is further down the chat's list. */
  private readId(id: string, lines: readonly Message[]): string | undefined {
    const unit = this.marks.get(id)?.get(HUMAN_ID);
    const here = this.readHere.get(id);
    if (!here) return unit;
    const place = (lineId: string | undefined) => lines.findIndex((line) => line.id === lineId);
    const hereAt = place(here);
    if (hereAt < 0 || place(unit) >= hereAt) { this.readHere.delete(id); return unit; } // the unit reached it: one mark again
    return here;
  }

  /** The summaries of the chats that changed, made again from their rows and what the store holds. */
  private flush(): void {
    if (!this.dirty.size) return;
    const views = taskViews.peek();
    const open = new Map<string, number>();
    for (const task of views.values()) if (!task.parentId && isOpenTask(task) && task.conversationId) open.set(task.conversationId, (open.get(task.conversationId) ?? 0) + 1);
    const marks = session.peek()?.kind !== 'person';
    const next = new Map(conversations.peek().map((chat) => [chat.id, chat]));
    for (const id of this.dirty) {
      const row = this.chats.get(id);
      const lines = messages.get(id)?.peek() ?? [];
      if (row) next.set(id, chatOf(row, { lines, readId: this.readId(id, lines), marks, openTasks: open.get(id) ?? 0, tasks: views }));
    }
    this.dirty.clear();
    conversations.value = [...next.values()];
  }
}

let page: LocalPage | undefined;

/** A phone app's one store – its units and the page that reads them; undefined outside a phone app. */
export function localPage(): LocalPage | undefined {
  if (!onPhoneLink()) return undefined;
  page ??= new LocalPage(new PhoneUnits(idbUnitBackend, (ask) => rpc.call('feed.pull', ask)));
  return page;
}
