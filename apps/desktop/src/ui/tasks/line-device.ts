// What this device has of the owner's one unsent line: the field itself, the state last agreed with a PC, the saves without an
// answer, and the copy of all of it that outlives the page. Every write goes under the tabs' common lock, one at a time, the
// newest state last; a file's bytes go only when no line, entry or tab uses them any more.
// Owns: these states and their storage. Never: a call to the PC or when one is due (line-engine.ts), what is agreed (line-base.ts).

import { batch } from '@preact/signals';
import type { Attachment } from '../../shared/model/chat.ts';
import type { DraftState, SaveTaskDraft, SaveTaskDraftResult, TaskDraft } from '../../shared/model/task-draft.ts';
import { choiceAfterEdit, type PhraseChoice } from '../../shared/model/task-line.ts';
import { withPickedLock } from '../lib/local-file-store.ts';
import { dropLocalFile } from '../lib/local-files.ts';
import type { Outbox } from '../lib/outbox.ts';
import { agreedId, blank, heardIn, NOTHING, same, sameFiles, type Agreed, type Body, type Dropped } from './line-base.ts';
import { refusedRows, source, storable, type PendingLine } from './line-delivery.ts';
import { DraftRetry, type KeptLine, type LineDrafts, type Sent } from './line-drafts.ts';
import type { LineOutbox } from './line-outbox.ts';
import type { Line } from './page-state.ts';

export interface LineSyncDeps {
  line: Pick<Line, 'text' | 'choice' | 'files' | 'giving'>;
  read(): Promise<TaskDraft>;
  save(draft: SaveTaskDraft): Promise<SaveTaskDraftResult>;
  /** The link is there and this session has the two calls. */
  open(): boolean;
  localOnly?: boolean;
  box: LineDrafts;
  queue: LineOutbox;
  legacy?: Outbox<KeptLine>;
  id(): string;
  zone(): string | undefined;
  /** Files the PC does not have (its data was lost): they left the line. */
  gone(files: Attachment[]): void;
  /** The line is more than the PC takes: it stays on this device until it fits again (said once). */
  tooBig(what: 'words' | 'files'): void;
  /** Tells the phone's bubble that this agreed line went out here; false: no bubble listens now. */
  took?(state: DraftState): boolean;
  /** The agreed lines the bubble holds as tasks of its own. */
  taken?(): readonly DraftState[];
  /** Tells the bubble what he deleted of the agreed line while the PC is away; false: no bubble listens now. */
  dropped?(what: Dropped): boolean;
  /** What he deleted of an agreed line in the bubble. */
  droppedThere?(): Dropped | undefined;
  /** The entry on its way to the PC now. */
  sending?(id: string | undefined): void;
}

export abstract class LineOnDevice {
  protected readonly d: LineSyncDeps;
  protected base: Agreed = NOTHING;
  /** The last line of the PCs before this one, newest first. */
  protected others: Agreed[] = [];
  protected sent: Sent[] = [];
  protected stopped = false;
  protected writing: Promise<void> | null = null;
  protected readonly storage = new DraftRetry();
  private readonly copies = new Set<string>();
  private unwritten = false;

  constructor(deps: LineSyncDeps) { this.d = deps; }

  protected current(): Body { return { text: this.d.line.text.peek(), attachments: this.d.line.files.peek() }; }

  /** After the agreed line went out, or its words were cleared, the PC still has it, also when the very same words stand here again. */
  protected dirty(): boolean { return !!this.base.given || !!this.base.cleared || !same(this.current(), this.base.body); }

  protected show(shown: Body): void {
    const { text, choice, files } = this.d.line;
    const body = { ...shown, text: shown.text.replace(/\r\n?/g, '\n') }; // as a text field has it, or its marks stand elsewhere
    const before = text.peek();
    batch(() => {
      if (body.text !== before) {
        choice.value = choiceAfterEdit(before, body.text, choice.peek(), Date.now(), this.d.zone()); // a picked time stays with its line
        text.value = body.text;
      }
      if (!sameFiles(body.attachments, files.peek())) {
        // A merge prefers the PC's chips. Keep our device-only sources on every chip still present.
        const local = new Map(files.peek().filter(source).map((file) => [file.fileId, file]));
        files.value = body.attachments.map((file) => local.get(file.fileId) ?? file);
      }
    });
  }

  protected localIds(): Set<string> {
    return new Set(this.d.line.files.peek().map(source).filter((id): id is string => !!id));
  }

  /** He began to write before the kept line was back: that one is a task of its own, not words before the new ones. */
  protected async ownEntry(kept: KeptLine): Promise<boolean> {
    return withPickedLock(async () => {
      if (this.stopped) return false;
      const agreed = agreedId(this.base, kept.body);
      const { held } = await storable(this.current());
      const base: Agreed = agreed ? { ...this.base, given: 'new' } : this.base;
      await this.d.queue.give({
        id: agreed ?? this.d.id(), at: kept.at, refused: true, ...kept.body, picked: kept.picked ?? null, dropped: kept.dropped ?? [], sound: { files: [] },
      }, this.d.box, this.kept(held, this.d.line.choice.peek(), base));
      this.base = base;
      return true;
    }).catch(() => false);
  }

  protected tell(): void {
    if (this.base.given !== 'new' || !this.d.took?.({ store: this.base.store, rev: this.base.rev })) return;
    this.base = { ...this.base, given: 'told' };
    void this.keep();
  }

  /** A recording's better words `to` are about to replace `from` in the line. */
  heard(from: string, to: string): void {
    this.base = heardIn(this.base, from, to);
    this.sent = this.sent.map((save) => heardIn(save, from, to));
  }

  /** The client id this line goes out with: the bubble sends the same agreed line under the same one. */
  lineId(text: string, files: Attachment[]): string {
    return agreedId(this.base, { text, attachments: files }) ?? this.d.id();
  }

  /** The line went straight to the PC under `id`: before the field is empty, the same words written again are a new task. */
  gave(id: string): void {
    if (id !== agreedId(this.base, this.base.body)) return;
    this.base = { ...this.base, given: 'new' };
    void this.keep();
    this.tell();
  }

  /** Rows of a direct Give no task got, each an entry of its own. False: this device can't keep them. */
  async park(text: string, choice: PhraseChoice, failed: string[], attachments: Attachment[] = [], sound: PendingLine['sound'] = { files: [] }): Promise<boolean> {
    const keep = attachments.length + sound.files.length > 0;
    try {
      await withPickedLock(async () => {
        const { held, lost } = await storable({ text, attachments });
        if (lost) throw new Error('A file is only in memory.');
        const whole: PendingLine = { ...held, id: '', at: Date.now(), picked: choice.picked, dropped: [...choice.dropped], sound };
        await this.d.queue.change(refusedRows(whole, failed, keep, this.d.zone(), this.d.id));
        await this.d.queue.list();
      });
      return true;
    } catch { return false; }
  }

  /** An empty field may still owe the PC a clear, even after a crash. */
  protected kept(body: Body, choice: PhraseChoice, base = this.base): KeptLine | undefined {
    if (blank(body) && blank(base.body) && !this.sent.length && this.others.every((one) => blank(one.body))) return;
    return {
      key: 'line', at: Date.now(), body, base, ...(this.others.length ? { others: this.others } : {}), sent: this.sent,
      picked: choice.picked, dropped: [...choice.dropped],
    };
  }

  /** Writes the line to this device: one write at a time, the newest state last. */
  protected keep(): Promise<void> {
    for (const id of this.localIds()) this.copies.add(id);
    this.unwritten = true;
    this.writing ??= (async () => {
      while (this.unwritten && !this.stopped) {
        this.unwritten = false;
        await withPickedLock(async () => {
          if (this.stopped) return;
          const body = this.current();
          const choice = this.d.line.choice.peek();
          const { held, lost } = await storable(body);
          if (this.stopped || this.unwritten) return;
          await this.d.box.write(this.kept(held, choice));
          if (lost) throw new Error('A file is only in memory.'); // told and tried again below
          this.storage.reset();
          if (!this.unwritten) await this.release(this.copies).catch(() => undefined);
        }).catch(() => { if (!this.stopped) this.storage.failed(() => void this.keep()); });
      }
      this.writing = null;
    })();
    return this.writing;
  }

  /** Releasing a queued send must not write over a shared draft typed in a different tab. */
  protected async release(ids: Iterable<string>): Promise<void> {
    const current = this.localIds();
    const unused = [...ids].filter((id) => !current.has(id));
    if (!unused.length) return;
    const queued = await this.d.queue.used();
    const drafts = await this.d.box.used();
    for (const id of unused) {
      if (this.stopped || this.localIds().has(id)) continue;
      this.copies.delete(id);
      if (!queued.has(id) && !drafts.has(id)) await dropLocalFile(id);
    }
  }

  protected async dropFiles(gone: PendingLine | undefined): Promise<void> {
    const files = (gone?.attachments ?? []).map(source).filter((file): file is string => !!file);
    await withPickedLock(() => this.release(files)).catch(() => undefined);
  }
}
