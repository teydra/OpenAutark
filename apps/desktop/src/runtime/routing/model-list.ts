// The models.list tool's text: what runs now, best first, and the accounts in the order a turn takes them, so the agent
// can pick a model or an account itself (model.set) and sees which plans are in use and when their quota resets.
// Decisions and embeddings are uses of their own (B-072): what answers them now and the connected models made for them.
// Owns: this text. Never: changes state, routes a turn.

import type { RuntimeServices } from '../contracts.ts';
import type { Agent } from '../../shared/model/org.ts';
import { servesUse } from '../../shared/model/models-uses.ts';
import type { Account, ModelInfo } from '../../shared/model/providers.ts';
import { compareAccounts } from '../../shared/model/account-order.ts';
import { accountCharge } from '../../shared/model/charge.ts';
import { isDecisionModel, usesLine } from '../context/setup-facts.ts';
import { profileZone, stampText } from '../context/time.ts';
import { headroom } from '../accounts/candidates.ts';
import { holdOf } from '../accounts/plan-hold.ts';
import { effectivePolicy, excludes } from './policies.ts';
import { ownNote } from '../models/catalog-merge.ts';
import { inputsLegend, inputsTag } from '../models/hears.ts';
import { modelAccess, newestOnly, runnableEntries, tierRank } from './pool.ts';
import { personNote } from './uses-settings.ts';
import { effortRange, priceText, scoresLegend, scoresText, sourceOf, temperatureTag } from './model-facts.ts';

export const MAX_MODELS = 30;
export const NO_MODELS_TEXT = 'No model is connected yet. The person adds a plan, an API key or a local server in Settings → Models.';

export interface ModelListInput {
  services: RuntimeServices;
  agent: Agent;
  category?: string;
  includeUnavailable?: boolean;
}

export function modelList(input: ModelListInput): string {
  const s = input.services;
  if (input.category === 'decision') return useModelList(s);
  const listed = s.catalog.list().filter((model) => !model.functions?.length);
  if (!listed.length) return NO_MODELS_TEXT;
  const policy = effectivePolicy(s, input.agent);
  const access = modelAccess(s);
  const models = listed.filter((model) => !excludes(policy.avoid, model));
  const runnable = runnableEntries(models, access.accountsFor);
  const newest = new Set(newestOnly(runnable).map(({ model }) => model.id));
  for (const entry of runnable) entry.accounts.sort((a, b) => compareAccounts(a, b, access.now, entry.model.model));
  const rank = (model: ModelInfo) => model.smarts ?? model.scores?.overall ?? -1;
  const ready = runnable.sort((a, b) => Number(newest.has(b.model.id)) - Number(newest.has(a.model.id))
    || tierRank(b.model.tier) - tierRank(a.model.tier) || rank(b.model) - rank(a.model)
    || compareAccounts(a.accounts[0], b.accounts[0], access.now) || a.model.id.localeCompare(b.model.id));
  const running = new Set(ready.map(({ model }) => model.id));
  const others = models.filter((model) => !running.has(model.id));
  const { notes } = s.settings.get().routing;
  const lines = ready.map(({ model, accounts }) => `${lineOf(model, notes, accounts[0])}${newest.has(model.id) ? '' : ' · older version, runs when named'}`);
  if (input.includeUnavailable) lines.push(...others.map((model) => `${lineOf(model, notes)} · cannot run now`));
  const own = policy.pin ? `My model is ${policy.pin}.` : 'I have no model of my own: I run on the company default, else the best connected one.';
  return [
    'Models that run now, best first:',
    'API $in/$out per 1M tokens · smarts = our estimate 0…100 · ours = our experience',
    ...[inputsLegend((input.includeUnavailable ? models : ready.map(({ model }) => model)).map(inputsTag)), scoresLegend(models)].filter(Boolean),
    ...lines.slice(0, MAX_MODELS),
    ...(lines.length > MAX_MODELS ? [`… ${lines.length - MAX_MODELS} more not shown.`] : []),
    ...(!input.includeUnavailable && others.length ? [`${others.length} more cannot run now (includeUnavailable: true lists them).`] : []),
    ...(models.length < listed.length ? [`Left out, not to be used here: ${policy.avoid.join(', ')}.`] : []),
    ...accountLines(s, policy.account),
    `${own} models.set names another model, effort or account for me; it applies from my next turn (now: true: at once). Another model reads my whole context again, so I switch seldom.`,
  ].join('\n');
}

function lineOf(model: ModelInfo, notes: Record<string, string> | undefined, account?: Account): string {
  const own = personNote(notes, model);
  const named = model.name && model.name.toLowerCase() !== model.model.toLowerCase();
  return `- ${[
    named ? `${model.id} (${model.name})` : model.id, model.tier, sourceOf(model, account), effortRange(model.efforts), priceText(model),
    model.smarts !== undefined ? `smarts ${model.smarts}` : undefined, scoresText(model),
    own ? `the person's own: ${own}` : model.note && ownNote(model.note) ? `ours: ${model.note}` : model.note, temperatureTag(model), inputsTag(model),
  ].filter(Boolean).join(' · ')}`;
}

/** The accounts in the order a turn takes them: plans first (the week that resets soonest), then credits, then paying keys. */
function accountLines(s: RuntimeServices, chosen: string | undefined): string[] {
  let accounts: Account[] = [];
  try { accounts = s.accounts.list().filter((account) => account.enabled); } catch { return []; }
  if (!accounts.length) return [];
  const now = s.clock.now();
  const zone = profileZone(s);
  return ['Accounts, in the order a turn takes them:', ...accounts.sort((a, b) => compareAccounts(a, b, now)).map((account) => {
    const hold = holdOf(account, now);
    const left = headroom(account, now);
    const week = account.limits?.windows.find((window) => window.resetsAt && window.resetsAt > now && window.windowMinutes >= 10_000);
    const charge = accountCharge(account);
    return `- ${account.id} · ${account.label || account.provider} · ${charge === 'paid' ? 'billed per use' : account.credits ? 'API credit' : charge}${left !== undefined ? ` · ${Math.round(left)}% left` : ''}${week ? ` · week resets ${stampText(week.resetsAt!, zone, now)}` : ''}${hold ? ` · held until ${stampText(hold.until, zone, now)}` : ''}${account.state === 'ok' || account.state === 'unknown' ? '' : ` · ${account.state}`}${account.id === chosen ? ' · the one I chose' : ''}`;
  })];
}

/** Decisions: the model that answers now, then the connected models made for that use. */
function useModelList(s: RuntimeServices): string {
  let now = '';
  let accounts: Account[] = [];
  try { now = usesLine(s); } catch { /* a source that cannot be read: the list alone */ }
  try { accounts = s.accounts.list(); } catch { /* source as the provider tells */ }
  const made = s.catalog.list().filter((model) => model.available && isDecisionModel(model));
  const lines = made.slice(0, MAX_MODELS).map((model) => {
    const named = model.name && model.name.toLowerCase() !== model.model.toLowerCase();
    return `- ${named ? `${model.id} (${model.name})` : model.id} · ${sourceOf(model, accounts.find((account) => model.accounts.includes(account.id)))}`;
  });
  return [
    ...(now ? [`Now: ${now}`] : []),
    lines.length ? 'Decision models connected (settings.json routing.decision takes the id):' : 'Decision models connected: none (knowledge.open autark/models-and-providers shows the ways to add one).',
    ...lines,
  ].join('\n');
}
