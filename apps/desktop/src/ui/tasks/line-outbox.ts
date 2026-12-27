// Each Give has its own key. Typing in another tab can replace the shared draft but not a task
// waiting for a connection, nor one that could not go out and waits for the person (`refused`).
// Owns: durable handoff and recovery records, several changes at once where the storage can. Never: RPC, field state,
// what a person does with one entry (line-entries.ts), or an in-memory acknowledgement.

import { pageStorage, type KeyValue } from '../lib/outbox.ts';
import { source, type PendingLine } from './line-delivery.ts';
import type { KeptLine, LineDrafts } from './line-drafts.ts';

function pending(value: unknown): value is PendingLine {
  const p = value as Partial<PendingLine> | null;
  return !!p && typeof p.id === 'string' && typeof p.at === 'number'
    && typeof p.text === 'string' && Array.isArray(p.attachments) && p.attachments.every((file) => typeof file?.fileId === 'string')
    && Array.isArray(p.dropped) && Array.isArray(p.sound?.files);
}

/** No memory shadow: every delivery round must see a sibling tab's successful sends and refusals. */
export class LineOutbox {
  private readonly prefix: string;
  private readonly kv: KeyValue | null;
  private readonly seen: ((entries: PendingLine[]) => void) | undefined;

  /** `seen`: what each reading found, for the page that shows it. The queue itself never uses it again. */
  constructor(scope: string, kv: KeyValue | null = pageStorage, seen?: (entries: PendingLine[]) => void) {
    this.prefix = `taskgive:${encodeURIComponent(scope)}:`;
    this.kv = kv;
    this.seen = seen;
  }

  async list(): Promise<PendingLine[]> {
    const values = await this.kv?.values(this.prefix);
    const entries = (values ?? []).filter(pending).sort((a, b) => a.at - b.at);
    this.seen?.(entries);
    return entries;
  }

  async get(id: string): Promise<PendingLine | undefined> {
    const value = await this.kv?.get(this.prefix + id);
    return pending(value) ? value : undefined;
  }

  async put(entry: PendingLine): Promise<void> {
    await this.change([entry]);
  }

  /** All of it or nothing. A storage without that writes first and removes last: better twice than lost. */
  async change(put: PendingLine[], remove: string[] = []): Promise<void> {
    if (!this.kv) throw new Error('Storage on this device is unavailable.');
    const gone = remove.filter((id) => !put.some((entry) => entry.id === id)).map((id) => this.prefix + id);
    if (put.length + gone.length > 1 && this.kv.batch) {
      await this.kv.batch([...put.map((entry) => ({ key: this.prefix + entry.id, value: entry })), ...gone.map((key) => ({ key }))]);
      return;
    }
    for (const entry of put) await this.kv.set(this.prefix + entry.id, entry);
    for (const key of gone) await this.kv.remove(key);
  }

  /** Both stores use this device's same key space. A crash can leave either the
   * editable source or the queued Give, never both. */
  async give(entry: PendingLine, drafts: LineDrafts, rest?: KeptLine): Promise<void> {
    await drafts.write(rest, [{ key: this.prefix + entry.id, value: entry }]);
  }

  /** A sibling tab may already have the answer. Do not revive a sent task as refused after its bytes left. */
  async finish(sent: PendingLine, left: PendingLine[] = []): Promise<void> {
    const current = await this.get(sent.id);
    if (!current || current.refused) return;
    await this.change(left, [sent.id]);
  }

  /** Even clearing an older copy of the draft in a second tab must not discard a queued task's bytes. */
  async used(): Promise<Set<string | undefined>> {
    return new Set((await this.list()).flatMap((p) => p.attachments.map(source)));
  }
}
