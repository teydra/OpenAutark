// PCs of one company with their real change lists over a real link, for the tests of devices that leave or are listed twice:
// each has the runtime's services (chat/harness.ts), its phones in a real PwaService and its device marks, put together as
// devices/connect.ts does. A phone pairs through the real messages (phone.ts); its link afterwards is said by the test.
// Owns: these PCs. Never: a real phone, or a data folder.

import { after } from 'node:test';
import assert from 'node:assert/strict';
import type { RuntimeServices, SettingsService } from '../../../src/runtime/contracts.ts';
import { oneEntry, type OneEntry } from '../../../src/runtime/devices/one-entry.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { endRemoved } from '../../../src/runtime/devices/removals.ts';
import { startSync, type Sync } from '../../../src/runtime/devices/sync/service.ts';
import { PushService } from '../../../src/runtime/pwa/push.ts';
import { PwaService } from '../../../src/runtime/pwa/service.ts';
import type { SiblingCalls } from '../../../src/runtime/remote/profile-phone.ts';
import type { About } from '../../../src/shared/company/index.ts';
import { harness, type FakeOrg } from '../chat/harness.ts';
import { fakeHost, silentLog } from '../devices/fakes.ts';
import { ask, type PhoneKeys } from './phone.ts';
import { settle, type Dev, type World } from './rig.ts';

export interface Pc {
  dev: Dev; s: RuntimeServices; pwa: PwaService; repo: DevicesRepo; org: FakeOrg; sync: Sync; clock: { advance(ms: number): void };
  /** Undefined on a PC from before 22.12.2026 (`old`). */
  entries: OneEntry | undefined;
  /** The phones linked with this PC now (their row ids). */
  phones: Set<string>;
}
export interface PcOptions {
  /** The company was made here; else it is joined later. */
  setUp?: boolean;
  /** This PC runs a version that knows no device marks. */
  old?: boolean;
  /** This PC's own mark. */
  mark?: string;
  /** How the account's other companies on this PC are reached, and where they are. */
  siblings?: SiblingCalls;
  app?: Partial<RuntimeServices['host']['app']>;
}

const open: Pc[] = [];
after(() => { for (const pc of open) { pc.sync.stop(); pc.entries?.stop(); } });

export async function makePc(world: World, name: string, address: string, options: PcOptions = {}): Promise<Pc> {
  const h = harness();
  const s = h.services;
  Object.assign(s.host, fakeHost());
  Object.assign(s.host.app, options.app ?? {});
  Object.assign(h.org, { update: (id: string, patch: object) => Object.assign(h.org.require(id), patch) });
  const settings = { pwa: { bind: 'localhost' as const } };
  const push = new PushService({ db: h.db, clock: h.clock, log: silentLog, vapid: async () => { throw new Error('not in these tests'); } });
  const pwa = new PwaService({
    db: h.db, clock: h.clock, bus: h.bus, log: silentLog, push, port: () => 47811, qr: async () => 'data:image/png;base64,',
    settings: { get: () => settings, update: () => settings } as unknown as SettingsService, interfaces: () => ({}), serveStatus: async () => undefined as unknown as string,
  });
  const repo = new DevicesRepo(h.db);
  const phones = new Set<string>();
  let end: (record: { id: string; kind: string }) => void = () => {};
  let entries!: OneEntry;
  const dev = await world.add(name, address, {
    setUp: options.setUp === true,
    on: {
      s, removePhone: (id, at) => { void pwa.revoke(id, undefined, at); }, mergedAway: (key) => entries.marks.mergedAway(key),
      remote: (made) => {
        end = (record) => { if (record.kind === 'pc') made.mesh.revoke(record.id); else void pwa.revoke(record.id); };
        made.mesh.setPhones({ online: (id) => phones.has(id), call: async () => { throw new Error('not in these tests'); } });
        entries = oneEntry({
          s, selfKey: made.company.selfKey, mesh: made.mesh, company: made.company, repo, end,
          own: async () => options.mark, ...(options.siblings ? { siblings: options.siblings } : {}),
        });
        if (options.old) entries.stop();
        return {
          addPhone: (phone) => entries.paired(phone.publicKey, pwa.pairPhone(phone)), twins: (phone) => pwa.twinsOf(phone), endPhones: entries.end,
          ...(options.old ? {} : { mark: (key, mark) => entries.marks.says(key, mark), isDevice: (key: string, mark: string) => entries.marks.isDevice(key, mark), mergedAway: (key) => entries.marks.mergedAway(key) }),
        };
      },
    },
  });
  h.bus.on('numbers.changed', () => queueMicrotask(() => endRemoved(repo, end)));
  const pc: Pc = { dev, s, pwa, repo, org: h.org, sync: startSync({ s, mesh: dev.mesh }), clock: h.clock, entries: options.old ? undefined : entries, phones };
  open.push(pc);
  return pc;
}

/** Until none of these PCs has anything left to ask another for. */
export async function level(...pcs: Pc[]): Promise<void> {
  await settle(30);
  for (let i = 0; i < 100 && pcs.some((pc) => pc.sync.core!.busy); i++) await settle(2);
  await settle(10);
}

/** `pc` joins the company of `at`: as a new person with this name, or – without one – as the person of `at` with the My ID. */
export async function join(pc: Pc, at: Pc, person?: string): Promise<void> {
  const ids = at.dev.company.ids();
  const before = new Set(at.dev.shown.map((view) => view.id));
  await (person ? pc.dev.remote.connect({ code: ids.companyId!, name: person }) : pc.dev.remote.connect({ code: ids.myId! }));
  await settle();
  await at.dev.remote.decide(at.dev.shown.find((view) => !before.has(view.id))!.id, true);
  await level(pc, at);
  assert.equal(pc.dev.remote.state().outgoing?.status, 'accepted');
}

/** The CEO's PC and a member's, linked and level with each other. */
export async function company(world: World, options: { a?: PcOptions; b?: PcOptions } = {}): Promise<{ a: Pc; b: Pc }> {
  const a = await makePc(world, 'Alpha', 'http://10.0.0.1:47812', { setUp: true, ...options.a });
  const b = await makePc(world, 'Beta', 'http://10.0.0.2:47812', options.b);
  await join(b, a, 'Bea');
  assert.deepEqual([a, b].map((pc) => pc.dev.numbers.user(pc.dev.numbers.self()!.user)?.role), ['ceo', 'member']);
  return { a, b };
}

/** The phone pairs with the My ID of `on`; `replace`: Accept with "Replace the old …" ticked, `about`: what it says about itself. Its number in the lists. */
export async function pair(on: Pc, options: { replace?: boolean; keys?: PhoneKeys; about?: About } = {}): Promise<number> {
  const before = new Set(on.dev.shown.map((view) => view.id));
  const phone = await ask(on.dev, undefined, true, options.keys);
  await on.dev.remote.decide(on.dev.shown.find((view) => !before.has(view.id))!.id, true, options.replace ? { replace: true } : {});
  assert.equal((await phone.wait(options.about)).status, 'accepted');
  return on.dev.numbers.deviceByKey(phone.pub)!.n;
}

export const row = (on: Pc, n: number) => on.repo.list({ includeRevoked: true }).find((record) => record.n === n);
export const phonesOf = (on: Pc): number[] => on.dev.numbers.devices().filter((device) => device.kind === 'phone').map((device) => device.n);

/** The phone's link with this PC begins (with its mark, when the app says one) or ends, as devices/connect.ts hears it. */
export async function link(on: Pc, n: number, mark?: string): Promise<void> {
  const { id } = row(on, n)!;
  on.phones.add(id);
  on.repo.seen(id, 'online', on.s.clock.now());
  on.entries?.marks.phone(id, true);
  if (mark) on.entries?.said(id, mark);
  await settle(4);
}
export async function unlink(on: Pc, n: number): Promise<void> {
  const { id } = row(on, n)!;
  on.phones.delete(id);
  on.repo.seen(id, 'offline', on.s.clock.now());
  on.entries?.marks.phone(id, false);
  await settle(4);
}

/** The link between two PCs ends (one sleeps, or is somewhere else). */
export async function apart(a: Pc, b: Pc): Promise<void> {
  (await a.dev.mesh.connect(b.dev.identity.deviceId)).channel.close();
  await settle(4);
  assert.ok(!a.dev.mesh.online(b.dev.identity.deviceId) && !b.dev.mesh.online(a.dev.identity.deviceId), 'apart');
}
/** They find each other again and are level. */
export async function together(a: Pc, b: Pc): Promise<void> {
  for (const pc of [a, b]) pc.dev.mesh.reconnect();
  await level(a, b);
  assert.ok(a.dev.mesh.online(b.dev.identity.deviceId) && b.dev.mesh.online(a.dev.identity.deviceId), 'linked again');
}
