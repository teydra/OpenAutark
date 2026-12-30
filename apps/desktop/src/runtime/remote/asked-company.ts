// A new company a person asks their own PC for from a phone that cannot host one itself (3.1.37, 28.12.2026: the Play build
// and the iPhone). Asking is all that is new: the phone is linked by the tap it has for every company of its person
// ("Add to this device"), as soon as the answer here names the new company's key. The commands of the app window are no base
// for it, because they take the window's word for which user is meant; here the line the ask came on has proved whose it is.
// A company takes minutes to start, so nobody waits in one call: the phone asks again with the same id until it has the key.
// The id stands in the folder before the folder is one, so the same ask finds its company again, also after a crash on
// either side.
// Owns: that file, the ask and its answer, the first start of such a company. Never: decides who may ask (person/start.ts for
// a person's own line, remote/company-offers.ts for a company's link), or links the phone.

import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { isCompanyId, REMOVED_FILE } from '../../shared/model/companies.ts';
import { securityDefaults } from '../../shared/model/security-settings.ts';
import { markNewCompany } from '../company/keys.ts';
import type { RuntimeServices } from '../contracts.ts';
import { isSetUp } from '../devices/first-run.ts';
import { Onboarding } from '../onboarding/service.ts';
import { companyAnswers, companyFolder } from '../root/companies.ts';
import { bound, readJson, type App } from '../root/person.ts';
import { createAsked, localProfile } from '../root/profiles.ts';
import { writeAtomic } from '../root/text-doc.ts';
import { offeredKey } from './company-keys.ts';
import { startCompany } from './follow-lock.ts';

const FILE = 'asked-company.json';
const NAME_MAX = 80;

/** `id`: made on the phone, once per company it wants, and kept there until the company is on it. */
export interface Ask { id: string; name: string }
/** `gone`: it was made and removed again on the PC; a new ask needs a new id. */
export type Answer = { key: string; name: string } | { making: true } | { no: 'refused' | 'gone' | 'failed' };

export function askOf(value: unknown): Ask | undefined {
  const { id, name } = (value ?? {}) as Partial<Record<keyof Ask, unknown>>;
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(id) || typeof name !== 'string') return undefined;
  const called = name.trim();
  return called && called.length <= NAME_MAX && !/[\u0000-\u001f\u007f]/.test(called) ? { id, name: called } : undefined;
}

function askedAt(dir: string): Ask | undefined {
  const file = path.join(dir, FILE);
  try { return existsSync(file) ? askOf(readJson(file)) : undefined; } catch { return undefined; }
}

interface Made { id: string; dir: string; name: string }

/** The company made for this ask, a removed one too; only one of this very person counts. */
function madeFor(app: App, person: string, id: string): Made | undefined {
  const root = app.companies!.dir;
  if (!existsSync(root)) return undefined;
  for (const folder of readdirSync(root)) {
    const dir = path.join(root, folder);
    const asked = isCompanyId(folder) ? askedAt(dir) : undefined;
    if (asked?.id === id && bound({ ...app, dataDir: dir })?.id === person) return { id: folder, dir, name: asked.name };
  }
  return undefined;
}

interface Deps {
  app: App;
  /** The local user this runtime belongs to now: the one the line was proved for, and the only one a company is made for. */
  person(): string | undefined;
  open(id: string): Promise<unknown>;
  runs?: typeof companyAnswers;
  log?: { warn(text: string, more?: Record<string, unknown>): void };
}

export class AskedCompanies {
  readonly #deps: Deps;
  readonly #starting = new Set<string>();

  constructor(deps: Deps) { this.#deps = deps; }

  /** Whoever calls this has checked who asks. Answers at once; the start goes on beside it. */
  ask(value: unknown): Answer {
    const { app, person: whose, log } = this.#deps;
    const ask = askOf(value), person = whose();
    if (!ask || !person || !app.companies) return { no: 'refused' };
    try {
      const made = madeFor(app, person, ask.id) ?? this.#make(ask, person);
      if (existsSync(path.join(made.dir, REMOVED_FILE))) return { no: 'gone' };
      const key = offeredKey(made.dir)?.key;
      if (key) return { key, name: made.name };
      this.#start(made);
      return { making: true };
    } catch (error) {
      log?.warn('a company asked for on a phone was not made', { error: String((error as Error)?.message ?? error) });
      return { no: 'failed' };
    }
  }

  #make(ask: Ask, person: string): Made {
    const { app } = this.#deps;
    const id = createAsked(app, {
      person, company: ask.name, found: () => madeFor(app, person, ask.id)?.id,
      note: (stage) => writeAtomic(path.join(stage, FILE), JSON.stringify(ask)),
    });
    return { id, dir: companyFolder(app, id)!, name: ask.name };
  }

  #start({ id, dir }: Made): void {
    if (this.#starting.has(id)) return;
    this.#starting.add(id);
    const { open, runs = companyAnswers, log } = this.#deps;
    void startCompany(dir, { runs, open: () => open(id) })
      .catch((error: unknown) => log?.warn('a company asked for on a phone did not start', { company: id, error: String((error as Error)?.message ?? error) }))
      .finally(() => { this.#starting.delete(id); }); // the next ask tries again
  }
}

const PLANS_MS = 2 * 60_000;

/**
 * The first start of such a company. Its person sits at a phone, so nobody goes through the first-run cards here: what they
 * ask is answered by the ask (name, company), by the user's own plans, and by the card's own preselection for the security
 * mode, Secure (ui/onboarding/first-run-model.ts aboutDefaults); Settings changes both, on the phone too. What comes back is
 * the rest, for when the company's parts run: the plans come by themselves only until it is set up (accounts/adoption.ts), so
 * the look for them ends first, or its time; then the ordinary Start (onboarding/service.ts) makes the Manager's greeting, the
 * meeting and the mark at which the company makes its key. A start that broke off before
 * the company stood is made up for by the next; broken off right before "done", its cards show once on the PC.
 */
export function foundAsked(s: RuntimeServices, plansMs = PLANS_MS): (() => Promise<void>) | undefined {
  const asked = askedAt(s.host.app.dataDir);
  if (!asked || isSetUp(s)) return undefined;
  markNewCompany(s.db);
  s.settings.update({
    profile: { name: localProfile(s.host.app)?.name.trim().slice(0, NAME_MAX) ?? '', company: asked.name },
    ...(s.settings.get().onboarding.step === 'tour' ? { security: securityDefaults('secure'), onboarding: { completed: false, step: 'ai' as const } } : {}), // once: a choice made on the PC meanwhile stands
  });
  return async () => {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise((resolve) => { timer = setTimeout(resolve, plansMs); });
    try { await Promise.race([s.accounts.detect(false), late]); } catch (error) { s.log.warn('the plans of a company asked for on a phone were not looked for', { error: String(error) }); } finally { clearTimeout(timer); }
    if (!isSetUp(s)) new Onboarding({ services: () => s }).start(); // else its cards were finished on the PC meanwhile
  };
}
