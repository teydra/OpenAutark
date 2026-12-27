// A small company for the tests of orders between PCs: two CEOs (Ada, Ben) with two PCs each, two members (Cleo with two PCs,
// Dan with one), an agent, and Ada's phone and browser. And one order, as any of them would make it.
// Owns: fixtures only. Never imported by src/.

import type { DeviceEntry, UserEntry } from '../../../src/runtime/numbers/types.ts';
import type { Order, Scope } from '../../../src/runtime/plugins/orders/order.ts';
import type { Known, Side } from '../../../src/runtime/plugins/orders/rules.ts';

export const person = (n: number, ref: string, role: UserEntry['role']): UserEntry => ({ n, kind: 'human', name: ref, role, ref, status: 'active' });
export const device = (n: number, user: number, key: string, kind: DeviceEntry['kind'] = 'pc'): DeviceEntry => ({ n, user, kind, name: key, key, commOnly: false, addedAt: n });

export function company() {
  const users = [person(1, 'human', 'ceo'), person(2, 'per_ben', 'ceo'), person(3, 'per_cleo', 'member'), person(4, 'per_dan', 'member'),
    { ...person(5, '1.1.2', 'ceo'), kind: 'ai' as const }];
  const devices = [device(1, 1, 'ada-1'), device(2, 1, 'ada-2'), device(3, 2, 'ben-1'), device(4, 2, 'ben-2'), device(5, 3, 'cleo-1'),
    device(6, 3, 'cleo-2'), device(7, 4, 'dan-1'), device(8, 1, 'ada-phone', 'phone'), device(9, 1, 'ada-web', 'web')];
  const known: Known = {
    user: (n) => users.find((user) => user.n === n), userOf: (ref) => users.find((user) => user.ref === ref),
    deviceByKey: (key) => devices.find((one) => one.key === key),
  };
  const side = (key: string): Side => { const found = known.deviceByKey(key)!; return { device: found, user: known.user(found.user)! }; };
  return { users, devices, known, side };
}

export const COMPANY: Scope = { on: 'company' };
export const on = (key: string): Scope => ({ on: 'device', key });
export const of = (ref: string): Scope => ({ on: 'user', ref });
export const PIN = { commit: 'a'.repeat(40), hash: 'b'.repeat(64) };
export const ACCESS = { dashboard: true, program: false, internet: true };
export const PCS: Record<string, string> = { human: 'ada-1', per_ben: 'ben-1', per_cleo: 'cleo-1', per_dan: 'dan-1' };
export const WHOSE: Record<string, string> = { ada: 'human', ben: 'per_ben', cleo: 'per_cleo', dan: 'per_dan' };
export const order = (scope: Scope, orderer: string, more: Partial<Order> = {}): Order => ({
  scope, plugin: 'ada.clock', orderer, id: '0123456789abcdef', want: 'install', device: PCS[orderer] ?? 'ada-1',
  ...(scope.on === 'device' ? { whose: WHOSE[scope.key.split('-')[0]!] ?? 'human' } : {}), pin: PIN, access: ACCESS, ...more,
});
