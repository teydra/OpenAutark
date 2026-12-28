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
// 24.12.2026 (the person: stopped, opened in flight mode, a chat tapped – black, then loading; its last version must stand there
// at once): the store grows with every line, so what a start shows does not wait for all of it. First comes the first screen
// (pwa/first-screen.ts): the chat list, the open chat's newest lines, then those of the chats most likely tapped next; any other
// chat's when it is opened (onOpen). Behind it the whole store is read in parts, the page free between them, and takes its
// place in one step (storeRead). Until then rows that arrive wait (they are on disk already), a chat's summary is the last
// start's – never one counted from a part of its lines – and what somebody else put into a list meanwhile (a line on its way,
// an action's answer) stays. What the store no longer holds goes with that step.
// The PC's old messages go once a day (runtime/chat/old-lines.ts) and its change list does not say so: an event tells of the chat
// on the screen, for the others the phone asks when it links up or comes to the front (install.ts); `dropOld` takes them out here.
// Owns: reading the store into the signals, whether it was filled once, and keeping them current; a phone app's one store.
// Never: writes a unit (the PC stamps every action), calls the PC, or runs outside a phone app.

import { batch, effect } from '@preact/signals';
import { HUMAN_ID } from '../../shared/ids.ts';
import { toAgent, toPerson } from '../../shared/model/from-row.ts';
import type { ConversationSummary, Message } from '../../shared/model/chat.ts';
import type { Person } from '../../shared/model/people.ts';
import type { TaskView } from '../../shared/model/tasks.ts';
import { activity, allAgents, conversationMap, conversations, removeById, shownConversationId, upsertById } from '../lib/store.ts';
import { chatRemoved } from '../lib/chat-map.ts';
import { dropBefore, forgetChat, forgetLines, linesBefore, messages, onListChange, onOpen, onRead, setLocalLines } from '../lib/chat-lines.ts';
import { storeFilled, storeRead, whenStoreRead } from '../lib/local-store.ts';
import { dropTask, putTasks, runningIds, taskViews } from '../lib/task-map.ts';
import { thingGone } from '../lib/router.ts';
import { takePeople } from '../lib/people.ts';
import { session } from '../lib/session.ts';
import { FirstScreen, firstWindow, readFirstList } from './first-screen.ts';
import { likelyNext, mergedLines, openTasksByChat, stampOf, turns, type ShownLine } from './local-lists.ts';
import { idbUnitBackend, PhoneUnits, type HeldRow, type UnitChange } from './units.ts';
import { LocalHistory, localLine, parentOf } from './local-history.ts';
import { chatOf, chatTitleOf, marksOf, taskOf, type PageKind } from './unit-views.ts';
import { onPhoneLink } from './phone-link.ts';
import { rpc } from '../lib/rpc.ts';

type Row = Record<string, unknown>;

/** Rows read in one step: few enough that a tap waits some milliseconds at most. */
const PART = 300;

export interface StartOptions {
  /** What else belongs on the first screen (pwa/device-copy.ts: the app's snapshot), applied together with it. */
  along?: Promise<() => void>;
  /** Called when the first screen is in the signals – also when the phone holds none. */
  shown?: () => void;
}

/** A chat made ready from the whole store: the list it was made over, its stored lines, its summary (none: no row, or its lines could not be read). */
interface Made { here: readonly Message[] | undefined; lines: Message[]; chat?: ConversationSummary }

/** Read marks reach the owner's own devices only (a person's phone gets none). */
const hasMarks = (): boolean => session.peek()?.kind !== 'person';

export class LocalPage {
  readonly units: PhoneUnits;
  private readonly first: FirstScreen;
  private readonly chats = new Map<string, Row>();
  /** Per chat: member → the last line they read (its 'reads' unit). */
  private readonly marks = new Map<string, Map<string, string>>();
  /** Per chat: the line the person read here, until the PC's 'reads' unit reaches it. */
  private readonly readHere = new Map<string, string>();
  private readonly people = new Map<string, Person>();
  private readonly history = new LocalHistory();
  /** Chats whose summary is made again at the next flush. */
  private readonly dirty = new Set<string>();
  private applying = false;
  private queued = false;
  private ready = false;
  private early: UnitChange[] = [];
  private readonly stops: Array<() => void> = [];
  /** Raised by each start and by stop(): a read under way ends without touching the page. */
  private run = 0;
  /** Whether the summaries here were made with read marks (hasMarks then). */
  private counted: boolean | undefined;
  /** What the first screen put onto the page, until the whole store takes its place: chats, tasks, lines with their row's stamp … */
  private readonly shownChats = new Set<string>();
  private readonly shownTasks = new Set<string>();
  private readonly shownLines = new Map<string, ShownLine>();
  /** … and the chats whose newest lines were asked for (true: the phone knew them). */
  private readonly brought = new Map<string, Promise<boolean>>();
  /** The newest lines of the chats opened before the store is read: its next part waits for them. */
  private opened: Promise<void> | undefined;
  private readonly title = (id: string) => chatTitleOf(this.chats.get(id));

  constructor(units: PhoneUnits) {
    this.units = units;
    this.first = new FirstScreen(units.backend);
  }

  /** At start: the first screen, then the whole store into the signals; every later change is applied. Returns the chats with lines. */
  async start({ along, shown }: StartOptions = {}): Promise<number> {
    const run = ++this.run;
    this.ready = false;
    storeRead.value = false;
    this.stops.push(this.units.onChange((changes) => { if (this.ready) this.apply(changes); else this.early.push(...changes); }));
    this.stops.push(onRead((id, lineId) => this.readLocally(id, lineId)));
    this.stops.push(onOpen(async (id) => { if (!(await this.open(id))) await whenStoreRead(); }));
    this.stops.push(rpc.on('messages.oldRemoved', ({ conversationId, chatRef, before }) => {
      void this.dropOld(conversationId, before, chatRef).catch((error: unknown) => { console.warn('[local] old lines stay until the next link', error); });
    }));
    // Who works is live: the running task ids lie over the stored rows (lib/task-map.ts).
    this.stops.push(effect(() => { runningIds.value = new Set(activity.value.flatMap((entry) => (entry.taskId ? [entry.taskId] : []))); }));
    await this.firstScreen(run, along).catch((error: unknown) => console.warn('[local] the first screen could not be read', error));
    // Whatever chat comes on screen from here on. A task's room is on no list, so nothing could open it before its chat is here.
    if (run === this.run) this.stops.push(effect(() => { const id = shownConversationId.value; if (id && !this.ready) void this.open(id); }));
    shown?.();
    let whole = { chats: 0, place: (): void => undefined };
    try {
      if (run === this.run) await Promise.all(likelyNext(this.shownChats).map((id) => this.bring(id)));
      if (run === this.run) [whole] = await Promise.all([this.readStore(run), this.units.readFilled().catch(() => undefined)]); // unknown whether it was filled: the next whole pull says it
    } catch (error) { console.warn('[local] the store could not be read', error); } // its changes still come: the page fills as units arrive
    if (run !== this.run) return 0;
    try {
      batch(() => {
        try { whole.place(); } finally {
          // A change that came after the lookup may change the newest line or the unread count. Listen before replaying it.
          this.stops.push(onListChange((id) => this.touch(id)));
          this.ready = true;
          try { this.apply(this.early.splice(0)); } finally { storeRead.value = true; }
        }
      });
    } catch (error) { console.warn('[local] the whole store did not take its place', error); } // the page goes on: later changes and the first screen's rows hang on what follows
    this.stops.push(effect(() => { storeFilled.value = this.units.filled.value; })); // after the rows: no list is called empty before they show
    for (const held of [this.shownChats, this.shownTasks, this.shownLines, this.brought]) held.clear();
    // Whose device this is decides whether read marks reach it (a person's phone gets none): every summary again when that turns out otherwise.
    this.stops.push(effect(() => {
      const marks = session.value?.kind !== 'person';
      if (this.counted === marks) return;
      this.counted = marks;
      for (const id of this.chats.keys()) this.dirty.add(id);
      this.flush();
    }));
    this.first.begin();
    return whole.chats;
  }

  stop(): void {
    this.run++;
    for (const stop of this.stops.splice(0)) stop();
    this.first.stop();
    runningIds.value = null;
    storeRead.value = true;
  }

  leave(): Promise<void> { return this.first.save(); }

  async forget(): Promise<void> { await Promise.all([this.units.forget(), this.first.forget()]); }

  /** What a start shows first: the agents and people (few), the chat list and the open chat's newest lines, with what comes `along`. */
  private async firstScreen(run: number, along?: Promise<() => void>): Promise<void> {
    const few = (kind: PageKind): Promise<HeldRow[]> => this.units.read(kind).catch(() => this.units.read(kind))
      .catch((error: unknown) => { console.warn(`[local] ${kind} could not be read`, error); return []; });
    const [list, people, agents, put] = await Promise.all([
      readFirstList(this.units.backend).catch(() => undefined), few('people'), few('agents'), along?.catch(() => undefined),
    ]);
    if (run !== this.run) return;
    batch(() => {
      put?.();
      for (const row of people) this.people.set(row.id, toPerson(row.s));
      if (this.people.size) takePeople([...this.people.values()]);
      if (agents.length) allAgents.value = agents.map((row) => toAgent(row.s));
      if (!list) return;
      const here = conversationMap.peek();
      const chats = list.chats.filter((chat) => !here.has(chat.id));
      for (const chat of chats) this.shownChats.add(chat.id);
      conversations.value = [...chats, ...conversations.peek()];
      this.showTasks(list.todos);
    });
    const asked = shownConversationId.peek();
    if (asked) await this.bring(asked);
    const room = shownConversationId.peek(); // a step opens its quest's room, known once the step's row is here
    if (room && room !== asked) await this.bring(room);
  }

  /** A broken task must not cost the page its other tasks or the history that comes after them. */
  private task(row: Row): TaskView | undefined {
    try { return taskOf(row, this.title); }
    catch (error) { console.warn('[local] a task could not be read', row.id, error); return undefined; }
  }

  private showTasks(list: readonly TaskView[]): void {
    const fresh = list.filter((task) => !taskViews.peek().has(task.id));
    for (const task of fresh) this.shownTasks.add(task.id);
    if (fresh.length) putTasks(fresh);
  }

  /** Before the whole store: newest lines checked against their own chat row. */
  private bring(id: string): Promise<boolean> {
    let coming = this.brought.get(id);
    if (!coming) {
      coming = this.newestLines(id, this.run).catch((error: unknown) => { console.warn('[local] a chat could not be read first', error); return false; });
      this.brought.set(id, coming);
    }
    return coming;
  }

  /**
   * A chat comes on screen: its lines are read before the next part of the whole store. Side by side with that long read, an
   * older chat of a big company stood empty for a third of a second (25.12.2026, measured on an emulator with 45,000 lines).
   */
  private open(id: string): Promise<boolean> {
    const coming = this.bring(id);
    if (!this.ready) this.opened = Promise.all([this.opened, coming]).then(() => undefined);
    return coming;
  }

  /** Awaited between two steps of reading the whole store: the chats being opened go first. */
  private async giveWay(): Promise<void> {
    for (let waited: Promise<void> | undefined; waited !== this.opened;) { waited = this.opened; await waited; }
  }

  private async newestLines(id: string, run: number): Promise<boolean> {
    const [{ chat, shown }, tasks] = await Promise.all([
      firstWindow(this.units, id), taskViews.peek().has(id) ? [] : this.units.pick('tasks', [id]),
    ]);
    if (this.ready || run !== this.run) return true;
    return batch(() => {
      this.showTasks(tasks.map((row) => this.task(row.s)).filter((task) => task !== undefined));
      const here = conversationMap.peek().get(id);
      if (here && (!chat || here.chatRef !== parentOf(chat))) {
        if (!this.shownChats.has(id)) return false; // a live summary, not ours to replace
        removeById(conversations, id);
        if (chat) forgetLines(id); else forgetChat(id);
      }
      if (!chat) return false;
      const lines = shown?.map((one) => { this.shownLines.set(one.line.id, one); return one.line; }) ?? [];
      if (shown) setLocalLines(id, mergedLines(messages.get(id)?.peek(), lines, this.shownLines, true));
      if (!conversationMap.peek().has(id)) {
        this.shownChats.add(id);
        conversations.value = [...conversations.peek(), chatOf(chat, { lines, readId: lines.at(-1)?.id, marks: false, openTasks: 0, tasks: taskViews.peek() })];
      }
      return !!shown;
    });
  }

  /**
   * The whole store, read in parts and made ready beside the page: every chat's list and summary. `place` puts them onto the page
   * in one step. A part that fails is read once more (pwa/units.ts parts); a kind that stays unreadable takes nothing away that
   * is shown: one failed read must not leave every chat empty.
   */
  private async readStore(run: number): Promise<{ chats: number; place: () => void }> {
    const failed = new Set<string>();
    const all = async (kind: PageKind, take: (row: HeldRow) => void): Promise<void> => {
      try {
        for await (const part of this.units.parts(kind, PART)) {
          if (run !== this.run) return;
          for (const row of part) take(row);
          await this.giveWay();
        }
      } catch (error) { failed.add(kind); console.warn(`[local] ${kind} could not be read`, error); }
    };
    const tasks: HeldRow[] = [];
    await Promise.all([
      all('conversations', (row) => { this.chats.set(row.id, row.s); }),
      all('reads', (row) => { this.marks.set(row.id, marksOf(row.s)); }),
      all('tasks', (row) => { tasks.push(row); }),
    ]);
    if (run === this.run) batch(() => {
      putTasks(tasks.map((row) => this.task(row.s)).filter((task) => task !== undefined));
      const held = new Set(tasks.map((row) => row.id));
      if (!failed.has('tasks')) for (const id of this.shownTasks) if (!held.has(id)) dropTask(id);
    });
    const byChat = new Map<string, Message[]>();
    await all('messages', (row) => {
      const shown = this.shownLines.get(row.id);
      const line = shown?.stamp === stampOf(row) ? shown.line : localLine(row.s); // what is drawn already stays the same object
      if (!this.history.include(line, this.chats.get(line.conversationId))) return;
      const list = byChat.get(line.conversationId);
      if (list) list.push(line); else byChat.set(line.conversationId, [line]);
    });
    const complete = !failed.has('messages') && !failed.has('conversations');
    const views = taskViews.peek();
    const open = openTasksByChat(views);
    const marks = this.counted = hasMarks();
    const make = (id: string): Made => {
      const here = messages.get(id)?.peek();
      const replaced = this.chats.has(id) && parentOf(this.chats.get(id)) !== conversationMap.peek().get(id)?.chatRef;
      const lines = mergedLines(replaced ? undefined : here, byChat.get(id) ?? [], this.shownLines, complete);
      const known = replaced || complete || lines.length > 0 || !conversationMap.peek().has(id);
      return { here, lines, chat: known ? this.summary(id, lines, { marks, open, tasks: views }) : undefined };
    };
    const ready = new Map<string, Made>();
    const turn = turns();
    for (const id of new Set([...this.chats.keys(), ...byChat.keys(), ...this.brought.keys()])) {
      if (run !== this.run) break;
      ready.set(id, make(id));
      await turn();
      await this.giveWay();
    }
    const place = (): void => {
      const next = new Map(conversations.peek().map((chat) => [chat.id, chat]));
      if (!failed.has('conversations')) for (const id of this.shownChats) if (!this.chats.has(id)) { next.delete(id); forgetChat(id); }
      for (const [id, made] of ready) {
        const { here, lines, chat } = messages.get(id)?.peek() === made.here ? made : make(id); // its list changed meanwhile
        if (chat && next.has(id) && next.get(id)?.chatRef !== chat.chatRef) { forgetLines(id); this.readHere.delete(id); }
        if (here || lines.length) setLocalLines(id, lines);
        if (chat) next.set(id, chat);
      }
      conversations.value = [...next.values()];
      this.flush(); // chats read here meanwhile
    };
    return { chats: byChat.size, place };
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
            this.history.change(id, s, this.chats);
          } else if (k === 'conversations') {
            const prior = this.chats.get(id);
            const known = conversationMap.peek().get(id);
            const changed = prior ? parentOf(prior) !== parentOf(s ?? undefined) : !!known && known.chatRef !== parentOf(s ?? undefined);
            if (changed || !s) { this.marks.delete(id); this.readHere.delete(id); }
            if (s) { this.chats.set(id, s); this.dirty.add(id); }
            else { this.chats.delete(id); removeById(conversations, id); if (known) chatRemoved(id); this.first.changed([id]); }
            this.history.replace(id, s, changed);
          } else if (k === 'reads') {
            this.marks.set(id, marksOf(s));
            this.dirty.add(id);
          } else if (k === 'tasks') {
            const before = taskViews.peek().get(id)?.conversationId;
            if (before) this.dirty.add(before);
            if (this.chats.has(id)) this.dirty.add(id); // a task's room
            if (s) {
              const view = this.task(s);
              if (!view) continue;
              put.push(view);
              for (const room of [view.conversationId, view.parentId]) if (room) this.dirty.add(room); // a step's end stands in its quest's room
            } else dropTask(id);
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
      this.first.changed(); // the list's own tasks may be among them
    } finally {
      this.applying = false;
    }
  }

  /**
   * Wait for the full list, then remove only confirmed old rows. Readers see the list until all have heard of them.
   */
  async dropOld(id: string, before: number, chatRef?: string): Promise<void> {
    if (!chatRef || !Number.isFinite(before)) return;
    const run = this.run, matches = () => run === this.run && parentOf(this.chats.get(id)) === chatRef;
    await whenStoreRead();
    if (!matches()) return;
    await this.units.dropOld(id, chatRef, before, linesBefore(id, before), matches, (removed, tell) => {
      this.history.beforeDrop(removed);
      tell();
      if (matches()) dropBefore(id, before, new Set(removed));
    });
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
    if (this.ready) {
      this.touch(id);
      return () => { if (this.readHere.get(id) !== lineId) return; this.readHere.delete(id); this.touch(id); };
    }
    // The store is still being read, so the summary is the last start's: only its count goes, and the whole store makes it again.
    const before = conversationMap.peek().get(id);
    if (before) { const { importantUnread: _important, ...rest } = before; upsertById(conversations, { ...rest, unread: 0 }); }
    this.dirty.add(id);
    return () => {
      if (this.readHere.get(id) !== lineId) return;
      this.readHere.delete(id);
      if (this.ready) this.touch(id); else if (before) upsertById(conversations, before);
    };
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

  /** A chat's summary from its row and `lines`; undefined: no row. One that cannot be read costs only its own chat the new summary. */
  private summary(id: string, lines: readonly Message[], { marks, open, tasks }: { marks: boolean; open: ReadonlyMap<string, number>; tasks: ReadonlyMap<string, TaskView> }): ConversationSummary | undefined {
    const row = this.chats.get(id);
    try {
      return row && chatOf(row, { lines, readId: this.readId(id, lines), marks, openTasks: open.get(id) ?? 0, tasks });
    } catch (error) { console.warn('[local] a chat\'s row could not be read', id, error); return undefined; }
  }

  /** The summaries of the chats that changed, made again from their rows and what the store holds. */
  private flush(): void {
    if (!this.dirty.size) return;
    const views = taskViews.peek();
    const open = openTasksByChat(views);
    const marks = hasMarks();
    const next = new Map(conversations.peek().map((chat) => [chat.id, chat]));
    for (const id of this.dirty) {
      const chat = this.summary(id, messages.get(id)?.peek() ?? [], { marks, open, tasks: views });
      if (chat) next.set(id, chat);
    }
    this.first.changed(this.dirty);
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
