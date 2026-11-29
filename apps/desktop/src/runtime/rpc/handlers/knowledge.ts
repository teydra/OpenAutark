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

const CHAT = { capability: 'chat' } as const;
const MANAGE = { capability: 'manage' } as const;
const SECURE_MANAGE = { capability: 'manage', secure: true } as const;
const SECURE_SETTINGS = { capability: 'settings', secure: true } as const;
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
  table.add('knowledge.list', 'open', async (params, ctx) => {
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
  }, CHAT);
  // Owner only: deletes every version. Without confirm: true nothing happens.
  table.add('knowledge.forget', 'open', (params, ctx) => {
    const o = input(params);
    onlyKeys(o, ['id', 'confirm']);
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
  table.add('skills.list', 'open', (params, ctx) => (input(params).every === true ? ctx.services.skills.every?.() : undefined) ?? ctx.services.skills.list(), CHAT);
  table.add('skills.open', 'setup', (params, ctx) => {
    const o = input(params);
    onlyKeys(o, ['id']);
    const skillId = text(o, 'id', { max: 64 });
    if (!/^[a-f0-9]{64}$/.test(skillId)) bad('id', 'a skill id');
    if (!ctx.services.skills.open) throw new WorkforceError('unavailable', 'This runtime has no skill library on disk.');
    return ctx.services.skills.open(skillId);
  }, SECURE_SETTINGS);
  table.add('skills.save', 'setup', (params, ctx) => {
    const o = input(params);
    onlyKeys(o, ['name', 'description', 'body', 'ownerAgentId', 'modes']);
    return ctx.services.skills.save({
      name: skillName(o), description: text(o, 'description', { max: 1024 }), body: text(o, 'body', { max: 200_000, multiline: true }),
      ownerAgentId: optId(o, 'ownerAgentId'),
      modes: optStrings(o, 'modes', { maxItems: 30, max: 64 }), // CTX4: [] = every mode, absent keeps them (keys checked by the service)
    });
  }, MANAGE);
  table.add('skills.delete', 'setup', (params, ctx) => {
    const name = skillName(input(params));
    if (!ctx.services.skills.get(name)) notFound('Skill', { name });
    ctx.services.skills.remove(name);
    return { ok: true };
  }, SECURE_MANAGE);
  table.add('modes.list', 'open', (_params, ctx) => ctx.services.modes.list(), CHAT);
  // CTX8 (the owner and the owner's secure phone): fields left out keep the mode's values (or those of `from`); unknown skills are reported.
  table.add('modes.save', 'setup', (params, ctx) => {
    const o = input(params);
    onlyKeys(o, ['key', 'from', 'name', 'description', 'instructions', 'skills', 'tools', 'category', 'workspace', 'verifier', 'minTier', 'qualifiedTier']);
    return ctx.services.modes.save({
      key: text(o, 'key', { max: 64 }), from: optText(o, 'from', { max: 64 }),
      name: optText(o, 'name', { max: LIMITS.name }), description: optText(o, 'description', { max: LIMITS.description }),
      instructions: optText(o, 'instructions', { max: LIMITS.instructions, multiline: true }),
      skills: optStrings(o, 'skills', { maxItems: LIMITS.items, max: 64 }), tools: optStrings(o, 'tools', { maxItems: LIMITS.items, max: 64 }),
      category: optOneOf(o, 'category', MODE_CATEGORIES), workspace: optOneOf(o, 'workspace', ['', ...MODE_WORKSPACES] as const),
      verifier: optText(o, 'verifier', { max: LIMITS.verifier, allowEmpty: true }), minTier: optOneOf(o, 'minTier', MODE_TIERS),
      qualifiedTier: optOneOf(o, 'qualifiedTier', ['', ...MODE_QUALIFIED_TIERS] as const),
    });
  }, SECURE_MANAGE);
  // CTX8 (the owner and the owner's secure phone): deletes a user mode; a built-in mode of the same key comes back (`restored`).
  table.add('modes.delete', 'setup', (params, ctx) => {
    const o = input(params);
    onlyKeys(o, ['key']);
    return { ok: true, ...ctx.services.modes.remove(text(o, 'key', { max: 64 })) };
  }, SECURE_MANAGE);
}
