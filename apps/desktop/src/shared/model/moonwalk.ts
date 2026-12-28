// Moonwalk as a person sees it: which jobs run right now in a browser tab of this PC or on a phone it works, whose they are,
// what they do at this moment, and how the person's own job ended.
// Owns: these shapes, the person's settings with their limits, and the calls the app makes. Never: what an agent ordered (its job text stays with the agent).

/** settings.json section `moonwalk`: how it works for a person (Settings › Moonwalk). Every key is optional. */
export interface MoonwalkSettings {
  /** How long one job of the person may take. */
  minutes?: number;
  /** The pointer travels and the keys come at a person's pace, so that they can follow with their eyes. */
  slow?: boolean;
}

export const MOONWALK_MINUTES = { min: 1, max: 30, default: 4 } as const;

/** What a job may use up. The steps and the money grow with the time, so that the time is what ends a long job. */
export function moonwalkLimits(settings: MoonwalkSettings | undefined): { calls: number; dollars: number; seconds: number } {
  const minutes = settings?.minutes ?? MOONWALK_MINUTES.default;
  const share = Math.max(1, minutes / MOONWALK_MINUTES.default);
  return { calls: Math.round(30 * share), dollars: 0.25 * share, seconds: minutes * 60 };
}

export type MoonwalkEndKind =
  /** It brought something back. */
  | 'answer'
  /** All is prepared; one press that costs money or can't be taken back is the person's. */
  | 'ready'
  /** The person stopped it, or it handed the job back with its reason. */
  | 'stopped'
  /** Its steps, its time or its money ran out. */
  | 'limit'
  | 'failed';

export interface MoonwalkEnd {
  kind: MoonwalkEndKind;
  /** The answer, or why it ended. */
  text: string;
  /** The words on the page that show the answer. */
  quote?: string;
  /** What it did, in order. */
  did: string[];
  /** Where the tab stands now. */
  url?: string;
  ms: number;
  /** The models' price, when it is known. */
  dollars?: number;
  /** The person took the page or the phone themselves, so the job let go of it: it can go on from there. */
  yours?: boolean;
}

export interface MoonwalkJob {
  id: string;
  /** The agent that runs it; without one it is the person's own job. */
  agentId?: string;
  agent?: string;
  /** The person's own order. Never an agent's. */
  job?: string;
  /** The tab of the side panel it works in; without one, and without `phone`, it is a tab of the agent's own browser. */
  tab?: string;
  /** The phone it works on, by the name people know it by. Such a job is in no browser. */
  phone?: string;
  /** The person's own job on a phone: that phone's id, the only one where it can go on. */
  device?: string;
  /** The agent's run that ordered it, so that the chat showing the run shows this job with it. */
  run?: string;
  /** What it does right now, in a few words. */
  step: string;
  startedAt: number;
  end?: MoonwalkEnd;
}

export interface MoonwalkState { at: number; jobs: MoonwalkJob[] }

/** An agent's job in its own browser: neither in a tab of the side panel nor on a phone. */
export const inOwnBrowser = (job: MoonwalkJob, agentId: string): boolean => job.agentId === agentId && !job.tab && !job.phone;

/** The job this run of an agent does on a phone. */
export const onPhoneFor = (job: MoonwalkJob, runId: string): boolean => !!job.phone && job.run === runId && !job.end;

const GO_ON = '\n\nGo on from where it stands now. Part of this may be done already: look first, and do nothing twice.';

/** The person's own words of a job, without the sentence it got when it went on. */
export const orderOf = (job: MoonwalkJob): string => (job.job ?? '').split(GO_ON)[0]!;

/**
 * The order for going on with a job that ended half way. It holds the person's own words and a fixed sentence only: what
 * the job did names buttons in the page's words, and those must never read like something the person ordered.
 */
export function goOnOrder(job: MoonwalkJob): string {
  return `${orderOf(job)}${GO_ON}`;
}

/** `tab`: the tab the person looks at; without it (or with `url`) the job opens one of its own beside theirs. `phone`: it works the apps of the phone this call comes from, in no tab. */
export interface MoonwalkStart { job: string; url?: string; tab?: string; phone?: true }

declare module '../api/methods.ts' {
  interface Methods {
    'moonwalk.state': { params: void; result: MoonwalkState };
    /** The person's own job. Comes back once it runs; how it goes on stands in 'moonwalk.state'. */
    'moonwalk.start': { params: MoonwalkStart; result: MoonwalkState };
    /** Ends one job, an agent's too; without an id all of them. */
    'moonwalk.stop': { params: { id?: string }; result: MoonwalkState };
    /** The person has read how their job ended. */
    'moonwalk.clear': { params: void; result: MoonwalkState };
  }
}
