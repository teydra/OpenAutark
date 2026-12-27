// How the contents of the synced folders travel, piece by piece: whom a member's engine asks, and what this PC hands out.
// - A phone's line carries each content once: the other PCs take it from the PC the phone hangs off, also when that one is
//   still bringing it, and it takes what a phone needs from its own disk first.
// - Over the meeting server only the day's allowance goes (allowance.ts); the asker hears why the rest waits.
// Owns: this way. Never: decides what is wanted (engine.ts), or keeps a content.

import { WorkforceError } from '../../../shared/errors.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { Piece } from '../files/index.ts';
import { selfId } from '../sync/home.ts';
import { allowanceOf, type Allowance } from './allowance.ts';
import type { Engine } from './engine.ts';
import type { Way } from './phone-source.ts';
import { SAID } from './said.ts';
import type { FolderStore } from './store.ts';

const ASK_MS = 60_000;

type Some = Piece | 'later' | undefined;
interface Wanted { folder: string; member: string; sha: string; offset: number; size: number }

export interface PiecesDeps {
  s: RuntimeServices;
  store: FolderStore;
  /** The engine of a member this PC runs. */
  engine(folder: string, member: string): Engine | undefined;
  /** Asks the device that runs a member; this one answers itself. */
  at(runner: string, ask: Record<string, unknown>, timeoutMs: number): Promise<unknown>;
}

export class Pieces {
  readonly allowance: Allowance;
  private readonly d: PiecesDeps;

  constructor(deps: PiecesDeps) {
    this.d = deps;
    this.allowance = allowanceOf(deps.s);
  }

  /** This PC's own disk first, then the other PCs, a phone's line last. */
  nearest(folder: string, members: string[]): string[] {
    const me = selfId(this.d.s.db);
    const rank = (id: string): number => { const member = this.d.store.member(folder, id); return member?.through ? 2 : member?.device === me ? 0 : 1; };
    return members.sort((a, b) => rank(a) - rank(b));
  }

  /** A piece from the device that runs `member`; throws why when it does not come. */
  async take(wanted: Wanted): Promise<Some> {
    const record = this.d.store.member(wanted.folder, wanted.member);
    if (!record) return undefined;
    const runner = record.through ?? record.device;
    const ask = () => this.d.at(runner, { op: 'piece', ...wanted }, ASK_MS);
    const piece = await (runner === selfId(this.d.s.db) ? ask() : this.allowance.asking(`${wanted.folder}/${wanted.member}`, wanted.size - wanted.offset, ask)) as Piece & { later?: boolean } | undefined;
    if (piece?.later === true) return 'later';
    return typeof piece?.data === 'string' && Number.isSafeInteger(piece.size) ? piece : undefined;
  }

  /** A piece for the device `from`, of a member this PC runs. */
  hand({ folder, member, sha, offset, size }: Wanted, from: string): Promise<Some> {
    const me = selfId(this.d.s.db), record = this.d.store.member(folder, member);
    const phone = record?.through === me ? record.device : undefined;
    /** What `read` gives goes between this PC and `device`. */
    const over = async (device: string | undefined, read: () => Promise<Some>): Promise<Some> => {
      if (!device || device === me) return read();
      this.allowance.check(device, size - offset);
      const piece = await read();
      if (typeof piece === 'object') this.allowance.carried(device, bytesOf(piece.data));
      return piece;
    };
    return over(from, async () => {
      const [mine] = phone && from !== me ? [...this.d.store.members(folder)].filter(([, one]) => one.device === me && !one.through) : [];
      const own = mine && this.d.engine(folder, mine[0]);
      const near = await own?.piece(sha, offset).catch(() => undefined); // it rests: the phone still has it
      if (near) return near;
      if (own?.brings(sha)) return 'later';
      return over(phone, async () => {
        const engine = this.d.engine(folder, member);
        if (!engine) throw new WorkforceError('unavailable', SAID.idle); // true for all of its files, so nobody asks for each
        return engine.piece(sha, offset);
      });
    });
  }

  /** What the lists of a phone's folder take of the day. */
  way(device: string): Way { return { room: (bytes) => !this.allowance.why(device, bytes), carried: (bytes) => this.allowance.carried(device, bytes) }; }

  /** A piece went to a phone. */
  sent(device: string, data: unknown): void { if (typeof data === 'string') this.allowance.carried(device, bytesOf(data)); }
}

const bytesOf = (base64: string): number => base64.length * 0.75;
