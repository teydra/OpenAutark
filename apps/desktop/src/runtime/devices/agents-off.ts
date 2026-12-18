// "Agents may work on this device" is one switch for the whole PC, while each company keeps the flag in its own devices
// list (numbers setCommOnly, read by comm-only.ts). This file keeps the two in step: a change in this company – made here
// or on another PC – goes to the companies' shared place (settings/shared-values.ts, AGENTS_OFF), a change there
// comes into this company's list, which its sync and its windows hear like any other.
// At a start the shared word holds. Without one yet only "agents off" is written, so the stricter answer of the companies
// wins whichever starts first. `agreed` tells an own change from news not heard yet. A shared file that cannot be
// read or written changes nothing here.
// Owns: the two staying equal. Never: the check itself (comm-only.ts) or another device's flag.

import { AGENTS_OFF } from '../../shared/model/settings-files.ts';
import type { Bus } from '../bus.ts';
import type { Logger } from '../contracts.ts';
import type { Numbers } from '../numbers/types.ts';
import type { SharedValues } from '../settings/shared-values.ts';

export interface AgentsOffDeps {
  numbers: Pick<Numbers, 'self' | 'device' | 'setCommOnly'>;
  bus: Bus;
  /** undefined: no other company on this PC can exist. */
  shared: Pick<SharedValues, 'read' | 'write' | 'onDevice'> | undefined;
  /** This device's row (its id) changed from outside: open device lists show it. */
  told(ref: string): void;
  log?: Logger;
}

export function shareAgentsOff({ numbers, bus, shared, told, log }: AgentsOffDeps): void {
  if (!shared) return;
  let agreed: boolean | undefined; // what this company and the PC last had in common
  const say = (off: boolean): void => {
    try { shared.write(AGENTS_OFF, undefined, off); } catch (error) { log?.warn('agents off not shared with the other companies of this PC', { error: String(error) }); }
  };
  const settle = (): void => {
    const self = numbers.self();
    const mine = self && numbers.device(self.device);
    if (!mine) return; // no number yet: its announcement comes back here
    const value = shared.read(AGENTS_OFF, undefined)?.value;
    const held = typeof value === 'boolean' ? value : undefined;
    if (agreed !== undefined && mine.commOnly !== agreed) { // changed in this company
      agreed = mine.commOnly;
      if (held !== agreed) say(agreed);
    } else if (held === undefined) {
      agreed = mine.commOnly;
      if (agreed) say(true);
    } else {
      agreed = held;
      if (mine.commOnly === held) return;
      numbers.setCommOnly(mine.n, held);
      if (mine.ref) told(mine.ref);
    }
  };
  bus.on('numbers.changed', ({ list, n }) => { if (list === 'devices' && n === numbers.self()?.device) settle(); });
  shared.onDevice(settle);
  settle();
}
