// A tap on an own line can be for this company or a resting one. Each decides with its own local lists.
// Owns: the holder's two ends of the ticket, reminders and the lifetime of a load. Never: joins by code.

import { createHash } from 'node:crypto';
import type { WorkforceError } from '../../../shared/errors.ts';
import { UNNAMED_COMPANY } from '../../../shared/model/companies.ts';
import type { MyLoads } from '../../../shared/model/my-id.ts';
import { standingOf } from '../../../shared/person/index.ts';
import type { Logger } from '../../contracts.ts';
import type { Timers } from '../../flow/timers.ts';
import { heldKey } from '../../remote/company-keys.ts';
import { startCompany } from '../../remote/follow-lock.ts';
import type { Request } from '../../remote/give-load.ts';
import type { No } from '../../remote/load-check.ts';
import type { RemoteService } from '../../remote/service.ts';
import { callCompany, companyFolder, companyAnswers, notThere } from '../../root/companies.ts';
import { companiesOfUser } from '../../root/local-users.ts';
import { FRESH_MS, type OwnDevices } from '../own-devices.ts';
import { onlyAPress, type Press } from '../own-screen.ts';
import type { MyIdService } from '../service.ts';
import type { PersonStore } from '../store.ts';
import { loadText, type Load } from './ask.ts';
import type { Claims } from './claims.ts';
import { Hand, type Given, type Handed, type Place } from './hand.ts';
import type { Loads } from './loads.ts';
import { belongs, currentHere, loadingHere, type App } from './rows.ts';
import type { PersonCompanies } from './start.ts';
import { denied, Tickets } from './tickets.ts';

declare module '../../contracts.ts' {
  interface RuntimeServices { loadHolder?: LoadHolder }
}

interface Home {
  app: App; person: string; own: OwnDevices; store: PersonStore; myId: MyIdService;
  companies: PersonCompanies; claims: Claims; loads: Loads; timers: Timers;
  now(): number; changed(): void; name(): string; log: Logger;
  open(id: string | null): Promise<unknown>;
  call?: typeof callCompany;
}

const UNDO_MS = 90_000;
const shown = (text: string | undefined, none: string): string => text?.trim().slice(0, 80) || none;
const short = (text: string): string => createHash('sha256').update(text).digest('base64url').slice(0, 22);
/** The asker picks its request id, so the notice takes its own from all that was signed: an id used again hides no add. */
const noticeId = (load: Load): string => short(loadText(load));
/** The call reached no company, or the company refused it: only before it writes a place, or once it took that back (give-load.ts). */
const wroteNone = (error: unknown): boolean => notThere(error) || (error as WorkforceError | undefined)?.code === 'forbidden';

export class LoadHolder {
  readonly #home: Home;
  readonly #tickets = new Tickets();
  readonly #undos = new Tickets<() => void>();
  readonly #hand: Hand;
  readonly #off: () => void;
  #closed = false;

  constructor(home: Home) {
    this.#home = home;
    const { timers, store, companies, own, claims, myId } = home;
    this.#hand = new Hand({
      timers, log: home.log, me: () => store.look().me, hold: () => myId.holdLoad(),
      nonce: (peer) => companies.nonce(peer), trusts: (peer) => own.trusts(peer), claim: (peer) => claims.blocks(peer),
      fresh: async (peer) => {
        const links = myId.links;
        if (!links) return denied();
        return links.refresh(FRESH_MS, peer, true); // only this speaker; never reuse an earlier round
      },
      give: (load, current, full, place) => this.#give(load, current, full, place),
      reserve: (load) => companies.reserve(load.tie),
      remember: (load) => companies.remember(load.tie),
      send: (peer, kind, body) => myId.links?.send(peer, kind, body) ?? false,
      notice: (load, label, silent) => this.#notice(load, label, silent),
      end: (load, stands) => home.loads.end(noticeId(load), stands),
      settle: (load) => home.loads.settle(noticeId(load)),
    });
    const load = own.on('load', (message) => this.#hand.hear(message));
    const taken = own.on('load.taken', (message) => this.#hand.taken(message));
    this.#off = () => { load(); taken(); };
  }

  stop(): void {
    this.#closed = true;
    this.#off();
    this.#tickets.clear();
    this.#hand.stop();
  }

  #find(company: string) {
    const { app, person } = this.#home;
    const entries = companiesOfUser(app);
    const here = entries.find((entry) => entry.current);
    const target = entries.map((entry) => ({ ...entry, dir: companyFolder(app, entry.id)! }))
      .find(({ dir }) => currentHere({ ...app, dataDir: dir }, person) === company);
    // A company that is just starting can hold its file for a moment: then nobody knows yet that it is not here.
    return { here, target, unread: !target && entries.some(({ id }) => heldKey(companyFolder(app, id)!) === null) };
  }

  async #give(ask: Load, current: () => boolean, full: boolean, place: Place): Promise<No | Handed> {
    const { app, person, open, call = callCompany } = this.#home;
    const { here, target, unread } = this.#find(ask.company);
    if (!here || !target || !belongs(app, person)) return { reason: unread ? 'busy' : 'gone' };
    const { dir, folder, id, label } = target;
    await startCompany(dir, { runs: companyAnswers, open: () => open(id), stopping: () => !current() });
    const wanted = () => current() && belongs(app, person) && currentHere({ ...app, dataDir: dir }, person) === ask.company;
    if (!wanted()) return { reason: 'busy' }; // on this same line only the company itself is not ready yet
    if (!full && !await place.begin(label)) return { reason: 'busy' }; // nothing is written yet: another device may give it
    const { ticket, taken } = this.#tickets.offer(folder, { ask, n: ask.n, peer: ask.person, ...(full ? { full } : {}) }, wanted);
    try {
      const answer = await call(dir, 'profiles.handOver', { ticket, folder: here.folder }, { timeoutMs: 60_000 })
        .catch((error: unknown) => { if (wroteNone(error)) place.none(); throw error; }) as No | Given;
      if (!answer || typeof answer !== 'object') return denied();
      if ('reason' in answer) return answer;
      if (!taken() || !answer.holder || !answer.grant || typeof answer.grant !== 'object') return denied();
      const { holder, grant, undo } = answer;
      return { holder, grant, ...(undo ? { undo: () => call(dir, 'profiles.undoLoad', { ticket: undo, folder: here.folder }, { timeoutMs: 15_000 }) } : {}) };
    } finally { this.#tickets.forget(ticket); }
  }

  take(ticket: string, folder: string): Request { return this.#tickets.take(ticket, folder); }
  undo(ticket: string, folder: string): void { this.#undos.use(ticket, folder, (remove) => remove()); }

  /** In the company's own process. Even a call to ourselves comes back for a one-use ticket. */
  async admit(remote: Pick<RemoteService, 'keyReady'> & Partial<Pick<RemoteService, 'handOver'>>, ticket: string, folder: string): Promise<No | Given> {
    const { app, person, store, claims, companies, timers, call = callCompany } = this.#home;
    if (this.#closed || !remote.handOver || !belongs(app, person)) return denied();
    if (loadingHere(app.dataDir)) return { reason: 'loading' };
    if (!await remote.keyReady()) return { reason: 'busy' };
    const entries = companiesOfUser(app);
    const here = entries.find((entry) => entry.current);
    const issuer = entries.find((entry) => entry.folder === folder);
    const dir = issuer && companyFolder(app, issuer.id);
    if (!here || !dir || !belongs({ ...app, dataDir: dir }, person)) return denied();
    // Nothing is written yet, and the other company is to know it.
    const request = await call(dir, 'profiles.takeLoad', { ticket, folder: here.folder }, { timeoutMs: 15_000 }).catch(denied) as Request;
    if (!request?.ask || typeof request.peer !== 'string' || typeof request.n !== 'string') return denied();
    const { ask, peer } = request;
    return remote.handOver({
      request,
      read: () => {
        const company = currentHere(app, person);
        const { is, list, me } = store.look();
        if (this.#closed || !company || !me || is !== 'in' || !list || !belongs({ ...app, dataDir: dir }, person)) return;
        return { company, me, list, claim: claims.blocks(peer), ties: companies.ties(company) };
      },
      undoIfRemoved: (row, remove) => {
        // `remove` finds the very row it wrote (give-load.ts), so nothing here asks for the company: its file may be busy just now.
        const allowed = () => {
          const { me, is, list } = store.look();
          return row.key === ask.device && is === 'in' && me === ask.holder && !!list &&
            (!standingOf(list).in.has(peer) || claims.waiting().some(({ key }) => key === peer));
        };
        const undo = this.#undos.keep(folder, remove, allowed);
        timers.set(() => this.#undos.forget(undo), UNDO_MS);
        return undo;
      },
    });
  }

  #notice(load: Load, label: string, silent: string[]): boolean {
    const { myId, name, loads, now } = this.#home;
    const { cards } = myId.kept();
    return loads.note({
      id: noticeId(load), holder: load.holder, person: load.person, at: now(), key: short(load.company), name: load.name,
      company: shown(label, UNNAMED_COMPANY), on: shown(name(), 'Another device'),
      silent: silent.map((key) => shown(cards[key]?.name, 'Another device')),
      ...(load.agent ? { agent: load.agent } : {}),
      unconfirmed: true, way: true,
    });
  }

  view(): MyLoads {
    const { app, person, store, claims, loads } = this.#home;
    if (this.#closed || !belongs(app, person) || store.look().is !== 'in') return { loads: [], waiting: [] };
    const older = this.#home.companies.older();
    const { cards } = this.#home.myId.kept();
    const waiting = claims.waiting().map(({ key, by }) => ({ key, by, ...(cards[by]?.name ? { byName: cards[by]?.name } : {}) }));
    return { loads: loads.all(), waiting, ...(older.length ? { older } : {}) };
  }

  mine(key: string, by: string, press: Press): boolean {
    onlyAPress(press);
    const { app, person, myId, claims, changed } = this.#home;
    if (press.agent || this.#closed || !myId.links || !belongs(app, person) || !claims.mine(key, by)) return false;
    changed();
    return true;
  }
}
