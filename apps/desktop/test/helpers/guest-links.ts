// A PC's real guest links (runtime/devices/guest-links.ts) over a database in memory and a stand-in for its vault, asked as a
// window asks them (runtime/rpc/handlers/guests.ts). A restart is a second one on the same disk.
// Owns: that wiring. Never: assertions.
import { GuestAsks } from '../../src/runtime/devices/guest-asks.ts';
import type { GuestDoors } from '../../src/runtime/devices/guest-doors.ts';
import { GuestLinks, type GuestLinkAsk } from '../../src/runtime/devices/guest-links.ts';
import type { NotificationInput } from '../../src/runtime/contracts.ts';
import { appKeyId } from '../../src/runtime/secrets/app-key.ts';
import { memoryDb } from '../unit/devices/fakes.ts';

export const guestDisk = () => ({ db: memoryDb(), vault: new Map<string, string>() });
export type GuestDisk = ReturnType<typeof guestDisk>;

export function guestLinks(doors: GuestDoors, { db, vault }: GuestDisk = guestDisk()) {
  /** Who rang, and the tags of the notices taken back. */
  const rings: NotificationInput[] = [], cleared: string[] = [];
  const s = {
    db, clock: { now: () => Date.now() }, chats: { get: () => ({ title: 'Weekly', settings: {} }) }, log: { debug: () => undefined },
    host: { unnotify: async (tag: string) => { cleared.push(tag); } }, bus: { emit: () => undefined, on: () => () => undefined }, notifications: { notify: (notice: NotificationInput) => { rings.push(notice); } },
    secrets: {
      list: () => [...vault.keys()].map((id) => ({ id })), remove: (id: string) => vault.delete(id),
      ownKey: async (service: string, chat: string, fresh: () => { value: string }) => {
        const id = appKeyId(service, chat);
        if (!vault.has(id)) vault.set(id, fresh().value);
        return { id, value: vault.get(id)! };
      },
    },
  } as unknown as ConstructorParameters<typeof GuestAsks>[0];
  const mesh = { register: () => undefined, call: async () => ({}), list: () => [] };
  const links = new GuestLinks(s, doors, new GuestAsks(s, { mesh, mine: () => true, answer: (chat, guest, accept) => doors.say(chat, guest, accept) }));
  type Said = { door: string; id: string; sdp?: string; end?: boolean };
  const done = { ok: true };
  const methods: Record<string, (o: never) => unknown> = {
    'guests.links': () => ({ doors: links.list() }),
    'guests.listen': (o: GuestLinkAsk) => links.listen('pc', o),
    'guests.answer': ({ door, id, sdp }: Said) => { doors.answer('pc', door, id, sdp ?? undefined); return done; },
    'guests.met': ({ door, id }: Said) => { doors.met('pc', door, id); return done; },
    'guests.left': ({ door, id }: Said) => { doors.left('pc', door, id); return done; },
    'guests.close': ({ door, end }: Said) => { if (end) links.end(door); else doors.close('pc', door); return done; },
  };
  return { links, rings, cleared, methods };
}
