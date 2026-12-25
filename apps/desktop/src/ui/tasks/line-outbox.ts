// Each Give has its own key. Typing in another tab can replace the shared draft but not a task
// waiting for a connection, nor a refused line waiting for an empty field.
// Owns: durable handoff and recovery records. Never: RPC, field state, or an in-memory acknowledgement.

import { newId } from '../../shared/ids.ts';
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

  async put(entry: PendingLine): Promise<void> {
    if (!this.kv) throw new Error('Storage on this device is unavailable.');
    await this.kv.set(this.prefix + entry.id, entry);
  }

  /** Both stores use this device's same key space. A crash can leave either the
   * editable source or the queued Give, never both. Never remove a newer correction. */
  async give(entry: PendingLine, seen: PendingLine | undefined, drafts: LineDrafts, rest?: KeptLine): Promise<void> {
    const changes: { key: string; value?: unknown }[] = [{ key: this.prefix + entry.id, value: entry }];
    if (seen && await this.owns(seen)) changes.push({ key: this.prefix + seen.id });
    await drafts.write(rest, changes);
  }

  /** Read under withPickedLock. The same id may already carry another tab's edits. */
  async owns(seen: PendingLine): Promise<boolean> {
    const current = await this.kv?.get(this.prefix + seen.id);
    return pending(current) && !!current.refused && JSON.stringify(current) === JSON.stringify(seen);
  }

  /** Each correction owns only the exact version the field last read or saved. Never
   * resurrect a stale copy merely because the field mounted or its busy flag changed. */
  async correct(seen: PendingLine, next?: PendingLine): Promise<PendingLine | undefined> {
    if (JSON.stringify(seen) === JSON.stringify(next)) return seen;
    const own = await this.owns(seen);
    if (!next) {
      if (own) await this.kv!.remove(this.prefix + seen.id);
      return;
    }
    const entry = own ? next : { ...next, id: newId('up'), at: Date.now() };
    await this.put(entry);
    return entry;
  }

  /** A sibling tab may already have the answer. Do not revive a sent task as refused after its bytes left. */
  async finish(sent: PendingLine, left?: PendingLine): Promise<void> {
    const current = await this.kv?.get(this.prefix + sent.id);
    if (!pending(current) || current.refused) return;
    if (left) await this.put(left);
    else await this.kv!.remove(this.prefix + sent.id);
  }

  /** Even clearing an older copy of the draft in a second tab must not discard a queued task's bytes. */
  async used(): Promise<Set<string | undefined>> {
    return new Set((await this.list()).flatMap((p) => p.attachments.map(source)));
  }
}
