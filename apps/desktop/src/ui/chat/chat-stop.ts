// What the one Stop of a chat stands at (ChatStop.tsx), pure: whether anyone works among the chat's agents and everyone under them,
// wherever it runs; what still runs after a Stop, and on which device; that they are stopped and how they go on.
// Owns: which of these stands and its words. Never: the store, the DOM or a clock.

import type { AgentActivity } from '../../shared/model/runs.ts';

type Run = Pick<AgentActivity, 'runId' | 'agentId' | 'deviceId'>;

/** One press of Stop in a chat. */
export interface Press {
  /** What ran then. */
  runs: ReadonlySet<string>;
  /** The time a Stop takes is not over. */
  busy: boolean;
  /** PCs that are off and stop once they are back. */
  offline: readonly string[];
}

export interface StopSource {
  /** The running runs of everyone the Stop reaches; the chat's own agents first. */
  runs: readonly Run[];
  /** The chat's agents, and which of them are stopped. */
  members: readonly string[];
  stopped: readonly string[];
  press?: Press;
  name: (agentId: string) => string;
  /** The name of a run's other device. */
  device: (deviceId: string) => string | undefined;
}

/** `state`: what stands; undefined: nobody works and nobody is stopped. `words`: none while they work, the jobs say it. `all`: the button says that more than one agent stops. */
export type StopRow = { state: 'works' | 'stopping' | 'left' | 'stopped'; words: string; all: boolean } | undefined;

const list = (names: readonly string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

export function stopRow(source: StopSource): StopRow {
  const { runs, members, stopped, press, name } = source;
  const working = [...new Set(runs.map((run) => run.agentId))];
  const all = working.length > 1;
  if (press?.busy && runs.some((run) => press.runs.has(run.runId))) return { state: 'stopping', words: 'Stopping…', all };
  const left = press ? runs.filter((run) => press.runs.has(run.runId)) : [];
  if (left.length) {
    const places = [...new Set(left.flatMap((run) => (run.deviceId && source.device(run.deviceId)) || []))];
    return { state: 'left', words: `Still running${places.length ? ` on ${list(places)}` : `: ${list([...new Set(left.map((run) => name(run.agentId)))])}`}`, all };
  }
  if (working.length) return { state: 'works', words: '', all };
  if (!stopped.length) return undefined;
  const who = stopped.length === members.length ? 'Stopped' : `${list(stopped.map(name))} stopped`;
  const off = press?.offline.length ? ` ${list(press.offline)} ${press.offline.length === 1 ? 'is offline and stops when it is' : 'are offline and stop when they are'} back.` : '';
  return { state: 'stopped', words: `${who}. Write to go on.${off}`, all: false };
}
