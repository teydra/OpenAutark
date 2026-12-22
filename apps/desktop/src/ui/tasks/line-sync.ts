// The Tasks page's unsent line is the owner's one line (T123/T124, 19.12.2026: "one shared store for text and audio", "secured
// all the time"): what stands in the field is kept on this device at once (lib/outbox.ts, 'taskdraft:line') and on the PC
// shortly after (tasks.saveDraft), where the phone's bubble has it, too. When both sides changed it, their words and
// recordings come together (shared/model/task-draft.ts mergeDraft) from the state both last agreed on; nothing is
// overwritten. While a line is being given (Line.giving) it holds still: neither read nor saved until it is gone or back.
// A person of the organisation and an older PC have no such store: the line then lives in the page, as before.
// Owns: that agreement (the base, the saves without an answer, when to read and when to save) and the field's kept
// recordings (composer/field-words.ts keepTakes). Never: merges by itself, gives the line, or shows a message about the link.

import { batch, effect } from '@preact/signals';
import { PACE, againIn } from '../../shared/flow/again.ts';
import { newId } from '../../shared/ids.ts';
import type { Attachment } from '../../shared/model/chat.ts';
import { DRAFT_FILES_MAX, DRAFT_TEXT_MAX, mergeDraft, type DraftBody, type DraftState, type SaveTaskDraft, type SaveTaskDraftResult, type TaskDraft } from '../../shared/model/task-draft.ts';
import { choiceAfterEdit } from '../../shared/model/task-line.ts';
import { keepTakes } from '../chat/composer/field-words.ts';
import { dayZone } from '../lib/day-store.ts';
import type { TakeFile } from '../lib/dictation.ts';
import { Outbox } from '../lib/outbox.ts';
import { RpcError, rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { pushToast } from '../lib/toasts.ts';
import { keepLineTake } from './line-takes.ts';
import { lineOf, micKey, type Line } from './page-state.ts';
import { joinSaid } from './when-text.ts';

type Body = DraftBody<Attachment>;
type Agreed = DraftState & { body: Body };
interface Sent { id: string; body: Body }

/** The line as this device keeps it: with what it last agreed on, so a restart merges like the page that closed. */
export interface KeptLine { key: 'line'; at: number; body: Body; base: Agreed; sent: Sent[] }

const EMPTY: Body = { text: '', attachments: [] };
/** Typing reaches the PC this often, not per key. */
const SAVE_MS = 600;
/** Saves without an answer that are remembered (a line that keeps losing its link). */
const SENT_MAX = 5;
const NAME_MAX = 200; // runtime/rpc/handlers/task-center.ts

const isBody = (value: unknown): value is Body => {
  const body = value as Partial<Body> | null | undefined;
  return !!body && typeof body.text === 'string' && Array.isArray(body.attachments);
};
export const isKeptLine = (value: unknown): value is KeptLine => {
  const kept = value as Partial<KeptLine> | null;
  return !!kept && kept.key === 'line' && isBody(kept.body) && isBody(kept.base?.body) && typeof kept.base?.store === 'string'
    && typeof kept.base.rev === 'number' && Array.isArray(kept.sent) && kept.sent.every((save) => typeof save?.id === 'string' && isBody(save.body));
};

const sameFiles = (a: Attachment[], b: Attachment[]): boolean => a.length === b.length && a.every((file, at) => file.fileId === b[at]!.fileId);
const same = (a: Body, b: Body): boolean => a.text === b.text && sameFiles(a.attachments, b.attachments);

export interface LineSyncDeps {
  line: Pick<Line, 'text' | 'choice' | 'files' | 'giving'>;
  read(): Promise<TaskDraft>;
  save(draft: SaveTaskDraft): Promise<SaveTaskDraftResult>;
  /** The link is there and this session has the two calls. */
  open(): boolean;
  box: Pick<Outbox<KeptLine>, 'get' | 'put' | 'remove'>;
  id(): string;
  zone(): string | undefined;
  /** Files the PC does not have (its data was lost): they left the line. */
  gone(files: Attachment[]): void;
  /** The line is more than the PC takes: it stays on this device until it fits again (said once). */
  tooBig(what: 'words' | 'files'): void;
}

export class LineSync {
  private readonly d: LineSyncDeps;
  private base: Agreed = { store: '', rev: 0, body: EMPTY };
  private sent: Sent[] = [];
  /** The PC's line may be another one than `base`: read it before the next save. */
  private stale = true;
  private begun = false;
  private ready = false;
  private running: Promise<void> | null = null;
  private again = false;
  private tries = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private writing: Promise<void> | null = null;
  private unwritten = false;
  private stored = true;
  /** What the PC does not take of the line as it is (tooBig was said). */
  private over: 'words' | 'files' | undefined;

  constructor(deps: LineSyncDeps) { this.d = deps; }

  /** This session may have the line: what an earlier page kept is in the field again (before anything typed since). */
  async begin(): Promise<void> {
    if (this.begun) { void this.round(); return; }
    this.begun = true;
    const kept = await this.d.box.get('line');
    if (kept) {
      this.base = kept.base;
      this.sent = kept.sent;
      this.show(mergeDraft(EMPTY, this.current(), kept.body));
    }
    this.ready = true;
    effect(() => {
      void this.d.line.text.value;
      void this.d.line.files.value;
      void this.d.line.giving.value;
      this.changed();
    });
    await this.round();
  }

  /** The link is back, or (`event`) the PC's line changed: read it, unless this page made that change. */
  news(event?: DraftState & { save: string }): void {
    if (event && (this.sent.some((save) => save.id === event.save) || (event.store === this.base.store && event.rev <= this.base.rev))) return;
    this.stale = true;
    void this.round();
  }

  /** Before the page goes (an update): the line is on this device, or else on the PC – rejects when it is on neither. */
  async settle(): Promise<void> {
    if (!this.ready || !this.dirty()) return;
    await this.keep();
    if (this.stored) return;
    await this.round();
    if (this.dirty()) throw new Error('The unsent task line is not saved.');
  }

  private current(): Body { return { text: this.d.line.text.peek(), attachments: this.d.line.files.peek() }; }

  private dirty(): boolean { return !same(this.current(), this.base.body); }

  private changed(): void {
    void this.keep();
    if (!this.dirty()) this.over = undefined; // as the PC has it: it fits
    if (this.d.line.giving.peek() || (!this.dirty() && !this.stale)) return;
    const empty = same(this.current(), EMPTY); // a given line goes from the other side at once
    if (this.timer !== undefined && !empty) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.round(); }, empty ? 0 : SAVE_MS);
  }

  /** Writes the line to this device: one write at a time, the newest state last. */
  private keep(): Promise<void> {
    this.unwritten = true;
    this.writing ??= (async () => {
      while (this.unwritten) {
        this.unwritten = false;
        const body = this.current();
        if (same(body, EMPTY) && same(this.base.body, EMPTY) && !this.sent.length) { await this.d.box.remove('line'); this.stored = true; }
        else this.stored = await this.d.box.put({ key: 'line', at: Date.now(), body, base: this.base, sent: this.sent });
      }
      this.writing = null;
    })();
    return this.writing;
  }

  /** Reads and saves until both sides agree: one round at a time, a call meanwhile runs one more. Never rejects. */
  private round(): Promise<void> {
    if (this.running) { this.again = true; return this.running; }
    clearTimeout(this.timer);
    clearTimeout(this.retry);
    this.timer = undefined;
    this.running = (async () => {
      try {
        do { this.again = false; await this.step(); } while (this.again);
        this.tries = 0;
      } catch (error) { this.failed(error); } finally { this.running = null; }
    })();
    return this.running;
  }

  private async step(): Promise<void> {
    const held = () => this.d.line.giving.peek();
    if (!this.ready || !this.d.open() || held()) return;
    if (this.stale) {
      const theirs = await this.d.read();
      if (held()) return; // still stale: its end starts the next round
      this.stale = false;
      this.take(theirs);
    }
    if (!this.dirty() || !this.fits()) return;
    const save: Sent = { id: this.d.id(), body: this.current() };
    this.sent = [...this.sent, save].slice(-SENT_MAX);
    await this.keep(); // the page may close before the answer
    const answer = await this.d.save({
      store: this.base.store, rev: this.base.rev, save: save.id, text: save.body.text,
      attachments: save.body.attachments.map((file) => {
        const name = (file.name ?? '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
        return { fileId: file.fileId, ...(name ? { name } : {}), ...(file.durationMs === undefined ? {} : { durationMs: file.durationMs }) };
      }),
    });
    if (answer.saved) this.agreed(answer, save.body);
    else if (held()) this.stale = true;
    else this.take(answer);
    if (this.dirty()) this.again = true;
  }

  private fits(): boolean {
    const { text, attachments } = this.current();
    const over = text.length > DRAFT_TEXT_MAX ? 'words' : attachments.length > DRAFT_FILES_MAX ? 'files' : undefined;
    if (over && over !== this.over) this.d.tooBig(over);
    this.over = over;
    return !over;
  }

  private agreed(answer: DraftState & { missing?: string[] }, body: Body): void {
    const there = (file: Attachment) => !answer.missing?.includes(file.fileId);
    const lost = body.attachments.filter((file) => !there(file));
    this.base = { store: answer.store, rev: answer.rev, body: lost.length ? { ...body, attachments: body.attachments.filter(there) } : body };
    this.sent = [];
    if (lost.length) {
      const now = this.current();
      this.show({ ...now, attachments: now.attachments.filter(there) });
      this.d.gone(lost);
    }
    void this.keep();
  }

  /** The PC's line as it is now, with what this side changed since both last agreed. */
  private take(theirs: TaskDraft): void {
    const own = this.sent.find((save) => save.id === theirs.save); // its answer got lost: both agreed on it after all
    const shared = own?.body ?? (theirs.store === this.base.store && theirs.rev >= this.base.rev ? this.base.body : EMPTY);
    const body: Body = { text: theirs.text, attachments: theirs.attachments };
    const merged = mergeDraft(shared, this.current(), body);
    this.base = { store: theirs.store, rev: theirs.rev, body };
    this.sent = [];
    this.show(merged);
    void this.keep();
  }

  private show(body: Body): void {
    const { text, choice, files } = this.d.line;
    const before = text.peek();
    batch(() => {
      if (body.text !== before) {
        choice.value = choiceAfterEdit(before, body.text, choice.peek(), Date.now(), this.d.zone()); // a picked time stays with its line
        text.value = body.text;
      }
      if (!sameFiles(body.attachments, files.peek())) files.value = body.attachments;
    });
  }

  private failed(error: unknown): void {
    this.stale = true; // a save may have arrived all the same
    const code = error instanceof RpcError ? error.code : undefined;
    if (code === 'bad_request' || code === 'forbidden') return; // the same again is refused again: the next link or the next change tries
    this.retry = setTimeout(() => { void this.round(); }, againIn(++this.tries, PACE.send));
    (this.retry as { unref?: () => void }).unref?.(); // never keeps a test process alive
  }
}

let sync: LineSync | undefined;

/** Once, before the first connect: the field's recordings have their place, and the line finds its other side. */
export function startLineSync(): void {
  const line = lineOf('main'); // the pane's is the same one
  const keep = {
    add: (file: Attachment) => { if (!line.files.peek().some((entry) => entry.fileId === file.fileId)) line.files.value = [...line.files.peek(), file]; },
    drop: (fileId: string) => { if (line.files.peek().some((entry) => entry.fileId === fileId)) line.files.value = line.files.peek().filter((entry) => entry.fileId !== fileId); },
    say: (words: string) => { line.text.value = joinSaid(line.text.peek(), words); },
    take: (sound: TakeFile, words: string) => keepLineTake(line, sound, words),
  };
  keepTakes(micKey('main'), keep);
  keepTakes(micKey('pane'), keep);
  const here = new LineSync({
    line, box: new Outbox<KeptLine>({ prefix: 'taskdraft:', key: (entry) => entry.key, at: (entry) => entry.at, valid: isKeptLine }),
    read: () => rpc.call('tasks.draft'),
    save: (draft) => rpc.call('tasks.saveDraft', draft),
    open: () => rpc.status.peek() === 'open' && can('tasks.saveDraft'),
    id: () => newId('up'), zone: () => dayZone.peek(),
    gone: (files) => pushToast({ title: 'No longer on your PC', body: files.map((file) => file.name || 'File').join(', '), tone: 'error' }, 10_000),
    tooBig: (what) => pushToast({ title: 'Not saved on your PC', body: what === 'words' ? `More than ${DRAFT_TEXT_MAX.toLocaleString('en')} characters` : `More than ${DRAFT_FILES_MAX} files`, tone: 'error' }, 10_000),
  });
  sync = here;
  rpc.on('task.draft', (event) => here.news(event));
  rpc.onOpen(() => here.news());
  effect(() => { if (can('tasks.saveDraft')) void here.begin(); });
}

/** Before a restart (boot/desktop.ts saveDraftsNow). */
export const saveLineNow = (): Promise<void> => sync?.settle() ?? Promise.resolve();
