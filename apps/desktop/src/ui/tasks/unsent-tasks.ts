// The tasks that have not reached the PC, each alone: this page's own (line-outbox.ts) and, in the Android app, those the
// phone's bubble holds, in one list, oldest first. A line both sent stands in it once: the bubble says which agreed line it was,
// and whether its task holds more than that line (a screenshot). Then the bubble's is the one that stays.
// The bubble's tasks stay the app's: a change goes to it as a message and shows with its next list (pwa/native-port.ts).
// Owns: that list, words written in a bubble task until the app has them. Never: the queues, sending, or the rows' markup.

import { computed, signal } from '@preact/signals';
import type { DraftState } from '../../shared/model/task-draft.ts';
import { toastError } from '../lib/toasts.ts';
import { nativeCan, onNative, sendNative } from '../pwa/native-port.ts';
import { idOfLine, type Dropped } from './line-base.ts';
import type { LineSync } from './line-engine.ts';
import { waitingLines } from './page-state.ts';

export interface UnsentTask {
  id: string;
  text: string;
  files: string[];
  at: number;
  /** held: it waits for the person's Send; tried: its answer is unknown, so its words stay. */
  state: 'held' | 'waiting' | 'tried' | 'sending';
  own: boolean;
  /** The bubble's: who it is for, and why it waits. */
  to?: string;
  note?: string;
}
type BubbleTask = UnsentTask & { line?: DraftState; more?: boolean };

/** A message per pause in typing, not per key. */
const EDIT_MS = 400;

/** The own entry on its way now (line-engine.ts). */
export const sendingLine = signal<string | undefined>(undefined);
const bubbleTasks = signal<readonly BubbleTask[]>([]);
/** Words written here in a bubble task and not in its list yet. `again`: the app could not take them when they were sent. */
const written = new Map<string, { text: string; sync: LineSync | undefined; timer?: ReturnType<typeof setTimeout> | undefined; again?: boolean }>();
/** Bubble tasks deleted here, until its list is without them: a list from before that brings none back. True: the app could
 *  not delete it when it was asked (it was on its way), so it is asked again. */
const dropped = signal<ReadonlyMap<string, boolean>>(new Map());
/** The very same task, no more and no less: either copy may go. */
const twinOf = (id: string) => (task: BubbleTask): boolean => !!task.line && !task.more && idOfLine(task.line) === id;

export const unsentTasks = computed<UnsentTask[]>(() => {
  const own = waitingLines.value.map((entry): UnsentTask => {
    const sounds = entry.sound.files.filter((file) => !entry.attachments.some((one) => one.fileId === file.fileId));
    return {
      id: entry.id, text: entry.text, at: entry.at, own: true, files: [...entry.attachments, ...sounds].map((file) => file.name || 'File'),
      state: entry.id === sendingLine.value ? 'sending' : entry.refused ? 'held' : entry.tried ? 'tried' : 'waiting',
    };
  });
  return [...own, ...bubbleTasks.value.filter((task) => !dropped.value.has(task.id) && !own.some(({ id }) => twinOf(id)(task)))].sort((a, b) => a.at - b.at);
});

function mark(id: string, again: boolean | undefined): void {
  const next = new Map(dropped.peek());
  if (again === undefined) next.delete(id);
  else next.set(id, again);
  dropped.value = next;
}
function dropTask(id: string): void { mark(id, !sendNative({ t: 'bubble.task', id, act: 'delete' })); }

function parse(value: unknown): BubbleTask | undefined {
  const task = value as Record<string, unknown> | null;
  if (!task || typeof task.id !== 'string' || typeof task.text !== 'string') return undefined;
  const line = task.line as Partial<DraftState> | undefined;
  return {
    id: task.id, text: task.text, own: false, at: typeof task.at === 'number' ? task.at : 0,
    files: (Array.isArray(task.files) ? task.files : []).map((file: { name?: unknown } | null) => (typeof file?.name === 'string' && file.name) || 'File'),
    state: task.state === 'waiting' || task.state === 'sending' ? task.state : 'held',
    ...(typeof task.to === 'string' && task.to ? { to: task.to } : {}), ...(typeof task.note === 'string' && task.note ? { note: task.note } : {}),
    ...(typeof line?.store === 'string' && typeof line.rev === 'number' ? { line: { store: line.store, rev: line.rev } } : {}),
    ...(task.more === true ? { more: true } : {}),
  };
}

/** The agreed lines the bubble made tasks of. */
export const bubbleLines = (): DraftState[] => bubbleTasks.peek().flatMap(({ line }) => (line ? [line] : []));
/** Tells the bubble that this agreed line went out here. */
export const tellTook = ({ store, rev }: DraftState): boolean => nativeCan('bubbleTasks') && sendNative({ t: 'bubble.took', store, rev });

let droppedThere: Dropped | undefined;
/** What he deleted of an agreed line in the bubble, as it last said. */
export const bubbleDropped = (): Dropped | undefined => droppedThere;
/** Tells the bubble what he deleted of this agreed line here. */
export const tellDropped = (what: Dropped): boolean => nativeCan('bubbleTasks') && sendNative({ t: 'bubble.gone', ...what });

function parseDropped(value: unknown): Dropped | undefined {
  const gone = value as Partial<Dropped> | null | undefined;
  if (typeof gone?.store !== 'string' || typeof gone.rev !== 'number') return undefined;
  const files = (Array.isArray(gone.files) ? gone.files : []).filter((id) => typeof id === 'string');
  return { store: gone.store, rev: gone.rev, ...(gone.text === true ? { text: true } : {}), ...(files.length ? { files } : {}) };
}

/** Once, with the page's line. `sync`: the one of the person here now. */
export function startBubbleTasks(sync: () => LineSync | undefined): void {
  onNative('bubble.tasks', (msg) => {
    const list = (Array.isArray(msg.list) ? msg.list : []).map(parse).filter((task) => task !== undefined);
    bubbleTasks.value = list;
    droppedThere = msg.away === true ? undefined : parseDropped(msg.gone);
    if (msg.away === true) { // the phone is locked: nothing left, it is only not shown
      for (const edit of written.values()) edit.again = true;
      return;
    }
    for (const [id, edit] of [...written]) {
      const task = list.find((one) => one.id === id);
      if (task && task.text !== edit.text) { // a list from before the words arrived, or the app could not take them
        if (task.state === 'sending') edit.again = true;
        else if (edit.again) flush(id);
        continue;
      }
      clearTimeout(edit.timer);
      written.delete(id);
      if (!task) keepWords(id, edit.text, edit.sync ?? sync()); // it left without them: they are a task of their own
    }
    for (const [id, again] of dropped.peek()) {
      const task = list.find((one) => one.id === id);
      if (!task) mark(id, undefined);
      else if (task.state === 'sending') mark(id, true);
      else if (again) dropTask(id);
    }
    for (const { id, line, more, state } of list) {
      if (line && (more || state !== 'held')) void sync()?.leave(idOfLine(line), () => !dropped.peek().has(id)).catch(() => undefined);
    }
    sync()?.bubble();
  });
  onNative('status', () => sync()?.bubble());
  onNative('port', () => { for (const id of written.keys()) flush(id); });
}

/** In the queue of whoever wrote them. This device can't keep them: the next list tries again. */
function keepWords(id: string, text: string, sync: LineSync | undefined): void {
  const failed = () => { if (!written.has(id)) written.set(id, { text, sync }); };
  if (!sync) { failed(); return; }
  sync.edit('', text).catch((error) => { failed(); toastError(error, 'Could not save this task'); });
}

function flush(id: string): void {
  const edit = written.get(id);
  if (!edit) return;
  clearTimeout(edit.timer);
  edit.timer = undefined;
  edit.again = false;
  sendNative({ t: 'bubble.task', id, act: 'text', text: edit.text });
}

/** The person's steps on one row. An own task's writes follow one another: the last words are the ones that stay. */
export class UnsentEdit {
  private last: Promise<unknown> = Promise.resolve();
  private id: string;
  private held: string | undefined;
  private readonly own: boolean;
  private readonly sync: LineSync | undefined;

  constructor(task: UnsentTask, sync: LineSync | undefined) {
    this.id = task.id;
    this.own = task.own;
    this.sync = sync;
  }

  /** Rejects when this device can't keep the words. */
  write(text: string): Promise<void> {
    if (this.own) {
      const next = this.last.then(() => this.instead(async () => {
        if (this.sync) this.id = await this.sync.edit(this.id, text);
        return true;
      }));
      this.last = next.catch(() => undefined);
      return next;
    }
    clearTimeout(written.get(this.id)?.timer);
    written.set(this.id, { text, sync: this.sync, timer: setTimeout(() => flush(this.id), EDIT_MS) });
    return Promise.resolve();
  }

  /** While he writes in it, it does not leave. */
  begin(): void {
    if (!this.own) return;
    this.held = this.id;
    this.sync?.hold(this.id, true);
  }

  async end(): Promise<void> {
    if (!this.own) { if (written.get(this.id)?.timer !== undefined) flush(this.id); return; }
    const { held } = this; // its words may have another id by now
    this.held = undefined;
    await this.last;
    if (held !== undefined && this.held !== held) this.sync?.hold(held, false);
  }

  async send(): Promise<void> {
    if (!this.own) { flush(this.id); sendNative({ t: 'bubble.task', id: this.id, act: 'send' }); return; }
    await this.last;
    await this.instead(async () => !!await this.sync?.send(this.id));
  }

  async remove(): Promise<void> {
    if (!this.own) {
      clearTimeout(written.get(this.id)?.timer);
      written.delete(this.id);
      dropTask(this.id);
      return;
    }
    const twin = bubbleTasks.peek().find(twinOf(this.id));
    if (twin) dropTask(twin.id);
    await this.last;
    await this.sync?.remove(this.id);
  }

  /** The bubble holds the same task: what happens to it here is what counts. Its copy goes only once `step` found this one
   *  still here, and from the start on this one no longer leaves for that copy: one of the two always stays. */
  private async instead(step: () => Promise<boolean>): Promise<void> {
    const twin = bubbleTasks.peek().find((task) => twinOf(this.id)(task) && !dropped.peek().has(task.id));
    if (twin) mark(twin.id, false);
    let there = false;
    try { there = await step(); }
    finally { if (twin) { if (there) dropTask(twin.id); else mark(twin.id, undefined); } }
  }
}
