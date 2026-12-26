// The PC that answers a phone or its own window is removed too (23.12.2026, 5.1.20). Nobody signs their own removal:
// this PC asks a linked PC of the company, and that one removes it like any other (index.ts remove). So every way a removal
// takes holds here as well: it is kept and passed on to who was off, a CEO's PC signs it again for older apps, its last
// word tells this PC (removed.ts), and this PC comes back like any removed one (remote/standing.ts): with an Accept when other
// people are in the company. Its own goodbye (gone.ts) would not do: it says "went by itself", which one tap undoes, and a PC
// that is out dials nobody to repeat it.
// A PC asks this for itself alone: whom it is about is the key of the link it came over, never a word of the message.
// The asked PC answers first and removes a moment later: the removal ends the very link its answer goes out on, and the phone
// connected to this PC gets its answer the same way.
// Owns: the request, its answer and whom to ask. Never: signs, sets the mark, or decides who may ask here (rpc/handlers/devices.ts).

import type { RuntimeServices } from '../contracts.ts';
import { EVERY_LINK } from '../devices/mesh-methods.ts';
import type { DeviceMesh } from '../devices/mesh.ts';
import { removedHere } from '../devices/removed-here.ts';
import { DevicesRepo } from '../devices/repo.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { Company } from './index.ts';
import { isCeoDevice, liveDevice, mayRemove } from './rules.ts';

export const REMOVE_ME_METHOD = 'company.removeMe';
/** The answer is out, here and at the phone, before the removal ends the links. */
const ANSWERED_MS = 250;
/** How long one PC may take to answer before the next is asked. */
const ASK_MS = 5_000;
/** How long after a yes this PC takes itself for one that goes. */
const GOING_MS = 10_000;

export const NONE_ONLINE = 'Another PC of the company has to be online to remove this one.';
export const NONE_NEW_ENOUGH = 'Update Autark on another PC of the company first, then remove this one.';
export const NONE_ANSWERED = 'No other PC of the company answered. This one was not removed. Try again in a moment.';

export interface RemoveSelfDeps {
  s: Pick<RuntimeServices, 'db' | 'numbers' | 'log' | 'clock'>;
  company: Pick<Company, 'selfKey' | 'remove'>;
  mesh: Pick<DeviceMesh, 'register' | 'call' | 'online'>;
}

export class RemoveSelf {
  private readonly deps: RemoveSelfDeps;
  private readonly repo: DevicesRepo;
  /** This PC asks to be removed, or was told yes: until then it removes nobody who asks, else two PCs could take each other out. */
  private goingUntil = 0;
  private asking: Promise<void> | undefined;
  /** The PCs this one said yes to and removes in a moment. */
  private readonly owed = new Set<string>();

  constructor(deps: RemoveSelfDeps) {
    this.deps = deps;
    this.repo = new DevicesRepo(deps.s.db);
    deps.mesh.register(REMOVE_ME_METHOD, async (_params, from) => this.asked(from), EVERY_LINK);
  }

  /** A linked PC asks to be removed. */
  private asked(from: string): { ok: true } {
    const { s, company } = this.deps;
    const { numbers } = s;
    const key = this.repo.get(from)?.publicKey;
    if (!numbers || !key || liveDevice(numbers, key)?.kind !== 'pc') throw new WorkforceError('forbidden', 'This device is no PC of the company.');
    const refusal = removedHere(s.db) ? 'This device was removed from the company.' : mayRemove(numbers, company.selfKey);
    if (refusal) throw new WorkforceError('forbidden', refusal);
    if (s.clock.now() < this.goingUntil) throw new WorkforceError('conflict', 'This PC is being removed itself.');
    if (!this.owed.has(key)) {
      this.owed.add(key);
      setTimeout(() => {
        this.owed.delete(key);
        try { if (s.numbers && liveDevice(s.numbers, key)) company.remove(key); } catch (error) { s.log.warn('a PC that asked for its removal was not removed', { error: String((error as Error)?.message ?? error) }); }
      }, ANSWERED_MS);
    }
    return { ok: true };
  }

  /** The linked PCs of the company, a CEO's first: older apps believe only a CEO's signature. */
  private others(): string[] {
    const { numbers } = this.deps.s;
    if (!numbers) return [];
    const pcs = this.repo.list({ kinds: ['pc'] }).filter((record) => !record.self && liveDevice(numbers, record.publicKey)?.kind === 'pc' && this.deps.mesh.online(record.id));
    return pcs.sort((a, b) => Number(isCeoDevice(numbers, b.publicKey)) - Number(isCeoDevice(numbers, a.publicKey))).map((record) => record.id);
  }

  /** Has this PC removed from the company. Resolves once another PC said yes; throws, and nothing changed, when none can. */
  ask(): Promise<void> {
    this.asking ??= this.askAll().finally(() => { this.asking = undefined; }); // a second tap waits for the same answer
    return this.asking;
  }

  private async askAll(): Promise<void> {
    const { s, mesh } = this.deps;
    if (removedHere(s.db)) throw new WorkforceError('conflict', 'This PC was removed from the company already.');
    if (this.owed.size) throw new WorkforceError('conflict', 'This PC is removing another one right now. Try again in a moment.');
    if (s.clock.now() < this.goingUntil) return; // it goes in a moment
    const others = this.others();
    if (!others.length) throw new WorkforceError('conflict', NONE_ONLINE);
    let older = 0;
    this.goingUntil = Infinity;
    let yes = false;
    try {
      for (const id of others) {
        try {
          await mesh.call(id, REMOVE_ME_METHOD, {}, undefined, ASK_MS);
          yes = true;
        } catch (error) {
          if ((error as { code?: unknown }).code === 'not_found') older++; // an app from before knows no such request
          s.log.info('a PC did not take this PC\'s removal', { device: id, error: String((error as Error)?.message ?? error) });
          yes = removedHere(s.db) !== undefined; // its answer was lost, not the removal
        }
        if (yes) return;
      }
    } finally {
      this.goingUntil = yes ? s.clock.now() + GOING_MS : 0;
    }
    throw new WorkforceError('conflict', older === others.length ? NONE_NEW_ENOUGH : NONE_ANSWERED);
  }
}
