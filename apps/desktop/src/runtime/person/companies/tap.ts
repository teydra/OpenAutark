// One local press, one company. Only followCompany may create or replace the folder.
// A new speaker can continue a recent press, never start one from another device's words.
// Owns: the press from this window to its result. Never: answers another device or joins by code.
import { followMarkAt, loadingOf, type FollowMark } from '../../../host/company-loading.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import type { MyLoadNo, MyLoadResult } from '../../../shared/model/my-id.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { Timers } from '../../flow/timers.ts';
import { ADD_MS } from '../../remote/company-offers.ts';
import { lockFree, lockOf } from '../../remote/follow-lock.ts';
import { retryOf } from '../../remote/load-rows.ts';
import { followCompany, NOT_ADDED, type FollowDeps } from '../../remote/profile-pc.ts';
import { companyFolder, listCompanies } from '../../root/companies.ts';
import type { OwnDevices } from '../own-devices.ts';
import { onlyAPress, type Press } from '../own-screen.ts';
import type { MyIdService } from '../service.ts';
import type { PersonStore } from '../store.ts';
import { Answers } from './answers.ts';
import { signLoad } from './ask.ts';
import { belongs } from './rows.ts';
import type { PersonCompanies } from './start.ts';
import { finishTie } from './ties.ts';

declare module '../../contracts.ts' { interface RuntimeServices { loadTap?: Tap } }

type Grant = NonNullable<FollowDeps['tap']>['grant'];
interface Attempt {
  key: string; holder: string; me: string; agent?: string;
  answer: { no?: MyLoadNo; silent?: true; taken?: () => void };
  current(): boolean;
}

interface Deps {
  follow: FollowDeps;
  own: Pick<OwnDevices, 'on' | 'trusts'>;
  person: string;
  store: Pick<PersonStore, 'look'>;
  myId: Pick<MyIdService, 'links' | 'forLoad' | 'holdLoad' | 'sign' | 'get'>;
  companies: Pick<PersonCompanies, 'holders' | 'theirs'>;
  timers: Timers;
  now(): number;
}

const failed = () => new WorkforceError('unavailable', NOT_ADDED);
const recent = (at: number, now: number) => now >= at && now - at < 600_000;

export class Tap {
  readonly #deps: Deps;
  readonly #answers: Answers;
  #speaker: MyIdService['links'];
  #closed = false;
  readonly #taking = new Set<string>();
  constructor(deps: Deps) {
    this.#deps = deps;
    this.#answers = new Answers(deps.own, deps.timers, deps.now);
  }

  stop(): void { this.#closed = true; this.#answers.stop(); }

  /** Once per speaker, not once per notification or reconnection. Match again under the folder lock. */
  changed(): void {
    const { myId, follow: { app }, person, store, now } = this.#deps;
    if (this.#closed || !myId.links || this.#speaker === myId.links) return;
    this.#speaker = myId.links;
    try {
      const { me } = store.look();
      if (!me || !belongs(app, person)) return;
      for (const { id, loading } of listCompanies(app)) {
        if (!id || loading !== 'asking') continue;
        const dir = companyFolder(app, id)!;
        const mark = followMarkAt(dir);
        if (!mark?.operation || this.#taking.has(mark.key) || !mark.asked || mark.person !== me || mark.stop || mark.retired ||
            mark.pressed === undefined || !recent(mark.pressed, now()) || !belongs({ ...app, dataDir: dir }, person)) continue;
        void this.#resume(mark, myId.links).catch(() => { /* the next press may try again */ });
      }
    } catch { /* do not guess at an unreadable mark */ }
  }

  async #resume(mark: FollowMark, links: MyIdService['links']): Promise<void> {
    const { myId, follow, now } = this.#deps;
    await lockFree(lockOf(follow.app.companies!.dir, mark.key), follow.time);
    if (!this.#closed && myId.links === links && recent(mark.pressed!, now())) {
      await this.#run(mark.key, mark.pressed!, mark.agent, mark);
    }
  }

  async load(key: string, press: Press): Promise<MyLoadResult> {
    onlyAPress(press);
    const { companies, myId, now } = this.#deps;
    const pressed = now();
    if (this.#closed || !companies.holders(key).length) throw failed();
    this.#taking.add(key);
    try { await myId.forLoad(press); }
    catch {
      const other = (await myId.get()).elsewhere;
      if (other) return { reason: 'window', company: other.company };
      throw failed();
    } finally { this.#taking.delete(key); }
    return this.#run(key, pressed, press.agent);
  }

  async #run(key: string, pressed: number, agent?: string, resume?: FollowMark): Promise<MyLoadResult> {
    const { companies, myId, now, store, own, person, follow } = this.#deps;
    const { app } = follow;
    const links = myId.links;
    const { me } = store.look();
    if (!me || !links || (resume && me !== resume.person)) throw failed();
    const previous = resume?.asked ?? retryOf(app, key).asked;
    const candidates = companies.holders(key).filter((d) => !resume || d.key === previous);
    const rank = ({ key, online }: (typeof candidates)[number]) => (online ? 0 : 2) + (key === previous ? 0 : 1);
    candidates.sort((a, b) => rank(a) - rank(b));
    const end = now() + ADD_MS;
    const left = () => end - now();
    const done = myId.holdLoad();
    let last: MyLoadResult | undefined;
    try {
      for (const device of candidates) {
        const holder = device.key;
        const current = () => !this.#closed && myId.links === links && store.look().me === me && own.trusts(holder) && belongs(app, person);
        if (!current() || left() < 60_000 || !resume && device.online === false && candidates.some((d) => d.online)) continue;
        const answer: Attempt['answer'] = {};
        const tap: NonNullable<FollowDeps['tap']> = {
          current, person: me, pressed, agent, resume: resume?.operation,
          close: (peer) => links.endAsk(peer),
          grant: (pc, half, signal, ms) => this.#grant({ key, holder, me, agent, answer, current }, pc, half, signal, ms),
        };
        try {
          const id = await followCompany({ ...follow, left, tap }, holder, key);
          answer.taken?.();
          return { ok: true, id, ...(loadingOf(companyFolder(app, id)!) ? { loading: true } : {}) };
        } catch (error) {
          if (!current() || (error instanceof WorkforceError && error.details?.stopped)) throw error;
          if (answer.no) {
            last = { ...answer.no, on: device.name || 'Another device' };
            if (!['gone', 'rights', 'loading', 'busy'].includes(answer.no.reason)) return last;
          } else if (answer.silent) last = undefined;
          else throw error;
        }
      }
      if (last) return last;
      throw failed();
    } finally { done(); }
  }

  async #grant(attempt: Attempt, ...[pc, half, signal, ms]: Parameters<Grant>): ReturnType<Grant> {
    const { key, holder, me, current, agent, answer } = attempt;
    const { companies, myId, timers } = this.#deps;
    const links = myId.links;
    if (!links || !current()) throw failed();
    const sign = (data: Uint8Array) => myId.sign(data);
    const tie = finishTie(half, sign);
    if (!tie || tie.device !== pc.pub || tie.ref !== pc.id || tie.company !== key || tie.person !== me) throw failed();
    let nonce: string | undefined;
    let request: string | undefined;
    const reply = await this.#answers.ask({
      holder, signal, ms,
      current: () => current() && (!nonce || nonce === companies.theirs(holder)),
      make: (id) => {
        const n = companies.theirs(holder);
        if (!n) return;
        return signLoad({
          company: key, person: me, device: pc.pub, kind: 'pc', n, id, holder,
          ref: pc.id, name: pc.name.slice(0, 60), tie, ...(agent ? { agent } : {}),
        }, sign);
      },
      send: (load) => {
        request = load.id;
        nonce = load.n;
        if (links.send(holder, 'load', load)) return true;
        nonce = undefined;
        return false;
      },
    });
    if (reply === 'silent' || reply === 'ended') {
      if (reply === 'silent' || (nonce && nonce !== companies.theirs(holder))) answer.silent = true;
      throw failed();
    }
    if (!current() || !nonce || nonce !== companies.theirs(holder)) throw failed();
    if ('reason' in reply) {
      answer.no = reply;
      return { refused: true, retire: reply.reason === 'removed' };
    }
    // The line may be at its pace for a moment. Without this word the holder tells nobody who added the company.
    let tries = 4;
    const taken = answer.taken = () => {
      try { if (!current() || nonce !== companies.theirs(holder) || links.send(holder, 'load.taken', { id: request })) return; }
      catch { /* the record is busy, and the company is already here: the next try asks again */ }
      if (--tries) timers.set(taken, 300);
    };
    return reply;
  }
}
