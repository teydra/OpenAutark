// The Tasks field's unsent line and the tasks given but not yet on the PC. What stands in the field is kept on this device at
// every change; a Give becomes an entry of the shared outbox (lib/outbox.ts) first and goes out from there, again and again
// under one id, so the PC adds it once. Until 31.12.2026 this took nine files and shared the line with the PC.
// Deleted words stay deleted, in every open page and after a restart (the owner, 28.12.2026: "even if I delete it, it is in there
// again"): storage says what the line is, and a page looked at again takes it from there (seen).
// Owns: the line's storage, the queue and the active session's LineSync. Never: markup, or how an entry looks (unsent-line.ts).

import { batch, effect } from '@preact/signals';
import { againIn, PACE } from '../../shared/flow/again.ts';
import { newId } from '../../shared/ids.ts';
import type { Attachment } from '../../shared/model/chat.ts';
import { isMine } from '../../shared/model/person-lists.ts';
import type { DraftState, SaveTaskDraftResult, TaskDraft } from '../../shared/model/task-draft.ts';
import { choiceAfterEdit, linesOf, type PhraseChoice } from '../../shared/model/task-line.ts';
import { keepTakes } from '../chat/composer/field-words.ts';
import { dayZone } from '../lib/day-store.ts';
import type { TakeFile } from '../lib/dictation.ts';
import { UploadRefused } from '../lib/files.ts';
import { pickedScope, pinPicked, withPickedLock } from '../lib/local-file-store.ts';
import { dropLocalFile, saveLocalFile, uploadLocalFile } from '../lib/local-files.ts';
import { Outbox, pageStorage, type Delivered, type Delivery, type KeyValue } from '../lib/outbox.ts';
import { rpc, RpcError } from '../lib/rpc.ts';
import { can, session, sessionConfirmed } from '../lib/session.ts';
import { pushToast, toastError } from '../lib/toasts.ts';
import { clearLineTakes, dropLineTakes, keepLineTake } from './line-takes.ts';
import { postLine, refusedForGood } from './page-actions.ts';
import { clearLine, lineOf, micKey, waitingLines, type Line } from './page-state.ts';
import {
  blank, choiceOf, idOfLine, isKeptLine, isPending, markOf, refusedRows, same, source,
  type KeptLine, type LineBody, type PendingLine,
} from './unsent-line.ts';
import { joinSaid } from './when-text.ts';

/** A task given just now shows no "not sent yet" row before this: most are on the PC by then. */
const QUICK_MS = 1_500;

export interface LineSyncDeps {
  line: Pick<Line, 'text' | 'choice' | 'files' | 'giving' | 'onPc' | 'told'>;
  scope: string;
  kv?: KeyValue | null;
  /** Where a version without scopes kept the line. */
  legacy?: Outbox<KeptLine>;
  /** The line that still stands on the PC, and emptying it from exactly that state. Not for a session that never had one there. */
  read?(): Promise<TaskDraft>;
  empty?(from: DraftState): Promise<SaveTaskDraftResult>;
  /** The link is there and this session may add tasks. */
  open(): boolean;
  id(): string;
  zone(): string | undefined;
}

export class LineSync {
  private readonly d: LineSyncDeps;
  private readonly key: string;
  private readonly queue: Outbox<PendingLine>;
  private readonly delivery: Delivery;
  private started?: Promise<void>;
  private unwatch?: () => void;
  private stopped = false;
  /** The state of the line storage has from this page ('': none). */
  private kept = '';
  /** Entries that have no row: given just now, or back in the field and gone once that is stored. */
  private readonly quick = new Set<string>();
  private readonly back = new Set<string>();
  /** Entries this device could not store: the draft they came from stays until one of the two is safe. */
  private readonly loose = new Map<string, PendingLine>();
  /** The bytes this page may have to let go of. */
  private readonly bytes = new Set<string>();
  /** The PC's line that already stands in the field here. */
  private taken?: string;
  private tries = 0;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(deps: LineSyncDeps) {
    this.d = deps;
    const scope = encodeURIComponent(deps.scope);
    this.key = `taskdraft:${scope}:`;
    this.queue = new Outbox<PendingLine>({
      prefix: `taskgive:${scope}:`, key: (entry) => entry.id, at: (entry) => entry.at, valid: isPending, gone: () => { void this.rows(); },
    }, deps.kv === undefined ? pageStorage : deps.kv);
    this.delivery = this.queue.delivery((entry) => this.send(entry), {
      list: async () => (await this.queue.list()).filter((entry) => !entry.refused && !this.back.has(entry.id)),
      queueKey: (entry) => entry.id, connected: () => !this.stopped && deps.open(),
    });
  }

  /** At the start and at every sign of the PC: what waits goes out, and an old line there is looked for. */
  async begin(): Promise<void> {
    await (this.started ??= this.load());
    if (this.stopped || !this.d.open()) return;
    await Promise.all([this.delivery.run(), this.readPc().catch(() => undefined)]);
  }

  stop(): void {
    this.stopped = true;
    this.unwatch?.();
    clearTimeout(this.timer);
  }

  /** The page is looked at again: another one may have changed the line or the queue meanwhile. */
  async seen(): Promise<void> {
    await this.started;
    await withPickedLock(async () => {
      const read = await this.stored();
      if (this.stopped || !read || this.d.line.giving.peek() || this.mark() !== this.kept) return;
      const there = read.there;
      if ((there ? markOf(there.body, choiceOf(there)) : '') !== this.kept) await this.show(there);
    });
    await this.rows();
  }

  /** The line becomes a task. The field is free at once: the entry is stored before the emptied field is. */
  give(sound: PendingLine['sound']): Promise<void> {
    const { line } = this.d;
    const { picked, dropped } = line.choice.peek();
    const entry: PendingLine = { id: this.d.id(), at: Date.now(), ...this.field(), picked, dropped: [...dropped], sound };
    this.quick.add(entry.id);
    const stored = withPickedLock(() => this.hold(entry));
    dropLineTakes(entry.text);
    batch(() => { clearLine(line); line.told.value = []; });
    const late = new Promise((resolve) => { setTimeout(resolve, QUICK_MS); });
    return stored.then(async (safe) => {
      if (!safe) this.unsaved();
      const sent = this.stopped ? undefined : this.delivery.run(entry.id);
      await Promise.race([sent, late]);
      this.quick.delete(entry.id);
      await this.rows();
    });
  }

  /** A tap on a row that waits for the person: its words go into the field, below what is there, with their files. */
  async recall(id: string): Promise<void> {
    const left = this.d.line.onPc.peek();
    if (left && idOfLine(left) === id) return this.takeFromPc(left);
    await withPickedLock(async () => {
      const row = await this.queue.get(id);
      if (!row?.refused || this.stopped || this.back.has(id) || this.d.line.giving.peek()) return;
      this.back.add(id);
      await this.under(row, choiceOf(row), row.sound.files);
    });
    await this.rows();
  }

  /** Before the page goes (an update): the line is on this device – rejects when it is not. */
  async settle(): Promise<void> {
    await this.started;
    if (!await withPickedLock(() => this.write()) || this.loose.size) throw new Error('The unsent task line is not saved.');
  }

  private field(): LineBody { return { text: this.d.line.text.peek(), attachments: this.d.line.files.peek() }; }
  private mark(): string { return markOf(this.field(), this.d.line.choice.peek()); }

  /** The rows as they are now. */
  private async rows(): Promise<void> {
    const entries = (await this.queue.list()).filter((entry) => !this.quick.has(entry.id) && !this.back.has(entry.id));
    if (!this.stopped && (entries.length || waitingLines.peek().length)) waitingLines.value = entries;
  }

  /** What storage has of the line; undefined: it can't be read. */
  private stored(): Promise<{ there: KeptLine | undefined } | undefined> {
    return this.queue.run(async (kv) => {
      const found = await kv.get(`${this.key}line`);
      return { there: isKeptLine(found) && !blank(found.body) ? found : undefined };
    });
  }

  private async load(): Promise<void> {
    await withPickedLock(async () => {
      const all = await this.queue.run((kv) => kv.values(this.key)) ?? [];
      const lines = all.filter(isKeptLine).sort((a, b) => a.at - b.at);
      // Two open pages of a version before 31.12.2026 each had a place of their own: one line stands in the field, others are rows.
      for (const line of lines) {
        const slot = line.slot ?? 'line';
        if (slot !== 'line' && (blank(line.body) || await this.park(line))) await this.queue.run((kv) => kv.remove(this.key + slot));
      }
      let kept = lines.find((line) => (line.slot ?? 'line') === 'line' && !blank(line.body));
      const older = kept ? undefined : await this.d.legacy?.get('line');
      kept ??= older;
      const entries = await this.queue.list();
      if (this.stopped) return;
      // A page that closed between storing a Give and the emptied field: those words are on their way already.
      const going = !!kept && entries.some((entry) => !entry.refused && same(entry, kept.body));
      if (going && !older) this.kept = markOf(kept!.body, choiceOf(kept!));
      else if (kept && !going && !blank(kept.body)) {
        if (blank(this.field())) await this.show(kept, !older);
        else if (older) await this.park(older);
      }
      this.unwatch = effect(() => {
        const { text, files, choice } = this.d.line;
        void [text.value, files.value, choice.value];
        void withPickedLock(() => this.write());
      });
      if (older && await this.write()) await this.d.legacy!.remove('line');
    });
    await this.rows();
  }

  /** The field shows what storage has (`own`: and is known to have it). */
  private async show(line: KeptLine | undefined, own = true): Promise<void> {
    const files = line?.body.attachments ?? [];
    for (const id of files.map(source)) if (id) await pinPicked(id).catch(() => undefined);
    if (this.stopped) return;
    const choice = choiceOf(line ?? {});
    if (own) this.kept = line ? markOf(line.body, choice) : '';
    batch(() => {
      this.d.line.text.value = line?.body.text ?? '';
      this.d.line.files.value = files;
      this.d.line.choice.value = choice;
    });
  }

  /** Words come into the field below what is there, and are stored with it. */
  private async under(body: LineBody, own: PhraseChoice, sounds: Attachment[] = []): Promise<void> {
    const { text, choice, files } = this.d.line;
    const more = [...body.attachments, ...sounds];
    for (const id of more.map(source)) if (id) await pinPicked(id).catch(() => undefined);
    const words = text.peek(); // read only now: the person types meanwhile
    const whole = [words, body.text].filter((part) => part.trim()).join('\n');
    const [here, theirs] = [[words, choice.peek()] as const, [body.text, own] as const]
      .map(([part, chosen]) => choiceAfterEdit(part, whole, chosen, Date.now(), this.d.zone()));
    const all = [...files.peek(), ...more];
    batch(() => {
      choice.value = { picked: here!.picked ?? theirs!.picked, dropped: new Set([...here!.dropped, ...theirs!.dropped]) };
      text.value = whole;
      files.value = all.filter((file, at) => all.findIndex((one) => one.fileId === file.fileId) === at);
    });
    await this.write();
  }

  /** The field as it is now, in storage. Under the lock, so the newest state is written last. False: not stored, tried again by itself. */
  private async write(): Promise<boolean> {
    if (this.stopped) return false;
    const { text, attachments } = this.field();
    const { picked, dropped } = this.d.line.choice.peek();
    if (blank({ text, attachments }) && this.loose.size) return false;
    const body: LineBody = { text, attachments: [] };
    let whole = true;
    for (const file of attachments) {
      const id = source(file);
      try {
        if (id) { this.bytes.add(id); await saveLocalFile(id); }
        body.attachments.push(file);
      } catch (error) { whole &&= error instanceof UploadRefused; } // an unreadable one leaves the field with its own note (holdChip)
    }
    const mark = markOf(body, { picked, dropped });
    if (mark !== this.kept) {
      const read = await this.stored();
      const there = read?.there;
      if (!read || this.stopped) return this.unsaved();
      // Another page wrote a line this one never showed: it is a task of its own.
      const known = !there || same(there.body, body) || markOf(there.body, choiceOf(there)) === this.kept;
      if (!known && !await this.park(there)) return this.unsaved();
      const line: KeptLine = { key: 'line', at: Date.now(), body, picked, dropped: [...dropped] };
      const done = await this.queue.run(async (kv) => { await (mark ? kv.set(`${this.key}line`, line) : kv.remove(`${this.key}line`)); return true; });
      if (!done) return this.unsaved();
      this.kept = mark;
    }
    if (!whole) return this.unsaved();
    for (const id of this.back) { await this.queue.remove(id); this.back.delete(id); }
    if (!this.loose.size) { clearTimeout(this.timer); this.timer = undefined; this.tries = 0; }
    await this.letGo();
    return true;
  }

  /** Told once, then tried again by itself with what stands there by then. */
  private unsaved(): false {
    if (this.timer !== undefined || this.stopped) return false;
    if (!this.tries) pushToast({ title: 'Could not save this task', body: 'Not saved on this device', tone: 'error' });
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void withPickedLock(async () => {
        for (const entry of this.loose.values()) if (!await this.hold(entry)) this.unsaved();
        await this.write();
      });
    }, againIn(++this.tries, PACE.page));
    (this.timer as { unref?: () => void }).unref?.();
    return false;
  }

  /** A line no field shows, as a row. */
  private async park({ slot, at, body, picked, dropped }: KeptLine): Promise<boolean> {
    const stored = await this.queue.put({ id: `draft-${slot ?? 'line'}-${at}`, at, refused: true, ...body, picked: picked ?? null, dropped: dropped ?? [], sound: { files: [] } });
    void this.rows();
    return stored;
  }

  /** An entry with its bytes, on this device; false: only in this page, from where it goes out all the same. */
  private async hold(entry: PendingLine): Promise<boolean> {
    let safe = true;
    for (const id of entry.attachments.map(source)) {
      if (!id) continue;
      this.bytes.add(id);
      await saveLocalFile(id).catch((error) => { if (!(error instanceof UploadRefused)) safe = false; }); // an unreadable one is refused when it goes out
    }
    if (safe) safe = await this.queue.put(entry);
    else this.queue.keepHere(entry);
    if (safe) this.loose.delete(entry.id);
    else this.loose.set(entry.id, entry);
    return safe;
  }

  private async send(entry: PendingLine): Promise<Delivered> {
    const linked = () => { if (this.stopped || !this.d.open()) throw new RpcError({ code: 'unavailable', message: 'Disconnected' }); };
    let failed: string[];
    let keep: boolean;
    try {
      const files: Attachment[] = [];
      for (const file of entry.attachments) {
        linked();
        const id = source(file);
        if (id) await saveLocalFile(id).catch(() => undefined); // even a copy only in memory can still go
        files.push(id ? await uploadLocalFile({ ...file, fileId: id }) : file);
      }
      linked();
      const now = await this.queue.get(entry.id);
      if (!now || now.refused || this.back.has(entry.id)) return 'paused'; // another page has it
      linked();
      const id = entry.edited && !entry.tried ? `${entry.id}-edited` : entry.id;
      const answer = await postLine(id, entry.text, choiceOf(entry), [...files, ...entry.sound.files], entry.sound.marks);
      linked();
      ({ failed, keepFiles: keep = false } = answer);
      const others = answer.tasks.filter((task) => !isMine(task));
      if (others.length) this.d.line.told.value = others;
    } catch (error) {
      if (this.stopped || !this.d.open() || !refusedForGood(error)) return 'waiting';
      toastError(error, 'Could not add it');
      const words = linesOf(entry.text).map(({ line }) => line);
      failed = words.length > 1 ? words : [entry.text];
      keep = true;
    }
    const left = refusedRows(entry, failed, keep, this.d.zone());
    await withPickedLock(async () => {
      const now = await this.queue.get(entry.id);
      if (now && !now.refused) for (const row of left) await this.queue.put(row);
      await this.queue.remove(entry.id);
      this.loose.delete(entry.id);
      await this.write(); // the emptied field, where the entry could not be stored; and the bytes nobody needs now
    });
    // What the PC refused comes back while the field is free; else each stays a row.
    if (blank(this.field())) for (const { id } of left) await this.recall(id);
    await this.rows();
    return 'sent';
  }

  /** A file's bytes go once no line and no entry of any page uses them. */
  private async letGo(): Promise<void> {
    const here = new Set(this.field().attachments.map(source));
    if (![...this.bytes].some((id) => !here.has(id))) return;
    const [read, entries] = [await this.stored(), await this.queue.list()];
    if (!read) return;
    const used = new Set([...this.field().attachments, ...read.there?.body.attachments ?? [], ...entries.flatMap((entry) => entry.attachments)].map(source));
    for (const id of this.bytes) if (!used.has(id)) { this.bytes.delete(id); await dropLocalFile(id).catch(() => undefined); }
  }

  /** From when the page and the phone's bubble shared one line, one can still stand on the PC: it shows as a row. */
  private async readPc(): Promise<void> {
    const draft = await this.d.read?.();
    if (this.stopped || !draft) return;
    this.d.line.onPc.value = blank(draft) ? undefined : draft;
    if (!blank(draft) && idOfLine(draft) === this.taken) await this.emptyPc(draft); // the link broke before the PC could forget it
  }

  private async takeFromPc(draft: TaskDraft): Promise<void> {
    if (!this.d.open()) throw new RpcError({ code: 'unavailable', message: 'Disconnected' });
    if (this.taken !== idOfLine(draft)) {
      this.taken = idOfLine(draft);
      if (!same(this.field(), draft)) await withPickedLock(() => this.under(draft, choiceOf({})));
    }
    await this.emptyPc(draft);
  }

  private async emptyPc({ store, rev }: TaskDraft): Promise<void> {
    const answer = await this.d.empty!({ store, rev });
    if (this.stopped) return;
    this.d.line.onPc.value = answer.saved || blank(answer) ? undefined : answer;
  }
}

let sync: LineSync | undefined;
export const activeLineSync = (): LineSync | undefined => sync;
/** Before a restart (boot/desktop.ts saveDraftsNow). */
export const saveLineNow = (): Promise<void> => sync?.settle() ?? Promise.resolve();

/** Once, before the first connect: the field's recordings have their place, and the line its storage. */
export function startLineSync(): void {
  const line = lineOf('main'); // the pane's is the same one
  const keep = {
    add: (file: Attachment) => { if (!line.files.peek().some((one) => one.fileId === file.fileId)) line.files.value = [...line.files.peek(), file]; },
    drop: (fileId: string) => { if (line.files.peek().some((one) => one.fileId === fileId)) line.files.value = line.files.peek().filter((one) => one.fileId !== fileId); },
    say: (words: string) => { line.text.value = joinSaid(line.text.peek(), words); },
    take: (sound: TakeFile, words: string) => keepLineTake(line, sound, words),
  };
  keepTakes(micKey('main'), keep);
  keepTakes(micKey('pane'), keep);
  rpc.on('task.draft', () => void sync?.begin());
  rpc.onOpen(() => void sync?.begin());
  globalThis.document?.addEventListener('visibilitychange', () => { if (!document.hidden) void sync?.seen(); });
  globalThis.window?.addEventListener?.('focus', () => void sync?.seen());
  let identity: string | undefined;
  effect(() => {
    const who = session.value;
    const allowed = (can('tasks.saveDraft') || can('tasks.addLine')) && (who?.kind !== 'person' || !!who.person);
    const scope = pickedScope();
    const next = allowed ? `${scope}/${can('tasks.saveDraft')}` : undefined;
    if (identity !== next && sync) {
      sync.stop();
      sync = undefined;
      clearLineTakes();
      batch(() => { clearLine(line); line.onPc.value = undefined; line.told.value = []; line.giving.value = false; waitingLines.value = []; });
    }
    identity = next;
    if (!allowed) return;
    sync ??= makeSync(line, scope);
    void sync.begin();
  });
}

function makeSync(line: Line, scope: string): LineSync {
  const person = session.peek()?.person?.id;
  // A draft from before scopes belongs to the cached identity it was written under, never to a new pairing.
  const legacy = sessionConfirmed() ? undefined
    : new Outbox<KeptLine>({ prefix: person ? `taskdraft:${person}:` : 'taskdraft:', key: (entry) => entry.key, at: (entry) => entry.at, valid: isKeptLine });
  return new LineSync({
    line, scope, ...(legacy ? { legacy } : {}),
    ...(can('tasks.saveDraft') ? {
      read: () => rpc.call('tasks.draft'),
      empty: ({ store, rev }: DraftState) => rpc.call('tasks.saveDraft', { store, rev, text: '', attachments: [], save: newId('up') }),
    } : {}),
    open: () => rpc.status.peek() === 'open' && sessionConfirmed() && pickedScope() === scope && can('tasks.addLine'),
    id: () => newId('up'), zone: () => dayZone.peek(),
  });
}
