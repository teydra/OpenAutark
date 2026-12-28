// Users and devices as kinds of the version-vector sync (identity-sync §3.1/§3.5, P6): the two number lists of the numbers
// island travel first, keyed by their number, so every other unit finds the user and device it names. Read, written and
// announced only through the numbers door (runtime/numbers/types.ts: user, device, put, 'numbers.changed') – the island
// keeps the lists and their next free number; the sync keeps only their versions. Whose a device is and a user's role are no
// part of these two: an entry brings them only when it is new here, after that their own kind decides (assigned.ts). A
// PC's security held here changes only by a CEO user's device: against a member's row it stays and goes back (2.1.83), and
// between two CEO's PCs the one set last on a member's PC's row stays (`securityAt`, 3.1.25 follow-up). A PC whose own row
// comes without its security says it again (5.1.50).
// Owns: the two kinds. Never: hands out numbers or decides who may change an entry (access.ts).

import { pcSecurityOf, sameSecurity } from '../../../../shared/model/security-settings.ts';
import type { RuntimeServices } from '../../../contracts.ts';
import { addedInTime, cameNow, noteBrought, noteEnded } from '../../../company/heard.ts';
import { listedDevice } from '../../../company/rules.ts';
import { memberHere } from '../../../numbers/entries.ts';
import { heldPairing } from '../../../numbers/pairing.ts';
import { OWNER_REF } from '../../../numbers/store.ts';
import type { DeviceEntry, Numbers, UserEntry } from '../../../numbers/types.ts';
import { assignedKind } from './assigned.ts';
import type { Changed, Kind, State } from './kind.ts';

const number = (key: string): number | undefined => (/^(0|[1-9]\d{0,8})$/.test(key) ? Number(key) : undefined);

/** A user entry as it came: whole, with its number matching the key (anything else is not applied). */
function userOf(key: string, state: State): UserEntry {
  const n = number(key);
  const ok = n !== undefined && state.n === n && (state.kind === 'human' || state.kind === 'ai') && typeof state.name === 'string'
    && (state.role === 'ceo' || state.role === 'member') && typeof state.ref === 'string'
    && (state.status === 'active' || state.status === 'archived' || state.status === 'removed')
    && (state.manager === undefined || Number.isSafeInteger(state.manager));
  if (!ok) throw new Error('not a user entry');
  return state as unknown as UserEntry;
}

/** A device entry as it came (see userOf). */
function deviceOf(key: string, state: State): DeviceEntry {
  const n = number(key);
  const ok = n !== undefined && state.n === n && Number.isSafeInteger(state.user) && (state.kind === 'pc' || state.kind === 'phone' || state.kind === 'web')
    && typeof state.name === 'string' && typeof state.key === 'string' && typeof state.commOnly === 'boolean' && typeof state.addedAt === 'number'
    && (state.security === undefined || pcSecurityOf(state.security) !== undefined) // 2.1.83: a PC's security (security/pc-security.ts)
    && (state.securityAt === undefined || (Number.isFinite(state.securityAt) && Number(state.securityAt) >= 0));
  if (!ok) throw new Error('not a device entry');
  return state as unknown as DeviceEntry;
}

const plain = <T extends object>(entry: T | undefined): State | undefined => (entry ? (JSON.parse(JSON.stringify(entry)) as State) : undefined);

export function numberKinds(s: RuntimeServices, numbers: Numbers): Kind[] {
  // Two PCs gave one number at once, and an entry here moved on to another: the line it leaves speaks for nothing any more (lists.ts
  // renumber takes it out too). It would beat the entry the other PC has under that number, which then never came (27.12.2026).
  const left = (kind: Kind, from: number | undefined): void => { if (from !== undefined && !kind.has(String(from))) s.db.run('DELETE FROM feed WHERE kind = ? AND id = ?', [kind.name, String(from)]); };
  const listen = (list: 'users' | 'devices') => (changed: Changed) => s.bus.on('numbers.changed', (event) => { if (event.list === list) changed(list, String(event.n)); });
  // A rename gives no number, so the island announces none: on a CEO's PC the person's row, or the profile for the CEO, says
  // it too (5.1.58 – linked PCs name colleagues from this list). A member's entries are not its own to say.
  const names = (changed: Changed) => {
    const again = (ref: string): void => {
      const user = numbers.userOf(ref);
      if (user?.kind === 'human' && !memberHere(s.db)) changed('users', String(user.n));
    };
    const offs = [
      listen('users')(changed),
      s.bus.on('person.upserted', ({ id }) => again(id)),
      s.bus.on('settings.updated', () => again(OWNER_REF)),
    ];
    for (const user of numbers.users()) if (user.kind === 'human') again(user.ref); // renamed before 5.1.58
    return () => { for (const off of offs) off(); };
  };
  const users: Kind = {
    name: 'users',
    read: (key) => { const n = number(key); return n === undefined ? undefined : plain(numbers.user(n)); },
    has: (key) => { const n = number(key); return n !== undefined && Boolean(numbers.user(n)); },
    keys: () => numbers.users().map((user) => String(user.n)),
    compared: ({ role: _role, manager: _manager, ...rest }) => rest,
    write: (key, state) => {
      const entry = userOf(key, state);
      const here = numbers.userOf(entry.ref);
      const was = numbers.put({ list: 'users', entry: here ? { ...entry, role: here.role } : entry });
      left(users, was);
    },
    drop: () => {}, // a user is never deleted: its status says removed
    emit: () => {}, // the island announces its own change (numbers.changed)
    listen: names,
  };
  const ceo = (user: number | undefined): boolean => user !== undefined && numbers.user(user)?.role === 'ceo';
  const devices: Kind = {
    name: 'devices',
    // When a CEO set the security goes from a CEO's PC only: 0 where it is not known, no field from an app before 152. A
    // member's PC never sends it – a CEO's PC before 152 refuses the row of a member's PC for a field it does not know.
    read: (key) => {
      const n = number(key);
      const entry = n === undefined ? undefined : numbers.device(n);
      if (!entry) return undefined;
      const { securityAt = 0, ...rest } = entry;
      return plain(entry.security && ceo(numbers.self()?.user) ? { ...rest, securityAt } : rest);
    },
    has: (key) => { const n = number(key); return n !== undefined && Boolean(numbers.device(n)); },
    keys: () => numbers.devices({ withRemoved: true }).map((device) => String(device.n)),
    compared: ({ user: _user, securityAt: _at, ...rest }) => rest,
    write: (key, state, ctx) => {
      const now = s.clock.now();
      const { securityAt: came, ...entry } = addedInTime(s.db, numbers, deviceOf(key, state), now);
      const here = heldPairing(numbers, entry); // 5.1.8: an earlier pairing of a phone lends the new one nothing, not even its person
      // 2.1.83: a security held here changes by a CEO user's device only. A member's PC's row that access.ts took with
      // another one (its rename or agents switch made before the CEO's word reached it) keeps it, and 'kept' sends it back
      // as this device's newer change – that PC takes the CEO's word from it, and the next round finds both the same.
      // 3.1.25 follow-up: another CEO's PC can bring an older security under a newer version too – it took the member's
      // change of the row before it heard of the one set here. So of two the one set later stays, by its own time; only a
      // strictly later one, so two CEO's PCs never answer each other forever. Not known when (an app before 152): the
      // version decides, as for a CEO's own PC, whose security is that PC's word.
      const held = here?.security;
      const ceoHere = ceo(numbers.self()?.user);
      const heldAt = ceoHere && here && !ceo(here.user) ? here.securityAt ?? 0 : 0;
      const fromCeo = ctx.from.user.role === 'ceo';
      const at = fromCeo ? came ?? heldAt : heldAt;
      // 5.1.50: this PC's own row that came without a security is from a device that never heard of it (the PC that linked this
      // one wrote it first). 'kept' tells it, by this PC alone, so no two devices answer each other; an app before 151 stays without.
      const own = here !== undefined && here.n === numbers.self()?.device;
      const kept = held !== undefined && (entry.security === undefined ? own : (!fromCeo || at < heldAt) && !sameSecurity(entry.security, held));
      const securityAt = ceoHere ? Math.max(at, heldAt) : 0;
      const before = listedDevice(numbers, entry.key);
      const was = numbers.put({ list: 'devices', entry: { ...entry, ...(here ? { user: here.user } : {}), ...(kept ? { security: held } : {}), ...(securityAt ? { securityAt } : {}) } });
      left(devices, was);
      const after = listedDevice(numbers, entry.key); // held or not (company/rules.ts): the announcement above can hold it before it is noted
      if (cameNow(after, before)) noteBrought(s.db, numbers, entry.key, [ctx.from.device.key], now); // who brought it, and when (company/heard.ts)
      if (before && !after) noteEnded(s.db, entry.key, ctx.from.device.key, now);
      return kept ? 'kept' : undefined;
    },
    drop: () => {}, // a device is never deleted: removedAt says it left
    emit: () => {},
    listen: listen('devices'),
  };
  return [users, devices, assignedKind(s, numbers)];
}
