// The method registry of the device mesh (devices/mesh.ts; split out with identity-sync P2, 30.11.2026): each peer method
// with the link kinds it is open to and whether a linked PC below the version floor reaches it (devices/floor.ts: the
// update-only methods – ping, device.caps, device.addresses, device.bye, system.update). Link kinds (sync/home.ts): an
// employee's PC (`personId`) reaches only methods registered for 'employee' (ping, caps, addresses, bye, the version-vector
// sync's feed.pull/feed.changed/sync.lists – it decides by user, sync/access.ts – and what a module opens with `register(m, h, kinds)`, e.g. device.sibling, calendar.ask);
// my own PCs and an employer reach every other method, once the two PCs agree whose they are (`agree`). The floor rule
// serves both directions: what this PC answers on a link, and what it sends there (mesh.ts call).
// Owns: the registry and that rule. Never: sends, links, or decides a link's kind or floor.

import { WorkforceError } from '../../shared/errors.ts';
import type { PeerHandler } from './rpc-peer.ts';

/** Which links reach a method: 'ceo' (my own PCs), 'employee' (a PC that joined here as an employee), 'employer'. */
export type LinkKind = 'ceo' | 'employee' | 'employer';
export const EVERY_LINK: readonly LinkKind[] = ['ceo', 'employee', 'employer'];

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
   * What a link answers for `method`: its handler when the link's kind and floor allow it; a refusal when they do not
   * (`below`: the other PC is below the floor – `tooOld` names it); undefined for a method nobody registered.
   */
  resolve(method: string, kind: LinkKind, below: boolean, tooOld: () => Error): PeerHandler | undefined {
    const entry = this.entries.get(method);
    if (below && !entry?.floor) return async () => { throw tooOld(); };
    if (!entry) return undefined;
    if (entry.kinds.has(kind)) return entry.floor || entry.kinds.has('employee') ? entry.handler : async (params, from, signal) => { await this.agree?.(from); return entry.handler(params, from, signal); };
    return async () => { throw new WorkforceError('forbidden', kind === 'employee' ? 'An employee\'s PC does not run tools on this PC.' : 'This link does not run that method on this PC.'); };
  }
}
