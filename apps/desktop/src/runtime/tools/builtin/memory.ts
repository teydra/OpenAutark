// Memory tools: memory is Markdown notes in folders (knowledge/memory-tree.ts). memory.write keeps one, memory.forget removes
// one; finding and reading them is knowledge.find and knowledge.open (find.ts).
// Owns: the wording and the folder name's normal form. Never: a second place a note is kept.

import type { ToolDef } from '../types.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { failure, json } from '../types.ts';
import { appId, websiteId } from '../../knowledge/scope-id.ts';
import { memoryId } from '../../knowledge/memory-tree.ts';
import { profileZone } from '../../context/time.ts';
import { isLocalDate } from '../../../shared/model/calendar.ts';
import { wallTime } from '../../../shared/text/when.ts';
import { inPrivateCall, clip, defineTool, internal } from './util.ts';

/** A folder as stored: a website's host or an app's process name normalised, no slash at either end. */
function placeOf(folder: string): string {
  const clean = folder.trim().replace(/^memory\//, '').replace(/^\/+|\/+$/g, '');
  const area = /^company\/(websites|apps)\/([^/]+)(.*)$/.exec(clean);
  if (!area) return clean;
  const id = area[1] === 'websites' ? websiteId(area[2]) : appId(area[2]);
  return `company/${area[1]}/${id ?? area[2]}${area[3]}`;
}

/** The instant `validTo` names: a bare date is its midnight in the person's zone; NaN when it is no ISO date of a real day. */
function instantOf(value: string, services: RuntimeServices): number {
  const day = /^\d{4}-\d{2}-\d{2}(?=$|[T ])/i.exec(value)?.[0];
  if (!isLocalDate(day)) return NaN; // Date.parse alone turns 31 February into 2 March
  return value === day ? wallTime(day, 0, profileZone(services)) : Date.parse(value);
}

const PATH = { type: 'string', minLength: 1, maxLength: 512 } as const;

type WriteArgs = { path?: string; folder?: string; title: string; text: string; description: string; tags?: string[]; source?: string; pinned?: boolean; validTo?: string };

const write = defineTool<WriteArgs>({
  name: 'memory.write',
  description: 'Keeps a short Markdown note for the turns after this one: what a later turn of mine would not otherwise know. Something I understood about a person, the work or this place; a way that worked or failed; a passage with much wisdom in it, word for word, with its source and when it helps. Written the moment it is clear; many notes are welcome. knowledge.find finds it by title, description, tags and text. The same title in a folder rewrites that note, so a subject keeps one; what proved wrong I rewrite or remove (memory.forget). Work that comes again becomes a skill (skills.save).',
  inputSchema: {
    type: 'object',
    properties: {
      path: { ...PATH, description: 'An existing note to rewrite, by its path.' },
      folder: { type: 'string', maxLength: 512, description: 'Default my own (agents/<me>). company is for everyone; also branches/<space>, chats/<chat>, company/websites/<host>, company/apps/<process>, company/modes/<mode>, references/<person> for their own words, or any topic subfolder.' },
      title: { type: 'string', minLength: 1, maxLength: 200 },
      text: { type: 'string', minLength: 1, maxLength: 50_000 },
      description: { type: 'string', minLength: 1, maxLength: 300, description: 'One line: when it matters and what it changes.' },
      tags: { type: 'array', items: { type: 'string' }, maxItems: 12, description: 'Words a later search would use, also common synonyms the text does not say (Boot: Schiff).' },
      source: { type: 'string', maxLength: 500, description: 'Where it came from, e.g. "message 1.1.2 #57" or a book and its page.' },
      pinned: { type: 'boolean', description: 'true: in my prompt every turn, for the few things that stay true; false takes it out.' },
      validTo: { type: 'string', maxLength: 40, description: 'A date from which it no longer holds; it is hidden then.' },
    },
    required: ['title', 'text', 'description'], additionalProperties: false,
  },
  category: 'think',
  needs: {},
  describe: (args) => internal(`Write memory "${clip(args.title, 60)}"`),
  async run(args, ctx) {
    if (inPrivateCall(ctx)) return failure('This is a private phone call, and others can find notes: none is written from here. Keep it in this call\'s chat.');
    const validTo = args.validTo === undefined ? undefined : instantOf(args.validTo, ctx.services);
    if (Number.isNaN(validTo)) return failure(`validTo "${clip(args.validTo ?? '', 40)}" is no date, e.g. 2026-12-31.`);
    try {
      const written = ctx.services.knowledge.memoryWrite({
        ...(args.path ? { path: args.path.replace(/^note:/, '') } : { folder: placeOf(args.folder ?? `agents/${ctx.agent.id}`) }),
        title: args.title, text: args.text, description: args.description, tags: args.tags, validTo, pinned: args.pinned,
        source: args.source ?? `run:${ctx.runId}`, by: ctx.agent.id,
      });
      const path = args.pinned === undefined ? written.path : ctx.services.knowledge.pin(memoryId(written.path), args.pinned).id.replace(/:/g, '/');
      // The writer may never have read the note it replaced: show it, so nothing that still holds is lost unseen.
      if (written.replaced !== undefined) return json({ ok: true, ...written, path, replaced: clip(written.replaced, 1500), hint: 'If something in replaced still holds, write it again with it.' });
      if (written.outcome !== 'created') return json({ ok: true, ...written, path });
      // The note is kept; looking for similar ones is a courtesy that may fail without failing the write.
      const similar = (await Promise.resolve().then(() => ctx.services.knowledge.search([args.title, ...(args.tags ?? [])].join(' '), 8, { agentId: ctx.agent.id })).catch(() => []))
        .filter((hit) => hit.kind === 'note' && hit.id !== `note:${memoryId(path)}` && !hit.id.startsWith('note:chats:')).slice(0, 3)
        .map(({ id, title, line }) => ({ id, title, line }));
      return json(similar.length ? { ok: true, ...written, path, similar, hint: 'If one says the same or the opposite, rewrite that one and forget this one.' } : { ok: true, ...written, path });
    } catch (error) {
      return failure((error as Error).message);
    }
  },
});

const forget = defineTool<{ path: string }>({
  name: 'memory.forget',
  description: 'Deletes one memory note for good, by its path. For a note that is wrong only in part, a rewrite (memory.write) keeps what still holds.',
  inputSchema: { type: 'object', properties: { path: PATH }, required: ['path'], additionalProperties: false },
  category: 'think',
  needs: {},
  describe: (args) => internal(`Forget memory ${clip(args.path, 60)}`, args.path),
  async run(args, ctx) {
    try {
      const { removed } = ctx.services.knowledge.memoryForget(args.path);
      return removed ? json({ ok: true }) : failure(`No memory note ${clip(args.path, 200)}.`);
    } catch (error) {
      return failure((error as Error).message);
    }
  },
});

export const memoryTools: ToolDef[] = [write, forget];
