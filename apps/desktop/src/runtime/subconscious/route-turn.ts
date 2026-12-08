// The subconscious's weighing of a turn (Unterbewusstsein v1 14.11.2026, owner 13.11.: "wie schwierig ist diese Anfrage …
// vordenken"; v2 15.11.; Runde „Halb“ 21.11.): the parts the mind (mind.ts, 03.12.2026 – one kept conversation per agent in
// place of a one-shot call before each turn) reads and takes. The mind names the coming turn's effort – never 'none': thinking
// stays on (owner 09.11.) – as the subconscious's step for that one turn (agents/next-route.ts, by 'subconscious'); it names
// no model (17.11.2026, measured 15.–17.11.: the call caused 77 model switches, 64 on a live cache): the model is the router's.
// EFFORT_TEXT weighs the hardest step over the whole scale – the least it needs – by three questions that are the answer's own
// fields (is its way fixed, would a miss show by itself, must several things fit together); who wrote the message weighs nothing
// (measured 19.–20.11.: 461 of 493 efforts set were high or xhigh before).
// requestHolds runs first on every turn: a step the mind set for an earlier message ends (a turn that never reached its engine
// leaves it stored), and an effort already decided – the agent's own request (model.set), its task's or its fixed effort –
// holds (review 14.11.: the call replaced such a request): the mind's line then says so (HELD_LINE). A turn that does not wait
// for the answer hears BESIDE_LINE: an effort that comes late would be another message's.
// What another effort costs (effortCost): measured, an effort change keeps the cache on Claude Code and Codex, whose cache
// lives an hour; on our own API engines the effort shapes the rendered prompt, so while their five-minute cache lives
// (cacheLife) another effort writes the context into it again – the line says so with the price table's write and read
// price (models/pricing.ts cachePrices), and only there. cacheLife is also how long a mind lives without a line.
// FIXES-3 D1: the why on the run's route is for the person – in their language (languageLine) and about how heavy the turn is.
// Owns: these texts and lines (EFFORT_TEXT, languageLine, turnFacts, standingWords, effortCost, HELD_LINE, BESIDE_LINE), requestHolds
// and the step (takeEffort). Never: names or sets a model, sets the effort 'none', or replaces an effort the agent, its task or
// its fixed setting decided.

import type { RuntimeServices } from '../contracts.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { Effort } from '../../shared/model/providers.ts';
import { EFFORT_ORDER } from '../models/efforts.ts';
import { pendingRoute, setNextRoute, takeNextRoute } from '../agents/next-route.ts';
import { CACHE_COLD_MS } from '../agents/compaction-policy.ts';
import { coreInstructions } from '../agent-core/prompt.ts';
import { splitAtHave } from '../org/hire.ts';
import { newestLineChoice } from '../routing/policies.ts';
import { priorFor } from '../models/catalog-merge.ts';
import { cachePrices } from '../models/pricing.ts';
import { Priors } from '../models/priors.ts';
import { languageName } from '../context/environment.ts';

/**
 * How the mind weighs a turn's effort (mind.ts MIND_SYSTEM; Runde „Halb“ 21.11.2026: the hardest step over the whole scale – the
 * least it needs – by three questions that are the answer's own fields; who wrote the message weighs nothing).
 */
export const EFFORT_TEXT = "A turn runs at one effort from what wakes it – the person's message, a colleague's or its task – to its reply, so I set it before it starts, by the hardest part the turn will meet: the work it sets going, not its length. Effort is how long the main AI thinks before each step: too little sends it down a wrong path that later turns follow, too much costs time and money on every step and changes nothing in the result – so I look for the least the hardest step needs. I weigh three things in that hardest step: whether its way is already fixed, whether a miss would show by itself, and how much has to fit together. low: the way is fixed and the result can be held against what is given. medium: the way is clear and a miss shows at once when the step runs – the normal for everyday work. high: the way has to be chosen, or it hangs on meaning or tone, and a miss would pass unnoticed. xhigh: several things have to fit together at once, or the cause is still unknown. max: the result itself is the point – a wording or a decision that has to be the best one – or xhigh fell short. Neither the length of a message nor who wrote it changes the weight. An effort the person picked in this chat for their newest message is what they want now; why says how heavy the turn is, in one short sentence the person reads in the run log.";

const WHY_CHARS = 200;
/** At most this much of "What I have here" (the largest of the 6 live parts 14.11.2026: 15,183 characters – each is read whole). */
const STANDING_CHARS = 16_000;
/** The efforts the mind sets: every one with thinking (owner 09.11.: thinking is never turned off). */
export const EFFORTS: readonly Effort[] = EFFORT_ORDER.filter((effort) => effort !== 'none');
/** What wakes the turn, as the mind's line names it. */
export const WAKE_LABEL = { person: "What wakes the turn – the person's new message:", colleague: "What wakes the turn – a colleague's message:", task: 'What wakes the turn – its task:' } as const;
/** The app's own notice on the task that wakes the turn (08.12.2026, grounds.ts): a status line, never a fact, an OK or a note's source. */
export const NOTICE_LABEL = "The app's notice on it (a status line, no one's words – never a fact, an approval or a note):";
/** The agent's newest runs the lines read for its last turn. */
const RECENT_RUNS = 50;

/**
 * The person's standing words as the agent keeps them: its own facts – "What I have here" of its SYSTEM.md to the end, as the app splits
 * it (org/hire.ts splitAtHave), with the parts and subheadings each agent sorts them into (agreements, ways of working, model wishes,
 * not by day); whole, as the main AI reads it every turn (reviews 14.11.: a cut by position or at the next heading lost live model
 * lines), within STANDING_CHARS; '' without that part.
 */
export function standingWords(services: RuntimeServices, agent: Agent): string {
  try {
    const { tail } = splitAtHave(coreInstructions(services, agent).replace(/\r\n?/g, '\n'));
    const part = tail.split('\n').slice(1).map((line) => line.trimEnd()).filter((line) => line.trim()).join('\n'); // without its heading
    const text = part.length > STANDING_CHARS ? `${part.slice(0, STANDING_CHARS)} …` : part;
    try { return services.secrets.redact(text); } catch { return text; }
  } catch {
    return '';
  }
}

/** A task's request ends with the task (done, dropped or gone), as planTurn reads it. */
const finished = (services: RuntimeServices) => (taskId: string): boolean => {
  const status = services.tasks.get(taskId)?.status;
  return !status || status === 'done' || status === 'dropped';
};

/**
 * Before my call, on every turn: a step I set for an earlier message ends here (it was that message's); then true when the
 * turn's effort is decided already – the agent's own step (model.set), its task's effort or its fixed effort. A model the
 * agent asked for that waits for its boundary decides no effort.
 */
export function requestHolds(services: RuntimeServices, agent: Pick<Agent, 'id' | 'modelPolicy'>, taskId: string | undefined): boolean {
  const step = pendingRoute(services.db, agent.id, undefined, () => false);
  if (step?.by === 'subconscious') takeNextRoute(services.db, agent.id, step.stepAt);
  const pending = pendingRoute(services.db, agent.id, taskId, finished(services));
  return pending?.stepAt !== undefined || pending?.effort !== undefined || agent.modelPolicy?.effort !== undefined;
}

/**
 * The person's profile language as a fact of the mind's stable part (FIXES-3 D1, real run 18.11.2026: the why came in Russian,
 * French, Spanish and Polish on an English profile), as the call voice is given it (calls/talker-prompt.ts voiceSystem); '' without one.
 */
export function languageLine(services: RuntimeServices): string {
  try {
    const code = services.settings.get().profile?.language?.trim();
    return code ? `The person's language is ${languageName(code)}, so my why and my pointers are in ${languageName(code)}; a note keeps the language of the exchange.` : '';
  } catch {
    return '';
  }
}

/**
 * The line the call reads about how the coming turn runs – the model and effort of my last turn (any chat: one context) and
 * the effort the person picked for their newest message (read off that line, routing/policies.ts newestLineChoice – a pick
 * applies to one message); '' when nothing is known. Runde „Halb“ 21.11.2026: no floor for a
 * person's line – the weighing decides for every wake alike.
 */
export function turnFacts(services: RuntimeServices, agent: Agent, conversationId: string | undefined): string {
  try {
    const last = services.runs.list(agent.id, RECENT_RUNS).find((item) => !item.splitId && item.model);
    const name = last?.model ? services.catalog.get(last.model)?.name ?? last.model : '';
    const parts = [name ? `its last turn ran on ${name}${last?.effort ? ` at effort ${last.effort}` : ''}` : 'no turn yet'];
    const effort = newestLineChoice(services, conversationId, agent.id).effort;
    if (effort) {
      const person = services.settings.get().profile?.name?.trim() || 'the person';
      parts.push(`${person} picked effort ${effort} for their newest message – what they want now`);
    }
    return `The main AI's coming turn: ${parts.join('; ')}.`;
  } catch {
    return '';
  }
}

/**
 * Whether another effort keeps the prompt cache on the engine and model of the main AI's last turn (sources read 15.11.2026;
 * measured 15.–17.11.2026: 388 of 388 effort changes on Claude Code read their context from the cache). Claude Code – each
 * Autark turn starts it with --resume and --effort – keeps it on Fable 5.1 and later, Opus 5.5, Sonnet 5.5 and Haiku 5.5 with
 * a plan or key; on other models each effort has its own cache (code.claude.com/docs/en/prompt-caching, "Changing effort level"; the API
 * does it with a per-message effort, platform.claude.com/docs/en/build-with-claude/effort-per-message). Codex keeps it on GPT-6 models
 * (E4 14.11.: Sol medium → high on the app server, 99 % cached; OpenAI keeps the prefix with a configuration_update item,
 * developers.openai.com/api/docs/guides/prompt-caching). Our own API engines put the effort at the top of each request, where it shapes
 * the rendered prompt (the same two docs): another effort writes the context again. Undefined where nothing is known.
 */
export function effortKeepsCache(engine: string | undefined, modelId: string): boolean | undefined {
  const model = modelId.slice(modelId.indexOf(':') + 1);
  if (engine === 'claude') return /^claude-(?:(?:opus|sonnet|haiku)-5-5|(?:fable|mythos)-(?:5-[1-9]|[6-9]))/.test(model);
  if (engine === 'codex') return /^gpt-(?:[6-9]|\d{2,})/.test(model) ? true : undefined;
  if (engine === 'anthropic' || engine === 'openai') return false;
  return undefined;
}

/** "4", "0.2", "2.5": a price per 1M without trailing zeros. */
const dollars = (value: number) => String(Math.round(value * 100) / 100);

/**
 * How long the prompt cache of the engine the main AI's last turn ran on lives: an hour on the plan engines (Claude Code with
 * CLAUDE_CODE_PROMPT_CACHE_TTL=1h, Codex – measured 15.–17.11.2026), five minutes on our own API calls (anthropic.ts sends
 * cache_control ephemeral without a ttl, the 5-minute cache; OpenAI evicts an idle prefix after 5–10 minutes).
 */
export function cacheLife(engine: string | undefined): { ms: number; text: string } {
  return engine === 'claude' || engine === 'codex' ? { ms: CACHE_COLD_MS, text: 'an hour' } : { ms: 5 * 60_000, text: 'five minutes' };
}

/**
 * What another effort costs now – a line only where it costs something: the main AI's last turn ran within the life of its
 * cache (cacheLife) on an engine where another effort does not keep it (effortKeepsCache false). The context is then written
 * into the cache again at the price table's write price (the prior's, else its input price) instead of read at its cached
 * price (the prior's, else a tenth of the input price); '' everywhere else – the effort is free.
 */
export function effortCost(services: RuntimeServices, agent: Agent, now: number): string {
  try {
    const last = services.runs.list(agent.id, RECENT_RUNS).find((run) => !run.splitId && run.model && (run.endedAt ?? run.startedAt));
    if (!last?.model || effortKeepsCache(last.engine, last.model) !== false) return '';
    const since = now - (last.endedAt ?? last.startedAt ?? 0);
    const life = cacheLife(last.engine);
    if (since > life.ms) return '';
    const info = services.catalog.get(last.model);
    const name = info?.name ?? last.model;
    const prior = priorFor(Priors.shipped(services.paths?.resources), info?.model ?? last.model.slice(last.model.indexOf(':') + 1), last.model);
    const { write, read } = cachePrices(prior, info);
    const price = write !== undefined && read !== undefined ? ` – $${dollars(write)} per 1M tokens written against $${dollars(read)} read` : '';
    const at = last.effort ? ` at effort ${last.effort}` : '';
    return `What another effort costs now: the main AI's last turn ran ${Math.max(0, Math.round(since / 60_000))} min ago on ${name}${at}, and its cache lives ${life.text}. On this engine another effort writes the whole context into the cache again${price}; the same effort reads it from there.`;
  } catch {
    return '';
  }
}

/** The mind's line where the turn's effort is decided already (requestHolds): it leaves it. */
export const HELD_LINE = "The main AI's coming turn runs at the effort its own request, its task or its fixed setting names – my effort is same.";

/** The mind's line where the turn starts without waiting (service.ts: the lane is slow, or a running call hands it over): what it points at reaches the next turn. */
export const BESIDE_LINE = "The main AI's turn has started already – my effort is same, and my pointers reach its next turn.";

/** The effort the mind named as the subconscious's step for this one turn, with its why; 'effort <e>'. */
export function takeEffort(services: RuntimeServices, agent: Agent, given: { effort: Effort; why: string }): string {
  const why = given.why.replace(/\s+/g, ' ').trim().slice(0, WHY_CHARS); // it stays on the run's route: the log carries no chat content
  setNextRoute(services.db, agent.id, { effort: given.effort, ...(why ? { reason: why } : {}), by: 'subconscious', at: services.clock.now() });
  return `effort ${given.effort}`;
}
