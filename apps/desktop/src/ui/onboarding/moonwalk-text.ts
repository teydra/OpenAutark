// What Moonwalk's first-start card and its settings say about the ways to hear and to click, for a reader who has never
// heard of any of these models.
// Owns: these words, and how a time and a price of shared/model/moon-ways.ts read. Never: the numbers or which way is used.

import { CLICKING, HEARING, paidByPlan, wayFits, type ClickingWay, type HearingWay, type MoonFacts, type MoonNeed, type MoonPlan, type MoonWay } from '../../shared/model/moon-ways.ts';

export const HEARING_NAMES: Record<HearingWay, string> = {
  deepgram: 'Deepgram', chatgpt: 'ChatGPT', google: 'Google Gemini', claude: 'Claude', local: 'On this computer', 'gpt-live': 'ChatGPT that can talk back (GPT-Live)',
};
export const CLICKING_NAMES: Record<ClickingWay, string> = {
  copilot: 'GitHub Copilot', 'openai-decision': 'OpenAI decision model', liquid: 'Liquid d1', haiku: 'Claude Haiku', sonnet: 'Claude Sonnet',
  luna: 'GPT Luna', 'sol-ultrafast': 'GPT Sol on Ultrafast', astra: 'GPT Astra',
};
/** What sets a way apart, where its name does not say it. */
const EXTRA: Partial<Record<HearingWay | ClickingWay, string>> = {
  claude: 'Anthropic doesn\'t want apps to use Claude this way',
  sonnet: 'smarter', 'sol-ultrafast': 'much smarter', astra: 'the smartest',
};
const NEEDS: Record<MoonNeed, string> = {
  chatgpt: 'a ChatGPT plan', claude: 'a Claude plan', copilot: 'a GitHub Copilot plan', openaiKey: 'an OpenAI API key', anthropicKey: 'an Anthropic API key',
  googleKey: 'a Gemini API key', deepgramKey: 'a Deepgram API key', decision: 'a connection to Liquid', localEars: 'a speech model on this computer',
};

const usd = (value: number): string => `$${value.toFixed(2)}`;

export function priceText(way: MoonWay, facts: MoonFacts): string {
  const [low, high] = way.perHour ?? [];
  const price = low === undefined || high === undefined ? undefined : high === 0 ? 'free' : `${low === high ? usd(low) : `${usd(low)} to ${usd(high)}`} an hour`;
  if (paidByPlan(way, facts)) return price ? `in your plan (worth ${price})` : 'in your plan';
  return price ?? 'price not measured yet';
}

export const speedText = (way: MoonWay): string => (way.seconds === undefined ? 'speed not measured yet' : `${way.seconds} seconds`);

/** The quiet line under a way in the list: what it needs while that is missing, else its speed and price. */
export function wayText(id: HearingWay | ClickingWay, facts: MoonFacts): string {
  const way = id in HEARING ? HEARING[id as HearingWay] : CLICKING[id as ClickingWay];
  const facets = wayFits(way, facts)
    ? [...(way.untested ? ['not tested yet'] : [speedText(way)]), priceText(way, facts)]
    : [`needs ${way.needs.map((need) => NEEDS[need]).join(' or ')}`];
  return [EXTRA[id], ...facets].filter(Boolean).join(' · ');
}

// The question: only a Claude plan, or nothing that can hear.
export const HEAR_TITLE = 'How should Moonwalk hear you?';
export const HEAR_LEAD = 'You talk, and Moonwalk clicks and types for you. Pick what turns your voice into text – you can change it later in Settings › Models.';
export const USE_CLAUDE = 'Use Claude';
export const USE_CLAUDE_TEXT = 'Works right away with your Claude plan, only a little slower. Anthropic, the maker of Claude, doesn\'t want apps to use it this way.';
export const USE_DEEPGRAM = 'Add a Deepgram key';
export const USE_DEEPGRAM_TEXT = 'Fastest: Deepgram is a service that writes down speech. You start with $200 of free credit, no card needed.';
export const USE_CHATGPT = 'Connect ChatGPT';
export const USE_CHATGPT_TEXT = 'Sign in with the ChatGPT or Codex plan you have. Listening is included.';
export const USE_LOCAL = 'Listen on this computer';
export const USE_LOCAL_TEXT = 'Free, and your voice stays here. Downloads a speech model first and makes more mistakes.';

// No AI at all.
export const AI_TITLE = 'Moonwalk needs an AI first';
export const AI_LEAD = 'You talk, and Moonwalk clicks and types for you. For that it needs an AI: a ChatGPT, Claude or GitHub Copilot plan, or an API key.';
export const CONNECT_AI = 'Connect an AI';

// The hint: the ChatGPT plan has free credits.
export const CREDITS_TITLE = 'Moonwalk can be much faster';
export const CREDITS_LEAD = 'Moonwalk is much faster with a decision model, a small AI that only picks the next click. Your ChatGPT plan already pays for one.';
export const CREDITS_NOTE = 'Your plan includes free credits each month. They work once you have paid for the plan for 7 days, and no card is needed. After linking, Codex no longer runs on API keys of that organisation; Codex in your plan stays as it is.';
export const LET_AI = 'Let the AI set it up';
export const OWN_KEY = 'Enter a key myself';
export const NOT_NOW = 'Not now';
/** Goes into the Manager's composer; the person sends it. */
export const CREDITS_REQUEST = 'Please set up a decision model for Moonwalk with the free API credits of my ChatGPT plan. In my browser, open ChatGPT › Settings › Billing, link the credits to my own API organisation, create an API key there and add it in Autark under Settings › Models. Add no payment method. Before you link it, check whether I use Codex with API keys of that organisation, because that stops working, and tell me if so.';

/** One quiet line for a start without a question. */
export const FASTER_LINE = 'Moonwalk is faster with a decision model. It needs an OpenAI API key or a GitHub Copilot plan.';
export const CORRECT_LINE = 'ChatGPT hears each sentence a second time and corrects wrong words, so your voice also goes to OpenAI.';
export const FASTEST_EARS = 'Fastest: a Deepgram key, with $200 of free credit and no card needed.';

/** The quiet lines of a start, each once; none of them stops it. */
export function quietLines(plan: MoonPlan): string[] {
  return [...(plan.correct ? [CORRECT_LINE] : []), ...(plan.hint === 'faster' ? [FASTER_LINE] : [])];
}
