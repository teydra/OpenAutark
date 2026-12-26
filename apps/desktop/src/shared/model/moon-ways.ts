// Moonwalk's ways to hear a person and to click for them, and which of them fit what this person has.
// Owns: the one table of ways (what each needs, seconds, dollars per hour, measured or not) and the rules that turn
// "what is there" into "what is used, what is asked, which hint is shown". A new measurement changes one line of data.
// Never: words on the screen (ui/onboarding/moonwalk-text.ts), a login or key itself, a guessed number: a value nobody
// measured is left out and shown as not measured.

import { accountUsable } from './plan-roles.ts';
import { DECISION_PROVIDER, type Account } from './providers.ts';

/** What a way can need. A way works with any one of its needs. */
export type MoonNeed = 'chatgpt' | 'claude' | 'copilot' | 'openaiKey' | 'anthropicKey' | 'googleKey' | 'deepgramKey' | 'decision' | 'localEars';

export const HEARING_WAYS = ['deepgram', 'chatgpt', 'google', 'claude', 'local', 'gpt-live'] as const;
export const CLICKING_WAYS = ['copilot', 'openai-decision', 'liquid', 'haiku', 'sonnet', 'luna', 'sol-ultrafast', 'astra'] as const;
export type HearingWay = typeof HEARING_WAYS[number];
export type ClickingWay = typeof CLICKING_WAYS[number];

export interface MoonWay {
  needs: readonly MoonNeed[];
  /** Hearing: end of a spoken word until its text is there. Clicking: last word until the first press. Medians. */
  seconds?: number;
  /** Dollars per hour at list price, lowest and highest measured hour. 0 = free. */
  perHour?: readonly [number, number];
  /** These needs are plans that already cover the way. */
  inPlan?: readonly MoonNeed[];
  /** Nobody has run Moonwalk this way yet. */
  untested?: true;
}

/** Measured 25.12.2026: hearing with 14 spoken sentences, clicking on a practice screen (not yet on a real one). */
export const HEARING: Record<HearingWay, MoonWay> = {
  deepgram: { needs: ['deepgramKey'], seconds: 0.2, perHour: [0.47, 0.47] }, // Flux
  chatgpt: { needs: ['chatgpt'], seconds: 0.45, inPlan: ['chatgpt'] },
  google: { needs: ['googleKey'], seconds: 0.5, perHour: [0.38, 0.38] }, // gemini-transcribe-live-1
  claude: { needs: ['claude'], seconds: 0.88, inPlan: ['claude'] }, // Claude Code's own dictation; one run on a busy PC
  local: { needs: ['localEars'], seconds: 0.69, perHour: [0, 0] }, // Moonshine small, on a busy PC
  'gpt-live': { needs: ['chatgpt'], inPlan: ['chatgpt'], untested: true }, // GPT-Live 1.2, can also talk; a free login gets a 404
};

export const CLICKING: Record<ClickingWay, MoonWay> = {
  copilot: { needs: ['copilot'], inPlan: ['copilot'], untested: true },
  'openai-decision': { needs: ['openaiKey'], seconds: 0.21, perHour: [1.47, 3.5] }, // Luna decides, Sonnet takes the unclear ones, Haiku writes
  liquid: { needs: ['decision'], untested: true }, // d1.3
  haiku: { needs: ['claude', 'anthropicKey'], seconds: 2.4, perHour: [0.34, 0.34], inPlan: ['claude'] }, // Haiku 5.5, high
  sonnet: { needs: ['claude', 'anthropicKey'], seconds: 1.6, perHour: [1.24, 2.01], inPlan: ['claude'] }, // Sonnet 5.6, low
  luna: { needs: ['chatgpt'], inPlan: ['chatgpt'], untested: true },
  'sol-ultrafast': { needs: ['openaiKey'], untested: true },
  astra: { needs: ['openaiKey'], untested: true },
};

/** What Moonwalk takes by itself, best first. Everything else is only used when a person picks it. */
const HEARING_ORDER: readonly HearingWay[] = ['deepgram', 'chatgpt'];
const CLICKING_ORDER: readonly ClickingWay[] = ['copilot', 'openai-decision', 'haiku', 'luna'];
/** Clicking ways that run on a decision model. */
const DECIDES: ReadonlySet<ClickingWay> = new Set(['copilot', 'openai-decision', 'liquid']);

/**
 * ChatGPT plans that come with free API credits each month, by the id Codex reports (openai/codex and OpenAI's credits
 * page, 26.12.2026): Pro at $100, $200 and $500, Business Standard and Premium. `business` is not among them: Codex
 * reports an Enterprise workspace under it, and Enterprise gets no credits.
 */
const CREDIT_PLANS: ReadonlySet<string> = new Set(['pro', 'prolite', 'promax', 'team', 'self_serve_business_prolite']);

/** What is there on this PC. */
export interface MoonFacts {
  has: ReadonlySet<MoonNeed>;
  /** A ChatGPT plan with monthly API credits is signed in. */
  credits: boolean;
}

/** What a person picked in Settings; nothing picked means Moonwalk chooses. */
export interface MoonwalkSettings {
  hearing?: HearingWay;
  clicking?: ClickingWay;
  /** ChatGPT hears each sentence a second time and corrects it. */
  correct?: boolean;
  /** The first start has shown the hint about the plan's free credits; Settings goes on showing it. */
  hintSeen?: boolean;
}

export interface MoonPlan {
  hearing?: HearingWay;
  clicking?: ClickingWay;
  /** Heard words are corrected; the sound then also goes to OpenAI. */
  correct: boolean;
  /** 'claude': only Claude could hear, so the person decides. 'hearing': nothing here can hear yet. 'ai': no AI can click yet. */
  ask?: 'claude' | 'hearing' | 'ai';
  /** 'credits': the ChatGPT plan already pays for a decision model. 'faster': one quiet line that a decision model is faster. */
  hint?: 'credits' | 'faster';
}

const PROVIDER_NEED: Partial<Record<Account['provider'], MoonNeed>> = {
  claude: 'claude', copilot: 'copilot', openai: 'openaiKey', anthropic: 'anthropicKey', google: 'googleKey', [DECISION_PROVIDER]: 'decision',
};

/** Reads the logins; `extra` is what no account shows (a Deepgram key, a downloaded speech model). */
export function moonFacts(accounts: readonly Account[], extra: { deepgramKey?: boolean; localEars?: boolean } = {}): MoonFacts {
  const has = new Set<MoonNeed>();
  let credits = false;
  for (const account of accounts) {
    if (!accountUsable(account)) continue;
    if (account.provider === 'codex') {
      if (account.plan === 'api') continue; // Codex on an API key: no ChatGPT plan behind it
      has.add('chatgpt');
      credits ||= CREDIT_PLANS.has(account.plan ?? '');
    }
    const need = PROVIDER_NEED[account.provider];
    if (need) has.add(need);
  }
  if (extra.deepgramKey) has.add('deepgramKey');
  if (extra.localEars) has.add('localEars');
  return { has, credits };
}

export const wayFits = (way: MoonWay, facts: MoonFacts): boolean => way.needs.some((need) => facts.has.has(need));
export const paidByPlan = (way: MoonWay, facts: MoonFacts): boolean => (way.inPlan ?? []).some((need) => facts.has.has(need));

/** The person's pick while it still works, else the first way that fits: a login that ends never stops Moonwalk. */
function pick<T extends string>(table: Record<T, MoonWay>, order: readonly T[], chosen: T | undefined, facts: MoonFacts): T | undefined {
  return [...(chosen ? [chosen] : []), ...order].find((id) => wayFits(table[id], facts));
}

/** The one rule: what Moonwalk uses, asks and hints at. An AI that uses Moonwalk is asked nothing and sees no hint. */
export function moonPlan(facts: MoonFacts, chosen: MoonwalkSettings = {}, by: 'person' | 'ai' = 'person'): MoonPlan {
  const clicking = pick(CLICKING, CLICKING_ORDER, chosen.clicking, facts);
  if (by === 'ai') return { ...(clicking && { clicking }), correct: false };
  const hearing = pick(HEARING, HEARING_ORDER, chosen.hearing, facts);
  const correct = hearing !== undefined && facts.has.has('chatgpt') && (chosen.correct ?? hearing === 'deepgram');
  const ask = !clicking ? 'ai' : hearing ? undefined : facts.has.has('claude') ? 'claude' : 'hearing';
  const hint = !clicking || DECIDES.has(clicking) || chosen.clicking === clicking ? undefined : facts.credits ? 'credits' : 'faster';
  return { ...(hearing && { hearing }), ...(clicking && { clicking }), correct, ...(ask && { ask }), ...(hint && { hint }) };
}

/** Does the first screen have something to ask or to offer? A question stays until it is answered, the hint comes once. */
export const moonCardNeeded = (plan: MoonPlan, chosen?: MoonwalkSettings): boolean => plan.ask !== undefined || (plan.hint === 'credits' && !chosen?.hintSeen);
