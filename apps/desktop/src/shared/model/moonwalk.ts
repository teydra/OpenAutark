// Moonwalk as a person sees it: which jobs run right now in a browser tab of this PC or on a phone it works, whose they are,
// what they do at this moment, and how the person's own job ended.
// Owns: these shapes, where its panel opens, what one job may use up, and the calls the app makes. Never: what an agent ordered (its job text stays with the agent).

/** settings.json section `moonwalk`. The person drags the panel, and it stays there (main/moon-window.ts); the model is chosen in Settings › Models. */
export interface MoonwalkSettings {
  /** Where its panel opens on the PC. */
  panel?: 'left' | 'center' | 'right';
  /** Which model presses. auto: the quickest that costs least here. Any other goes first while an account can run it, and auto stands behind it. */
  model?: MoonwalkModel;
}

export const MOONWALK_MODELS = ['auto', 'sonnet', 'sol', 'astra'] as const;
export type MoonwalkModel = (typeof MOONWALK_MODELS)[number];

/** How many times its list price OpenAI charges for a model at Ultrafast speed: three until the end of February 2027, then six. */
export const ultrafastTimes = (now: number): 3 | 6 => (now < Date.UTC(2027, 2, 1) ? 3 : 6);

/** What one job of the person may cost. A dearer model needs more for the same steps, or its price would end the job before its time. */
const DOLLARS: Record<MoonwalkModel, number> = { auto: 0.6, sonnet: 0.6, sol: 1.8, astra: 2.4 };

/** What one job of the person may use up, so that a stuck one ends by itself. Far above a real job (30.12.2026: 24 jobs, the longest 43 s), so nobody has to set it. */
export const moonwalkLimits = (model: MoonwalkModel = 'auto'): { calls: number; dollars: number; seconds: number } => ({ calls: 75, dollars: DOLLARS[model], seconds: 600 });

export type MoonwalkEndKind =
  /** It brought something back. */
  | 'answer'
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
  /** It ended because nobody answered this question of its own. */
  asked?: string;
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
  /** The program of this PC it works in, by the name people know it by; '' until it is known. Such a job is in no browser tab. */
  program?: string;
  /** The person's own job on a phone: that phone's id, the only one where it can go on. */
  device?: string;
  /** The agent's run that ordered it, so that the chat showing the run shows this job with it. */
  run?: string;
  /** What it does right now, in a few words. */
  step: string;
  /** It asks the person this and waits. Their next words ('moonwalk.say') are the answer. */
  ask?: { text: string };
  /** It takes words the person adds while it runs ('moonwalk.say'). */
  hears?: true;
  startedAt: number;
  end?: MoonwalkEnd;
}

export interface MoonwalkState { at: number; jobs: MoonwalkJob[] }

/** An agent's job in its own browser: neither in a tab of the side panel nor on a phone. */
export const inOwnBrowser = (job: MoonwalkJob, agentId: string): boolean => job.agentId === agentId && !job.tab && !job.phone && job.program === undefined;

/** The job this run of an agent does on a phone. */
export const onPhoneFor = (job: MoonwalkJob, runId: string): boolean => !!job.phone && job.run === runId && !job.end;

const GO_ON = '\n\nGo on from where it stands now. Part of this may be done already: look first, and do nothing twice.';

const EARLIER = '\n\nEarlier in this session I asked for the following. It is over; use it only to understand what I mean now:';

/** The person's own words of a job, without what it got from the session or when it went on. */
export const orderOf = (job: MoonwalkJob): string => (job.job ?? '').split(GO_ON)[0]!.split(EARLIER)[0]!;

/**
 * The next job of one session ("and now the second one"). Like goOnOrder it holds the person's own words only: an
 * answer can carry words of a page, and those must never read like something the person ordered.
 */
export function sessionOrder(earlier: readonly string[], job: string): string {
  const before = earlier.slice(-3).map((text) => text.replace(/\s+/g, ' ').trim().slice(0, 200)).filter(Boolean);
  return before.length ? `${job.trim()}${EARLIER}\n${before.map((text) => `- ${text}`).join('\n')}` : job.trim();
}

/** The same order once more, with the answer that came as the job gave up waiting for it: "the second one" needs its question. */
export const answerOrder = (order: string, asked: string, words: string): string =>
  `${order}\n\nYou stopped to ask me this: "${asked.replace(/\s+/g, ' ').trim()}"\nMy answer: ${words}${GO_ON}`;

/**
 * The order for going on with a job that ended half way. It holds the person's own words and a fixed sentence only: what
 * the job did names buttons in the page's words, and those must never read like something the person ordered.
 */
export function goOnOrder(job: MoonwalkJob): string {
  return `${orderOf(job)}${GO_ON}`;
}

/** `tab`: the tab the person looks at; without it (or with `url`) the job opens one of its own beside theirs. `phone`: it works the apps of the phone this call comes from, in no tab. */
/** `pc`: true works in the PC's programs, false in the browser; without it the words of the job decide (computer/moon-place.ts). */
/** `earlier`, with `phone`: the bubble's open session starts it and shows the answer itself. What the person ordered there before, [] for the first job. */
export interface MoonwalkStart { job: string; url?: string; tab?: string; phone?: true; pc?: boolean; earlier?: string[] }

/**
 * How the person's words for the job `id` were heard, for its log: never the words. `way`: over the live line, in pieces sent one
 * by one (the older way, where the line is not up), or typed. `read`: whose words counted, the whole recording's or the line's own.
 * `firm`: ms from the end of their speech until the words stood; `ago`: until this call.
 */
export interface MoonwalkHeard { id: string; way: 'line' | 'pieces' | 'typed'; read?: 'whole' | 'line'; firm?: number; ago?: number }

declare module '../api/methods.ts' {
  interface Methods {
    'moonwalk.state': { params: void; result: MoonwalkState };
    /** The person's own job. Comes back once it runs; how it goes on stands in 'moonwalk.state'. */
    'moonwalk.start': { params: MoonwalkStart; result: MoonwalkState };
    /** The person opened the moon, on a phone or with `pc` on the PC: the model of their next job gets ready. `look`, with `pc`: they pause, so the window in front is read ahead too. `words`: what they said so far of a sentence that may go on; with `pc` a program it surely asks for is opened already (empty: they put the moon away, so nothing opens any more), a phone gets it as `app` and opens it itself. `apps`: the names under this phone's icons, told once before its words. `ends`: only asks whether the command in `words` is finished, also while a job runs; `over` is then the ms of silence after which it is, and without it only the ear's own longer pause ends it. ready false: no account here can work. */
    'moonwalk.warm': { params: void | { pc?: boolean; look?: boolean; words?: string; apps?: string[]; ends?: boolean }; result: { ready: boolean; app?: string; over?: number } };
    /** Ends one job, an agent's too; without an id all of them. */
    'moonwalk.stop': { params: { id?: string }; result: MoonwalkState };
    /** Words the person adds to a running job that `hears`. */
    'moonwalk.say': { params: { id: string; text: string }; result: MoonwalkState };
    /** Told by the phone or window that heard them, after 'start' or 'say' took the words. */
    'moonwalk.heard': { params: MoonwalkHeard; result: void };
    /** The person has read how their job ended. */
    'moonwalk.clear': { params: void; result: MoonwalkState };
  }
}
