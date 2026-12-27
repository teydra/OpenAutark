// The PC and the owner's chosen local direct report in phone tests. No real numbers or provider.
import { FakeNumbers, OWNER } from '../devices/sync-net.ts';

export function phoneNumbers(bus: ConstructorParameters<typeof FakeNumbers>[0], agent: { id: string; name: string }) {
  const numbers = new FakeNumbers(bus, { user: 1, device: 1 });
  numbers.know({ list: 'users', entry: OWNER });
  numbers.know({ list: 'devices', entry: { n: 1, user: 1, kind: 'pc', name: 'PC', key: 'key_1', commOnly: false, addedAt: 0 } });
  numbers.know({ list: 'users', entry: { n: 2, kind: 'ai', name: agent.name, role: 'member', ref: agent.id, manager: 1, status: 'active' } });
  return numbers;
}
