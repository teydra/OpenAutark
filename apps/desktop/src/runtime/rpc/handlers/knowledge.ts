// RPC handlers: knowledge (the paged list – skill agent-duplicate reads an agent's notes with it – and forget; memory
// is files, written with the memory tools and the file tab), skills (list/open/save/delete) and modes (list; CTX8:
// save/delete the person's own modes).
// Owns: param checks and the knowledge list cursor (a numeric offset as string).
// Never: business logic – it delegates to the knowledge, skill and mode services.
// Tiers: the knowledge list, skills.list and modes with 'chat'; skills.open (one copy's text by id) with 'settings' on a
// secure transport; skills.save with 'manage'; skills.delete, modes.save and
// modes.delete (CTX8; the mode library validates the fields) with 'manage' on a secure transport – Settings › Skills &
// memory on the owner's own phone (16.11.2026), whose pane edits the same folders; knowledge.forget (permanent, needs
// confirm: true) stays owner-only.

import { HUMAN_ID } from '../../../shared/ids.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { fingerprint, mentions } from '../../privacy/mentions.ts';
import { forgetOnMyPcs } from '../../devices/sync/ledger-forget.ts';
import '../../contracts/ledger.ts';
import type { KnowledgeKind, KnowledgeListFilter, KnowledgeScope } from '../../../shared/model/knowledge.ts';
import {
  bad, id, input, notFound, onlyKeys, optBool, optId, optNum, optOneOf, optStrings, optText, text,
} from '../params.ts';
import type { HandlerTable } from '../table.ts';
import { LIMITS, MODE_CATEGORIES, MODE_QUALIFIED_TIERS, MODE_TIERS, MODE_WORKSPACES } from '../../modes/service.ts';

const SCOPES: readonly KnowledgeScope[] = ['global', 'space', 'agent', 'conversation', 'website', 'app', 'mode', 'reference']; // mode: scopeId = mode key (CTX3)
const KINDS: readonly KnowledgeKind[] = ['fact', 'preference', 'experience', 'procedure', 'plan', 'note', 'reference'];
const PAGE = 50;
const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;

function listFilter(values: unknown, key: string, allowed: readonly string[]): string[] | undefined {
  const list = optStrings({ [key]: values }, key, { maxItems: allowed.length, max: 40 });
  if (list?.some((value) => !allowed.includes(value))) bad(key, `values from ${allowed.join(', ')}`);
  return list;
}

function skillName(o: Record<string, unknown>): string {
  const name = text(o, 'name', { max: 64 });
  if (!SKILL_NAME.test(name)) bad('name', 'a lowercase-hyphen skill name');
  return name;
}

export function register(table: HandlerTable): void {
  // ---------------------------------------------------------------- knowledge
  table.add('knowledge.list', { agent: 'open', params: {
    type: 'object',
    description: '`kinds` (CTX5): several kinds at once. B-044: `before` = saved before ("Older than"); the first page names the kinds stored at all (`kinds`).',
    properties: {
      scope: { type: 'string', enum: ['mode', 'agent', 'global', 'space', 'conversation', 'website', 'app', 'reference', null] },
      scopeId: { type: ['string', 'null'], maxLength: 200 },
      kind: { type: 'string', enum: ['note', 'plan', 'reference', 'fact', 'preference', 'experience', 'procedure', null] },
      kinds: { type: ['array', 'null'] },
      pinned: { type: ['boolean', 'null'] },
      cursor: { type: ['string', 'null'], maxLength: 12 },
      limit: { type: ['integer', 'null'], minimum: 1, maximum: 200 },
      before: { type: ['integer', 'null'], minimum: 0 },
    },
  } }, async (params, ctx) => {
    const o = input(params);
    const cursor = optText(o, 'cursor', { max: 12 });
    if (cursor !== undefined && !/^\d{1,9}$/.test(cursor)) bad('cursor', 'the cursor from the previous page');
    const offset = cursor ? Number(cursor) : 0;
    const limit = optNum(o, 'limit', { min: 1, max: 200 }) ?? PAGE;
    // One extra row tells whether another page exists.
    const filter: KnowledgeListFilter = {
      scope: optOneOf(o, 'scope', SCOPES), scopeId: optText(o, 'scopeId', { max: 200, allowEmpty: true }) || undefined, kind: optOneOf(o, 'kind', KINDS),
      kinds: listFilter(o.kinds, 'kinds', KINDS), pinned: optBool(o, 'pinned'), limit: limit + 1, offset,
      before: optNum(o, 'before', { min: 0 }),
    };
    const rows = await ctx.services.knowledge.list(filter);
    const items = rows.slice(0, limit);
    // The first page also names the kinds stored at all.
    const kinds = offset === 0 ? await ctx.services.knowledge.kinds?.() : undefined;
    return { items, ...(rows.length > limit ? { next: String(offset + limit) } : {}), ...(kinds ? { kinds } : {}) };
  });
  // Owner only: deletes every version. Without confirm: true nothing happens.
  table.add('knowledge.forget', { agent: 'open', secure: true, params: {
    type: 'object',
    description: 'forget permanently – every version of the item and its search rows. Owner only; `confirm` must be true.',
    properties: { id: { type: ['string', 'null'], maxLength: 128 }, confirm: { type: ['boolean', 'null'] } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const itemId = id(o);
    if (o.confirm !== true) bad('confirm', 'true (forgetting deletes every version and cannot be undone)');
    const print = fingerprint(ctx.services.knowledge.history(itemId).flatMap((item) => [item.title, item.body]));
    const ids = ctx.services.knowledge.forget(itemId, HUMAN_ID).ids;
    try { ctx.services.ledger?.forget?.((text) => mentions(text, print)); } catch (error) { ctx.services.log.warn('forget: the context ledger was not cleared', { error: String(error) }); } // what the agents' working context still holds of it
    try { forgetOnMyPcs(ctx.services, print); } catch (error) { ctx.services.log.warn('forget: not sent to my other PCs', { error: String(error) }); } // Umzug 21.11.2026: their copies of the records too
    ctx.services.subconscious?.forget?.((text) => mentions(text, print)); // what still waits to be shown to them
    return { ok: true, ids };
  });

  // ---------------------------------------------------------------- skills & modes
  table.add('skills.list', { agent: 'open', params: {
    type: 'object',
    description: 'every: one row per copy, not per name (Settings › Skills & memory)',
    properties: { every: { type: ['boolean', 'null'] } },
  } }, (params, ctx) => (input(params).every === true ? ctx.services.skills.every?.() : undefined) ?? ctx.services.skills.list());
  table.add('skills.open', { agent: 'setup', secure: true, params: {
    type: 'object',
    description: 'One copy\'s text by its SkillInfo.id – Settings › Skills where no file tab opens SKILL.md (the phone); read-only.',
    properties: { id: { type: ['string', 'null'], maxLength: 64 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const skillId = text(o, 'id', { max: 64 });
    if (!/^[a-f0-9]{64}$/.test(skillId)) bad('id', 'a skill id');
    if (!ctx.services.skills.open) throw new WorkforceError('unavailable', 'This runtime has no skill library on disk.');
    return ctx.services.skills.open(skillId);
  });
  table.add('skills.save', { agent: 'setup', params: {
    type: 'object',
    description: '`modes` (CTX4): modes whose skill index lists the skill ([] = every mode); absent keeps the current ones.',
    properties: {
      name: { type: ['string', 'null'] },
      description: { type: ['string', 'null'], maxLength: 1024 },
      body: { type: ['string', 'null'], maxLength: 200000 },
      ownerAgentId: { type: ['string', 'null'], maxLength: 128 },
      modes: { type: ['array', 'null'], items: { type: 'string' }, maxItems: 30 },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    return ctx.services.skills.save({
      name: skillName(o), description: text(o, 'description', { max: 1024 }), body: text(o, 'body', { max: 200_000, multiline: true }),
      ownerAgentId: optId(o, 'ownerAgentId'),
      modes: optStrings(o, 'modes', { maxItems: 30, max: 64 }), // CTX4: [] = every mode, absent keeps them (keys checked by the service)
    });
  });
  table.add('skills.delete', { agent: 'setup', secure: true, params: { type: 'object', properties: { name: { type: ['string', 'null'] } } } }, (params, ctx) => {
    const name = skillName(input(params));
    if (!ctx.services.skills.get(name)) notFound('Skill', { name });
    ctx.services.skills.remove(name);
    return { ok: true };
  });
  table.add('modes.list', { agent: 'open', params: { type: 'object', properties: {} } }, (_params, ctx) => ctx.services.modes.list());
  // CTX8 (the owner and the owner's secure phone): fields left out keep the mode's values (or those of `from`); unknown skills are reported.
  table.add('modes.save', { agent: 'setup', secure: true, params: {
    type: 'object',
    description: 'save a mode of your own (left-out fields keep the mode\'s or `from`\'s values) / delete it (`restored`: the built-in is back).',
    properties: {
      key: { type: ['string', 'null'], maxLength: 64 },
      from: { type: ['string', 'null'], maxLength: 64 },
      name: { type: ['string', 'null'] },
      description: { type: ['string', 'null'] },
      instructions: { type: ['string', 'null'] },
      skills: { type: ['array', 'null'], items: { type: 'string' }, maxItems: 100 },
      tools: { type: ['array', 'null'], items: { type: 'string' }, maxItems: 100 },
      category: { type: ['string', 'null'] },
      workspace: { type: 'string', enum: ['', 'video', 'web', 'computer', 'browser', 'docs', null] },
      verifier: { type: ['string', 'null'] },
      minTier: { type: 'string', enum: ['any', 'strong', 'frontier', null] },
      qualifiedTier: { type: 'string', enum: ['', 'strong', 'frontier', null] },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    return ctx.services.modes.save({
      key: text(o, 'key', { max: 64 }), from: optText(o, 'from', { max: 64 }),
      name: optText(o, 'name', { max: LIMITS.name }), description: optText(o, 'description', { max: LIMITS.description }),
      instructions: optText(o, 'instructions', { max: LIMITS.instructions, multiline: true }),
      skills: optStrings(o, 'skills', { maxItems: LIMITS.items, max: 64 }), tools: optStrings(o, 'tools', { maxItems: LIMITS.items, max: 64 }),
      category: optOneOf(o, 'category', MODE_CATEGORIES), workspace: optOneOf(o, 'workspace', ['', ...MODE_WORKSPACES] as const),
      verifier: optText(o, 'verifier', { max: LIMITS.verifier, allowEmpty: true }), minTier: optOneOf(o, 'minTier', MODE_TIERS),
      qualifiedTier: optOneOf(o, 'qualifiedTier', ['', ...MODE_QUALIFIED_TIERS] as const),
    });
  });
  // CTX8 (the owner and the owner's secure phone): deletes a user mode; a built-in mode of the same key comes back (`restored`).
  table.add('modes.delete', { agent: 'setup', secure: true, params: { type: 'object', properties: { key: { type: ['string', 'null'], maxLength: 64 } }, additionalProperties: false } }, (params, ctx) => {
    const o = input(params);
    return { ok: true, ...ctx.services.modes.remove(text(o, 'key', { max: 64 })) };
  });
}
