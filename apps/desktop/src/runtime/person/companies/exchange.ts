// Companies on the person's own lines. Every new line starts with a complete snapshot and a new challenge. Changes
// share the next round. The line itself checks membership at the last instant, also on the answer to a picture request.
// Owns: what is sent and taken. Never: granting, starting a company or forwarding a wish through another window.

import type { Links } from '../links.ts';
import type { Told } from '../talk.ts';
import { Book, MAX_TIES } from './book.ts';
import { digestOf, isDigest, isPicture, MAX_BYTES, MAX_PICTURES, said, type Here } from './rows.ts';
import { cardOf, type Card } from './profile.ts';
import { tieOf } from './ties.ts';

export type Wire = Pick<Links, 'send' | 'ask' | 'companyNonce'>;
/** `card`: who the person is on that device, until this PC is done with it. */
interface Sent { n: string; card?: Card; rows?: string; ties?: string; theirs?: string; asking?: boolean; missed?: Set<string> }
interface Deps {
  book: Book;
  here(): Here;
  /** Who the person is here; their picture goes into `pictures`. */
  card?(pictures: Map<string, string>): Card | undefined;
  /** Takes over who they are there, where that is the later word. True: its picture is still wanted; `gone`: it does not come. */
  adopt?(said: Card, picture: string | undefined, gone: boolean): boolean;
  /** Only the current speaking process, to a device still in this profile. */
  wire(key: string): Wire | undefined;
  keep(): void;
  loads?: { mine(): unknown[]; hear(from: string, value: unknown): void };
}

export class Exchange {
  readonly #deps: Deps;
  readonly #sent = new Map<string, Sent>();

  constructor(deps: Deps) { this.#deps = deps; }

  #line(key: string): Sent | undefined {
    const n = this.#deps.wire(key)?.companyNonce(key);
    if (!n) { this.#sent.delete(key); return undefined; }
    if (this.#sent.get(key)?.n !== n) this.#sent.set(key, { n });
    return this.#sent.get(key);
  }

  nonce(key: string): string | undefined { const one = this.#line(key); return one?.rows ? one.n : undefined; }
  theirs(key: string): string | undefined { return this.#line(key)?.theirs; }
  clear(): void { this.#sent.clear(); }

  companies({ from, body, ask }: Told): void {
    const line = this.#line(from);
    if (!line || ask) return;
    const value = said(body);
    if (!value || (line.theirs && value.n !== line.theirs)) return;
    line.theirs = value.n;
    delete line.missed;
    this.#deps.book.replace(from, value.rows);
    this.#deps.loads?.hear(from, (body as { loads?: unknown }).loads);
    this.#deps.keep();
    line.card = cardOf((body as { profile?: unknown }).profile);
    this.#adopt(line);
  }

  /** The digest of the picture still wanted. */
  #adopt(line: Sent, picture?: string): string | undefined {
    const { card } = line;
    if (!card) return undefined;
    try {
      if (this.#deps.adopt?.(card, picture, !!card.digest && !!line.missed?.has(card.digest))) return card.digest;
      delete line.card;
    } catch { /* the file is busy: the next round tries again */ }
    return undefined;
  }

  /** Only ties for a company that both devices have spoken of on this line. */
  #common(from: string, here: Here): Set<string> {
    const theirs = this.#deps.book.rows.get(from) ?? [];
    return new Set(theirs.filter((row) => row.state === 'here' && here.rows.some(({ key, state }) => key === row.key && state === 'here')).map(({ key }) => key));
  }

  ties({ from, body, ask }: Told): void {
    const line = this.#line(from);
    if (!line?.theirs || !line.rows || ask || !Array.isArray(body) || body.length > MAX_TIES) return;
    const common = this.#common(from, this.#deps.here());
    let wrong = 0;
    for (const raw of body) {
      if (!common.has(raw?.company) || this.#deps.book.ties.has(raw?.byPerson)) continue;
      const tie = tieOf(raw);
      if (tie) this.#deps.book.add(tie); else if (++wrong >= 10) break;
    }
    this.#deps.keep();
  }

  pictures({ from, body, ask }: Told): Record<string, string> | undefined {
    const digests = (body as { digests?: unknown } | null)?.digests;
    const line = this.#line(from);
    if (!line?.rows || !ask || !Array.isArray(digests) || digests.length > MAX_PICTURES) return undefined;
    const { pictures } = this.#deps.here(); // not yesterday's pictures or any that came from another device
    this.#deps.card?.(pictures);
    const answer: Record<string, string> = {};
    for (const digest of digests) {
      if (!isDigest(digest)) continue;
      const data = pictures.get(digest);
      if (data) answer[digest] = data;
    }
    return this.#line(from) === line ? answer : undefined;
  }

  tell(key: string, here: Here): void {
    const line = this.#line(key);
    if (!line) return;
    const loads = this.#deps.loads?.mine() ?? [];
    const profile = this.#deps.card?.(here.pictures);
    const snapshot = { n: line.n, rows: here.rows, loads, ...(profile ? { profile } : {}) };
    let rows = JSON.stringify(snapshot);
    while (loads.length && Buffer.byteLength(rows) > MAX_BYTES) { loads.pop(); rows = JSON.stringify(snapshot); }
    if (line.rows !== rows) {
      if (!this.#deps.wire(key)?.send(key, 'companies', snapshot)) return;
      line.rows = rows;
    }
    if (!line.theirs) return;
    const common = this.#common(key, here);
    const ties = [...this.#deps.book.ties.values()].filter((tie) => common.has(tie.company)).sort((a, b) => a.byPerson.localeCompare(b.byPerson));
    const sent = ties.map((tie) => tie.byPerson).join();
    if (sent !== line.ties && (!ties.length || this.#deps.wire(key)?.send(key, 'ties', ties))) line.ties = sent;
    if (!line.asking) void this.#pictures(key, line);
  }

  async #pictures(key: string, line: Sent): Promise<void> {
    const { book } = this.#deps;
    const wanted = () => new Set(book.rows.get(key)?.map((row) => row.digest).filter(isDigest));
    const face = this.#adopt(line);
    const icons = [...wanted()].filter((id) => id !== face && !line.missed?.has(id) && !book.picture(id));
    const digests = [...(face ? [face] : []), ...icons].slice(0, MAX_PICTURES);
    if (!digests.length) return;
    line.asking = true;
    try {
      const got = await this.#deps.wire(key)?.ask(key, 'pictures', { digests }, 15_000);
      if (!got || got.no || this.#line(key) !== line) return;
      if (face && line.card?.digest === face) {
        const data = (got.body as Record<string, unknown> | null)?.[face];
        if (isPicture(data) && digestOf(data) === face) this.#adopt(line, data);
        if (line.card) { (line.missed ??= new Set()).add(face); this.#adopt(line); } // the name waits for it no longer
      }
      const still = wanted();
      for (const id of digests) if (still.has(id)) {
        const data = (got.body as Record<string, unknown> | null)?.[id];
        book.save(id, data);
        if (!book.picture(id)) (line.missed ??= new Set()).add(id);
      }
    } catch { /* a later round can try again */ } finally { line.asking = false; }
  }
}
