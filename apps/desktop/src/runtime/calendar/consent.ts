// May this turn's AI have the person's Google Calendar data? Google's Limited Use rules allow a transfer only with the
// user's consent. Two things decide, and only here: the allowed list (calendar-ai-providers.json, rules {provider, auth,
// plan?} on the account's own fields, "*" = any) and the person's yes per provider company. The list goes first, so
// narrowing it takes effect at once; a model on this PC needs neither, its data never leaves.
// Owns: the list's one reader, the stored yes, the one question. Never: asks while one is open, or reads Google itself.

import type { RuntimeServices } from '../contracts.ts';
import type { ToolContext } from '../tools/types.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { LOCAL_PROVIDER_IDS } from '../../shared/model/charge.ts';
import { PROVIDER_NAMES, type Account, type ProviderId } from '../../shared/model/providers.ts';
import { isFinished } from '../../shared/model/tasks.ts';
import { welcomeLanguage } from '../../shared/text/welcome-languages.ts';
import { KvRepo } from '../store/kv.ts';
import { followTodos, saidYes } from '../tasks/consent-answer.ts';
import RULES from './calendar-ai-providers.json' with { type: 'json' };

export type TurnAccount = Pick<Account, 'provider' | 'auth' | 'plan'>;
/** Who would receive Google data: the turn's agent, its account, and the task or chat it works on. */
export interface AgentTurn { agentId: string; agentName: string; account?: TurnAccount; taskKey: string }
export interface ProviderRule { provider: string; auth: string; plan?: string }
export type ConsentServices = Pick<RuntimeServices, 'db' | 'clock' | 'settings' | 'tasks' | 'bus' | 'log'>;

/** A turn with no task counts as a new one each day: a chat lasts for months, and a "not now" there must not. */
export function turnOf(ctx: ToolContext): AgentTurn {
  const chat = ctx.conversationId ?? ctx.split?.parentConversationId;
  const day = new Date(ctx.services.clock.now()).toISOString().slice(0, 10);
  return {
    agentId: ctx.agent.id, agentName: ctx.agent.name, ...(ctx.account ? { account: ctx.account } : {}),
    taskKey: ctx.taskId ?? ctx.split?.parentTaskId ?? (chat ? `${chat}@${day}` : ctx.runId),
  };
}

const NS = 'calendar-consent';

interface Held {
  /** Company → when the person allowed it. */
  yes?: Record<string, number>;
  /** Company → the open question and the task it was asked in. */
  asked?: Record<string, { taskId: string; taskKey: string }>;
  /** Company → the task in which they said "not now": no second question there. */
  notNow?: Record<string, string>;
}

const COMPANIES: Partial<Record<ProviderId, [id: string, name: string]>> = {
  claude: ['anthropic', 'Anthropic (Claude)'], anthropic: ['anthropic', 'Anthropic (Claude)'],
  codex: ['openai', 'OpenAI'], openai: ['openai', 'OpenAI'],
  google: ['google', 'Google'], 'gemini-cli': ['google', 'Google'], antigravity: ['google', 'Google'],
  xai: ['xai', 'xAI'], 'grok-cli': ['xai', 'xAI'],
  copilot: ['github', 'GitHub (Copilot)'], 'kimi-cli': ['moonshot', 'Moonshot AI (Kimi)'],
};

/** Each company's own page on keeping a person's content out of training (read 12.12.2026); none found: no link. */
const TRAINING_HELP: Record<string, string> = {
  anthropic: 'https://privacy.claude.com/en/articles/12109829',
  openai: 'https://help.openai.com/en/articles/7730893-data-controls-faq',
};

/** The company the question names: a plan and an API key of one provider share one answer. */
export function companyOf(provider: string): { id: string; name: string } {
  const known = COMPANIES[provider as ProviderId];
  if (known) return { id: known[0], name: known[1] };
  return { id: provider, name: (PROVIDER_NAMES[provider as ProviderId] ?? provider).replace(/ API$/, '') };
}

const isLocal = (account: TurnAccount) => account.auth === 'local' || LOCAL_PROVIDER_IDS.has(account.provider);
const listed = (account: TurnAccount, rules: readonly ProviderRule[]) => rules.some((rule) =>
  (rule.provider === '*' || rule.provider === account.provider) && (rule.auth === '*' || rule.auth === account.auth)
  && (rule.plan === undefined || rule.plan === account.plan));

const held = (s: Pick<ConsentServices, 'db'>, userId: string): Held => new KvRepo(s.db).get<Held>(NS, userId) ?? {};
const keep = (s: Pick<ConsentServices, 'db' | 'clock'>, userId: string, value: Held) => new KvRepo(s.db).set(NS, userId, value, s.clock.now());

/** Whether this account may get `userId`'s Google Calendar data now. */
export function hasCalendarConsent(s: Pick<ConsentServices, 'db'>, userId: string, account: TurnAccount, rules: readonly ProviderRule[] = RULES): boolean {
  if (isLocal(account)) return true;
  return listed(account, rules) && held(s, userId).yes?.[companyOf(account.provider).id] !== undefined;
}

export function setCalendarConsent(s: Pick<ConsentServices, 'db' | 'clock'>, userId: string, provider: string): void {
  const state = held(s, userId);
  const company = companyOf(provider).id;
  const notNow = Object.fromEntries(Object.entries(state.notNow ?? {}).filter(([one]) => one !== company));
  keep(s, userId, { ...state, yes: { ...state.yes, [company]: s.clock.now() }, notNow });
}

/** Reads answered questions: a yes is stored; anything else only notes not to ask again in that task. */
function settle(s: ConsentServices, userId: string): void {
  for (const [company, open] of Object.entries(held(s, userId).asked ?? {})) {
    const task = s.tasks.get(open.taskId);
    if (task && !isFinished(task.status)) continue;
    const state = held(s, userId);
    const asked = Object.fromEntries(Object.entries(state.asked ?? {}).filter(([one]) => one !== company));
    const yes = task?.status === 'done' && saidYes(task.result?.answer);
    keep(s, userId, { ...state, asked, ...(yes ? { yes: { ...state.yes, [company]: s.clock.now() } } : { notNow: { ...state.notNow, [company]: open.taskKey } }) });
    s.log.info(`calendar consent: ${yes ? 'allowed' : 'not now'}`, { company });
  }
}

/** Answers are read as they come, and once at start for one given while this PC was off. Returns the stop. */
export function followCalendarConsent(s: ConsentServices): () => void {
  settle(s, HUMAN_ID);
  return followTodos(s, () => settle(s, HUMAN_ID));
}

/** One open question per company. False: they said "not now" in this task, so it is not asked again here. */
function ask(s: ConsentServices, userId: string, turn: AgentTurn, company: { id: string; name: string }): boolean {
  const state = held(s, userId);
  if (state.asked?.[company.id]) return true;
  if (state.notNow?.[company.id] === turn.taskKey) return false;
  const german = welcomeLanguage(s.settings.get().profile.language) === 'de';
  const agent = turn.agentName.slice(0, 60);
  const question = german
    ? `Darf ${agent} für Aufgaben die nötigen Kalendernamen und Termindetails an ${company.name} senden? Tipp: Schalte dort das Training mit deinen Daten aus.`
    : `May ${agent} send the calendar names and event details a task needs to ${company.name}? Tip: turn off training on your data there.`;
  const help = TRAINING_HELP[company.id];
  const own = german
    ? 'Autark selbst nutzt deine Google-Daten nicht, um allgemeine KI-Modelle zu entwickeln, zu verbessern oder zu trainieren.'
    : 'Autark itself does not use your Google data to develop, improve or train general AI models.';
  const task = s.tasks.create({
    title: question, assigneeKind: 'human', createdBy: turn.agentId, origin: { source: 'calendar-consent', label: 'Google Calendar' },
    notes: help ? `${own}\n\n${german ? 'Training ausschalten' : 'Turn training off'}: ${help}` : own,
    widget: { type: 'choice', question, options: [{ label: german ? 'Erlauben' : 'Allow', value: 'yes' }, { label: german ? 'Nicht jetzt' : 'Not now', value: 'no' }] },
  }, { runtimeWidget: true }); // one open question per company is `asked` below
  keep(s, userId, { ...state, asked: { ...state.asked, [company.id]: { taskId: task.id, taskKey: turn.taskKey } } });
  return true;
}

/**
 * Lets a Google read or write for this turn through, or throws the one line to pass on. An allowed provider without the
 * person's yes raises one question to them; nothing is sent before they allow it.
 */
export function requireCalendarConsent(s: ConsentServices, userId: string, turn: AgentTurn, rules: readonly ProviderRule[] = RULES): void {
  const { account } = turn;
  const closed = (why: string) => new WorkforceError('forbidden', `${why} Nothing was read or changed in Google Calendar.`);
  if (!account) throw closed('Google Calendar stays closed: this call does not say which AI account it runs on.');
  if (isLocal(account)) return;
  const company = companyOf(account.provider);
  if (!listed(account, rules)) {
    throw closed(`Calendar is off for ${company.name} ${account.auth === 'cli' ? 'plan' : 'API'} logins: Google allows it only for providers that don't train on it.`);
  }
  settle(s, userId);
  if (hasCalendarConsent(s, userId, account, rules)) return;
  throw closed(ask(s, userId, turn, company)
    ? `Google Calendar is not shared with ${company.name} yet: I asked the person. Try again once they allow it.`
    : `The person said not now to sharing Google Calendar with ${company.name}.`);
}
