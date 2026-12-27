// Skill tools: knowledge.find lists skills and knowledge.open loads one (find.ts); a skill is a plain folder with SKILL.md
// (skills/service.ts) an agent may also write or change like any file.
// Owns: skills.save (its security need: over a shared skill, setup for that folder; with the skill's modes; main: true writes one of the agent's own main skills; a built-in name becomes
// an own copy; from: a public library entry's files written beside it and derived-from "library:<id>@<version>" recorded).
// 04.12.2026: from: carries documents only; scripts and code only with scripts: true (the gate's setup, each file's sha256
// answered, what was left out always listed – keepFiles); a library skill's own front matter is never written; the entry
// counts as "used" for the later rating (library/used.ts).
// 04.12.2026 (DESIGN-2 §4, no library server): from: finds the entry in the local catalogue and fetches from GitHub, at the
// entry's pinned commit, only the files it keeps – a script is never even downloaded without scripts: true; a file that cannot
// be read is listed as left out. The version in derived-from is the first 12 hex of the entry's hash.
// 2.1.89: page – the text becomes one page of the skill (an agent's notepad: exact texts and ways that worked), in no prompt,
// opened by knowledge.open <name>/<page>; beside a skill that is not mine an own overlay folder holds it (skills/service.ts).
// Never: lets skills grant tool rights or writes into the built-in folder.

import type { ToolContext, ToolDef } from '../types.ts';
import type { SkillLesson } from '../../contracts.ts';
import type { SkillInfo } from '../../../shared/model/knowledge.ts';
import { isCoreFolderName } from '../../agent-core/layout.ts';
import '../../contracts/agent-core.ts';
import { failure, json } from '../types.ts';
import { skillInstallTool } from './skill-install.ts';
import { defineTool, inPrivateCall, internal } from './util.ts';
import { entryId } from './library.ts';
import { fallbackDescription, stripInvisible } from '../../../shared/text/external.ts';
import { entryVersion, isDocumentFile, type CatalogRow } from '../../../shared/model/library.ts';
import { catalogEntry } from '../../library/catalog.ts';
import { readText } from '../../library/hub.ts';
import { markUsed } from '../../library/used.ts';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * The shared library folder a skills.save writes over – a skill of that name that is neither mine nor read-only, saved
 * without `main` – the gate's setup; undefined: my own copy (a new skill, mine, a built-in one or a main skill).
 */
function sharedSkill(args: Record<string, unknown>, skill: ((name: string) => SkillInfo | undefined) | undefined): string | undefined {
  const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : undefined;
  if (args.main === true || !name || args.page !== undefined) return undefined; // 2.1.89: a page goes into my own copy's folder, never the shared one
  let info: SkillInfo | undefined;
  try { info = skill?.(name); } catch { info = undefined; }
  return info && info.source !== 'agent' && !info.readOnly ? info.path : undefined;
}

const saveSkill = defineTool<{ name: string; description?: string; text: string; page?: string; lesson?: SkillLesson; modes?: string[]; main?: boolean; from?: string; scripts?: boolean }>({
  name: 'skills.save',
  oldFields: { body: 'text' },
  description: "Saves a way of working as my own skill, which my reports see too: for work that comes again, how it is done here and where it goes wrong. The skill named skills shows what makes one steer well. With page, the text becomes one page of the skill instead – my notepad for an exact text, a command or a way that worked – in no prompt, opened by knowledge.open <name>/<page>; beside a built-in or a colleague's skill it is my own page, and their text stays. With page and lesson, I keep a checked method as I learn it: text says what failed, what worked and why. I open the same page to improve it. The same skill name without page updates mine, or makes my copy of a built-in or a colleague's skill. With from, a shared entry's documents come along (.md .txt .json .yaml .yml .toml .csv); the answer lists what was left out. Its scripts only with scripts: true, because they are a stranger's code: the security setting asks, and each file's sha256 comes back. A shared skill grants nothing: its front matter (allowed-tools and the rest) is not written, only my own.",
  inputSchema: {
    type: 'object',
    properties: {
      name: { type: 'string', minLength: 2, maxLength: 64, description: 'lowercase-hyphen.' }, description: { type: 'string', maxLength: 1024, description: 'What it is for and when; written for me when left out. With page: when to open it. With lesson: the kind of work for a new parent skill.' },
      text: { type: 'string', minLength: 1, maxLength: 60_000, description: 'Markdown, in my own words; with page, stored word for word.' },
      page: { type: 'string', minLength: 1, maxLength: 64, description: 'lowercase-hyphen: the text becomes this page of the skill (a missing skill is made).' },
      lesson: {
        type: 'object', additionalProperties: false, required: ['when', 'except', 'check'],
        description: 'With page. A reusable method, not a preference or a project decision. Its scope shows up on opening the skill.',
        properties: {
          when: { type: 'string', minLength: 1, maxLength: 180, description: 'What tells me this case fits.' },
          except: { type: 'string', minLength: 1, maxLength: 180, description: 'A similar case where it would be wrong.' },
          check: { type: 'string', minLength: 1, maxLength: 600, description: 'How I verified the result and can check it again.' },
          revises: { type: 'string', minLength: 16, maxLength: 16, description: 'To improve a lesson: the revision from knowledge.open name/page.' },
        },
      },
      modes: { type: 'array', items: { type: 'string', minLength: 1, maxLength: 64 }, maxItems: 30, description: 'The modes that list it; [] is all; left out keeps them.' },
      main: { type: 'boolean', description: "true: a main skill in my folder's skills/, always listed in my prompt." },
      from: { type: 'string', minLength: 1, maxLength: 80, description: 'The id of a shared entry it builds on (library:<id>; knowledge.find with public and no query lists them); its documents come along and derived-from records it.' },
      scripts: { type: 'boolean', description: 'true, with from: its scripts and other code come along too. I read them first (knowledge.open with file).' },
    },
    required: ['name', 'text'], additionalProperties: false,
  },
  category: 'write_local',
  needs: {
    more: (args, ctx) => {
      const shared = sharedSkill(args, ctx.skill);
      if (shared) return [{ capability: 'setup', path: shared }];
      if (args.scripts !== true || !args.from) return [];
      // scripts from a stranger land in the skill's folder: the same switch as changing a shared skill (04.12.2026)
      const name = typeof args.name === 'string' ? args.name.trim() : '';
      let own: SkillInfo | undefined;
      try { own = name ? ctx.skill?.(name) : undefined; } catch { own = undefined; }
      return [{ capability: 'setup', ...(own ? { path: own.path } : {}) }];
    },
  },
  describe: (args) => internal(args.page ? `Save page ${args.page} of skill ${args.name}` : `Save ${args.main ? 'main ' : ''}skill ${args.name}`, args.name),
  async run(args, ctx) {
    if (inPrivateCall(ctx)) return failure('This is a private phone call, and a skill outlives it for others to read: none is saved from here.');
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(args.name)) return failure('name must be lowercase words joined by hyphens.');
    if (args.lesson !== undefined && (!args.page || !args.lesson)) return failure('A lesson needs a page and the method I checked.');
    if (args.page !== undefined) return savePage(ctx, args);
    const existing = ctx.services.skills.get(args.name, ctx.agent.id);
    if (args.modes) {
      const known = ctx.services.modes.list().map((mode) => mode.key);
      const unknown = args.modes.filter((key) => !known.includes(key));
      if (unknown.length) return failure(`Unknown mode${unknown.length > 1 ? 's' : ''} ${unknown.join(', ')}. Modes: ${known.join(', ')}.`);
    }
    const ownerAgentId = ctx.agent.id; // skills/service.ts saves in place when it is the agent's own or the shared one, else as an own copy
    const mainProblem = args.main ? mainSaveProblem(ctx, ownerAgentId, existing?.info) : undefined;
    if (mainProblem) return failure(mainProblem);
    const entry = args.from ? await fromEntry(ctx, entryId(args.from)) : undefined;
    if (typeof entry === 'string') return failure(entry);
    const derivedFrom = entry ? `library:${entry.id}@${entryVersion(entry)}` : undefined;
    // B-078: no description given – the one written before stays; a stand-in from the old body gives way to the new body's.
    const kept = existing && existing.info.description !== fallbackDescription(existing.body) ? existing.info.description : '';
    const info = ctx.services.skills.save({
      name: args.name, description: args.description?.trim() || kept, body: args.text, ownerAgentId, modes: args.modes,
      ...(args.main ? { main: true } : {}), ...(derivedFrom ? { derivedFrom: [derivedFrom] } : {}),
    });
    const files = entry ? await keepFiles(entry.files, (file) => readText(entry, file), info.path, args.scripts === true) : undefined;
    if (entry) markUsed(ctx.services, ownerAgentId, entry.id);
    return json({
      ok: true, name: info.name, modes: info.modes, folder: info.path,
      ...(entry && files ? {
        derivedFrom, carried: files.carried, license: entry.license,
        ...(Object.keys(files.sha256).length ? { sha256: files.sha256 } : {}),
        leftOut: files.leftOut,
        note: files.leftOut.some((item) => item.why === 'script') ? 'Scripts were left out. To take them: skills.save again with scripts: true, after reading them (knowledge.open {id, file}).' : undefined,
      } : {}),
    });
  },
});

/** 2.1.89: skills.save with page – one page of the skill, in my own copy's folder or beside the one I see (skills/service.ts savePage). */
function savePage(ctx: ToolContext, args: { lesson?: SkillLesson; name: string; description?: string; text: string; page?: string; modes?: string[]; main?: boolean; from?: string; scripts?: boolean }) {
  const page = (args.page ?? '').trim().replace(/\.md$/i, '');
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(page)) return failure('page must be lowercase words joined by hyphens.');
  if (args.main || args.from || args.scripts || args.modes) return failure('page goes with name, text and optional description or lesson; main, modes and from belong to the skill itself.');
  const store = ctx.services.skills.savePage?.bind(ctx.services.skills);
  if (!store) return failure('Pages cannot be saved in this runtime.');
  try {
    const saved = store({ name: args.name, page, text: args.text, description: args.description, ownerAgentId: ctx.agent.id, ...(args.lesson ? { lesson: args.lesson } : {}) });
    return json({ ok: true, name: saved.skill, page: saved.name, file: saved.file, ...(saved.lessonRevision ? { revision: saved.lessonRevision } : {}), opens: `knowledge.open ${saved.skill}/${saved.name}`, ...(saved.created ? { created: `the skill ${saved.skill} was new and is now mine` } : {}) });
  } catch (error) {
    return failure((error as Error).message);
  }
}

/** The local catalogue's entry of `from`, or why there is none, in words. */
async function fromEntry(ctx: ToolContext, id: string): Promise<CatalogRow | string> {
  try { return (await catalogEntry(ctx.services, id)) ?? `from: no entry "${id}" in the public library.`; } catch (error) { return `from: ${(error as Error).message}`; }
}

/**
 * Where a file of an entry is written beside SKILL.md (the index lists only plain relative paths; checked again here), or
 * undefined: never SKILL.md, a hidden or nested-skill path, a path outside, or a file already there – what I adapted stays mine.
 */
function carryTarget(dir: string, file: string): string | undefined {
  const target = path.resolve(dir, file);
  return !target.startsWith(path.resolve(dir) + path.sep) || /(^|[\\/])(\.|skill\.md$)/i.test(file) || existsSync(target) ? undefined : target;
}

interface KeptFiles {
  carried: string[];
  sha256: Record<string, string>;
  leftOut: Array<{ file: string; why: 'script' | 'not written' | 'not read' }>;
}

/**
 * Which files of a library entry come along (04.12.2026, C3): documents only – .md .txt .json .yaml .yml .toml .csv, nothing under
 * scripts/ – and scripts and other code only with `scripts`; only those are read (`read`, the entry's file at its commit). Each
 * carried script's sha256 is answered; every file left out is listed with why ('script': code, needs scripts: true · 'not
 * written': a hidden path, SKILL.md, one I already have or one the disk refuses · 'not read': its source did not give it). Invisible characters are
 * stripped from what is written.
 */
export async function keepFiles(files: readonly string[], read: (file: string) => Promise<string>, dir: string, scripts: boolean): Promise<KeptFiles> {
  const kept: KeptFiles = { carried: [], sha256: {}, leftOut: [] };
  for (const file of files) {
    const document = isDocumentFile(file);
    if (!document && !scripts) { kept.leftOut.push({ file, why: 'script' }); continue; }
    const target = carryTarget(dir, file);
    if (!target) { kept.leftOut.push({ file, why: 'not written' }); continue; }
    let content: string;
    try { content = stripInvisible(await read(file)).text; } catch { kept.leftOut.push({ file, why: 'not read' }); continue; }
    try { // 'wx': a file written while this one loaded stays mine; one that cannot be written does not stop the rest
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, content, { encoding: 'utf8', flag: 'wx' });
    } catch { kept.leftOut.push({ file, why: 'not written' }); continue; }
    kept.carried.push(file);
    if (!document) kept.sha256[file] = createHash('sha256').update(content).digest('hex');
  }
  return kept;
}

/** Why skills.save cannot write a main skill (undefined = it can). */
function mainSaveProblem(ctx: ToolContext, ownerAgentId: string, existing: SkillInfo | undefined): string | undefined {
  if (!ctx.services.agentCore) return 'Agent folders are not available here, so main skills cannot be saved.';
  if (!isCoreFolderName(ownerAgentId)) return 'This agent has no agent folder, so it cannot have main skills.';
  if (ctx.services.org.get(ownerAgentId)?.archivedAt !== undefined) return 'This agent is archived.';
  if (existing && existing.source === 'agent' && existing.ownerAgentId === ownerAgentId && existing.main !== true) return `The name "${existing.name}" is taken by another skill of mine. Choose another name for the main skill.`;
  return undefined;
}

export const skillTools: ToolDef[] = [saveSkill, skillInstallTool()];
