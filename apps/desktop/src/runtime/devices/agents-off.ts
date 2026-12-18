// "Agents may work on this device" is one switch for the whole PC, while each company keeps the flag in its own devices
// list (numbers setCommOnly, read by comm-only.ts). This file keeps the two in step: a change in this company – made here
// or on another PC – goes to the companies' shared place (settings/shared-values.ts, AGENTS_OFF), a change there
// comes into this company's list, which its sync and its windows hear like any other.
// When the two differ, agents never go on by a guess. Each company notes in its database the value it last had in
// common with the PC (AGREED) – only once the shared file was written or read. An own "off" that stands there was taken
// over or shared, so it follows the person's later "on"; any other own "off" (its write failed, the app ended before the
// note, or it is from before this version) wins and is written. An own "on" counts only as a change made while this runs.
// A failed write is tried again: an "off" until it works, an "on" once – then the PC's "off" holds here again.
// A shared file that cannot be read changes nothing here; the next change writes it whole.
// Owns: the two staying equal, kv 'agents-off'. Never: the check itself (comm-only.ts) or another device's flag.

import { AGENTS_OFF } from '../../shared/model/settings-files.ts';
import type { Bus } from '../bus.ts';
import type { Clock, Logger } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import type { Numbers } from '../numbers/types.ts';
import type { SharedValues } from '../settings/shared-values.ts';
import { KvRepo } from '../store/kv.ts';

const NS = 'agents-off';
const AGREED = 'agreed';
/** The pause before a failed write is tried again. */
const RETRY_MS = 30_000;

export interface AgentsOffDeps {
  db: Db;
  clock: Clock;
  numbers: Pick<Numbers, 'self' | 'device' | 'setCommOnly'>;
  bus: Bus;
  /** undefined: no other company on this PC can exist. */
  shared: Pick<SharedValues, 'read' | 'has' | 'write' | 'onDevice' | 'later'> | undefined;
  /** This device's row (its id) changed from outside: open device lists show it. */
  told(ref: string): void;
  log?: Logger;
}

export function shareAgentsOff({ db, clock, numbers, bus, shared, told, log }: AgentsOffDeps): void {
  if (!shared) return;
  const kv = new KvRepo(db);
  let seen: boolean | undefined; // this company's value at the last look; undefined: not looked yet
  let unsaid = false; // changed in this company since then, and the PC does not say so yet
  let failed = 0; // writes of that value that failed in a row
  let waiting = false;

  const agreed = (): boolean | undefined => kv.get<boolean>(NS, AGREED);
  const agree = (off: boolean): void => { if (agreed() !== off) kv.set(NS, AGREED, off, clock.now()); };

  /** Tells the PC; a failed write looks again later. */
  const say = (off: boolean): boolean => {
    try { shared.write(AGENTS_OFF, undefined, off); } catch (error) {
      if (failed++ === 0) log?.warn('agents off not shared with the other companies of this PC, trying again', { off, error: String(error) });
      if (!waiting) { waiting = true; shared.later(() => { waiting = false; settle(); }, RETRY_MS); }
      return false;
    }
    unsaid = false; failed = 0;
    agree(off);
    return true;
  };

  /** Takes the PC's value into this company's list. */
  const take = (n: number, ref: string | undefined, off: boolean): void => {
    unsaid = false; failed = 0;
    const was = seen;
    seen = off; // first: the announcement of the change comes back here
    try { numbers.setCommOnly(n, off); } catch (error) {
      seen = was; // not taken: the next look must not read the difference as a change made here
      throw error;
    }
    agree(off);
    if (ref) told(ref);
  };

  const settle = (): void => {
    const self = numbers.self();
    const mine = self && numbers.device(self.device);
    if (!mine) return; // no number yet: its announcement comes back here
    const own = mine.commOnly;
    if (seen !== undefined && own !== seen) {
      unsaid = true; failed = 0;
      kv.delete(NS, AGREED); // first: an app that ends before the write leaves "never shared"
    }
    seen = own;
    const value = shared.read(AGENTS_OFF, undefined)?.value;
    const held = typeof value === 'boolean' ? value : undefined;
    if (held === own) { unsaid = false; failed = 0; agree(own); return; }
    if (own) {
      const never = held === undefined ? !shared.has(AGENTS_OFF, undefined) : agreed() !== true;
      if (unsaid || never) say(true);
      else if (held === false) take(mine.n, mine.ref, false);
    } else if (unsaid) {
      if (!say(false) && failed > 1) { unsaid = false; if (held) take(mine.n, mine.ref, true); }
    } else if (held) take(mine.n, mine.ref, true);
  };
  bus.on('numbers.changed', ({ list, n }) => { if (list === 'devices' && n === numbers.self()?.device) settle(); });
  shared.onDevice(settle);
  settle();
}
