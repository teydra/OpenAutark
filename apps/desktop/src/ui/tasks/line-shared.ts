// The line that still stands on the PC from when the Tasks page and the phone's bubble shared one (shared/model/task-draft.ts).
// It may be the only copy of something he dictated, so it shows as one unsent task on every page (Line.onPc, unsent-tasks.ts)
// until he sends, changes or deletes it. Nothing is written to it any more. Touching it here makes it an entry of this device
// under the line's own id, first stored, then emptied on the PC: a link lost between the two is settled at the next contact.
// Owns: reading that line, what an earlier page of this device had in common with it, taking and emptying it.
// Never: the queue's rounds (line-engine.ts) or the field.

import { batch } from '@preact/signals';
import type { DraftState, TaskDraft } from '../../shared/model/task-draft.ts';
import { withPickedLock } from '../lib/local-file-store.ts';
import { RpcError } from '../lib/rpc.ts';
import { blank, idOfLine, shareEnds } from './line-base.ts';
import { LineOnDevice } from './line-device.ts';

/** The PC says no, and would say it again. */
const REFUSED: ReadonlySet<string> = new Set(['bad_request', 'forbidden', 'not_found']);

export abstract class LineShared extends LineOnDevice {
  /** The PC's line may be another one than the page shows. */
  protected stale = true;
  protected abstract round(): Promise<void>;

  /** Reads the PC's line and settles once what this device had in common with it. */
  protected async shelf(held: () => boolean): Promise<void> {
    if (!this.stale || this.d.localOnly) return;
    try {
      let line = await this.d.read();
      while (!held() && this.d.open()) { // else still stale: the next round reads it again
        const next = await this.settled(line, held);
        if (next === 'wait') return;
        if (!next) {
          this.stale = false;
          return;
        }
        line = next;
      }
    } catch (error) {
      if (!(error instanceof RpcError) || !REFUSED.has(error.code)) throw error;
      this.stale = false; // the tasks of this device go out all the same
    }
  }

  /** The line to decide on again; undefined: settled; 'wait': not now. */
  private async settled(line: TaskDraft, held: () => boolean): Promise<TaskDraft | undefined | 'wait'> {
    const full = !blank(line);
    if (full && await this.d.queue.get(idOfLine(line))) return this.emptied(line); // taken here, the emptying had no answer
    if (held()) return 'wait';
    const end = this.old ? shareEnds(this.old, line, this.current()) : 'keep';
    if (end === 'withdraw') {
      if (!blank(this.current())) {
        await this.keep();
        if (held() || !this.storage.stored) return 'wait'; // the PC's may be the only copy that lasts
        if (shareEnds(this.old!, line, this.current()) !== end) return line;
      }
      return this.emptied(line);
    }
    batch(() => {
      this.d.line.onPc.value = full ? line : undefined;
      if (end === 'drop') this.dropOwn();
    });
    if (!this.old) return undefined;
    this.old = undefined;
    void this.keep();
    return undefined;
  }

  /** The PC has the same words, or they were sent or deleted since. */
  private dropOwn(): void {
    const { aside, text, files } = this.d.line;
    if (aside.peek()) { aside.value = undefined; return; }
    text.value = '';
    files.value = [];
  }

  private async emptied(from: DraftState): Promise<TaskDraft> {
    const answer = await this.d.empty(from);
    return answer.saved ? { store: answer.store, rev: answer.rev, text: '', attachments: [] } : answer;
  }

  /** He sends or changes the PC's line here: from now on it is an entry of this device. False: it is not there any more. */
  protected async take(id: string): Promise<boolean> {
    const line = this.d.line.onPc.peek();
    if (this.stopped || !line || idOfLine(line) !== id) return true;
    const added = await withPickedLock(async () => {
      const there = !!await this.d.queue.get(id);
      if (!there) {
        // `at` as in unsent-tasks.ts: the row stays where it stands.
        await this.d.queue.put({ id, at: 0, refused: true, text: line.text, attachments: line.attachments, picked: null, dropped: [], sound: { files: [] } });
      }
      await this.d.queue.list();
      return !there;
    });
    let gone: boolean;
    try { gone = await this.emptyLine(line); } catch { gone = true; } // the entry stays, the next contact empties the line
    if (gone || !added) return true;
    await withPickedLock(async () => {
      await this.d.queue.change([], [id]);
      await this.d.queue.list();
    });
    return false;
  }

  /** False: it changed on the PC meanwhile, and is read again. */
  protected async emptyLine(line: TaskDraft): Promise<boolean> {
    try {
      const answer = await this.d.empty(line);
      if (answer.saved && this.d.line.onPc.peek() === line) this.d.line.onPc.value = undefined;
      if (!answer.saved) this.readAgain();
      return answer.saved;
    } catch (error) {
      this.readAgain();
      throw error;
    }
  }

  private readAgain(): void {
    this.stale = true;
    void this.round();
  }
}
