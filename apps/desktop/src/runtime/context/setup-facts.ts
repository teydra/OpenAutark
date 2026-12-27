// The app's live state, for the read tool app.status (tools/builtin/app-status.ts): first run, spaces, agents per space
// with their managers, accounts, usable strong models, paid use, linked PCs, paired phones/browsers. No turn
// carries the list. The decision models stand by name (usesLine). Every prompt carries one model table (modelsTable:
// price, the model table's scores and costs, plan/key/local) as its own volatile section ('models'), so a catalog change renews no session.
// context/environment.ts reuses cleanLabel and linkedPcs. An account shows what holds it (accounts/plan-hold.ts): "at its
// limit until <time>" or "cooling until <time>".
// Owns: collecting those facts (each source in its own try/catch, a failing one left out) and the renderings with their
// cap (SETUP_CAP). Never: shows account emails, CLI homes, base URLs, secret ids, limit percentages or tokens, or writes.

import type { RuntimeServices } from '../contracts.ts';
import { isManager } from '../../shared/model/agent-kind.ts';
import type { Space } from '../../shared/model/org.ts';
import { DECISION_PROVIDER, type AccountState, type ModelInfo, type ProviderId } from '../../shared/model/providers.ts';
import { chosenFor, useValue, USE_AUTO, USE_LOCAL, USE_OFF } from '../../shared/model/models-uses.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { TokenService } from '../pwa/tokens.ts';
import { decisionConnection } from '../decision/systemone.ts';
import { isDecisionModelName } from '../models/catalog-merge.ts';
import { helperModel } from '../routing/helper-default.ts';
import { resolvePin, routeOrder } from '../routing/pins.ts';
import { defaultPolicy, excludes } from '../routing/policies.ts';
import { factsTable, specialistKinds } from '../routing/model-facts.ts';
import { availableEntries, modelAccess } from '../routing/pool.ts';
import { RunRepo } from '../store/runs.ts';
import { cleanLabel, holdState } from '../accounts/plan-hold.ts'; // B-080
import { liveCallNow } from '../calls/voice/wiring.ts';
import { profileZone } from './time.ts';

export const APP_STATUS_HEADER = '## App status (live)';
/** Hard cap of the rendered section (header included). */
export const SETUP_CAP = 1800;

export interface SetupFacts {
  onboarding?: { completed: boolean };
  spaces?: Array<{ name: string; kind: Space['kind'] }>;
  agents?: { active: number; bySpace: Array<{ space: string; count: number; managers: string[] }> };
  /** B-080: `hold` – what holds a plan account (accounts/plan-hold.ts). */
  accounts?: Array<{ provider: ProviderId; label: string; state: AccountState; plan?: string; hold?: string }>;
  models?: { strong: string[]; other: string[] };
  routing?: { paidFallback: boolean };
  /** What answers decisions now, in words (decisionWords). */
  uses?: string;
  linkedPcs?: Array<{ name: string; online: boolean }>;
  /** B-078 (D5): access is the accepted rows – `bind` only when browsers reach this PC beyond itself (lan, tailscale). */
  phones?: { bind?: string; paired: number };
  /** Whether a live call can start now, and why not (calls/voice/wiring.ts). */
  live?: { ready: boolean; why?: string };
}

/** An account label without e-mail addresses (accounts/plan-hold.ts); also context/environment.ts, accounts/relogin.ts, the accounts tools. */
export { cleanLabel };

const quiet = <T>(read: () => T, fallback: T): T => { try { return read(); } catch { return fallback; } };

/** "<model> on <account>": the account's label without its e-mail, else the provider. */
function onAccount(services: RuntimeServices, model: string, accountId: string | undefined, provider: string): string {
  const account = accountId ? services.accounts.list().find((entry) => entry.id === accountId) : undefined;
  return `${model} on ${account ? cleanLabel(account.label, account.email) : provider}`;
}

/** A model made for decisions: one of a decision connection, or a decision family a server lists (nimble, tev1 …). */
export const isDecisionModel = (model: Pick<ModelInfo, 'provider' | 'model'>): boolean => model.provider === DECISION_PROVIDER || isDecisionModelName(model.model);

/** What answers decisions now, in a few words: a decision connection, else the chat model that stands in – a model chosen for
 *  decisions, else the helper default's. Read now without a route (a turn's router can differ for a moment, routing/helper-default.ts helperModel). */
function decisionWords(services: RuntimeServices): string {
  const connection = decisionConnection(services);
  if (connection) return `${onAccount(services, connection.model, connection.account.id, connection.account.provider)} (a decision model)`;
  const models = services.catalog.list();
  const chosen = chosenFor(services.settings.get().routing, 'decision');
  const pinned = chosen ? resolvePin(models, chosen, routeOrder(services)) : undefined;
  const pick = pinned?.available ? { model: pinned, accountId: pinned.accounts[0] } : helperModel(services);
  const gone = chosen && !pinned?.available ? `; ${chosen} is not available now` : '';
  if (!pick) return `no model connected${gone}`;
  const none = models.some((model) => model.available && isDecisionModel(model)) ? 'no decision model chosen' : 'no decision model connected';
  const kind = isDecisionModel(pick.model) ? 'a decision model' : `a chat model; ${none}`;
  return `${onAccount(services, pick.model.name, pick.accountId, pick.model.provider)} (${kind}${gone})`;
}

const usesText = (words: string) => `Decisions: ${words} (settings.json routing.decision)`;

/** The live line of this use, by model name (the manager's turn, app.status, models.list). */
export function usesLine(services: RuntimeServices): string {
  return usesText(decisionWords(services));
}

function agentFacts(services: RuntimeServices): NonNullable<SetupFacts['agents']> {
  const active = services.org.list().filter((agent) => !agent.archivedAt);
  const spaces = services.org.spaces().filter((space) => !space.archivedAt);
  const groups = [...spaces.map((space) => ({ id: space.id as string | undefined, name: space.name })), { id: undefined, name: spaces.length ? 'no space' : '' }]; // G1: no spaces at all – no "no space" group
  const known = new Set(spaces.map((space) => space.id));
  const bySpace = groups.map((group) => {
    const members = active.filter((agent) => (group.id ? agent.spaceId === group.id : !agent.spaceId || !known.has(agent.spaceId)));
    return { space: group.name, count: members.length, managers: members.filter((agent) => isManager(agent, active)).map((agent) => agent.name) };
  }).filter((group) => group.count > 0);
  return { active: active.length, bySpace };
}

function modelFacts(services: RuntimeServices): NonNullable<SetupFacts['models']> {
  const rank = (model: ModelInfo) => (model.tier === 'frontier' ? 2 : model.tier === 'strong' ? 1 : 0) * 1000 + Math.round((model.relCost ?? 0) * 100); // within a tier the pricier first
  const usable = services.catalog.list().filter((model) => model.available).sort((a, b) => rank(b) - rank(a));
  const strong = usable.filter((model) => model.tier === 'frontier' || model.tier === 'strong');
  return { strong: strong.map((model) => model.name), other: usable.filter((model) => !strong.includes(model)).map((model) => `${model.name} (${model.tier})`) };
}

/** The runs whose models order the shortlist (the most recently started ones that are done): enough that one busy chat
 *  does not decide it, few enough that a model the team moved off drops back soon (08.12.2026: 512 were 5 hours of a busy
 *  company, days of a quiet one) – and the read stays the same size however long the history grows. */
const RECENT_MODEL_RUNS = 512;

/**
 * The model table of every agent's prompt (the volatile section 'models', context/prompt-volatile.ts): the work models that
 * can run now with the model table's overall, intelligence, people's votes and effort note, list price,
 * cost per task and per solved task per test, how a turn on each is paid, our note and the sources' credits (routing/model-facts.ts factsTable); ''
 * when the catalog cannot be read or nothing is connected. Recent use decides which of them stand in it (RECENT_MODEL_RUNS).
 */
export function modelsTable(services: RuntimeServices, details?: string[]): string {
  return quiet(() => {
    const { autoFor } = modelAccess(services); // what Auto may pick: a key kept to images is no work model here (pool.ts)
    const out = quiet(() => defaultPolicy(services)?.avoid, undefined) ?? []; // what the company excludes is no choice for a part either
    const entries = availableEntries(services.catalog.list().filter((model) => !specialistKinds(model) && !excludes(out, model)), autoFor);
    const recent = quiet(() => new RunRepo(services.db).recentModelCounts(RECENT_MODEL_RUNS), []);
    return factsTable(entries, recent, quiet(() => services.settings.get().routing.notes, undefined), details);
  }, '');
}

/** The linked PCs (not this one, not removed or half-paired) and whether each is online now, `others`: another person's; throws
 *  without devices. Also context/environment.ts and companies.list (B-075). */
export function linkedPcs(services: RuntimeServices): Array<{ n?: number; name: string; online: boolean; others?: true }> {
  const all = services.devices.list();
  const me = all.find((device) => device.self)?.user;
  return all
    .filter((device) => device.kind === 'pc' && !device.self && !device.revokedAt && device.status !== 'revoked' && device.status !== 'pairing')
    .map((device) => ({ ...(device.n !== undefined ? { n: device.n } : {}), name: device.name, online: services.devices.online(device.id),
      ...(me !== undefined && device.user !== undefined && device.user !== me ? { others: true as const } : {}) }));
}

/** Collects every fact; a source that throws (or is not wired) is skipped and logged. */
export function collectSetupFacts(services: RuntimeServices): SetupFacts {
  const facts: SetupFacts = {};
  const read = <K extends keyof SetupFacts>(key: K, build: () => SetupFacts[K]) => {
    try {
      const value = build();
      if (value !== undefined) facts[key] = value;
    } catch (error) {
      try { services.log?.debug('setup fact skipped', { source: key, error: String(error) }); } catch { /* no logger */ }
    }
  };
  read('onboarding', () => ({ completed: Boolean(services.settings.get().onboarding.completed) }));
  read('spaces', () => services.org.spaces().filter((space) => !space.archivedAt).map((space) => ({ name: space.name, kind: space.kind })));
  read('agents', () => agentFacts(services));
  read('accounts', () => {
    const list = services.accounts.list();
    const now = quiet(() => services.clock.now(), Date.now());
    const zone = profileZone(services);
    return list.map((account) => {
      const item: NonNullable<SetupFacts['accounts']>[number] = {
        provider: account.provider, label: cleanLabel(account.label, account.email), state: account.enabled === false ? 'disabled' : account.state,
      };
      if (account.plan?.trim()) item.plan = excerpt(account.plan, 20);
      const hold = holdState(account, now, zone);
      if (hold) item.hold = hold;
      return item;
    });
  });
  read('models', () => modelFacts(services));
  read('routing', () => ({ paidFallback: Boolean(services.settings.get().routing.allowPaidFallback) }));
  read('uses', () => decisionWords(services));
  read('linkedPcs', () => linkedPcs(services));
  read('phones', () => {
    const settings = services.settings.get();
    const paired = new TokenService(services.db, services.clock).devices().length;
    const phones: NonNullable<SetupFacts['phones']> = { paired };
    if (settings.pwa?.bind && settings.pwa.bind !== 'localhost') phones.bind = settings.pwa.bind;
    return phones;
  });
  read('live', () => liveCallNow(services));
  return facts;
}

/**
 * `head` + whole items joined by `separator` within `budget` characters, then "+N more" for the
 * rest (the count always survives the cap); `empty` when there are no items.
 */
function listLine(head: string, items: string[], budget: number, separator = ', ', empty = 'none'): string {
  if (!items.length) return excerpt(head + empty, budget);
  let line = head;
  let shown = 0;
  for (const item of items) {
    const rest = items.length - shown - 1;
    const next = (shown ? separator : '') + item;
    if (line.length + next.length + (rest ? ` +${rest} more`.length : 0) > budget) break;
    line += next;
    shown += 1;
  }
  if (!shown) {
    line += excerpt(items[0], Math.max(12, budget - line.length - ` +${items.length} more`.length));
    shown = 1;
  }
  return shown < items.length ? `${line} +${items.length - shown} more` : line;
}

const name = (value: string) => excerpt(value, 32);
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** One "- " line per known fact, each within its own budget (the budgets, header and newlines sum below SETUP_CAP). */
function lines(facts: SetupFacts): string[] {
  const out: string[] = [];
  const add = (budget: number, line: string) => out.push(excerpt(`- ${line}`, budget));
  if (facts.onboarding) add(70, `First run: ${facts.onboarding.completed ? 'finished' : 'not finished'}`);
  if (facts.spaces) out.push(listLine('- Spaces: ', facts.spaces.map((space) => `${name(space.name)} (${space.kind})`), 150));
  if (facts.agents) {
    const managersOf = (list: string[]) => {
      const names = list.slice(0, 2).map(name).join(', ') + (list.length > 2 ? ` +${list.length - 2}` : '');
      return list.length ? ` (manager${list.length === 1 ? '' : 's'} ${names})` : '';
    };
    const [only] = facts.agents.bySpace;
    if (facts.agents.bySpace.length === 1 && !only.space) add(230, `Agents: ${facts.agents.active} active${managersOf(only.managers)}`);
    else out.push(listLine(`- Agents: ${facts.agents.active} active – `, facts.agents.bySpace.map((group) => `${name(group.space)} ${group.count}${managersOf(group.managers)}`), 230, ' · '));
  }
  if (facts.accounts) {
    const accounts = facts.accounts.map((account) => `${account.label} (${[account.provider, account.state, account.plan ? `plan ${account.plan}` : '', account.hold ?? ''].filter(Boolean).join(', ')})`);
    out.push(listLine('- Accounts: ', accounts, 320, '; ', 'none connected'));
  }
  if (facts.models) {
    const strong = facts.models.strong.slice(0, 3).map(name);
    const other = facts.models.other.slice(0, 2).map(name);
    add(130, strong.length
      ? `Strong model: usable – ${strong.join(', ')}`
      : `Strong model: none usable${other.length ? ` (usable: ${other.join(', ')})` : ' (no model usable)'}`);
  }
  if (facts.uses) add(300, usesText(facts.uses));
  if (facts.routing) add(70, `Routing: paid use ${facts.routing.paidFallback ? 'on' : 'off'}`);
  if (facts.linkedPcs) out.push(listLine('- Linked PCs: ', facts.linkedPcs.map((pc) => `${name(pc.name)} (${pc.online ? 'online' : 'offline'})`), 130));
  if (facts.phones) {
    const phones = facts.phones;
    add(100, `Paired phones/browsers: ${phones.paired}${phones.bind ? ` · browsers reach this PC over ${phones.bind}` : ''}`);
  }
  if (facts.live) add(150, `Live call: ${facts.live.ready ? 'can start now' : `cannot start now${facts.live.why ? ` – ${facts.live.why}` : ''}`}`);
  return out;
}

function render(header: string, body: string[]): string {
  if (!body.length) return '';
  const text = [header, ...body].join('\n');
  return text.length > SETUP_CAP ? `${text.slice(0, SETUP_CAP - 1).trimEnd()}…` : text;
}

/** The '## App status (live)' text of app.status (≤ SETUP_CAP characters); '' when no source could be read. */
export function renderSetupFacts(facts: SetupFacts): string {
  return render(APP_STATUS_HEADER, lines(facts));
}
