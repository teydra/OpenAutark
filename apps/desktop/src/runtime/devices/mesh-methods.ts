// The method registry of the device mesh (devices/mesh.ts; split out with identity-sync P2, 30.11.2026): each peer method
// with the link kinds it is open to and whether a linked PC below the version floor reaches it (devices/floor.ts: the
// update-only methods – ping, device.caps, device.addresses, device.bye, system.update, system.wake). Link kinds (sync/home.ts): an
// employee's PC (`personId`) reaches only methods registered for 'employee' (ping, caps, addresses, bye, the version-vector
// sync's feed.pull/feed.changed/sync.lists – it decides by user, sync/access.ts – and what a module opens with `register(m, h, kinds)`, e.g. device.sibling, calendar.ask);
// my own PCs and an employer reach every other method, once the two PCs agree whose they are (`agree`); a PC of another CEO of
// this company ('coceo') only what names it: the company's data and turns, never this PC's files, commands or screen. The floor rule
// serves both directions: what this PC answers on a link, and what it sends there (mesh.ts call).
// Owns: the registry, a link's kind and that rule. Never: sends, links, or decides a link's floor.

import { WorkforceError } from '../../shared/errors.ts';
import type { Db } from '../db/database.ts';
import type { DeviceRecord } from './repo.ts';
import type { PeerHandler } from './rpc-peer.ts';
import { ownRow } from './sync/home.ts';

/** Which links reach a method: 'ceo' (my own PCs), 'coceo' (another CEO's PC), 'employee' (a PC that joined here as an employee), 'employer'. */
export type LinkKind = 'ceo' | 'coceo' | 'employee' | 'employer';
export const EVERY_LINK: readonly LinkKind[] = ['ceo', 'coceo', 'employee', 'employer'];
/** The company's own work between the PCs of its CEOs – whoever of them – and with an employer's. */
export const CEO_LINKS: readonly LinkKind[] = ['ceo', 'coceo', 'employer'];
/** Read from the row at every call: a corrected row counts from the next one on. A colleague's PC (never dialed) reaches only what every link does. */
export function kindOf(db: Db, record: DeviceRecord | undefined): LinkKind {
  if (record?.personId || record?.joinedAs === 'colleague') return 'employee';
  if (record?.joinedAs === 'employee') return 'employer';
  return ownRow(db, record?.id ?? '') ? 'ceo' : 'coceo';
}
/** What a link of this kind hears for a method it does not reach. */
const REFUSED: Record<LinkKind, string> = {
  ceo: 'This link does not run that method on this PC.',
  coceo: 'This PC belongs to another CEO of the company. Only its owner\'s own PCs can do that here.',
  employee: 'An employee\'s PC does not run tools on this PC.',
  employer: 'This link does not run that method on this PC.',
};

/** `floor`: a linked PC below the version floor reaches it too, and it goes to such a PC (the update-only methods). */
export interface MethodOptions { floor?: boolean }

interface Entry { handler: PeerHandler; kinds: ReadonlySet<LinkKind>; floor: boolean }

export class MeshMethods {
  private readonly entries = new Map<string, Entry>();
  /** Asked before a method that employees' PCs do not reach runs here: refuses while the two PCs disagree whose they are (sync/pull.ts agree). */
  agree?: (from: string) => Promise<void>;

  register(method: string, handler: PeerHandler, kinds: readonly LinkKind[] = ['ceo', 'employer'], options: MethodOptions = {}): void {
    this.entries.set(method, { handler, kinds: new Set(kinds), floor: options.floor === true });
  }

  /** The handler of `method` on this PC itself (a call to this PC's own id). */
  own(method: string): PeerHandler | undefined { return this.entries.get(method)?.handler; }

  /** Whether `method` goes to and comes from a linked PC below the floor. */
  floor(method: string): boolean { return this.entries.get(method)?.floor === true; }

  /**
   * What a link answers for `method`: its handler when the link's kind and floor allow it – asked again after the wait for `agree` –; a refusal when they do not
   * (`below`: the other PC is below the floor – `tooOld` names it); undefined for a method nobody registered.
   */
  resolve(method: string, kind: () => LinkKind, below: boolean, tooOld: () => Error): PeerHandler | undefined {
    const entry = this.entries.get(method);
    if (below && !entry?.floor) return async () => { throw tooOld(); };
    if (!entry) return undefined;
    const refused = () => { const now = kind(); return entry.kinds.has(now) ? undefined : new WorkforceError('forbidden', REFUSED[now]); };
    const error = refused();
    if (error) return async () => { throw error; };
    if (entry.floor || entry.kinds.has('employee')) return entry.handler;
    return async (params, from, signal) => {
      await this.agree?.(from);
      const late = refused();
      if (late) throw late;
      return entry.handler(params, from, signal);
    };
  }
}
