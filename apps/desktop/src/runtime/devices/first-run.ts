// The first run of a company folder, as the devices part sees it (split from connect.ts, 27.12.2026): when a folder counts
// as a company, what an accepted join puts into its settings, and how a start goes on with a join that broke off before
// its settings were written.
// Owns: the mark that a folder is set up, and finishing a first run after a join. Never: lets a device in, or asks one.

import { leaveHome } from '../onboarding/user-home.ts';
import type { RuntimeServices } from '../contracts.ts';
import { explicitCompanyName, type CompanyStart } from '../../shared/model/companies.ts';
import { legacyWithdrawal } from '../../host/follow-legacy.ts';
import { followMarkAt, unfinishedJoin } from '../../host/company-loading.ts';
import type { PeerMode } from '../http/peer-server.ts';
import type { JoinSetup } from '../remote/grant.ts';
import { madeToJoin } from '../root/profiles.ts';
import { systemEnvironment } from '../settings/defaults.ts';
import { KvRepo } from '../store/kv.ts';
import { zoneToTake } from './join-zone.ts';

/**
 * This device joined a company (remote/grant.ts): the company's own name becomes this folder's (profile.company) where
 * it has no real name yet, and the name proposed for my person fills an empty profile.name; the first run is done. A name
 * that is set stays here (it is the person's or the company's own; on a PC that is only their seat the company's follows,
 * company-card.ts); an empty name, or the folder name an older sender put there, changes nothing. An older "company-3" left
 * in profile.company counts as no name and is replaced. `zone`: my person's time zone, from their PC that accepted this one
 * (join-zone.ts). My name comes first: with it the values my person has in another company of this PC hold
 * (settings/shared-values.ts), and a zone picked there stays.
 */
export function joinedCompany(s: Pick<RuntimeServices, 'settings' | 'db'>, company: string, person?: string, zone?: unknown, system = systemEnvironment().timezone): void {
  s.settings.latest?.(); // a name or zone set a moment ago counts
  // A name can commit before the zone: remember that this join filled it. A later name or
  // a zone picked meanwhile still wins. Store only this bit, in the already pending step.
  const kv = new KvRepo(s.db);
  const step = kv.has('company', 'joining') ? 'joining' : 'join-setup';
  const pending = kv.get<JoinSetup>('company', step);
  const proposed = person?.trim().slice(0, 80);
  if (pending && proposed && zone && !s.settings.get().profile?.name?.trim() && !pending.namedHere) {
    kv.set('company', step, { ...pending, namedHere: true }, Date.now());
  }
  const owner = nameOwner(s, person) || (pending?.namedHere && proposed && s.settings.get().profile?.name === proposed);
  const { profile } = s.settings.get();
  const named = explicitCompanyName(profile?.company) ? '' : explicitCompanyName(company);
  // Only beside a name written here: that makes this profile the newer one. Without one the person's own arrives with the sync.
  const timezone = owner || named ? zoneToTake(zone, profile?.timezone, system) : undefined;
  if (named || timezone) s.settings.update({ profile: { ...(named ? { company: named } : {}), ...(timezone ? { timezone } : {}) } }); // one change, as before
  if (step === 'joining' || !pending || !isSetUp(s)) finishFirstRun(s);
}

/** Before finishJoin: the settings part alone, or a previous version's signed row. Never repeat admission. */
export function resumeFirstRun(s: Pick<RuntimeServices, 'settings' | 'db'> & Partial<Pick<RuntimeServices, 'log'>>, dir: string): void {
  const kv = new KvRepo(s.db);
  if (kv.has('company', 'joining')) return; // the current grant supersedes any earlier retry
  const setup = kv.get<JoinSetup>('company', 'join-setup');
  const company = kv.get<{ pub: string }>('company', 'key')?.pub;
  if (setup) {
    if (company && setup.company === company && !kv.has('company', 'removed-here')) {
      try {
        joinedCompany(s, setup.title, setup.name, setup.zone);
      } catch {
        s.log?.warn('could not finish setup after joining');
        return; // still pending for the next start
      }
    }
    kv.delete('company', 'join-setup');
    return;
  }
  if (!company) return;
  try {
    const mark = followMarkAt(dir);
    // Old versions finished setup before withdrawing. Even an already set-up tap can owe
    // this step. Stage exactly once, before setup can retire the mark or a sibling can send.
    if (mark?.key === company && legacyWithdrawal(dir, s.db.raw, mark)) s.db.tx(() => {
      const pending = kv.get<string[]>('company', 'withdrawing') ?? [];
      if (!pending.includes(company)) kv.set('company', 'withdrawing', [...pending, company], Date.now());
      kv.set('company', 'withdrawal-staged', company, Date.now());
    });
    if (mark && unfinishedJoin(dir)?.onboard) finishFirstRun(s);
  } catch { s.log?.warn('could not finish setup after joining'); }
}

const COMPANY = { ns: 'company.state', key: 'setUp' } as const;

/**
 * Eine-ID addendum: this folder is a company once its first run was done – a mark kept from the first time the step read
 * 'done' (review L6: "Set up team again" opens the first run, the IDs and requests stay).
 */
export function isSetUp(s: Pick<RuntimeServices, 'settings' | 'db'>): boolean {
  const kv = new KvRepo(s.db);
  try { if (kv.get(COMPANY.ns, COMPANY.key) === true) return true; } catch { /* read the step */ }
  if (s.settings.get().onboarding?.step !== 'done') return false;
  try { kv.set(COMPANY.ns, COMPANY.key, true, Date.now()); } catch { /* the step stands for it */ }
  return true;
}

/** The mark itself, for a commit that makes the company with it. */
export function keepSetUp(db: RuntimeServices['db']): void {
  new KvRepo(db).set(COMPANY.ns, COMPANY.key, true, Date.now());
}

/** A company that exists before its first-run cards are through (remote/own-company.ts): the mark alone, the step stays. */
export function markSetUp(s: Pick<RuntimeServices, 'db'>): void {
  leaveHome(s.db, () => keepSetUp(s.db));
}

/**
 * How this company was asked for under "+": this start's `--start=`, or the join it was made for while its first run
 * stands at the first card – a restart (a crash, an update) comes without the flag.
 */
export function askedStart(s: Pick<RuntimeServices, 'settings' | 'db' | 'host'>): CompanyStart | undefined {
  if (s.host.app.start) return s.host.app.start;
  return madeToJoin(s.host.app) && s.settings.get().onboarding.step === 'tour' && !isSetUp(s) ? 'join' : undefined;
}

/** Other PCs find and ask this PC only while requests are on, the listener may open, and the company exists. */
export function findableNow(s: Pick<RuntimeServices, 'settings' | 'db'>, peer: PeerMode): boolean {
  return s.settings.get().devices.findable !== false && peer !== 'off' && isSetUp(s);
}

/**
 * My own request was accepted and linked: the first run is done (the one place for Settings, the first-run card and
 * devices.connect). Fest 22.11.2026: `name` – the name I joined with as a new member – is this PC's person's name where
 * none is set yet (an employee's PC named its company after the person's folder before: "company-3").
 */
export function finishFirstRun(s: Pick<RuntimeServices, 'settings' | 'db'>, name?: string): void {
  leaveHome(s.db, (home) => {
    nameOwner(s, name);
    if (s.settings.get().onboarding?.step !== 'done') s.settings.update({ onboarding: { completed: true, step: 'done' } }, { whole: home });
    isSetUp(s); // the mark
  });
}

/** The name I joined with is this PC's person's name where none is set yet; true when it was written. */
function nameOwner(s: Pick<RuntimeServices, 'settings'>, name?: string): boolean {
  const own = name?.trim().slice(0, 80);
  if (!own || s.settings.get().profile?.name?.trim()) return false;
  s.settings.update({ profile: { name: own } });
  return true;
}
