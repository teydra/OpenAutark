// Test rig: devices of real companies (rig.ts) as the app runs them, each with its folder beside the companies, at the real
// meeting server (services/remote-relay on loopback) – for what a PC still tells the others after its company is gone
// (leave-carried.test.ts: all my devices; gone.test.ts: this device alone).
// Owns: the rig only.

import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { REMOTE_KINDS } from '../../../src/runtime/remote/service.ts';
import { Courier, type CourierDeps } from '../../../src/runtime/devices/rendezvous/courier.ts';
import { Meeting } from '../../../src/runtime/devices/rendezvous/service.ts';
import { createLeaving } from '../../../src/runtime/company/compose.ts';
import type { Leaving } from '../../../src/runtime/company/leaving.ts';
import { parcelsDir, type Parcel } from '../../../src/runtime/company/parcels.ts';
import { startRelay, type RelayHandle } from '../rendezvous/rig.ts';
import { silentLog } from '../devices/fakes.ts';
import { acceptOn, World, linkedIds, settle, type Dev } from './rig.ts';
export async function until(what: string, ok: () => boolean, ms = 5_000): Promise<void> {
  for (const end = Date.now() + ms; !ok();) { if (Date.now() > end) assert.fail(`timed out: ${what}`); await new Promise((resolve) => setTimeout(resolve, 10)); }
}

/** One PC: the device's company as this PC's app runs it, with the folder beside the companies where parcels lie. */
export interface Pc { dev: Dev; leaving: Leaving; removed: number; revoked: string[]; asked: string[]; dir: string; app: { dataDir: string; companies: { first: string; dir: string } }; online(): void; }

export class Stage {
  readonly world: World;
  readonly root = mkdtempSync(path.join(os.tmpdir(), 'wf-stage-'));
  relay!: RelayHandle;
  private readonly ends: Array<() => unknown> = [];

  private constructor(realNumbers: boolean) { this.world = new World({ realNumbers }); }

  static async open(t: TestContext, realNumbers = false): Promise<Stage> {
    const stage = new Stage(realNumbers);
    stage.relay = await startRelay();
    t.after(async () => { for (const end of stage.ends.reverse()) await end(); await stage.relay.close(); rmSync(stage.root, { recursive: true, force: true, maxRetries: 3 }); });
    return stage;
  }

  /** The device `dev` as the app runs it: its leaves act (compose.ts), its meeting-server connection starts with online(). `id`: a later company of that PC, else the first. */
  pc(dev: Dev, id?: string): Pc {
    const first = path.join(this.root, dev.name, 'Autark');
    const companies = { first, dir: path.join(this.root, dev.name, 'Autark Companies') };
    const app = { dataDir: id ? path.join(companies.dir, id) : first, companies };
    for (const dir of [first, app.dataDir]) mkdirSync(dir, { recursive: true });
    const pc = { dev, removed: 0, revoked: [], asked: [], app, dir: parcelsDir(app)! } as unknown as Pc;
    const settings = { get: () => ({ profile: { company: 'Teydra' } }) };
    const s = {
      db: dev.db, log: silentLog, clock: dev.clock, numbers: dev.numbers, settings, notifications: { notify: () => undefined },
      people: { get: (ref: string) => ({ id: ref, owner: false, status: 'active' }), revoke: (ref: string) => { pc.revoked.push(ref); } },
      host: { app, removeCompany: async () => { pc.removed++; dev.off = true; meeting.stop(); return { ok: true }; } },
    };
    pc.leaving = createLeaving({ s: s as never, company: dev.company, identity: dev.identity, mesh: dev.mesh, lists: async (id) => { pc.asked.push(id); return true as never; }, tellPhones: async () => [], relay: () => this.relay.url });
    const meeting = new Meeting({
      db: dev.db, bus: dev.bus, log: silentLog, clock: dev.clock, identity: dev.identity, mesh: dev.mesh,
      remote: { handle: (body, from) => dev.remote.handle(body, from), wellKnown: () => dev.remote.wellKnown(), kinds: REMOTE_KINDS },
      relayUrl: () => this.relay.url, findable: () => true, port: () => undefined,
      company: { relay: () => dev.company.relay(), onChange: (listener) => dev.company.onChange(listener) },
      carried: ({ left, rows, told }, answered) => dev.company.takeCarried(left, rows, told, answered),
    });
    pc.online = () => { dev.off = false; meeting.start(); };
    this.ends.push(() => { meeting.stop(); pc.leaving.stop(); });
    return pc;
  }

  /** Another Autark that runs on that PC: it carries what the PC still has to tell. */
  courier(pc: Pc, now: () => number = () => pc.dev.clock.now(), more: Partial<CourierDeps> = {}): Courier {
    const courier = new Courier({ dir: pc.dir, log: silentLog, now, ...more });
    this.ends.push(() => courier.stop());
    courier.start();
    return courier;
  }

  async add(name: string, address: string, holder?: Dev, code?: string, person?: string): Promise<Dev> {
    const dev = await this.world.add(name, address, holder ? { setUp: false } : {});
    await settle();
    if (!holder) return dev;
    await this.world.ask(dev, code ?? holder.company.ids().myId!, person);
    const incoming = holder.remote.state().incoming;
    await acceptOn(holder, (incoming.find((entry) => !entry.via) ?? incoming[0]).id);
    await settle(20);
    assert.equal(dev.remote.state().outgoing?.status, 'accepted', `${name} joined`);
    return dev;
  }
}

/** Off the network: its links end, as when the PC is shut down; the others see it offline. */
export function off(dev: Dev, ...others: Dev[]): void {
  dev.off = true;
  for (const id of linkedIds(dev)) dev.mesh.revoke(id);
  for (const id of linkedIds(dev).length ? [] : dev.repo.list({ includeRevoked: true }).filter((row) => row.revokedAt).map((row) => row.id)) dev.repo.patch(id, { revokedAt: undefined, status: 'offline' });
  for (const other of others) other.repo.patch(dev.identity.deviceId, { status: 'offline' });
}

export const parcels = (pc: Pc): Parcel[] => (existsSync(pc.dir) ? readdirSync(pc.dir).filter((name) => name.endsWith('.json')).map((name) => JSON.parse(readFileSync(path.join(pc.dir, name), 'utf8')) as Parcel) : []);
export const targets = (pc: Pc): string[] => parcels(pc).flatMap((parcel) => parcel.to.map((target) => target.key));
