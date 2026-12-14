// An agent's model and effort, and where they are stored:
//   agent        → agents.model_policy (org.update, model.set): `pin` is the agent's model and `pinBy` who set it, `effort`,
//                  `account` the account it chose to run on, `avoid` models it never gets
//   chat + agent → conversation.settings.modelHints / efforts / temperatures[agentId] – the person's suggestion in the chat
//                  (the composer chip): information for the AI, never a route
//   global       → kv ns 'routing', key 'default_policy' – effort and avoid for every agent; the default model is the
//                  Work use, Settings.routing.work (a global setPolicy with a pin writes it there)
// Owns: validation of ModelPolicy input, set per scope, the PolicyApi factory for RPC, chatChoice and effectivePolicy.
// Never: routes (router.ts does) or lets the chat choice route.

import type { RuntimeServices } from '../contracts.ts';
import type { PolicyApi } from '../rpc/extras.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { Effort, ModelInfo, ModelPolicy } from '../../shared/model/providers.ts';
import type { Message } from '../../shared/model/chat.ts';
import { addressedAgents } from '../chat/sticky-model.ts';
import { newestPersonLine } from '../chat/person-line.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { KvRepo } from '../store/kv.ts';
import { normalizeEffort } from '../models/efforts.ts';

export interface PolicyScope {
  agentId?: string;
  conversationId?: string;
}

export const POLICY_NS = 'routing';
export const DEFAULT_POLICY_KEY = 'default_policy';
const TIERS: ReadonlyArray<ModelInfo['tier']> = ['local', 'small', 'strong', 'frontier'];
const COST_MODES: ReadonlySet<string> = new Set(['economy', 'balanced', 'best']);
const MAX_LIST = 50;
const MAX_ID = 200;
const MAX_NAME = 80;
const MAX_TEMPERATURE = 2;

function bad(message: string): never {
  throw new WorkforceError('bad_request', message);
}

function modelId(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null || value === '' || value === 'auto') return undefined;
  if (typeof value !== 'string' || value.length > MAX_ID || /[\u0000-\u001f]/.test(value)) bad(`Enter a valid model for ${field}.`);
  return value.trim() || undefined;
}

function tier(value: unknown, field: string): ModelInfo['tier'] | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (!TIERS.includes(value as ModelInfo['tier'])) bad(`Choose a valid ${field}.`);
  return value as ModelInfo['tier'];
}

function idList(value: unknown, field: string): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.length > MAX_LIST) bad(`Enter a valid list of models for ${field}.`);
  const out = [...new Set(value.map((item) => modelId(item, field)).filter((item): item is string => Boolean(item)))];
  return out.length ? out : undefined;
}

/** Validates and normalizes a policy (unknown fields dropped, 'auto' pin = no pin). floorTier, ceilingTier, costMode and
 *  prefer are kept for what older versions and Settings stored; routing reads none of them. */
export function cleanPolicy(value: unknown): ModelPolicy {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) bad('Enter a valid model policy.');
  const raw = value as Record<string, unknown>;
  const policy: ModelPolicy = {};
  const pin = modelId(raw.pin, 'the pinned model');
  if (pin) policy.pin = pin;
  if (raw.effort !== undefined && raw.effort !== null && raw.effort !== '' && raw.effort !== 'auto') {
    const effort = normalizeEffort(raw.effort);
    if (!effort) bad('Choose a valid effort.');
    policy.effort = effort;
  }
  if (typeof raw.account === 'string' && raw.account && raw.account !== 'auto' && raw.account.length <= MAX_ID) policy.account = raw.account;
  const floor = tier(raw.floorTier, 'lowest tier');
  const ceiling = tier(raw.ceilingTier, 'highest tier');
  if (floor && ceiling && TIERS.indexOf(floor) > TIERS.indexOf(ceiling)) bad('The lowest allowed tier is above the highest allowed tier.');
  if (floor) policy.floorTier = floor;
  if (ceiling) policy.ceilingTier = ceiling;
  if (raw.costMode !== undefined && raw.costMode !== null && raw.costMode !== '') {
    if (!COST_MODES.has(String(raw.costMode))) bad('Choose economy, balanced or best.');
    policy.costMode = raw.costMode as ModelPolicy['costMode'];
  }
  const prefer = idList(raw.prefer, 'preferred models');
  const avoid = idList(raw.avoid, 'avoided models');
  if (prefer) policy.prefer = prefer;
  if (avoid) policy.avoid = avoid;
  const pinBy = setBy(raw.pinBy);
  if (pinBy) policy.pinBy = pinBy;
  return policy;
}

/** B-083: who set the model (a name of at most MAX_NAME characters, when); anything else is dropped. */
function setBy(value: unknown): ModelPolicy['pinBy'] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const name = typeof raw.name === 'string' ? raw.name.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, MAX_NAME) : '';
  if (!name || typeof raw.at !== 'number' || !Number.isFinite(raw.at)) return undefined;
  return { name, at: raw.at, ...(raw.self === true ? { self: true } : {}) };
}

/** The single agent of a chat when a client names only the conversation (1:1 composer). */
function soleAgent(services: RuntimeServices, conversationId: string): string | undefined {
  const agents = services.chats.members(conversationId).filter((member) => member.kind === 'agent' && !member.leftAt);
  return agents.length === 1 ? agents[0].memberId : undefined;
}

/** The global default policy (or undefined); a pin is no part of it (the Work use is). */
export function defaultPolicy(services: RuntimeServices): ModelPolicy | undefined {
  const stored = new KvRepo(services.db).get<ModelPolicy>(POLICY_NS, DEFAULT_POLICY_KEY);
  if (!stored) return undefined;
  try {
    const { pin: _pin, ...rest } = cleanPolicy(stored);
    return rest;
  } catch { return undefined; }
}

/**
 * The person's suggestion for one agent in one chat (the composer chip): the model (modelHints, else an older chat's
 * `models` entry), the effort and the temperature (0..2) – information for the AI, never a route ('auto' = none).
 */
export function chatChoice(services: RuntimeServices, conversationId: string | undefined, agentId: string): { pin?: string; effort?: Effort; temperature?: number } {
  if (!conversationId) return {};
  const settings = services.chats.get(conversationId)?.settings;
  const pin = settings?.modelHints?.[agentId] ?? settings?.models?.[agentId];
  const effort = settings?.efforts?.[agentId] === 'auto' ? undefined : normalizeEffort(settings?.efforts?.[agentId]);
  const temperature = settings?.temperatures?.[agentId];
  const warmth = typeof temperature === 'number' && temperature >= 0 && temperature <= MAX_TEMPERATURE ? { temperature } : {};
  return { pin: typeof pin === 'string' && pin && pin !== 'auto' ? pin : undefined, effort, ...warmth };
}

type LineChoice = { pin?: string; effort?: Effort; temperature?: number };

/**
 * 26.11.2026: what the person picked in the composer for ONE message, read off that line (meta.modelHint, stamped when the
 * line was sent – chat/sticky-model.ts; the chat's own pick is gone by then). Only for an agent the line addresses (a
 * mention, a reply, else the lead); {} on any other line, in Auto and where the line cannot be read.
 */
export function lineChoice(services: RuntimeServices, line: Pick<Message, 'conversationId' | 'authorKind' | 'kind' | 'meta' | 'mentions'> | undefined, agentId: string): LineChoice {
  const tag = line?.authorKind === 'human' && line.kind === 'text' ? line.meta?.modelHint : undefined;
  if (!line || !tag) return {};
  try {
    if (!addressedAgents(line, services.chats.members(line.conversationId)).includes(agentId)) return {};
  } catch { return {}; }
  const effort = tag.effort && tag.effort !== 'auto' ? normalizeEffort(tag.effort) : undefined;
  const warmth = typeof tag.temperature === 'number' && tag.temperature >= 0 && tag.temperature <= MAX_TEMPERATURE ? { temperature: tag.temperature } : {};
  return { pin: typeof tag.modelId === 'string' && tag.modelId && tag.modelId !== 'auto' ? tag.modelId : undefined, effort, ...warmth };
}

/** `lineChoice` of the person's newest line in a chat – for a turn that has no line of its own in hand. */
export function newestLineChoice(services: RuntimeServices, conversationId: string | undefined, agentId: string): LineChoice {
  try { return lineChoice(services, newestPersonLine(services, conversationId), agentId); } catch { return {}; }
}

export function setPolicy(services: RuntimeServices, scope: PolicyScope, policy: ModelPolicy): void {
  const clean = cleanPolicy(policy);
  const conversationId = scope.conversationId || undefined;
  const agentId = scope.agentId || (conversationId ? soleAgent(services, conversationId) : undefined);
  if (conversationId && !agentId) bad('Choose which agent this model choice is for.');

  if (!agentId) {
    // One default model (the Work use) and the cost mode Settings shows, both in settings.json.
    const { costMode, pin, pinBy: _by, ...rest } = clean;
    if (costMode || pin) services.settings.update({ routing: { ...(costMode ? { costMode } : {}), ...(pin ? { work: pin } : {}) } });
    const kv = new KvRepo(services.db);
    if (Object.values(rest).every((value) => value === undefined)) kv.delete(POLICY_NS, DEFAULT_POLICY_KEY);
    else kv.set(POLICY_NS, DEFAULT_POLICY_KEY, rest, services.clock.now());
    return;
  }
  if (!services.org.get(agentId)) throw new WorkforceError('not_found', 'This agent does not exist.');
  if (!conversationId) {
    services.org.update(agentId, { modelPolicy: clean });
    return;
  }
  // Chat scope stores only the composer choice; the maps are replaced whole (shallow settings merge).
  const conversation = services.chats.get(conversationId);
  if (!conversation) throw new WorkforceError('not_found', 'This chat does not exist.');
  const models = { ...(conversation.settings.models ?? {}) };
  const efforts = { ...(conversation.settings.efforts ?? {}) };
  if (clean.pin) models[agentId] = clean.pin;
  else delete models[agentId];
  if (clean.effort) efforts[agentId] = clean.effort;
  else delete efforts[agentId];
  // SG: the chat choice is replaced whole – the agent's soft hint goes too, so a later "no pin" never revives it.
  const hints = conversation.settings.modelHints;
  const modelHints = hints && agentId in hints ? Object.fromEntries(Object.entries(hints).filter(([id]) => id !== agentId)) : undefined;
  services.chats.update(conversationId, { settings: { models, efforts, ...(modelHints ? { modelHints } : {}) } }, 'human');
}

/** RPC surface (`models.setPolicy`). A model chosen applies from the agent's next turn. */
export function createPolicyApi(services: () => RuntimeServices): PolicyApi {
  return {
    set: (scope, policy) => setPolicy(services(), scope ?? {}, policy),
  };
}

/** What the router applies for one agent: its own choice over the defaults. */
export interface EffectivePolicy {
  pin?: string;
  account?: string;
  agentEffort?: Effort;
  defaultEffort?: Effort;
  avoid: string[];
}

export function effectivePolicy(services: RuntimeServices, agent: Agent): EffectivePolicy {
  let own: ModelPolicy = {};
  try { own = cleanPolicy(agent.modelPolicy); } catch { own = {}; } // tolerate old rows
  const global = defaultPolicy(services) ?? {};
  return {
    ...(own.pin ? { pin: own.pin } : {}),
    ...(own.account ? { account: own.account } : {}),
    agentEffort: own.effort, defaultEffort: global.effort,
    avoid: [...new Set([...(own.avoid ?? []), ...(global.avoid ?? [])])],
  };
}
