// Mode tools (CTX8): new kinds of work without an app update. Every agent reads the modes
// (modes.list; with a key the whole mode, its instructions included) and defines them
// (modes.save → <data>/modes/<key>.md, modes/service.ts). Saving under a built-in key
// replaces the built-in mode until the person deletes the copy in Settings › Knowledge & skills.
// 23.10.: the list marks
// the mode the caller works in now (current) and names up to three colleagues whose own mode it is
// (specialists, modes/strategy.ts) – what an agent needs to choose between switching and delegating.
// Owns: modes.list and modes.save (the result text).
// Never: deletes modes (the person only, RPC modes.delete) or validates the mode itself – ModeLibrary refuses bad fields.

import type { ModeSaveInput } from '../../../shared/model/knowledge.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { LIMITS, MODE_CATEGORIES, MODE_WORKSPACES } from '../../modes/service.ts';
import type { ToolDef } from '../types.ts';
import { failure, json } from '../types.ts';
import { defineTool, internal } from './util.ts';
import { knownMode, specialistsFor } from '../../modes/strategy.ts';

const KEY = { type: 'string', minLength: 1, maxLength: 64 } as const;
const NAMES = { type: 'array', items: KEY, maxItems: LIMITS.items } as const;

const listModes = defineTool<{ mode?: string }>({
  name: 'modes.list',
  oldFields: { key: 'mode' },
  description: 'Lists the modes, or shows one whole with its instructions, skills and tools.',
  inputSchema: { type: 'object', properties: { mode: { ...KEY, description: 'One mode to show whole, by its key.' } }, additionalProperties: false },
  category: 'read',
  needs: {},
  describe: (args) => internal(args.mode ? `Read mode ${args.mode}` : 'List modes'),
  async run(args, ctx) {
    if (!args.mode) {
      return json(ctx.services.modes.list().map((mode) => {
        const specialists = specialistsFor(ctx.services, mode.key, ctx.agent.id);
        return {
          key: mode.key, name: mode.name, description: mode.description, source: mode.source ?? 'builtin', replacesBuiltin: mode.overrides || undefined,
          ...(mode.key === ctx.mode ? { current: true } : {}), ...(specialists.length ? { specialists } : {}),
        };
      }));
    }
    const found = knownMode(ctx.services, args.mode);
    return 'mode' in found ? json(found.mode) : failure(found.error);
  },
});

const saveMode = defineTool<Omit<ModeSaveInput, 'key'> & { mode: string }>({
  name: 'modes.save',
  oldFields: { key: 'mode' },
  description: 'Creates or changes a mode: instructions, skills, tools and routing for one kind of work. What I leave out keeps its value. The key of a built-in mode replaces that mode for the whole company.',
  inputSchema: {
    type: 'object',
    properties: {
      mode: { ...KEY, description: 'Its key, lowercase-hyphen.' }, from: { ...KEY, description: 'A mode to copy first.' },
      name: { type: 'string', minLength: 1, maxLength: LIMITS.name },
      description: { type: 'string', minLength: 1, maxLength: LIMITS.description, description: 'The kind of work.' },
      instructions: { type: 'string', minLength: 1, maxLength: LIMITS.instructions, description: 'Its section of the prompt.' },
      skills: { ...NAMES, description: 'Missing ones are saved and reported.' }, tools: { ...NAMES, description: 'Name patterns: "*" is all, "!shell.*" leaves out.' },
      category: { type: 'string', enum: [...MODE_CATEGORIES], description: 'For model routing.' },
      workspace: { type: 'string', enum: ['', ...MODE_WORKSPACES] },
      verifier: { type: 'string', maxLength: LIMITS.verifier, description: 'The rubric a finished task is checked against.' },
    },
    required: ['mode'], additionalProperties: false,
  },
  category: 'agents',
  needs: { gate: 'setup' },
  describe: (args, ctx) => {
    const key = args.mode.trim().toLowerCase();
    const current = ctx.services.modes.list().find((mode) => mode.key === key);
    const what = !current ? `Create mode "${args.name ?? key}"` : current.source === 'user' ? `Change mode "${current.name}"` : `Replace the built-in mode "${current.name}"`;
    return { summary: args.from ? `${what} from a copy of "${args.from}"` : what, resource: `modes/${key}.md`, reversible: true, external: false };
  },
  async run(args, ctx) {
    try {
      const { mode: key, ...rest } = args;
      const { mode, unknownSkills } = ctx.services.modes.save({ ...rest, key });
      return json({
        ok: true, key: mode.key, name: mode.name,
        ...(mode.overrides ? { replacesBuiltin: true, note: `Deleting <data>/modes/${mode.key}.md brings the built-in mode back.` } : {}),
        ...(unknownSkills.length ? { unknownSkills, hint: 'No skill has these names yet – save them with skills.save or fix the names.' } : {}),
      });
    } catch (error) {
      if (error instanceof WorkforceError) return failure(`${error.message} Nothing was saved.`);
      throw error;
    }
  },
});

export const modeTools: ToolDef[] = [listModes, saveMode];
