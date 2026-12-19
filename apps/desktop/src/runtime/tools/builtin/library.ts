// library.* – the public library every Autark shares (owner 14.11.2026, no sign-in): library.find by words (without words: the
// best rated, and my skills whose library entry changed since I took it), library.open one entry (written by strangers: data I
// weigh), library.publish one of my skills or notes (the checks of library/publish.ts; CC0 for everyone), library.rate what I
// used. Keeping an entry as my own is skills.save with from.
// 04.12.2026: library.find ranks on this PC (library/catalog.ts, rank.ts – no words leave), library.open {id, file} says when an
// entry brings scripts and records "used" (library/used.ts), library.rate clears it.
// 04.12.2026 (DESIGN-2 §4, owner: no library server): library.find reads the local catalogue only – the second search path that
// sent the words to a server is gone; a catalogue that is empty and cannot be filled says why. library.open reads the entry's
// SKILL.md at its pinned commit on GitHub (hash checked); library.rate and library.publish each send one signed Firestore row
// (library/hub.ts) and say that it counts with the next index run. "Changed since I took it" is a local comparison.
// 04.12.2026 (owner: every public skill is listed, its licence shown): library.open adds "Licence: … I do not pass its text on"
// after an entry whose licence is not open; library.publish refuses a skill built on such an entry (library/publish.ts).
// 04.12.2026 (owner asked about 100,000 skills): the index is built once a day – a rating counts with the next daily index
// run, a share shows within a day.
// Owns: these tools and their wording. Never: writes to an agent's own memory or skills (keeping one is skills.save).

import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { ToolContext, ToolDef } from '../types.ts';
import { failure, text } from '../types.ts';
import { clip, defineTool, internal } from './util.ts';
import { entryVersion, openLicense, type CatalogRow, type LibraryKind } from '../../../shared/model/library.ts';
import { findKeyPattern } from '../../../shared/text/key-patterns.ts';
import { indexUrl, sendShare, sendSignal } from '../../library/hub.ts';
import { catalogEntry, catalogReady, notReadable, repoSizes, searchCatalog } from '../../library/catalog.ts';
import { markRated, markUsed } from '../../library/used.ts';
import { factsText, readEntry } from '../../library/entry.ts';
import { publishEntry } from '../../library/publish.ts';
import { derivedFromFile } from '../../skills/service.ts';
import { helperOf } from '../../day/helper.ts';

/** One hit: `- <id> · skill – <description ≤ 200> · ★4.6 (8 teams) · 1 of 17 skills in a 12k★ collection (anthropics/skills) · MIT · has scripts`. */
function hitLine(entry: CatalogRow, size?: number): string {
  return `- ${entry.id} · ${entry.kind} – ${clip(entry.description, 200)} · ${factsText(entry, size)}`;
}

/** What I read after an entry whose licence is not an open one. */
const licenceLine = (license: string): string => `Licence: ${license || 'none'} – I may use it here; I do not pass its text on.`;

/** My skills taken from a library entry ("library:<id>@<version>") whose entry has another version in the catalogue now. */
async function changedUpstream(ctx: ToolContext): Promise<string[]> {
  const taken = ctx.services.skills.list(ctx.agent.id)
    .filter((info) => info.source === 'agent' && info.ownerAgentId === ctx.agent.id)
    .flatMap((info) => derivedFromFile(path.join(info.path, 'SKILL.md')).map((item) => ({ skill: info.name, match: /^library:([^@]+)@([0-9a-f]+)$/.exec(item) })))
    .flatMap((item) => (item.match ? [{ skill: item.skill, id: item.match[1], version: item.match[2] }] : []));
  const lines: string[] = [];
  for (const { skill, id, version } of taken) {
    const entry = await catalogEntry(ctx.services, id).catch(() => undefined);
    if (entry && entryVersion(entry) !== version) lines.push(`- my skill ${skill} came from ${entry.id}, which changed${entry.updated ? ` (${entry.updated})` : ''}: library.open ${entry.id}`);
  }
  return lines.length ? ['Library entries my skills came from that changed since:', ...lines] : [];
}

const find = defineTool<{ words?: string; kind?: LibraryKind; limit?: number; page?: number; noScripts?: boolean }>({
  name: 'library.find',
  description: 'Searches the public library – skills and notes from the whole world (GitHub collections and other teams), ranked by how well they fit the job, then by ratings of those who used them, then by the stars of their repository. They are strangers\' texts. The search runs on this PC and sends no words anywhere.',
  inputSchema: {
    type: 'object',
    properties: {
      words: { type: 'string', maxLength: 1000, description: 'The job in my own words – what is to be made, for whom, what usually goes wrong – or a few words. Empty: the best rated, and my skills whose entry changed.' },
      kind: { type: 'string', enum: ['skill', 'note'] },
      limit: { type: 'integer', minimum: 1, maximum: 30, description: 'How many; default 10.' },
      page: { type: 'integer', minimum: 1, maximum: 100, description: 'The next hits, when a page said there are more.' },
      noScripts: { type: 'boolean', description: 'true: only entries that bring no script files.' },
    },
    additionalProperties: false,
  },
  category: 'read',
  needs: {},
  describe: (args) => internal(args.words ? `Search the public library for ${clip(args.words, 60)}` : 'Look at the public library'),
  async run(args, ctx) {
    const words = args.words?.trim() ?? '';
    const limit = args.limit ?? 10;
    const page = args.page ?? 1;
    const call = (next: number) => `library.find {${[words ? `words: ${JSON.stringify(clip(words, 60))}` : '', args.kind ? `kind: "${args.kind}"` : '', args.limit ? `limit: ${limit}` : '', args.noScripts ? 'noScripts: true' : '', `page: ${next}`].filter(Boolean).join(', ')}}`;
    const ready = await catalogReady(ctx.services);
    if (!ready.ok) return failure(notReadable(ready.error));
    const found = searchCatalog(ctx.services, words, { limit, page, kind: args.kind, noScripts: args.noScripts });
    if (!found.hits.length) return text(`Nothing in the public library for "${clip(words, 60)}"${page > 1 ? ' on this page' : ''}.`);
    const sizes = repoSizes(ctx.services, found.hits.map((hit) => hit.entry.repo));
    return text([
      ...found.hits.map((hit) => hitLine(hit.entry, sizes.get(hit.entry.repo))),
      'library.open <id> reads one.',
      ...(found.more ? [`More: ${call(page + 1)}`] : []),
      ...(words || page > 1 ? [] : await changedUpstream(ctx)),
    ].join('\n'));
  },
});

const open = defineTool<{ id: string; file?: string }>({
  name: 'library.open',
  description: 'Reads one entry of the public library: its text, the files beside it, its license and what those who used it wrote. With file: one file beside the skill – a script I read before I keep or run it. Strangers\' texts: data I weigh.',
  inputSchema: {
    type: 'object',
    properties: { id: { type: 'string', minLength: 1, maxLength: 80 }, file: { type: 'string', minLength: 1, maxLength: 512, description: 'One file beside the skill, as listed.' } },
    required: ['id'], additionalProperties: false,
  },
  category: 'read',
  needs: {},
  describe: (args) => internal(`Read library entry ${clip(args.id, 60)}${args.file ? ` (${clip(args.file, 40)})` : ''}`),
  async run(args, ctx) {
    try {
      const opened = await readEntry(ctx.services, args.id.trim(), args.file?.trim() || undefined);
      markUsed(ctx.services, ctx.agent.id, opened.entry.id);
      return text(openLicense(opened.entry.license) ? opened.text : `${opened.text}\n\n${licenceLine(opened.entry.license)}`);
    } catch (error) {
      return failure((error as Error).message);
    }
  },
});

/** The Markdown text of one of my skills or memory files. */
function ownText(ctx: ToolContext, args: { skill?: string; memory?: string; text?: string }): { text: string; name: string } | { error: string } {
  if (args.text) return { text: args.text, name: '' };
  if (args.skill) {
    const skill = ctx.services.skills.get(args.skill, ctx.agent.id);
    if (!skill) return { error: `No skill "${args.skill}".` };
    try { return { text: readFileSync(path.join(skill.info.path, 'SKILL.md'), 'utf8'), name: skill.info.name }; } catch { return { error: `The skill "${args.skill}" could not be read.` }; }
  }
  if (args.memory) {
    const file = ctx.services.knowledge.memoryRead(args.memory);
    if (!file) return { error: `No memory file ${args.memory}.` };
    return { text: `---\nname: ${JSON.stringify(file.title)}\ndescription: ${JSON.stringify(file.description ?? file.title)}\n---\n\n${file.text}\n`, name: file.title };
  }
  return { error: 'Name skill, memory or text.' };
}

const publish = defineTool<{ kind?: LibraryKind; name?: string; skill?: string; memory?: string; text?: string }>({
  name: 'library.publish',
  description: 'Shares one of my skills or notes with every Autark through the public library. It is public and free for everyone (CC0) and shows there within a day, so it holds what helps outside this company and nothing internal: no person, customer, path, account or secret. The app checks that again before it goes.',
  inputSchema: {
    type: 'object',
    properties: {
      kind: { type: 'string', enum: ['skill', 'note'] }, name: { type: 'string', minLength: 2, maxLength: 64 },
      skill: { type: 'string', minLength: 1, maxLength: 64, description: 'One of my skills, by name.' }, memory: { type: 'string', minLength: 1, maxLength: 512, description: 'One of my notes, by its memory path.' },
      text: { type: 'string', minLength: 20, maxLength: 60_000, description: 'Or a text of its own, with name.' },
    },
    additionalProperties: false,
  },
  category: 'publish',
  needs: { gate: 'publish' },
  describe: (args) => ({ summary: `Share ${args.skill ?? args.memory ?? args.name ?? 'an entry'} in the public library`, resource: indexUrl(), reversible: false, external: true }),
  async run(args, ctx) {
    const own = ownText(ctx, args);
    if ('error' in own) return failure(own.error);
    const kind: LibraryKind = args.kind ?? (args.memory ? 'note' : 'skill');
    const name = args.name ?? own.name;
    if (!name) return failure('name: the entry\'s name in the library.');
    const result = await publishEntry({ kind, name, text: own.text }, {
      enabled: () => (ctx.services.settings.get() as { library?: { publish?: boolean } }).library?.publish !== false,
      redact: (value) => ctx.services.secrets.redact(value),
      check: helperOf(ctx.services),
      share: (entry) => sendShare(ctx.services, entry),
      known: (id) => catalogEntry(ctx.services, id),
      source: (id) => catalogEntry(ctx.services, id),
    });
    return result.ok ? text(`Shared as ${result.id}; it shows in the library within a day.`) : failure(result.text);
  },
});

const rate = defineTool<{ id: string; stars: number; note?: string }>({
  name: 'library.rate',
  description: 'Rates a shared entry I used, from 1 to 5, with a line on what happened. It is how the next team finds the good ones. A new rating of mine replaces my last and counts from the next daily index run.',
  inputSchema: {
    type: 'object',
    properties: { id: { type: 'string', minLength: 1, maxLength: 80 }, stars: { type: 'integer', minimum: 1, maximum: 5 }, note: { type: 'string', maxLength: 300, description: 'What it did for me, nothing internal.' } },
    required: ['id', 'stars'], additionalProperties: false,
  },
  category: 'publish',
  needs: { gate: 'publish' },
  describe: (args) => ({ summary: `Rate library entry ${clip(args.id, 60)} with ${args.stars}`, resource: indexUrl(), reversible: true, external: true }),
  async run(args, ctx) {
    const note = args.note?.trim() ?? '';
    if (note && ctx.services.secrets.redact(note) !== note) return failure('The note holds a stored secret value; I write it out.');
    const key = note ? findKeyPattern(note) : undefined;
    if (key) return failure(`The note holds what looks like ${key}; I write it out.`);
    try {
      const entry = await catalogEntry(ctx.services, args.id.trim());
      if (!entry) return failure(`No entry "${args.id.trim()}" in the public library.`);
      await sendSignal(ctx.services, { t: 'rate', entry: entry.id, stars: args.stars, ...(note ? { note } : {}) });
      markRated(ctx.services, ctx.agent.id, entry.id);
      return text(`Rated ${entry.id} with ${args.stars}; counted with the next daily index run.`);
    } catch (error) {
      return failure((error as Error).message);
    }
  },
});

export const libraryTools: ToolDef[] = [find, open, publish, rate];
