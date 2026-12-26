// Brings the content of a wanted version here, whole: from a file of this member that has it, else the missing rest from those who
// hold it. Thousands of files may wait for the same member, so what one of them found out counts for the others: who cannot be
// reached in this pass, how much of a content lies ready, and which contents this member's own files have.
// Owns: the way of a content to this member. Never: places it, or writes a row.

import { errorText } from '../basics.ts';
import { linkLost } from '../send-resume.ts';
import type { Piece } from '../files/index.ts';
import type { Head, Row } from './core.ts';
import { limited } from './allowance.ts';
import { SAID } from './said.ts';
import { WHY, type Source } from './source.ts';
import type { MemberStore } from './store.ts';

export const RETRY_MS = 30_000;

export interface BringOptions {
  store: MemberStore;
  source: Source;
  /** A piece of a content from a member that holds it; 'later': a device near it is bringing it just now; undefined: not from there, not now. */
  fetch(member: string, sha: string, offset: number, size: number): Promise<Piece | 'later' | undefined>;
  /** Why a content of this size cannot be brought here now, whoever holds it. */
  room?(size: number): string | undefined;
  /** Those who hold a content, in the order to ask them. */
  nearest?(members: string[]): string[];
  log(message: string, data: Record<string, unknown>): void;
}

export class Bringer {
  private readonly o: BringOptions;
  /** Whether the pass has no time left; what a person waits for (`atOnce`) ends only with the engine. */
  private readonly over: (atOnce: boolean) => boolean;
  private readonly again: (ms: number) => void;
  /** How much of a wanted content lies ready here, of those looked at in this run. */
  private readonly begun = new Map<string, number>();
  /** The contents of my files as the last look found them in the records, and those that came since: asking for each wanted one reads the whole folder every time. */
  private near = new Set<string>();
  /** Members that could not be reached in this pass; after it, in the last one. */
  private readonly silent = new Set<string>();
  /** Members whose silence the log names already. */
  private readonly told = new Set<string>();

  constructor(options: BringOptions, over: (atOnce: boolean) => boolean, again: (ms: number) => void) {
    this.o = options;
    this.over = over;
    this.again = again;
  }

  /** A pass begins, with these contents still wanted. */
  begin(wants: ReadonlySet<string>): void {
    this.anew();
    for (const sha of this.begun.keys()) if (!wants.has(sha)) this.begun.delete(sha);
  }

  /** My rows, as a look has just read them. */
  own(mine: ReturnType<MemberStore['mine']>): void { this.near = new Set([...mine.values()].map(({ sha }) => sha)); }

  /** Every member is asked again. */
  anew(): void { this.silent.clear(); }

  /** Whether one of these members could not be reached. */
  missed(of: (member: string) => boolean): boolean { return [...this.silent].some(of); }

  /** One of my files has this content now. */
  have(sha: string): void { this.near.add(sha); }

  /** What lay ready stands in its place. */
  placed(sha: string): void { this.begun.delete(sha); this.have(sha); }

  /** Whether one of my files has this content. */
  has(sha: string): boolean { return this.near.has(sha); }

  /** The others who have this content at a path with these rows. */
  holders(rows: ReadonlyMap<string, Row>, sha: string): string[] {
    return [...rows].filter(([member, row]) => row.sha === sha && member !== this.o.store.me).map(([member]) => member);
  }

  /** Why nothing of a content can come from others now, as far as it is known already: there is no room, or nobody to ask for the rest. */
  waits({ sha, size }: Pick<Head, 'sha' | 'size'>, holders: string[]): string | undefined {
    const ready = this.begun.get(sha);
    return this.o.room?.(size - (ready ?? 0)) || (ready !== undefined && ready < size && holders.every((member) => this.silent.has(member)) ? SAID.away : undefined);
  }

  /** Has the content of `head` here, whole. Returns why not; '' = its turn is over. */
  async bring(rel: string, { sha, size }: Head, atOnce = false): Promise<string | undefined> {
    const { store, source } = this.o;
    const copies = atOnce || this.near.has(sha) ? store.holding(sha) : [];
    const holders = this.holders(store.rows(rel), sha);
    const waits = copies.length ? undefined : this.waits({ sha, size }, holders);
    if (waits) return waits;
    let why: string = SAID.away;
    let held = await source.held(sha, size);
    if (held === 'full') return WHY.full;
    if (!held) for (const copy of copies) if (await source.copy(copy, sha)) { this.begun.set(sha, size); return undefined; }
    this.begun.set(sha, held);
    if (!size) await source.append(sha, 0, Buffer.alloc(0));
    for (const member of this.o.nearest?.(holders) ?? holders) {
      while (held < size && !this.silent.has(member)) {
        if (this.over(atOnce)) { this.again(0); return ''; }
        const piece = await this.o.fetch(member, sha, held, size).catch((error: unknown) => {
          if (limited(error)) why = errorText(error); else this.miss(member, rel, error);
          return undefined;
        });
        if (piece === 'later') { this.again(RETRY_MS); return ''; } // its line wakes this one as soon as it is there
        const bytes = piece?.size === size ? Buffer.from(piece.data, 'base64') : undefined;
        if (!bytes?.length || held + bytes.length > size) break;
        this.told.delete(member);
        await source.append(sha, held, bytes);
        this.begun.set(sha, held += bytes.length);
      }
    }
    if (held < size) return why;
    if (await source.whole(sha)) return undefined;
    this.begun.delete(sha);
    return SAID.broken;
  }

  /**
   * A member that cannot be reached is left out for the rest of the pass, and named once until something comes from it again.
   * So an error that concerns only this content must never carry a code of linkLost: it would keep the larger files away too.
   */
  private miss(member: string, rel: string, error: unknown): void {
    const away = linkLost(error);
    if (!away || !this.told.has(member)) this.o.log('folder sync: a piece did not come', { member, rel, error: errorText(error) });
    if (!away) return;
    this.silent.add(member);
    this.told.add(member);
  }
}
