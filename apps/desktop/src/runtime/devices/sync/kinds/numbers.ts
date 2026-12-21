// Users and devices as kinds of the version-vector sync (identity-sync §3.1/§3.5, P6): the two number lists of the numbers
// island travel first, keyed by their number, so every other unit finds the user and device it names. Read, written and
// announced only through the numbers door (runtime/numbers/types.ts: user, device, put, 'numbers.changed') – the island
// keeps the lists and their next free number; the sync keeps only their versions. Whose a device is and a user's role are no
// part of these two: an entry brings them only when it is new here, after that their own kind decides (assigned.ts).
// Owns: the two kinds. Never: hands out numbers or decides who may change an entry (access.ts).

import { pcSecurityOf } from '../../../../shared/model/security-settings.ts';
import type { RuntimeServices } from '../../../contracts.ts';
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
    && (state.security === undefined || pcSecurityOf(state.security) !== undefined); // 2.1.83: a PC's security (security/pc-security.ts)
  if (!ok) throw new Error('not a device entry');
  return state as unknown as DeviceEntry;
}

const plain = <T extends object>(entry: T | undefined): State | undefined => (entry ? (JSON.parse(JSON.stringify(entry)) as State) : undefined);

export function numberKinds(s: RuntimeServices, numbers: Numbers): Kind[] {
  const listen = (list: 'users' | 'devices') => (changed: Changed) => s.bus.on('numbers.changed', (event) => { if (event.list === list) changed(list, String(event.n)); });
  const users: Kind = {
    name: 'users',
    read: (key) => { const n = number(key); return n === undefined ? undefined : plain(numbers.user(n)); },
    has: (key) => { const n = number(key); return n !== undefined && Boolean(numbers.user(n)); },
    keys: () => numbers.users().map((user) => String(user.n)),
    compared: ({ role: _role, manager: _manager, ...rest }) => rest,
    write: (key, state) => {
      const entry = userOf(key, state);
      const here = numbers.userOf(entry.ref);
      numbers.put({ list: 'users', entry: here ? { ...entry, role: here.role } : entry });
    },
    drop: () => {}, // a user is never deleted: its status says removed
    emit: () => {}, // the island announces its own change (numbers.changed)
    listen: listen('users'),
  };
  const devices: Kind = {
    name: 'devices',
    read: (key) => { const n = number(key); return n === undefined ? undefined : plain(numbers.device(n)); },
    has: (key) => { const n = number(key); return n !== undefined && Boolean(numbers.device(n)); },
    keys: () => numbers.devices({ withRemoved: true }).map((device) => String(device.n)),
    compared: ({ user: _user, ...rest }) => rest,
    write: (key, state) => {
      const entry = deviceOf(key, state);
      const here = entry.key ? numbers.deviceByKey(entry.key) : undefined;
      numbers.put({ list: 'devices', entry: here ? { ...entry, user: here.user } : entry });
    },
    drop: () => {}, // a device is never deleted: removedAt says it left
    emit: () => {},
    listen: listen('devices'),
  };
  return [users, devices, assignedKind(s, numbers)];
}
