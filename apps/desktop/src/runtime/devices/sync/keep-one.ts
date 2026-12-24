// Nobody loses their last device to decisions made apart: two PCs of one person that each gave themselves away, or one gave
// a PC away while another removed the one that was to stay. Each step left a device as its maker saw it, together they leave
// none – then the gift made last does not hold and that device is its giver's again. Nobody is asked and no PC has to be
// online: the rule reads only what travels with the decisions (kinds/assigned.ts `from`, `keep`), so every PC that knows them
// writes the same line. A removal made by someone who knew of the gift stands: they decided that the person has none.
// Owns: this rule. Never: the checks before a gift (company/give.ts) or a removal (company/index.ts).

import type { DeviceEntry, UserEntry } from '../../numbers/types.ts';
import { hashState } from './apply.ts';
import type { Entry } from './feed.ts';
import { ASSIGNED, deviceKey, deviceOf, giftOf, noteGift } from './kinds/assigned.ts';
import type { State, Wire } from './kinds/kind.ts';
import type { DeviceSync } from './pull.ts';

/** Gives every active person without a device the one back that was given away last, where no one could know it was the last. */
export function keepOne(core: DeviceSync): void {
  if (core.self()?.user.role !== 'ceo') return; // a member's device is told
  for (const user of core.numbers.users()) if (user.kind === 'human' && user.status === 'active') keepFor(core, user);
}

/**
 * Whether `wire` gives away the last device of `giver` who gave this PC away later: this PC is theirs again with it, so the
 * line is taken although that person adds their own devices (access.ts). Two PCs given away apart agree so without a third.
 */
export function bringsBack(core: DeviceSync, wire: Wire, giver: UserEntry): boolean {
  const device = wire.k === ASSIGNED ? deviceOf(core.numbers, wire.id) : undefined;
  const last = device && device.user === giver.n ? lastGift(core, giver, device) : undefined;
  return last !== undefined && last.device.n === core.numbers.self()?.device && laterFirst(last.line, wire) < 0;
}

const laterFirst = (a: Pick<Entry, 'at' | 'id'>, b: Pick<Entry, 'at' | 'id'>): number => b.at - a.at || (a.id < b.id ? -1 : 1);

/** The gift to take back for `user`, who has no device (`without`: once that one is given away too). */
function lastGift(core: DeviceSync, user: UserEntry, without?: DeviceEntry): { device: DeviceEntry; line: Entry } | undefined {
  const { numbers, feed, s } = core;
  const devices = numbers.devices({ withRemoved: true }).filter((device) => device.kind !== 'web' && device.n !== without?.n);
  const live = devices.filter((device) => device.removedAt === undefined);
  if (live.some((device) => device.user === user.n)) return undefined;
  const removed = new Map(devices.filter((device) => device.removedAt !== undefined).map((device) => [deviceKey(device), device.removedAt!]));
  /** Whoever removed the device `key` knew that the gift `line` had been made: what they saw left does not name it. */
  const knew = (key: string, line: Entry): boolean => {
    const at = removed.get(key);
    if (at === undefined) return false;
    const { from, keep } = giftOf(s.db, key);
    return keep && !from ? !keep.includes(line.id) : at >= line.at; // without their note: by the time
  };
  return live.flatMap((device) => {
    const line = feed.get(ASSIGNED, deviceKey(device));
    const { from, keep } = giftOf(s.db, deviceKey(device));
    return line && from === user.ref && keep?.length && !keep.some((key) => knew(key, line)) ? [{ device, line }] : [];
  }).sort((a, b) => laterFirst(a.line, b.line))[0];
}

function keepFor(core: DeviceSync, user: UserEntry): void {
  const { numbers, feed, s } = core;
  const last = lastGift(core, user);
  if (!last) return;
  const { device, line } = last;
  const kind = core.kinds.get(ASSIGNED)!;
  s.db.tx(() => {
    noteGift(s.db, line.id, {}, s.clock.now());
    numbers.put({ list: 'devices', entry: { ...device, user: user.n } });
    // The same version wherever it is worked out: that gift's own, one step on.
    feed.put(ASSIGNED, line.id, { l: line.l + 1, at: line.at, by: line.by, h: hashState(kind, kind.read(line.id) as State) });
  });
  s.log.info('a device stays with its person: they had given away every one apart', { device: device.n, user: user.n });
  core.poke();
}
