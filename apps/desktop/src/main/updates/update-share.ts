// One update service for all of this person's companies on a PC. Each company runs its own app process, but the install and
// its download folder are one: the company that owns the link (update-link.ts) runs the real updater; every other one shows
// the owner's state and hands it its clicks. An install drains every running company first and closes them together; one
// that cannot stop now, or that the person quits meanwhile, brings the others back. An owner that goes is replaced, and a
// click it did not finish goes on. The install is one for all, so its channel is too: betas when any running company asks
// for them (each says so on connecting and when its switch changes), not whichever company happens to own the updates.
// Owns: the words between the companies, whose state shows here, the common drain and its way back. Never: checks or
// downloads by itself (update-service.ts), what a drain does (updates-wiring.ts), a path or address to another company.

import type { UpdateState } from '../../shared/model/system.ts';
import { timersOf, type TimerHooks } from '../timers.ts';
import type { GateInput } from './restart-gate.ts';
import { openUpdateLink, type LinkMessage, type LinkPeer, type UpdateLink } from './update-link.ts';
import type { UpdateService } from './update-service.ts';
import { InstallRefused } from './updater.ts';

/** A company that does not say in this time whether it may restart counts as busy; the gate asks again. */
export const FACTS_WAIT_MS = 3_000;
/** A company that has not stopped its work by then refuses the install. */
export const DRAIN_WAIT_MS = 60_000;
/** A check the owner does not answer. */
const CHECK_WAIT_MS = 60_000;
/** While an install runs on this PC a new owner looks again this often. */
const INSTALLING_RECHECK_MS = 5_000;

export type HostFacts = Pick<GateInput, 'rendererReady' | 'idleSeconds' | 'runtimeReady' | 'personBusy'>;

/** What one company brings (updates-wiring.ts DesktopUpdates). */
export interface ShareHost extends TimerHooks {
  address: string;
  /** null: the first company, started without an argument. */
  companyId: string | null;
  /** The company's name, for a text that says who holds the update back. */
  company(): string;
  /** This company's person wants beta versions (preferences.betaVersions). */
  beta(): boolean;
  service: UpdateService;
  facts(): Promise<HostFacts>;
  /** Asks this company's window alone whether a restart loses nothing there; rejects with the reason. Stops no work. */
  windowReady(): Promise<void>;
  /** Stops this company's work, its window asked first unless it just said yes (`asked`). */
  drain(to?: string, asked?: boolean): Promise<void>;
  /** Takes a drain back; false: nothing was held. */
  resume(): boolean;
  /** Closes this drained company for the install. */
  quit(): void;
  /** An install runs on this PC right now (its lock folder is fresh): nobody touches the download. */
  installing(): boolean;
  show(state: UpdateState): void;
  log(line: string): void;
}

interface Answer { gone?: true; error?: string; wanting?: boolean; facts?: HostFacts }
interface Round { to: string | undefined; by: LinkPeer | undefined; asked: Set<LinkPeer>; answers: Promise<string | undefined>[] }

const text = (value: unknown, max = 300): string | undefined => (typeof value === 'string' && value ? value.slice(0, max) : undefined);
const said = (error: unknown) => text((error as Error | undefined)?.message) ?? 'It could not stop its work.';

export class UpdateShare {
  private readonly host: ShareHost;
  private link: UpdateLink | undefined;
  private owns = false;
  /** The owner's first check is armed (not while an install runs). */
  private begun = false;
  private owner: LinkPeer | undefined;
  /** The owner's state as shown here; a company that takes over keeps it until its own service says something. */
  private mirrored: UpdateState | undefined;
  /** Pressed here and not finished by an owner yet. */
  private wanted = false;
  private asking = 0;
  private held: 'no' | 'draining' | 'taken-back' | 'drained' = 'no';
  private round: Round | undefined;
  /** This company's own stop, while it runs. */
  private draining: Promise<void> | undefined;
  private readonly companies = new Map<LinkPeer, { id: string | null; name: string; beta: boolean }>();
  private loading = false; // a company that wanted betas closed while the beta downloaded: it is kept (betas, gone, changed)
  private readonly open = new Map<number, { peer: LinkPeer; done(answer: Answer): void }>();
  private ids = 0;
  private left = false;
  /** The company whose click this install answers: it opens in front afterwards. undefined: this one. */
  private reopen: { id: string | null } | undefined;

  constructor(host: ShareHost) { this.host = host; }

  start(): void {
    this.link = openUpdateLink({
      address: this.host.address,
      onOwn: () => this.own(),
      onFollow: (owner) => this.follow(owner),
      onLost: () => this.lost(),
      onGone: (peer) => this.gone(peer),
      onMessage: (message, from) => { if (!this.left) this.take(message, from); },
      log: this.host.log,
      setTimer: this.host.setTimer,
      clearTimer: this.host.clearTimer,
    });
  }

  /** This company quits. `installing`: for the drained install, so the others go with it. */
  leave(installing: boolean): void {
    if (this.left) return;
    if (installing) this.others({ t: this.owns ? 'quit' : 'quit-all' });
    this.left = true;
    for (const { done } of [...this.open.values()]) done({ gone: true });
    // For an install the line stays until the process ends, so no company takes the updates over before that.
    if (!installing) this.link?.dispose();
  }

  get state(): UpdateState {
    return this.mirrored ?? this.host.service.state;
  }

  /** The company to open in front after the install. */
  get reopens(): string | null { return this.reopen ? this.reopen.id : this.host.companyId; }

  /** The service here changed: only an owner's does, and all show it. */
  changed(state: UpdateState): void {
    if (!this.owns) return;
    // The beta of a company that closed meanwhile is kept until it is installed; it ends with the download (update-service.ts download asks after it ended).
    if (state.status !== 'downloading' && state.status !== 'downloaded' && state.status !== 'installing') this.loading = false;
    this.mirrored = undefined;
    this.host.show(state);
    this.others({ t: 'state', state, wanting: this.wanting });
  }

  /** A pressed Update the owner still has to carry through. */
  private get wanting(): boolean { return this.wanted || this.host.service.wanting; }

  /** The owner's side of a click. One on an offer (`offered`) that it has not found itself yet, because it just took over, looks first and goes on. */
  private press(offered: boolean): Promise<UpdateState> {
    const { service } = this.host;
    return offered && !service.state.availableVersion ? service.want() : service.apply();
  }

  async apply(): Promise<UpdateState> {
    if (this.owns && this.begun) {
      this.reopen = undefined;
      await this.press(!!this.mirrored?.availableVersion);
      return this.state;
    }
    this.wanted = true;
    if (!this.owner) return this.state; // between two owners: the next one gets it
    this.asking += 1;
    const answer = await this.ask(this.owner, { t: 'apply', offered: !!this.mirrored?.availableVersion }).finally(() => { this.asking -= 1; });
    if (answer.gone) return this.state;
    this.wanted = answer.wanting === true;
    if (answer.error) throw new Error(answer.error);
    return this.state;
  }

  async check(): Promise<UpdateState> { return this.pass('check', () => this.host.service.check()); }
  async download(): Promise<UpdateState> { return this.pass('download', () => this.host.service.download()); }
  private async pass(verb: 'check' | 'download', here: () => Promise<UpdateState>): Promise<UpdateState> {
    if (this.owns) await here();
    else if (this.owner) await this.ask(this.owner, { t: verb }, CHECK_WAIT_MS);
    return this.state;
  }

  focused(): Promise<unknown> | undefined { if (this.owns) return this.host.service.focused(); this.tell({ t: 'focused' }); }
  /** The beta switch changed here: the owner checks on the PC's channel again, a follower tells the owner. */
  channelChanged(): void { if (this.owns) void this.host.service.channelChanged().catch(() => {}); else this.tell({ t: 'beta', beta: this.host.beta() }); }
  /** The channel the owner checks this PC's updates on (update-service.ts beta): betas when any running company wants them, or one that closed while its beta loaded (`loading`). */
  betas(): boolean { return this.host.beta() || this.loading || [...this.companies.values()].some((company) => company.beta); }
  resumed(): void { if (this.owns) this.host.service.resumed(); }
  evaluateRestart(): Promise<void> | undefined { if (this.owns) return this.host.service.evaluateRestart(); this.tell({ t: 'reevaluate' }); }
  siblingVersion(version: string): void { if (this.owns) this.host.service.siblingVersion(version); else this.tell({ t: 'sibling', version }); }
  // Said to the own service as well: it knows when this company owns the updates later.
  installFailed(version: string): void { this.host.service.installFailed(version); this.tell({ t: 'failed', version }); }
  defer(): UpdateState { this.host.service.defer(); this.tell({ t: 'defer' }); return this.state; }

  /** May every running company restart now? */
  async facts(): Promise<HostFacts> {
    const asked = [...(this.link?.peers ?? [])].map(async (peer) => {
      const answer = await this.ask(peer, { t: 'facts' }, FACTS_WAIT_MS);
      return answer.gone ? undefined : answer.facts ?? { rendererReady: true, idleSeconds: 0, runtimeReady: false, personBusy: false };
    });
    const all = [await this.host.facts(), ...(await Promise.all(asked)).filter((facts) => facts !== undefined)];
    return {
      rendererReady: all.every((facts) => facts.rendererReady), idleSeconds: Math.min(...all.map((facts) => facts.idleSeconds)),
      runtimeReady: all.every((facts) => facts.runtimeReady), personBusy: all.some((facts) => facts.personBusy),
    };
  }

  /** Stops the work of every running company, or throws with the one that could not (the caller then calls resumeAll). */
  async drainAll(to?: string): Promise<void> {
    if (this.owns) return this.drainRound(to, undefined);
    if (!this.owner) return this.drainHere(to);
    const [here, there] = await Promise.all([this.drainHere(to).then(() => undefined, said), this.ask(this.owner, { t: 'drain-all', to }, DRAIN_WAIT_MS + FACTS_WAIT_MS)]);
    if (here) throw this.refusal(this.host.company(), here);
    if (there.error) throw new InstallRefused(there.error, 'retry');
    if (there.gone) throw new InstallRefused('Another company closed in the middle of the preparation. Please try again.', 'retry'); // the others take their work back
  }

  /** Stops this company's work, one stop at a time: asked again while it runs, it is the same one, and a call-off before that no longer holds. */
  private drainHere(to?: string, asked = false): Promise<void> {
    if (this.held === 'taken-back') this.held = 'no';
    return this.draining ??= this.host.drain(to, asked).finally(() => { this.draining = undefined; });
  }

  private async drainRound(to: string | undefined, by: LinkPeer | undefined): Promise<void> {
    if (this.round) throw new InstallRefused('Another update is being installed right now.', 'retry');
    const round: Round = { to, by, asked: new Set(by ? [by] : []), answers: [] };
    this.round = round;
    // The owner's window first: its no must not cost the other companies' agents their turns.
    const no = await this.host.windowReady().then(() => undefined, (error: unknown) => this.refusal(this.host.company(), said(error)));
    if (this.left || this.round !== round) throw new InstallRefused('The update was called off.', 'retry');
    if (no) { if (by) this.resumeAll(by); throw no; }
    round.answers.push(this.drainHere(to, true).then(() => undefined, (error: unknown) => this.refusal(this.host.company(), said(error)).message));
    for (const peer of this.link?.peers ?? []) this.askDrain(round, peer);
    let refused: string | undefined;
    for (let next = 0; next < round.answers.length; next += 1) refused ??= await round.answers[next]; // one that starts meanwhile joins (hello)
    if (this.left || this.round !== round) { // called off while this company still stopped, or it quits
      if (!this.round) this.host.resume();
      throw new InstallRefused('The update was called off.', 'retry');
    }
    if (refused) { if (by) this.resumeAll(by); throw new InstallRefused(refused, 'retry'); }
  }

  private askDrain(round: Round, peer: LinkPeer): void {
    if (round.asked.has(peer)) return;
    round.asked.add(peer);
    round.answers.push(this.ask(peer, { t: 'drain', to: round.to }, DRAIN_WAIT_MS)
      .then((answer) => (answer.error ? this.refusal(this.companies.get(peer)?.name, answer.error).message : undefined)));
  }

  private refusal(company: string | undefined, why: string): InstallRefused {
    return new InstallRefused(`The update waits: ${company ? `“${company}”` : 'another company'} cannot restart now. ${why}`, 'retry');
  }

  /** Every company takes its work back. A drain another company asked for (`by`) is not this one's to end. */
  resumeAll(by?: LinkPeer): boolean {
    if (this.round && this.round.by !== by) return false;
    this.round = undefined;
    this.reopen = undefined;
    this.others({ t: this.owns ? 'resume' : 'resume-all' });
    return this.draining ? false : this.host.resume(); // one that still stops takes its work back once it has (drainRound)
  }

  // ── the two roles ──

  private own(): void {
    this.owns = true;
    const later = this.mirrored !== undefined;
    const begin = () => {
      if (this.left) return;
      if (this.host.installing()) { timersOf(this.host).set(begin, INSTALLING_RECHECK_MS); return; }
      this.begun = true;
      this.host.service.start(later ? 0 : undefined);
      if (this.wanted) { this.wanted = false; void this.host.service.want().catch(() => {}); }
    };
    begin();
  }

  private follow(owner: LinkPeer): void {
    this.owner = owner;
    owner.send({ t: 'hello', id: this.host.companyId, company: this.host.company(), failed: this.host.service.failedHere, beta: this.host.beta() });
    if (this.wanted) void this.apply().catch(() => {});
  }

  private lost(): void {
    this.owner = undefined;
    for (const { done } of [...this.open.values()]) done({ gone: true });
    if (this.left) return;
    if (this.held === 'drained' && this.host.installing()) { this.host.quit(); return; } // it went for the install before it could say so
    this.takeBack();
    // No frozen "downloading 40 %": what is known stays offered until the next owner says more.
    const known = this.mirrored?.availableVersion;
    if (!this.mirrored) return;
    const { version, automaticInstall, downloadURL, needsPassword } = this.mirrored;
    this.mirror({ status: known ? 'available' : 'idle', version, percent: 0, automaticInstall, ...(downloadURL ? { downloadURL } : {}), ...(needsPassword ? { needsPassword } : {}), ...(known ? { availableVersion: known } : {}) });
  }

  private gone(peer: LinkPeer): void {
    if (this.owns && this.companies.get(peer)?.beta && this.host.service.state.status === 'downloading') this.loading = true;
    this.companies.delete(peer);
    for (const { peer: asked, done } of [...this.open.values()]) if (asked === peer) done({ gone: true });
    if (this.left) return;
    if (this.round?.by === peer) { if (this.host.installing()) this.quitAll(peer); else this.resumeAll(peer); }
    void this.evaluateRestart()?.catch(() => {});
  }

  /**
   * A company's beta wish came or changed: a new channel for the PC is checked at once. A follower that closes changes the next
   * check only, and the beta it was downloading is kept (`loading`). When the owner closes, the next owner checks on the channel
   * of the companies still running.
   */
  private wish(from: LinkPeer, beta: boolean): void {
    const company = this.companies.get(from);
    if (!company || company.beta === beta) return;
    const before = this.betas();
    company.beta = beta;
    if (this.betas() !== before) void this.host.service.channelChanged().catch(() => {});
  }

  private mirror(state: UpdateState): void {
    this.mirrored = { ...state, version: this.host.service.state.version };
    this.host.show(this.mirrored);
  }

  private takeBack(): void {
    if (this.held === 'draining') this.held = 'taken-back';
    if (this.held === 'drained') { this.held = 'no'; this.host.resume(); }
  }

  private quitAll(except: LinkPeer): void {
    for (const peer of this.link?.peers ?? []) if (peer !== except) peer.send({ t: 'quit' });
    this.host.quit();
  }

  // ── messages ──

  private take(message: LinkMessage, from: LinkPeer): void {
    if (message.t === 'reply') { this.open.get(Number(message.id))?.done(message as Answer); return; }
    if (this.owns) this.fromCompany(message, from); else this.fromOwner(message, from);
  }

  private fromCompany(message: LinkMessage, from: LinkPeer): void {
    const { service } = this.host;
    const version = text(message.version, 40);
    const reply = (work: Promise<unknown>) => void work.then(() => ({}), (error: unknown) => ({ error: said(error) }))
      .then((answer) => from.send({ ...answer, t: 'reply', id: message.id, wanting: this.wanting }));
    switch (message.t) {
      case 'hello': {
        this.companies.set(from, { id: text(message.id, 80) ?? null, name: text(message.company, 80) ?? '', beta: false });
        const failed = text(message.failed, 40);
        if (failed) service.installFailed(failed);
        from.send({ t: 'state', state: this.state, wanting: this.wanting });
        if (this.round) this.askDrain(this.round, from);
        this.wish(from, message.beta === true);
        return;
      }
      case 'beta': this.wish(from, message.beta === true); return;
      case 'apply':
        this.reopen = this.companies.get(from);
        if (!this.begun) { this.wanted = true; reply(Promise.resolve()); return; }
        reply(this.press(message.offered === true));
        return;
      case 'check': reply(service.check()); return;
      case 'download': reply(service.download()); return;
      case 'defer': service.defer(); return;
      case 'focused': void service.focused().catch(() => {}); return;
      case 'reevaluate': void service.evaluateRestart().catch(() => {}); return;
      case 'sibling': if (version) service.siblingVersion(version); return;
      case 'failed': if (version) service.installFailed(version); return;
      case 'drain-all': reply(this.drainRound(text(message.to, 40), from)); return;
      case 'resume-all': if (this.round?.by === from) this.resumeAll(from); return;
      case 'quit-all': if (this.round?.by === from) this.quitAll(from); return;
      default: // a word of a newer version
    }
  }

  private fromOwner(message: LinkMessage, owner: LinkPeer): void {
    const reply = (answer: Answer) => owner.send({ ...answer, t: 'reply', id: message.id });
    switch (message.t) {
      case 'state': {
        const state = message.state as UpdateState | undefined;
        if (typeof state?.status !== 'string') return;
        if (message.wanting !== true && !this.asking) this.wanted = false;
        this.mirror(state);
        return;
      }
      case 'facts': void this.host.facts().then((facts) => reply({ facts }), () => reply({})); return;
      case 'drain':
        this.held = 'draining';
        void this.drainHere(text(message.to, 40)).then(() => {
          if (this.held === 'taken-back') { this.held = 'drained'; this.takeBack(); }
          if (this.held === 'draining') this.held = 'drained';
          reply(this.held === 'drained' ? {} : { error: 'The update was called off.' });
        }, (error: unknown) => { this.held = 'no'; this.host.resume(); reply({ error: said(error) }); });
        return;
      case 'resume': this.takeBack(); return;
      case 'quit': if (this.held === 'drained') this.host.quit(); return;
      default: // a word of a newer version
    }
  }

  private tell(message: LinkMessage): void { this.owner?.send(message); }
  /** To every company this one speaks to: an owner's followers, or a follower's owner. */
  private others(message: LinkMessage): void {
    if (!this.owns) { this.tell(message); return; }
    for (const peer of this.link?.peers ?? []) peer.send(message);
  }

  /** One question: its answer, `{}` when none came in `ms`, `gone` when the other company went. */
  private ask(peer: LinkPeer, message: LinkMessage, ms?: number): Promise<Answer> {
    const id = (this.ids += 1);
    const timers = timersOf(this.host);
    return new Promise((resolve) => {
      const late = ms === undefined ? undefined : timers.set(() => done(message.t.startsWith('drain') ? { error: 'It did not answer in time.' } : {}), ms);
      const done = (answer: Answer) => {
        if (!this.open.delete(id)) return;
        if (late !== undefined) timers.clear(late);
        resolve(answer);
      };
      this.open.set(id, { peer, done });
      peer.send({ ...message, id });
    });
  }
}
