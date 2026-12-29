// A field can replace only the draft it read. Concurrent edits fork into separate slots, not a
// combined Give: the words of one task must not be sent with the attachments of another.
// Owns: scoped durable slots, read fresh under withPickedLock. Never: RPC or the live field.

import { againIn, PACE } from '../../shared/flow/again.ts';
import { newId } from '../../shared/ids.ts';
import { pageStorage, type KeyValue, type Outbox } from '../lib/outbox.ts';
import { pushToast } from '../lib/toasts.ts';
import { same, type Agreed, type Body, type OldShare } from './line-base.ts';
import { source } from './line-delivery.ts';

/** The line as this device keeps it. One from before 29.12.2026 has what it shared with a PC beside it (OldShare), until this
 *  page has settled that with the PC (line-shared.ts). */
export interface KeptLine extends Partial<OldShare> { key: 'line'; slot?: string; at: number; body: Body; picked?: string | null; dropped?: string[] }

const isBody = (value: unknown): value is Body => {
  const body = value as Partial<Body> | null | undefined;
  return !!body && typeof body.text === 'string' && Array.isArray(body.attachments) && body.attachments.every((file) => typeof file?.fileId === 'string');
};
const isAgreed = (value: unknown): value is Agreed => {
  const agreed = value as Partial<Agreed> | null | undefined;
  return !!agreed && typeof agreed.store === 'string' && typeof agreed.rev === 'number' && isBody(agreed.body);
};
export const isKeptLine = (value: unknown): value is KeptLine => {
  const kept = value as Partial<KeptLine> | null;
  return !!kept && kept.key === 'line' && (kept.slot === undefined || typeof kept.slot === 'string') && isBody(kept.body) && (kept.base === undefined || isAgreed(kept.base))
    && (kept.others === undefined || (Array.isArray(kept.others) && kept.others.every(isAgreed)))
    && (kept.dropped === undefined || Array.isArray(kept.dropped))
    && (kept.sent === undefined || (Array.isArray(kept.sent) && kept.sent.every((save) => typeof save?.id === 'string' && isBody(save.body))));
};

const snapshot = (line?: KeptLine) => line && JSON.stringify({ ...line, at: 0, slot: undefined });

export class LineDrafts {
  private readonly prefix: string;
  private readonly kv: KeyValue | null;
  private seen?: KeptLine;

  constructor(prefix: string, kv: KeyValue | null = pageStorage) {
    this.prefix = prefix;
    this.kv = kv;
  }

  private async list(): Promise<KeptLine[]> {
    return (await this.kv?.values(this.prefix) ?? []).filter(isKeptLine);
  }

  async load(legacy?: Outbox<KeptLine>, stopped?: () => boolean): Promise<KeptLine | undefined> {
    // Restore one intact task at a time, before an empty line that only has something to settle with the PC.
    const empty = (line: KeptLine) => Number(!line.body.text && !line.body.attachments.length);
    const lines = await this.list();
    this.seen = lines.sort((a, b) => empty(a) - empty(b) || a.at - b.at)[0];
    if (this.seen || !legacy || stopped?.()) return this.seen;
    const older = await legacy.get('line');
    if (older && !stopped?.()) {
      try {
        await this.write(older);
        await legacy.remove('line');
      } catch { /* The legacy slot remains available for another try. */ }
    }
    return older;
  }

  /** Compare with the last successful read or write, not this tab's cache. A Give
   * and the draft it leaves behind must commit in the same transaction. */
  async write(line?: KeptLine, give?: { key: string; value?: unknown }[]): Promise<void> {
    const before = snapshot(this.seen);
    const changed = before !== snapshot(line);
    if (!changed && !give) return;
    if (!this.kv) throw new Error('Storage on this device is unavailable.');
    let entry = this.seen;
    if (changed) {
      let slot = this.seen?.slot ?? 'line';
      const current = await this.kv.get(this.prefix + slot);
      // The same words from a sibling tab are the same draft, whatever stands beside them.
      const conflict = isKeptLine(current) && snapshot(current) !== before && !(line && same(current.body, line.body));
      if (conflict && line) slot = 'line:' + newId('up');
      entry = line && { ...line, slot };
      const key = this.prefix + slot;
      if (entry || (!conflict && isKeptLine(current))) {
        if (give) give.push({ key, value: entry });
        else if (entry) await this.kv.set(key, entry);
        else await this.kv.remove(key);
      }
    }
    if (give) {
      if (!this.kv.batch) throw new Error('Storage on this device is unavailable.');
      await this.kv.batch(give);
    }
    this.seen = entry;
  }

  /** The draft as a sibling tab left it, when this page shows it unchanged (`mine`) from before; undefined: nothing to follow.
   *  Without `now` it is sent or deleted there. Call it under withPickedLock. */
  async elsewhere(mine: () => Body): Promise<{ now?: KeptLine } | undefined> {
    const from = this.seen;
    if (!from || !this.kv) return undefined;
    const current = await this.kv.get(this.prefix + (from.slot ?? 'line'));
    const now = isKeptLine(current) ? current : undefined;
    if (!same(from.body, mine()) || (now && same(now.body, from.body))) return undefined;
    this.seen = now;
    return now ? { now } : {};
  }

  /** A failed write can leave an older draft here. */
  get hasCopy(): boolean { return !!this.seen; }

  async used(): Promise<Set<string | undefined>> {
    return new Set((await this.list()).flatMap((line) => line.body.attachments.map(source)));
  }
}

/** Storage can recover while offline. Warn once per task and outage, and retry the newest field,
 * not the snapshot that failed. A connection event must not cancel this timer. */
export class DraftRetry {
  private tries = 0;
  private timer?: ReturnType<typeof setTimeout>;

  get stored(): boolean { return !this.tries; }

  failed(retry: () => void): void {
    if (this.timer !== undefined) return;
    if (!this.tries) pushToast({ title: 'Could not save this task', body: 'Not saved on this device', tone: 'error' });
    this.timer = setTimeout(() => {
      this.timer = undefined;
      retry();
    }, againIn(++this.tries, PACE.page));
    (this.timer as { unref?: () => void }).unref?.();
  }

  reset(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.tries = 0;
  }
}
