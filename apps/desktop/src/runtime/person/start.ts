// My ID in the running app (23.12.2026): which local profile this company belongs to, whether this PC is alone, and when the
// service begins, wakes and stops. While My ID is off nothing here happens: no key, no file, no connection, no timer, and
// `services.myId` stays undefined, so myId.* answers 'unavailable'.
// - Not on a phone's own runtime (it has its own), not without a folder for all companies, not in the offline demo.
// - Without a window (headless) it speaks for a key that is there, but takes no number by itself: nobody sees the question.
// - In a test profile it reaches this PC only, never our server, unless the test names one.
// - Another process of this PC may speak for the key: what it changes shows here within a moment (the notes file).
// Owns: that wiring. Never: what the service does (service.ts), the rule who is alone (alone.ts).

import { unwatchFile, watchFile } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { homeHere } from './home.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { MY_ID_ON } from '../../shared/model/my-id.ts';
import { firewallAsksNobody } from '../calls/relay/firewall.ts';
import { startClipboard } from '../clipboard/index.ts';
import { clipboardRead } from '../clipboard/tool.ts';
import type { RuntimeServices } from '../contracts.ts';
import { broadcastAddresses } from '../devices/discovery.ts';
import type { Finding } from '../devices/finding.ts';
import type { OpenJoinDoor } from '../devices/rendezvous/join-door.ts';
import { rtcStun } from '../devices/rendezvous/rtc.ts';
import type { Pairing } from '../devices/typed.ts';
import type { DeviceIdentity } from '../devices/identity.ts';
import type { DeviceMesh } from '../devices/mesh.ts';
import { PersonCompanies } from './companies/start.ts';
import { Claims } from './companies/claims.ts';
import { Loads } from './companies/loads.ts';
import { Tap } from './companies/tap.ts';
import { loadMine } from './load-tool.ts';
import { heldKey } from '../remote/company-keys.ts';
import { LoadHolder } from './companies/holder.ts';
import { DevicesRepo } from '../devices/repo.ts';
import { realTimers, type Timers } from '../flow/timers.ts';
import type { callCompany } from '../root/companies.ts';
import { localProfile } from '../root/profiles.ts';
import { bindingFile, bound } from '../root/person.ts';
import { loopbackOnly } from '../root/test-network.ts';
import { alone, beforeIn, type Before } from './alone.ts';
import { besideIn, sayBeside } from './beside.ts';
import { checkCompanies } from './companies.ts';
import { Friends } from './friends/index.ts';
import { nearFor } from './join/near-ask.ts';
import { Linked, LINKED } from './linked.ts';
import { Near, NEAR_PORT, type NearDeps } from './near.ts';
import type { Card } from './notes.ts';
import { ownDevices } from './own-devices.ts';
import { MyIdService, type MyIdDeps } from './service.ts';
import { addMine } from './join-tool.ts';
import { removeMine } from './remove-tool.ts';
import { personStore, type PersonStore } from './index.ts';
import { belongs } from './companies/rows.ts';
import { AskedCompanies, type Answer } from '../remote/asked-company.ts';

declare module '../contracts.ts' {
  interface RuntimeServices {
    /** The person's own My ID on this device (runtime/person); missing = off, or not on this device. */
    myId?: MyIdService;
    /** The person's other devices in this company, as far as My ID goes (linked.ts). */
    myIdLinked?: Linked;
    /** The people this person writes with (friends/index.ts). */
    friends?: Friends;
  }
}

/** Tests turn it on here, never by changing the constant. */
export interface MyIdStart { door?: OpenJoinDoor; mesh?: Pick<DeviceMesh, 'call' | 'online' | 'register'>; identity?: DeviceIdentity; finding?: Finding; pairing?: Pairing; on?: boolean; demo?: boolean; relay?: MyIdDeps['relay']; relays?: MyIdDeps['relays']; near?: Partial<NearDeps>; timers?: Timers; lookMs?: number; call?: typeof callCompany }

/** An address on this PC where nobody answers: a test profile must not knock at our server. */
const NOWHERE = 'ws://127.0.0.1:9';
const SETTLE_MS = 300;

/** The person's PCs that come before this one in this company; undefined: it cannot say, so the person is asked. */
export function besideHere(s: Pick<RuntimeServices, 'db' | 'numbers'>): Before | undefined {
  if (!s.numbers) return undefined;
  const before = beforeIn(s.numbers);
  if (before?.others !== 0) return before;
  // A linked PC without a number yet may be one of the person's own.
  const known = new Set(s.numbers.devices({ withRemoved: true }).map(({ key }) => key));
  const repo = new DevicesRepo(s.db);
  const self = repo.self()?.id;
  return repo.list({ kinds: ['pc'] }).some(({ id, publicKey }) => id !== self && (!publicKey || !known.has(publicKey))) ? undefined : before;
}

export function startMyId(s: RuntimeServices, start: MyIdStart = {}): { wake(): void; stop(): void } {
  const { app, noScreen, kind } = s.host;
  if (!(start.on ?? (MY_ID_ON && !start.demo)) || noScreen || !app.companies) return { wake() {}, stop() {} };
  const { timers = realTimers, lookMs = 1_500 } = start;
  const inTest = loopbackOnly();
  const here = path.resolve(app.dataDir);
  const company = here === path.resolve(app.companies.first) ? null : path.basename(here);
  const own = ownDevices(s);
  const changed = () => { s.bus.emit('myId.updated', { at: s.clock.now() }); own.noted(); s.loadTap?.changed(); };
  let person: string | undefined;
  let settling: ReturnType<Timers['set']> | undefined;
  let watched: string | undefined;
  let offAsked: (() => void) | undefined;

  const stores = new Map<string, PersonStore>();
  const hasOne = (profile: string): boolean => {
    const store = stores.get(profile) ?? personStore(app, s.host, s.clock, profile)!;
    stores.set(profile, store);
    const { is, joining } = store.look();
    if (is === 'newer' || is === 'lost' || is === 'damaged' || joining?.by) throw new Error('Cannot tell whose My ID this is.');
    return is === 'in';
  };
  const card = (): Card => ({ name: ownName(s), kind: 'pc' });
  let shown = card().name;

  const say = () => {
    let before: Before | undefined;
    try { before = besideHere(s); if (s.myIdLinked) before = s.myIdLinked.before(before); } catch { /* it does not say */ }
    sayBeside(app.dataDir, before);
  };
  const onNotes = () => { void s.myId?.start(); changed(); };
  const onDevices = () => {
    settling ??= timers.set(() => {
      settling = undefined;
      say();
      const { name } = card();
      if (name !== shown) { shown = name; s.myId?.renamed(); }
      void s.myId?.start();
      s.myIdLinked?.wake();
    }, SETTLE_MS);
  };

  const end = () => {
    if (watched) unwatchFile(watched, onNotes);
    watched = undefined;
    s.loadTap?.stop();
    delete s.loadTap;
    offAsked?.();
    offAsked = undefined;
    s.loadHolder?.stop();
    delete s.loadHolder;
    s.personCompanies?.stop();
    delete s.personCompanies;
    s.clipboard?.stop();
    delete s.clipboard;
    own.detach();
    s.myIdLinked?.stop();
    delete s.myIdLinked;
    s.myId?.stop();
    s.myId = undefined;
    s.friends?.stop();
    delete s.friends;
  };
  /** The company belongs to a local profile, and to another one once its person joined that. */
  const follow = () => {
    let next: string | undefined;
    try { next = bound(app)?.id; } catch { return; } // read again at the next change
    if (next === person && (s.myId || !next)) return;
    end();
    const moved = person !== undefined;
    person = next;
    if (!next) return;
    const profile = next;
    const store = personStore(app, s.host, s.clock, profile);
    if (!store) return;
    const mine = () => checkCompanies(app, profile);
    const may = inTest ? () => Promise.resolve(true) : firewallAsksNobody();
    const claims = new Claims(store);
    const loads = new Loads(store, () => s.clock.now(), changed);
    // Only companies of this very profile can say so. With any other among them, or one that cannot be read, the person is asked.
    // Without a company yet, the user who was just made here is alone by his own word.
    const begins = (soon = false): boolean => {
      if (kind !== 'electron') return false;
      let home: ReturnType<typeof homeHere>;
      try { home = homeHere(app); } catch { return false; } // not known just now: nothing begins by itself
      if (home) return home.begin === 'new' && !!home.name;
      const { companies, incomplete } = mine();
      return !incomplete && alone(companies.filter(({ entry }) => !entry.home).map(({ folder, whose }) => (whose === profile ? besideIn(folder) : undefined)), soon);
    };
    const nearFind: NonNullable<MyIdDeps['nearFind']> = (to, found, place) => nearFor(to, { timers, may, port: NEAR_PORT, targets: inTest ? () => ['127.0.0.1'] : broadcastAddresses, ...(inTest ? { bind: '127.0.0.1' } : {}), ...start.near }, found, place);
    const friends = s.friends = new Friends({
      store, bus: s.bus, clock: s.clock, timers, log: s.log, host: s.host, near: nearFind, name: () => personName(s), call: (call, input) => own.friend(call, input), lookMs,
      ...(start.finding ? { finding: start.finding } : {}), ...(start.pairing ? { pairing: start.pairing } : {}),
    });
    const myId = s.myId = new MyIdService({
      friends,
      warn: (from, given) => {
        const tried = claims.warn(from, given);
        if (tried) changed();
        return tried;
      },
      store, clock: s.clock, timers, log: s.log, ...(start.finding ? { finding: start.finding, relays: start.relays ?? { stun: () => rtcStun(s.settings.get().devices) } } : {}), ...(start.pairing ? { pairing: start.pairing } : {}), host: s.host, company, card, changed, kinds: own.kinds,
      alone: () => begins(),
      linked: (is) => {
        if (is !== 'in' && is !== 'ask') return {};
        const said = mine().companies.flatMap(({ entry, folder, whose }) => (!entry.home && whose === profile ? besideIn(folder) ?? [] : []));
        const twin = said.find((one) => one.twin)?.twin;
        if (is === 'in') return twin ? { twin } : {};
        const there = said.find((one) => one.there);
        if (!there && begins(true)) return said.some((one) => one.asks) ? { from: {} } : {}; // it waits for nobody, it only asks first
        const from = there ?? said.find((one) => one.from) ?? said.find((one) => one.asks);
        return from ? { from: { ...(from.from ? { name: from.from } : {}), ...(from.there ? { there: true } : {}) } } : {};
      },
      home: () => { const home = homeHere(app); return home ? { home } : {}; },
      companies: () => {
        const count = mine().companies.filter(({ entry, whose }) => !entry.home && whose === profile).length;
        return homeHere(app) ? count : Math.max(1, count);
      },
      profiles: () => {
        const { companies, incomplete } = mine();
        // A user without a company said who he is himself; the other profiles of this PC are not his to answer for.
        if (homeHere(app)) return incomplete === 'current' ? { incomplete } : {};
        if (incomplete) return { incomplete };
        try {
          const others = [...new Set(companies.map(({ whose }) => whose))].filter((id) => id !== profile && hasOne(id));
          return others.length ? { others } : {};
        } catch { return { incomplete: 'other' }; }
      },
      near: (hear) => new Near({ clock: s.clock, timers, may, ...(inTest ? { bind: '127.0.0.1', targets: () => ['127.0.0.1'] } : {}), ...start.near }, hear),
      nearFind,
      relay: { ...(process.env.WORKFORCE_TEST_DATA ? { url: NOWHERE } : {}), door: start.door, ...start.relay }, // also where a test may use the network
    });
    own.attach({ app, timers, look: () => store.look(), blocks: (key) => claims.blocks(key), kept: () => myId.kept(), links: () => myId.links, letIn: (word) => myId.letIn(word), friend: (call, input) => friends.do(call, input), ...(start.call ? { call: start.call } : {}) });
    s.clipboard = startClipboard(s, own, store.notes, lookMs);
    if (!homeHere(app)) {
      s.myIdLinked = new Linked({
        db: s.db, numbers: () => s.numbers, timers, log: s.log, look: () => store.look(), own, myId, card, begins: () => begins(true),
        ...(start.mesh ? { mesh: start.mesh } : {}),
        companies: () => mine().companies.flatMap(({ entry, folder, whose }) => (!entry.home && whose === profile ? heldKey(folder) ?? [] : [])),
        changed: () => { say(); void myId.start(); changed(); },
      });
      say();
    }
    s.personCompanies = new PersonCompanies({ own, timers, store, loads, myId, app, person: person!, ...(start.identity ? { identity: start.identity } : {}) });
    s.loadHolder = new LoadHolder({
      app, person: person!, own, store, myId, companies: s.personCompanies, claims, loads, timers, changed, log: s.log,
      name: () => card().name, now: () => s.clock.now(), ...(start.call ? { call: start.call } : {}),
      open: async (id) => s.host.openCompany!({ id, background: true }),
    });
    // 3.1.37: a phone of this person that cannot host a company asks this PC for one. Its own line proves both.
    const asked = new AskedCompanies({ app, log: s.log, person: () => (belongs(app, profile) ? profile : undefined), open: async (id) => s.host.openCompany!({ id, background: true }) });
    offAsked = own.on('create', ({ from, body, ask }): Answer => (ask && own.trusts(from) && !claims.blocks(from) ? asked.ask(body) : { no: 'refused' }));
    s.loadTap = new Tap({
      own, timers, store, myId, companies: s.personCompanies, person: person!, now: () => s.clock.now(),
      follow: {
        app, db: s.db, log: s.log, ownKey: () => heldKey(app.dataDir) ?? undefined,
        open: (input) => s.host.openCompany!(input), remove: (input) => s.host.removeCompany!(input),
        mesh: async () => { throw new Error('Not a company line.'); },
        ...(start.call ? { call: start.call } : {}),
      },
    });
    watched = store.notes;
    watchFile(watched, { persistent: false, interval: lookMs }, onNotes);
    void myId.start();
    s.myIdLinked?.wake();
    if (moved) changed(); // what stood on the screen was the other profile's
  };

  for (const tool of [addMine(), removeMine(), loadMine(), clipboardRead()]) s.tools.register(tool);
  say();
  follow();
  const offs = [s.bus.on('numbers.changed', onDevices), s.bus.on('device.upserted', onDevices), s.bus.on('link.up', () => s.myIdLinked?.wake())];
  start.mesh?.register(LINKED, async (given, from) => {
    const key = new DevicesRepo(s.db).get(from)?.publicKey;
    if (!key || !s.myIdLinked) throw new WorkforceError('unavailable', 'My ID is not ready here.');
    return s.myIdLinked.hear(key, given);
  }, ['ceo']);
  const binding = bindingFile(app.dataDir);
  watchFile(binding, { persistent: false, interval: lookMs }, follow);
  return {
    wake: () => s.myId?.wake(),
    stop: () => {
      for (const off of offs) off();
      unwatchFile(binding, follow);
      if (settling !== undefined) timers.clear(settling);
      own.close();
      end();
    },
  };
}

/** The person's own name, as a friend reads it; without one, what they call this PC. */
function personName(s: RuntimeServices): string {
  try { const name = localProfile(s.host.app)?.name.trim(); if (name) return name; } catch { /* the PC's own */ }
  return ownName(s);
}

/** What the person calls this PC, as its company knows it. */
function ownName(s: RuntimeServices): string {
  try {
    const self = s.numbers?.self();
    const name = (self && s.numbers?.device(self.device)?.name) || s.devices.self().name;
    if (name) return name;
  } catch { /* the computer's own */ }
  return os.hostname();
}
