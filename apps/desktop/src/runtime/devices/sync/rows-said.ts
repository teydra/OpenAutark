// What this PC already knew of the company's device rows and never told, said once after the update (5.1.50): a name given
// in Settings › Devices, which an earlier app kept to itself (mesh.ts rename), and this PC's own security mode where its
// row had come back from another PC without it (kinds/numbers.ts). From here on both are told as they happen. Only after a
// first whole look at a CEO's PC: a name that was told meanwhile has replaced the older one here by then. The only CEO's PC
// has none to look at and says them at its start, before a member's PC says its own row again.
// Owns: that one time. Never: decides what a row says or who takes it (kinds/numbers.ts, access.ts).

import { listedDevices } from '../../company/rules.ts';
import { KvRepo } from '../../store/kv.ts';
import { selfId } from './home.ts';
import type { DeviceSync } from './pull.ts';

const [NS, KEY] = ['sync.rows', 'said'];

/** Ends the wait when it is called; the wait ends by itself once the rows were said. */
export function sayRowsOnce(core: DeviceSync): () => void {
  const { s, numbers } = core;
  const kv = new KvRepo(s.db);
  if (kv.get(NS, KEY) === true) return () => {};
  const ceo = (user: number): boolean => numbers.user(user)?.role === 'ceo';
  const say = (self: { user: number; device: number }): void => {
    const ceoHere = ceo(self.user);
    // makes a new version only where the row says something else than its line; of a member's PC the others take its own row only
    for (const { n } of numbers.devices()) if (ceoHere || n === self.device) void core.touch('devices', String(n));
    const own = String(self.device);
    const line = core.feed.get('devices', own);
    const by = selfId(s.db);
    // another PC's version stands here, and this row says more than that one: its line holds what is here, so a look alone finds no change
    if (numbers.device(self.device)?.security && line && line.by !== by) {
      core.feed.put('devices', own, { l: core.feed.clock(), at: s.clock.now(), by, gone: false, h: line.h });
      core.poke();
    }
    kv.set(NS, KEY, true, s.clock.now());
  };
  const me = numbers.self();
  if (me && ceo(me.user) && !listedDevices(numbers).some(({ n, kind, user }) => kind === 'pc' && n !== me.device && ceo(user))) { say(me); return () => {}; }
  const off = core.onPulled((peer) => {
    const self = numbers.self();
    if (!self || core.peer(peer)?.user.role !== 'ceo') return;
    off();
    say(self);
  });
  return off;
}
