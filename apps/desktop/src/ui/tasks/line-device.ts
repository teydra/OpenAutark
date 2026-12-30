// What this device has of the person's one unsent line: the field itself or the row under it, and the copy that outlives the page.
// The field holds only what is written in it now, the line of before stands in the row (Line.aside; the owner, 28.12.2026: "even
// if I delete it, it is in there again"). Every write goes under the tabs' common lock, one at a time, the newest state last; a
// file's bytes go only when no line, entry or tab uses them any more.
// Owns: these states and their storage. Never: a call to the PC or when one is due (line-engine.ts).

import { batch } from '@preact/signals';
import type { Attachment } from '../../shared/model/chat.ts';
import type { DraftState, SaveTaskDraftResult, TaskDraft } from '../../shared/model/task-draft.ts';
import { choiceAfterEdit, NO_CHOICE, type PhraseChoice } from '../../shared/model/task-line.ts';
import { withPickedLock } from '../lib/local-file-store.ts';
import { dropLocalFile } from '../lib/local-files.ts';
import type { Outbox } from '../lib/outbox.ts';
import { agreedId, blank, given, heardIn, owes, same, type Body, type OldShare } from './line-base.ts';
import { refusedRows, source, storable, type PendingLine } from './line-delivery.ts';
import { DraftRetry, type KeptLine, type LineDrafts } from './line-drafts.ts';
import type { LineOutbox } from './line-outbox.ts';
import { parkLineTakes } from './line-takes.ts';
import type { Line } from './page-state.ts';

export interface LineSyncDeps {
  line: Pick<Line, 'text' | 'choice' | 'files' | 'giving' | 'aside' | 'onPc'>;
  /** The unsent line that still stands on the PC, and emptying it from exactly that state (line-shared.ts). */
  read(): Promise<TaskDraft>;
  empty(from: DraftState): Promise<SaveTaskDraftResult>;
  /** The link is there and this session may add tasks. */
  open(): boolean;
  /** A session that never had a line on the PC. */
  localOnly?: boolean;
  box: LineDrafts;
  queue: LineOutbox;
  legacy?: Outbox<KeptLine>;
  id(): string;
  zone(): string | undefined;
  /** The entry on its way to the PC now. */
  sending?(id: string | undefined): void;
}

const NO_SOUND: PendingLine['sound'] = { files: [] };

export abstract class LineOnDevice {
  protected readonly d: LineSyncDeps;
  /** What an earlier version shared with a PC, until that is settled (line-shared.ts). */
  protected old: OldShare | undefined;
  protected stopped = false;
  protected writing: Promise<void> | null = null;
  protected readonly storage = new DraftRetry();
  private readonly copies = new Set<string>();
  private unwritten = false;

  constructor(deps: LineSyncDeps) { this.d = deps; }

  protected field(): Body { return { text: this.d.line.text.peek(), attachments: this.d.line.files.peek() }; }
  /** The unsent line, wherever it stands. */
  protected current(): Body {
    const aside = this.d.line.aside.peek();
    return aside ? { text: aside.text, attachments: aside.attachments } : this.field();
  }
  protected choice(): PhraseChoice { return this.d.line.aside.peek()?.choice ?? this.d.line.choice.peek(); }

  /** A kept line comes back as the row, never into the field. */
  protected showKept(kept: KeptLine | undefined): void {
    this.d.line.aside.value = !kept || blank(kept.body) ? undefined : {
      text: kept.body.text, attachments: kept.body.attachments, at: kept.at, choice: { picked: kept.picked ?? null, dropped: new Set(kept.dropped) },
    };
  }

  /** The last resort where this device can't keep an entry: the words of before stand in the field, above what is written there. */
  protected underOne(before: Body): void {
    const { text, choice, files, aside } = this.d.line;
    const words = text.peek();
    const whole = [before.text, words].filter(Boolean).join('\n');
    batch(() => {
      aside.value = undefined;
      choice.value = choiceAfterEdit(words, whole, choice.peek(), Date.now(), this.d.zone());
      text.value = whole;
      files.value = [...before.attachments, ...files.peek().filter((file) => !before.attachments.some((one) => one.fileId === file.fileId))];
    });
  }

  /** What stands in the field goes into the row: he left it there. */
  protected putAside(): void {
    const { text, choice, files, aside } = this.d.line;
    if (aside.peek() || blank(this.field())) return;
    batch(() => {
      aside.value = { ...this.field(), at: Date.now(), sounds: parkLineTakes(text.peek()), choice: choice.peek() };
      text.value = '';
      choice.value = NO_CHOICE;
      files.value = [];
    });
  }

  /** The row leaves the line as an entry of its own: he sends it (`send`), or the field is written in and the line is that now. */
  protected async asideToEntry(send?: { sound: PendingLine['sound'] }): Promise<void> {
    await withPickedLock(async () => {
      const row = this.d.line.aside.peek();
      if (this.stopped || !row) return;
      const agreed = agreedId(this.old, row);
      const { held, lost } = await storable({ text: row.text, attachments: row.attachments });
      if (lost) throw new Error('A file is only in memory.');
      const field = await storable(this.field());
      if (this.stopped) return;
      const old = agreed ? given(this.old!) : this.old;
      await this.d.queue.give({
        id: agreed ?? this.d.id(), at: row.at, ...held, picked: row.choice.picked, dropped: [...row.choice.dropped],
        sound: send?.sound ?? await row.sounds?.(row.text, false) ?? NO_SOUND, ...(send ? {} : { refused: true as const }),
      }, this.d.box, this.kept(field.held, this.d.line.choice.peek(), old));
      this.old = old;
      this.d.line.aside.value = undefined;
      await this.d.queue.list();
    });
  }

  protected localIds(): Set<string> {
    const files = [...this.d.line.files.peek(), ...this.d.line.aside.peek()?.attachments ?? []];
    return new Set(files.map(source).filter((id): id is string => !!id));
  }

  /** He began to write before the kept line was back: that one is a task of its own, not words before the new ones. */
  protected async ownEntry(kept: KeptLine): Promise<boolean> {
    return withPickedLock(async () => {
      if (this.stopped) return false;
      const agreed = agreedId(this.old, kept.body);
      const { held } = await storable(this.current());
      const old = agreed ? given(this.old!) : this.old;
      await this.d.queue.give({
        id: agreed ?? this.d.id(), at: kept.at, refused: true, ...kept.body, picked: kept.picked ?? null, dropped: kept.dropped ?? [], sound: NO_SOUND,
      }, this.d.box, this.kept(held, this.d.line.choice.peek(), old));
      this.old = old;
      return true;
    }).catch(() => false);
  }

  /** A recording's better words `to` are about to replace `from` in the line. */
  heard(from: string, to: string): void {
    if (this.old) this.old = { ...this.old, base: heardIn(this.old.base, from, to), sent: this.old.sent.map((save) => heardIn(save, from, to)) };
  }

  /** The client id this line goes out with: a phone app from before 29.12.2026 sends the line both agreed on under the same one. */
  lineId(text: string, files: Attachment[]): string {
    return agreedId(this.old, { text, attachments: files }) ?? this.d.id();
  }

  /** The line went straight to the PC under `id`: before the field is empty, the same words written again are a new task. */
  gave(id: string): void {
    if (!this.old || id !== agreedId(this.old, this.old.base.body)) return;
    this.old = given(this.old);
    void this.keep();
  }

  /** Rows of a direct Give no task got, each an entry of its own. False: this device can't keep them. */
  async park(text: string, choice: PhraseChoice, failed: string[], attachments: Attachment[] = [], sound: PendingLine['sound'] = NO_SOUND): Promise<boolean> {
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

  /** The line as it is stored; undefined: nothing to keep. Without words it may still have something to settle with the PC. */
  protected kept(body: Body, choice: PhraseChoice, old = this.old): KeptLine | undefined {
    const share = old && owes(old) ? old : undefined;
    if (blank(body) && !share) return;
    return { key: 'line', at: Date.now(), body, ...share, picked: choice.picked, dropped: [...choice.dropped] };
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
          const choice = this.choice();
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

  /** A sibling tab sent, deleted or changed the draft this page still shows as it was: here it is the same from now on. */
  protected async follow(): Promise<void> {
    await this.writing;
    await withPickedLock(async () => {
      if (this.stopped || this.unwritten || !this.d.line.aside.peek()) return;
      const there = await this.d.box.elsewhere(() => this.current());
      if (there && !this.stopped) this.showKept(there.now);
    }).catch(() => undefined);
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
