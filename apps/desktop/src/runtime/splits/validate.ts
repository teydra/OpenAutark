// The checks of a new split group (B-057 S8/S10/S11/S16), all before anything is written: the agent exists and is active
// (not archived, not paused by the person – S13), a goal, 1–100 parts with a title, a brief and an optional 'returns'
// within SPLIT_LIMITS, context fork|brief, model same|a known and usable catalog model, an effort of the
// Effort scale, a temperature 0..2 (B-083), `after` naming only lower parts, a worktree part only with a working folder.
// How many groups an agent has at work is no check (22.12.2026): PARTS_AT_ONCE bounds the running parts of all of them.
// B-083 (owner 08.11.2026: parts are the agent): a part's own call adds parts to its group – depth stays 1, the group holds
// at most partsPerCall parts that have not ended (one that stays for days adds helpers again and again), the new parts are
// numbered after all of the group's and their `after` names group numbers.
// checkTune checks what agents.split_tell changes on a part (model, effort, temperature) the same way.
// Whether the working folder can give a part its own worktree needs git (asynchronous): the runner checks it when the
// part starts and fails that part with git's reason (runner.ts) – create stays synchronous.
// Owns: those checks and their texts. Never: writes, starts or routes anything.

import { WorkforceError, type ErrorCode } from '../../shared/errors.ts';
import { stoppedNow } from '../../shared/model/org.ts';
import type { Effort, ModelInfo } from '../../shared/model/providers.ts';
import { SPLIT_LIMITS, SPLIT_TERMINAL, type SplitContext, type SplitGroup, type SplitPartInput } from '../../shared/model/splits.ts';
import type { SplitCreateContext } from '../contracts/splits.ts';
import { EFFORT_ORDER } from '../models/efforts.ts';
import { catalogModel } from '../agents/next-route.ts';
import { routeOrder } from '../routing/pins.ts';
import type { SplitCore } from './core.ts';

/** The temperature range (as model.set's). */
export const TEMPERATURE_MAX = 2;

/** A part as stored: trimmed, defaults applied ('same' model = none named). */
export interface CheckedPart {
  title: string; brief: string; returns?: string; context: SplitContext; model?: string; effort?: Effort; temperature?: number; after: number[]; notify?: boolean; worktree: boolean; chat?: string;
}

/** What agents.split_tell changes on a part; a key that is present changes it (model undefined = 'same' again). */
type CheckedTune = { model?: string; effort?: Effort; temperature?: number };

function no(message: string, code: ErrorCode = 'bad_request'): never {
  throw new WorkforceError(code, message);
}

function textOf(value: unknown, what: string, max: number, required: boolean): string | undefined {
  if (value === undefined || value === null) return required ? no(`${what} is missing.`) : undefined;
  if (typeof value !== 'string') return no(`${what} must be text.`);
  const text = value.trim();
  if (!text) return required ? no(`${what} is empty.`) : undefined;
  if (text.length > max) no(`${what} is ${text.length} characters long; at most ${max}.`);
  return text;
}

/**
 * A catalog id; undefined for 'same' or nothing. B-080: a name resolves through the one model lookup
 * (agents/next-route.ts catalogModel – model.set uses it too).
 */
function modelOf(core: SplitCore, given: unknown, part: string): string | undefined {
  if (given === undefined || given === null || given === '') return undefined;
  if (typeof given !== 'string') return no(`${part}: model must be same or a model id from models.list.`);
  const name = given.trim();
  if (name.toLowerCase() === 'same') return undefined;
  let found: ModelInfo | string | undefined;
  try {
    const services = core.services();
    found = services?.catalog ? catalogModel(services.catalog, name, routeOrder(services)) : undefined;
  } catch { found = undefined; }
  if (found === undefined) return no(`${part}: unknown model "${name.slice(0, 80)}" – use same or a model id from models.list.`, 'not_found');
  if (typeof found === 'string') return no(`${part}: ${found} It also takes same.`); // unknown, or no usable account
  return found.id;
}
function effortOf(given: unknown, part: string): Effort | undefined {
  if (given === undefined || given === null || given === '') return undefined;
  if (typeof given === 'string' && (EFFORT_ORDER as readonly string[]).includes(given)) return given as Effort;
  return no(`${part}: effort must be one of ${EFFORT_ORDER.join(', ')}.`);
}

function temperatureOf(given: unknown, part: string): number | undefined {
  if (given === undefined || given === null) return undefined;
  if (typeof given === 'number' && Number.isFinite(given) && given >= 0 && given <= TEMPERATURE_MAX) return Math.round(given * 100) / 100;
  return no(`${part}: temperature is a number from 0 to ${TEMPERATURE_MAX}.`);
}

function afterOf(given: unknown, idx: number, part: string): number[] {
  if (given === undefined || given === null) return [];
  if (!Array.isArray(given)) return no(`${part}: after must be a list of part numbers.`);
  const out: number[] = [];
  for (const value of given) {
    if (!Number.isInteger(value) || value < 1 || value >= idx) {
      no(idx === 1 ? `${part}: the first part waits for no other – leave its after out.` : `${part}: after names earlier parts only (#1–#${idx - 1}).`);
    }
    if (!out.includes(value)) out.push(value);
  }
  return out.sort((a, b) => a - b);
}

function partOf(core: SplitCore, cwd: string | undefined, given: SplitPartInput, idx: number): CheckedPart {
  const part = `Part #${idx}`;
  if (!given || typeof given !== 'object' || Array.isArray(given)) return no(`${part} must be an object with a title and a brief.`);
  const title = textOf(given.title, `${part}'s title`, SPLIT_LIMITS.titleChars, true)!;
  const brief = textOf(given.brief, `${part}'s brief`, SPLIT_LIMITS.briefChars, true)!;
  const returns = textOf(given.returns, `${part}'s returns`, SPLIT_LIMITS.returnsChars, false);
  const context = given.context === undefined || given.context === null ? 'brief' : given.context; // owner 15.11.2026: a part starts fresh unless it needs what I know now
  if (context !== 'fork' && context !== 'brief') no(`${part}: context must be fork or brief.`);
  if (given.notify != null && typeof given.notify !== 'boolean') no(`${part}: notify must be true or false.`);
  if (given.worktree !== undefined && given.worktree !== null && typeof given.worktree !== 'boolean') no(`${part}: worktree must be true or false.`);
  const worktree = given.worktree === true;
  if (worktree && !cwd) no(`${part} asks for its own worktree, but this turn has no working folder (a git repository in the workspace).`, 'conflict');
  const model = modelOf(core, given.model, part);
  const effort = effortOf(given.effort, part);
  const temperature = temperatureOf(given.temperature, part);
  const chat = textOf(given.chat, `${part}'s chat`, 80, false);
  return {
    title, brief, ...(returns ? { returns } : {}), context, ...(model ? { model } : {}), ...(effort ? { effort } : {}),
    ...(temperature !== undefined ? { temperature } : {}), after: afterOf(given.after, idx, part), ...(given.notify ? { notify: true } : {}), worktree, ...(chat ? { chat } : {}),
  };
}

/** The checked goal and parts; `group` is set for a part's own call (the parts join that group, numbered from `offset` + 1). */
interface CheckedCreate { goal: string; parts: CheckedPart[]; group?: SplitGroup; offset: number }

/** Every check of a new group – or, from a part, of the parts it adds to its own group (see the header). Throws WorkforceError. */
export function checkCreate(core: SplitCore, ctx: SplitCreateContext, input: { goal: unknown; parts: unknown }): CheckedCreate {
  const agent = core.deps.org.get(ctx.agentId);
  if (!agent) no(`No agent ${ctx.agentId}.`, 'not_found');
  if (agent!.archivedAt !== undefined) no(`${agent!.name} is archived.`, 'conflict');
  // S13: paused by the person (or a manager) while this turn ran – its splits would be stopped at once.
  if (stoppedNow(agent!)) no(`${agent!.name} was stopped by the person, so it does not split now.`, 'conflict');
  if (agent!.status === 'paused') no(`${agent!.name} was paused, so it does not split now.`, 'conflict');
  const goal = textOf(input?.goal, 'The goal', SPLIT_LIMITS.goalChars, true)!;
  const given = input?.parts;
  const count = Array.isArray(given) ? given.length : 0;
  if (ctx.split) {
    const group = core.repo.getGroup(ctx.split.groupId);
    if (!group || group.agentId !== ctx.agentId || group.status !== 'running') no('My group is no longer at work, so I add no parts to it.', 'conflict');
    const there = core.repo.listSplits({ groupId: group!.id });
    const offset = there.length;
    const live = there.filter((split) => !SPLIT_TERMINAL.includes(split.status)).length;
    const room = Math.max(0, SPLIT_LIMITS.partsPerCall - live);
    if (count < 1 || count > room) no(`My group has ${live} parts that have not ended and holds ${SPLIT_LIMITS.partsPerCall} of them: ${room ? `I add 1–${room}` : 'I add more when one ends'} (got ${Array.isArray(given) ? count : 'none'}).`, room ? 'bad_request' : 'conflict');
    const parts = (given as SplitPartInput[]).map((part, index) => partOf(core, group!.cwd, part, offset + index + 1));
    return { goal: group!.goal, parts, group: group!, offset };
  }
  if (count < 1 || count > SPLIT_LIMITS.partsPerCall) {
    no(`Give 1–${SPLIT_LIMITS.partsPerCall} parts (got ${Array.isArray(given) ? count : 'none'}).`);
  }
  const parts = (given as SplitPartInput[]).map((part, index) => partOf(core, ctx.cwd, part, index + 1));
  return { goal, parts, offset: 0 };
}

/** B-083: what agents.split_tell changes on part `idx` – checked like a new part's model, effort and temperature. */
export function checkTune(core: SplitCore, idx: number, given: { model?: unknown; effort?: unknown; temperature?: unknown }): CheckedTune {
  const part = `Part #${idx}`;
  const out: CheckedTune = {};
  if (given.model !== undefined) out.model = modelOf(core, given.model, part);
  if (given.effort !== undefined) out.effort = effortOf(given.effort, part);
  if (given.temperature !== undefined) out.temperature = temperatureOf(given.temperature, part);
  return out;
}
