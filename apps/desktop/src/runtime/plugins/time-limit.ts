// Work of this thread that must have an end. A plugin's files are text anybody wrote, and the runtime reads them on the
// thread every chat waits for: whatever a page holds, putting it together stops after a set time.
// V8 itself ends the work, also inside one long search of a pattern, where no check in our own code would get a turn.
// Owns: running one piece of synchronous work with a time limit. Never: work that waits for something, or what to say
// when the time is up.

import vm from 'node:vm';

const SCRIPT = new vm.Script('work()');
let place: { work?: () => void } | undefined;

/** What `work` gives; 'late' when it was stopped after `ms`. What it throws comes through. */
export function withLimit<T>(ms: number, work: () => T): { value: T } | 'late' {
  let done: { value: T } | undefined;
  place ??= vm.createContext({}) as { work?: () => void };
  place.work = () => { done = { value: work() }; };
  try { SCRIPT.runInContext(place, { timeout: ms }); } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') return 'late';
    throw error;
  } finally { place.work = undefined; }
  return done!;
}
