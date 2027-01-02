// Split tools (Ultra is one being): an agent starts parts of ITSELF that work in parallel and come back into it
// (shared/model/splits.ts) and decides itself whether, when and how – agents.split (every mode, through tools.call; a
// learned tool joins the direct offer), agents.split_results (the full results of any of its groups, from any thread;
// with `steps` what its working parts do, their last commands; FIXES-3 A3: the ended parts my own turn read there come
// back with it, splits/service.ts) and agents.split_tell (agents-split-tell.ts: notes both
// ways, model, effort, temperature, stop – one part, a group, or every group of this thread).
// agents.split stores the group through services.splits (runtime/splits/service.ts – validation, limits) with the
// calling turn's facts – its run, chat, task, origin, thread (threadKey of the call = the turn plan's thread), mode and
// working folder (git/records.ts turnCwd = the turn's cwd) – and returns at once: the parts start when this turn ends
// (S3: a 'fork' part forks the finished turn), their results come back in one block on the next turn on that thread (S6).
// Owner 15.11.2026 ("wie wenn jemand einfach eine zweite CLI-Sitzung startet … kann auch gut ein anderes Modell nehmen"):
// a part starts fresh from its brief unless it asks for 'fork' (splits/validate.ts).
// B-083: a part's own agents.split adds parts to its group (depth 1, the group holds at most partsPerCall not ended) – they start
// at once, its group already runs.
// 08.12.2026: a part that will not run on the model it names says so in the answer (`instead`, insteadOf).
// KI-Runde 17.11.2026 (managers' briefs lacked their parts, parts ran on the origin's model): the brief's description names
// what a brief carries and the model's names the piece; a note from a part wakes the origin for a whole turn (nextText).
// A part runs on my model unless it names one (routing/router.ts).
// Decision 10 (a lead needs a look-up inside its own turn): with `wait` the parts start at the call and it answers with
// what each of them brought back – one tool call of the origin, the same brief, model, journal and cost as every part
// (splits/wait.ts, splits/service.ts waitFor); a line for that turn ends the wait early, and the parts are gathered when
// the turn ends 'done'.
// Owns: the tools' wording, schemas and results. Never: creates, starts or stops a split itself (the split service
// does), or passes agent-written text anywhere but the split service.

import type { ToolContext, ToolDef } from '../types.ts';
import { failure, json, text } from '../types.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { PARTS_AT_ONCE, SPLIT_LIMITS, type SplitGroupView, type SplitPartInput } from '../../../shared/model/splits.ts';
import type { SplitCreateContext } from '../../contracts/splits.ts';
import { EFFORT_ORDER } from '../../models/efforts.ts';
import { turnCwd } from '../../git/records.ts';
import { STEPS_MAX, stepsText } from '../../splits/results.ts';
import { TEMPERATURE_MAX } from '../../splits/validate.ts';
import { NAMED_TEXT } from '../../routing/router.ts';
import { clip, defineTool, internal } from './util.ts';
import { myGroup, ownThread, tellTool } from './agents-split-tell.ts';
import { isCallChat } from '../../agents/chat-line.ts';

export const SPLIT_TOOL = 'agents.split';
const UNAVAILABLE = 'Splitting is not available here. I do the parts myself, one after another.';

/** The tool result's note (S3): the origin's parts start when its turn ends; a part's new parts start at once. */
export function nextText(parts: number, fromPart = false): string {
  if (fromPart) return `My ${parts === 1 ? 'new part starts' : `${parts} new parts start`} now beside me in my group; like mine, ${parts === 1 ? 'its notes and last words go' : 'their notes and last words go'} to my origin.`;
  const start = parts === 1 ? 'My part starts' : `My ${parts} parts start`;
  return `${start} as soon as this turn ends, so I end it now (a short line to the person fits). Each comes back on its own when it is done: it wakes me, or its result is there at my next step or turn. What a result opens up I hand on at once, while the others still work.`;
}

const PART_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string', minLength: 1, maxLength: SPLIT_LIMITS.titleChars, description: `A few words, up to ${SPLIT_LIMITS.titleChars} characters.` },
    brief: { type: 'string', minLength: 1, maxLength: SPLIT_LIMITS.briefChars, description: 'All the part knows, in plain sentences: for whom and why, what good looks like, what is known and decided, how it checks its result itself.' },
    returns: { type: 'string', minLength: 1, maxLength: SPLIT_LIMITS.returnsChars, description: 'What I want back.' },
    context: { type: 'string', enum: ['brief', 'fork'], description: 'fork: it starts as me up to now, for a piece that needs what I just learned. Default brief.' },
    model: { type: 'string', minLength: 1, maxLength: 200, description: "A model by name or family; default mine. As little as does this part's hardest step well." },
    effort: { type: 'string', enum: [...EFFORT_ORDER] },
    temperature: { type: 'number', minimum: 0, maximum: TEMPERATURE_MAX },
    after: { type: 'array', items: { type: 'integer', minimum: 1 }, maxItems: SPLIT_LIMITS.partsPerCall - 1, description: "The parts it waits for, by place in this list from 1; a part counts on from its group's last." },
    notify: { type: 'boolean', description: 'true: I need its result first, so its end wakes me, or ends my wait, while the others work.' },
    worktree: { type: 'boolean', description: 'true: its own git worktree for file changes; agents.split_merge brings them in.' },
    chat: { type: 'string', minLength: 1, maxLength: 80, description: 'The chat its work is for.' },
  },
  required: ['title', 'brief'], additionalProperties: false,
};

const DESCRIPTION = 'Splits my work into parts of me that run side by side and come back into me. '
  + 'Every piece that can move without the others is its own part: twelve pieces are twelve parts, not three with four each; what would need my back and forth stays with me. '
  + 'A part starts fresh and knows only its brief. '
  + 'The parts start when my turn ends, so I end it. Each comes back on its own when done: it wakes me or is there at my next step, and I hand on at once what it opens up. '
  + 'A note from one wakes me. One can also live on in a task or chat for days and answer there (agents.split_tell: stay). '
  + `Up to ${SPLIT_LIMITS.partsPerCall} parts per call, ${PARTS_AT_ONCE} of mine at a time across my groups – more wait for a free place, a worktree part also while the disk is short of room.`;

/** The turn's working folder (agents/turn-attempt.ts: turnCwd of its task and agent). */
function cwdOf(ctx: ToolContext): string | undefined {
  try {
    const task = ctx.taskId ? ctx.services.tasks.get(ctx.taskId) : undefined;
    return turnCwd(ctx.services, task, ctx.agent.id);
  } catch {
    return undefined;
  }
}

/** The calling turn's facts (runtime-set, never the agent's text). */
export function createContext(ctx: ToolContext): SplitCreateContext {
  const cwd = cwdOf(ctx);
  return {
    agentId: ctx.agent.id, runId: ctx.runId, thread: ownThread(ctx), modeKey: ctx.mode,
    ...(ctx.conversationId ? { conversationId: ctx.conversationId } : {}), ...(ctx.taskId ? { taskId: ctx.taskId } : {}),
    ...(ctx.origin ? { origin: ctx.origin } : {}), ...(cwd ? { cwd } : {}), ...(ctx.split ? { split: ctx.split } : {}),
  };
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/**
 * 08.12.2026 (live: two parts asked for Fable ran on Opus and only their ended results said so): for a part that names a
 * model it will not run on, one line with the model it gets and why – the router's own answer for it (no state changes).
 */
async function insteadOf(ctx: ToolContext, part: SplitGroupView['splits'][number]): Promise<string | undefined> {
  if (!part.model?.includes(':')) return undefined; // no model named
  const { services } = ctx;
  try {
    const route = await services.router.route({ agent: ctx.agent, conversationId: ctx.conversationId, taskId: ctx.taskId, mode: services.modes.get(ctx.mode), model: part.model, ...(part.effort ? { effort: part.effort } : {}) });
    if (route.modelId === part.model || route.reason.startsWith(NAMED_TEXT)) return undefined; // it, or its copy elsewhere
    const [why] = route.reason.split(' · ');
    return `${why.charAt(0).toUpperCase()}${why.slice(1)}. It will run on ${services.catalog.get(route.modelId)?.name ?? route.modelId} (${route.modelId}).`;
  } catch (error) {
    return error instanceof WorkforceError ? error.message : undefined;
  }
}
const split = defineTool<{ goal: string; parts: SplitPartInput[]; wait?: boolean }>({
  name: SPLIT_TOOL,
  description: DESCRIPTION,
  inputSchema: {
    type: 'object',
    properties: {
      goal: { type: 'string', minLength: 1, maxLength: SPLIT_LIMITS.goalChars, description: 'The whole job, in a sentence or two.' },
      parts: { type: 'array', items: PART_SCHEMA, minItems: 1, maxItems: SPLIT_LIMITS.partsPerCall },
      wait: { type: 'boolean', description: "true: the parts start now and their results return in this call; a new message or a part's question ends the wait." },
    },
    required: ['goal', 'parts'], additionalProperties: false,
  },
  category: 'think',
  needs: {},
  describe: (args) => {
    const parts = Array.isArray(args.parts) ? args.parts : [];
    return internal(clip(`Split into ${plural(parts.length, 'part')}: ${parts.map((part) => part.title).join(', ')}`, 200));
  },
  stays: (args) => (args.wait ? 'end' : undefined), // the parts come back in this call, and it has its own bound (splits/wait.ts)
  async run(args, ctx) {
    const splits = ctx.services.splits;
    if (!splits) return failure(UNAVAILABLE);
    // A part's new parts join its group and report to its origin like it does (nextText), so only my main turn waits –
    // a part holding its lane for parts that need a lane of the same few would wait for nothing.
    // part.chat is a free label: only a chat that exists can be a call's.
    const forCall = (chat = ''): boolean => ctx.services.chats.get(chat) !== undefined && isCallChat(ctx.services, ctx.agent.id, chat);
    if (args.parts.some((part) => forCall(part.chat?.trim()))) return failure('No part works for a private phone call\'s chat: what is said there stays with its own turns. Nothing was split.');
    const waits = args.wait === true && !ctx.split && splits.waitFor !== undefined;
    let group: SplitGroupView;
    try {
      group = splits.create(createContext(ctx), { goal: args.goal, parts: args.parts, ...(waits ? { wait: true } : {}) });
    } catch (error) {
      if (error instanceof WorkforceError) return failure(`${error.message} Nothing was split.`);
      throw error;
    }
    const added = ctx.split ? group.splits.slice(-args.parts.length) : group.splits;
    // Decision 10: this call holds while they work and answers with what they brought back (splits/wait.ts).
    if (waits) {
      ctx.status(`Waiting for ${plural(added.length, 'part')} of me`);
      const cut = () => splits.endWait?.(ctx.runId); // something came in for me: this answers with what is there, and the parts go on
      ctx.letGo?.addEventListener('abort', cut, { once: true });
      const waited = await splits.waitFor!({ agentId: ctx.agent.id, runId: ctx.runId, splitIds: added.map((part) => part.id), signal: ctx.signal })
        .finally(() => ctx.letGo?.removeEventListener('abort', cut));
      return text(waited.text);
    }
    const parts = await Promise.all(added.map(async (part) => {
      const instead = await insteadOf(ctx, part);
      return { idx: part.idx, title: part.title, id: part.id, ...(instead ? { instead } : {}) };
    }));
    return json({ ok: true, groupId: group.id, parts, next: nextText(parts.length, Boolean(ctx.split)) });
  },
});

const results = defineTool<{ group?: string; part?: number; lastSteps?: number }>({
  name: 'agents.split_results',
  oldFields: { groupId: 'group', idx: 'part', steps: 'lastSteps' },
  description: 'Returns the full results of my split parts, also while they still run.',
  inputSchema: {
    type: 'object',
    properties: {
      group: { type: 'string', minLength: 1, maxLength: 80, description: 'Default my newest group; a group of any thread by its id.' },
      part: { type: 'integer', minimum: 1, description: 'One part, by its number.' },
      lastSteps: { type: 'integer', minimum: 1, maximum: STEPS_MAX, description: 'A number up to 30, e.g. 5: instead of results, the last n commands of each part still at work.' },
    },
    additionalProperties: false,
  },
  category: 'read',
  needs: {},
  describe: (args) => internal(`Read ${args.lastSteps ? 'the steps of my parts' : 'split results'}${args.group ? ` of ${args.group}` : ''}${args.part ? ` #${args.part}` : ''}`),
  async run(args, ctx) {
    const splits = ctx.services.splits;
    if (!splits) return failure(UNAVAILABLE);
    if (args.lastSteps) {
      const group = myGroup(ctx, args.group);
      if (!group) return failure(args.group ? `I have no split group ${clip(args.group, 80)}.` : 'I have no split group yet.');
      return text(stepsText(ctx.services.runs, group, args.lastSteps, args.part));
    }
    // FIXES-3 A3: what my own turn reads here is gathered when it ends 'done' (a part's run gathers nothing).
    return text(splits.results(ctx.agent.id, { ...(args.group ? { groupId: args.group } : {}), ...(args.part ? { idx: args.part } : {}), thread: ownThread(ctx), ...(ctx.split ? {} : { runId: ctx.runId }) }));
  },
});

export const splitTools: ToolDef[] = [split, results, tellTool];
