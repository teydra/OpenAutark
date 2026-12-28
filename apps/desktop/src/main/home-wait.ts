// While this folder is only a user's home (host/home-folder.ts), main starts nothing that belongs to a company: no bubble with
// its shortcut, no "Stop all agent work", no start at sign-in, no wake helper. All of it starts with the first company.
// The runtime writes a new home's mark before it is up. So main asks the folder when the runtime is up. In a home it goes on
// at a change of the settings: when those it took say "done", or the database holds "set up" or a join. The settings file
// itself does not count, it can hold what was not taken. A mark that is away says nothing yet either: the runtime takes it
// away first and puts it back when that fails.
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
  /** The runtime is up, at the start or again. */
  up(): void;
  /** At a change of the settings to `next`: what counts as the settings before it. None right after the first company began,
   *  so that title, sign-in start, wake helper and rights are settled as at a first load. */
  before<T extends { onboarding?: { step?: string } }>(settings: T | null, next: T): T | null;
}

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
    up: () => {
      if (!waiting) return deps.workStop();
      const kind = folderKind(dir);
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
