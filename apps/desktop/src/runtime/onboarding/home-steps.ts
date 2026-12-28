// A user without a company needs neither agents nor AI tools yet. In a home (host/user-home.ts) the start steps that only
// a company needs wait here, in the order of runtime/main.ts. Two moments end the wait: "New company" is open and its
// AI card shows what this PC has (prepare), and the folder is a company (begin). In every other folder a step runs where
// it stands, as before, and what it throws is the start's.
// Owns: that order, and that each step runs once. Never: decides what a step does or when a home ends (user-home.ts).
import type { RuntimeServices } from '../contracts.ts';
import type { Db } from '../db/database.ts';

type Off = () => void;
/** False: the company does not stand yet. This step and those behind it wait on, until the line is opened again. */
type Run = () => Off | void | false;
interface Step { name: string; run: Run; off?: Off }
interface Line { waiting: Step[]; open?: true }
interface Home { prepare: Line; begin: Line; log: RuntimeServices['log'] }

export interface HomeSteps {
  /** What the AI card needs: the AI tools, their models, the shells. Returns the step's end, also while it waits. */
  prepare(name: string, run: Run): Off;
  /** What a company does by itself: its Manager, tasks, texts, timers. Returns the step's end, also while it waits. */
  begin(name: string, run: Run): Off;
}

const homes = new WeakMap<Db, Home>();
const end = (off: ReturnType<Run>): Off => (typeof off === 'function' ? off : () => {});

export function homeSteps(s: Pick<RuntimeServices, 'db' | 'log' | 'settings'>, home: boolean): HomeSteps {
  if (!home) {
    const now = (_name: string, run: Run): Off => end(run());
    return { prepare: now, begin: now };
  }
  const here: Home = { prepare: { waiting: [] }, begin: { waiting: [] }, log: s.log };
  homes.set(s.db, here);
  const step = s.settings.get().onboarding?.step;
  if (step && step !== 'tour') prepareCompany(s.db); // closed on a card of "New company": it opens there again
  const add = (line: Line) => (name: string, run: Run): Off => {
    const entry: Step = { name, run };
    if (!line.open || !take(here, entry)) { // open already: the person was faster than the rest of the start
      delete line.open;
      line.waiting.push(entry);
    }
    return () => {
      line.waiting = line.waiting.filter((other) => other !== entry);
      const off = entry.off;
      delete entry.off;
      off?.();
    };
  };
  return { prepare: add(here.prepare), begin: add(here.begin) };
}

/** "New company" is open. Safe to call again, and in a folder that is no home. */
export function prepareCompany(db: Db): void {
  const here = homes.get(db);
  if (here) open(here, here.prepare);
}

/** The folder is a company now, and that is written. Safe to call again, and in a folder that is no home. */
export function companyBegins(db: Db): void {
  prepareCompany(db);
  const here = homes.get(db);
  if (here) open(here, here.begin);
}

/** This process holds back what a company does by itself. Its own word, also while a mark or a settings file is on its way. */
export function companyWaits(db: Db): boolean {
  const here = homes.get(db);
  return !!here && !here.begin.open;
}

function open(here: Home, line: Line): void {
  if (line.open) return;
  line.open = true; // first: a step may lead here again
  const steps = line.waiting.splice(0);
  for (const [i, step] of steps.entries()) {
    if (take(here, step)) continue;
    delete line.open;
    line.waiting.unshift(...steps.slice(i));
    return;
  }
}

/** The company stands already: one step that fails keeps neither the person's Start nor the next step from its turn. */
function take(here: Home, step: Step): boolean {
  try {
    const off = step.run();
    if (off === false) return false;
    if (typeof off === 'function') step.off = off;
  } catch (error) { here.log.warn('start step failed', { step: step.name, error: String(error) }); }
  return true;
}
