// While this folder is only a user's home (host/home-folder.ts), main starts nothing that belongs to a company: no bubble with
// its shortcut, no "Stop all agent work", no start at sign-in, no wake helper. All of it starts with the first company.
// The runtime says with "up" whether it holds a company's own work back itself (onboarding/home-steps.ts companyWaits): the
// folder can show a moment that is taken back again, a mark that is away or a "done" that was not taken. Only a runtime that
// has no word for it (the repair start) leaves it to the folder. In a home main goes on at a change of the settings: when
// those it took say "done", or the database holds "set up" or a join.
// Owns: when that is, and the start of the bubble and the work stop. Never: writes or removes the mark, or registers anything.
import { folderKind, holdsCompany } from '../host/home-folder.ts';
import { userHomes } from '../shared/model/my-id.ts';

export interface HomeWaitDeps {
  bubble(): void;
  workStop(): void;
  /** The first company is here, bubble and work stop have started: the page that already stands hears of it. */
  began(): void;
}

export interface HomeWait {
  /** Nothing of a company may run: a home, or not known yet. Always false while there are no homes. */
  waits(): boolean;
  /** Asks the folder itself, for the end of the app: it may come before the runtime was ever up. */
  isHome(): boolean;
  /** The bubble may open: after the main page, which is the first window; in a background start at once (18.11.). */
  shown(): void;
  /** The runtime is up, at the start or again; `waits`: its word whether a company's own work waits there. */
  up(waits?: boolean): void;
  /** At a change of the settings to `next`: what counts as the settings before it. None right after the first company began,
   *  so that title, sign-in start, wake helper and rights are settled as at a first load. */
  before<T extends { onboarding?: { step?: string } }>(settings: T | null, next: T): T | null;
}

/** For the page's first paint: this folder holds a company. While there are no homes nobody asks. */
export const companySeen = (dir: string): boolean => userHomes.on && holdsCompany(dir);

export function homeWait(dir: string, deps: HomeWaitDeps): HomeWait {
  let waiting = userHomes.on;
  let shown = false;
  let fresh = false;
  let home = false; // the runtime was up in it
  const begin = () => {
    waiting = false;
    fresh = true;
    if (shown) deps.bubble();
    deps.workStop();
    deps.began();
  };
  return {
    waits: () => waiting,
    isHome: () => waiting && (home ? !holdsCompany(dir) : folderKind(dir) !== 'company'), // in doubt it is one
    shown: () => {
      shown = true;
      if (!waiting) deps.bubble();
    },
    up: (waits) => {
      if (!waiting) return deps.workStop();
      const kind = waits === undefined ? folderKind(dir) : waits ? 'home' : 'company';
      if (kind === 'company') begin();
      else if (kind === 'home') home = true;
    },
    before: (settings, next) => {
      if (waiting && (next.onboarding?.step === 'done' || holdsCompany(dir))) begin();
      const first = fresh;
      fresh = false;
      return first ? null : settings;
    },
  };
}
