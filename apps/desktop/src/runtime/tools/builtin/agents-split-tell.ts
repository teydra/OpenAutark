// agents.split_tell – the agent talking with its parts while they work, both ways, as one being:
//   part → origin: the note rides in the result of the call that waits for this part (decision 10 of 17.11.2026,
//     SplitService.tellWaiting), else it goes into the origin's running turn on the group's thread (dispatcher.tell, like
//     a folded line), else – or when that turn ends without having taken it – it wakes the origin there with it ('child',
//     the group's coalesce key – notes not yet read join one wake);
//   origin → part, part → another part ('all': every other part): a working part reads it at its next step
//     (agents/note-part.ts; a turn that ends without it hands it to the part's retry), a part not started yet at
//     its start (SplitService.noteFor); model, effort and temperature go on the part's row for its next start
//     (SplitService.tune – checked like agents.split's) and a working part switches model or effort inside its turn where
//     its engine and account allow (dispatcher.switchPart with its run and the model its turn runs on now) – called switched
//     only once the engine confirmed it (1.1.110), else the answer names the model the running turn stays on;
//     the part is told what changed and from when; stop ends a part (SplitService.stop) – the origin's to "all" with stop
//     and no groupId ends every active group of this thread;
//   end (22.12.2026, Stanislaus: "ein Part soll sich selbst beenden können … auch der Hauptzweig") – a part's last step:
//     its text is its result (kept with its choice as its run's Answer, splits/results.ts) and its turn ends with the call
//     where the engine can (agents/chat-tool.ts askEnd). It chooses how it comes back (splits/ended.ts wakesOrigin): "wake"
//     wakes its origin, "quiet" leaves the result for its origin's next step or turn. From the origin to a working part, end
//     calls that part back (SplitService.callBack): it reads at its next step that it ends now with what it has.
//   stay (25.12.2026) – a part lives on with a task or chat (splits/stays.ts): it says so of itself (to "origin"), or its
//     origin of it (to its number), also before it has started; "" lets go of the place and the part goes on. What its
//     caller has read there counts as read (SplitService.stayWith); a working part is told of a place its origin gave it.
// A part's note to another part is framed "My other part #n “title” tells me:" (08.12.2026: clearly another part of me).
// A part's note to its origin is journaled with the summary "To my origin: …" (TOLD_ORIGIN) – "My parts" shows the last –
// and whole as its own run item (splits/results.ts TOLD_ITEM), the part's result when it ends without last words.
// Also here: ownThread and myGroup, which agents-split.ts uses (one direction, no import cycle).
// KI-Runde 17.11.2026 (90 origin turns woken by parts' notes cost more than the parts): the description says what a note
// to the origin costs.
// Owns: this tool's wording, schema and where a note goes. Never: starts parts, routes a turn or posts in a chat.

import type { ToolContext } from '../types.ts';
import { failure, json } from '../types.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { newId } from '../../../shared/ids.ts';
import { threadKey } from '../../../shared/model/origin.ts';
import type { Effort } from '../../../shared/model/providers.ts';
import { isPaused } from '../../../shared/model/tasks.ts';
import { SPLIT_LIMITS, SPLIT_TERMINAL, TOLD_ORIGIN, type Split, type SplitGroupView, type SplitView } from '../../../shared/model/splits.ts';
import { askEnd } from '../../agents/chat-tool.ts';
import { isCallChat, lineTarget } from '../../agents/chat-line.ts';
import { notePart } from '../../agents/note-part.ts';
import { seenOf } from '../../agents/pre-send.ts';
import { journalAnswer } from '../../agents/publishing.ts';
import { STAYS_NOWHERE, partIn, partName, placeText, staysFromNow } from '../../context/stay-words.ts';
import { EFFORT_ORDER } from '../../models/efforts.ts';
import { noteKey } from '../../splits/gather.ts';
import { resting, stayOf } from '../../splits/stays.ts';
import { TEMPERATURE_MAX } from '../../splits/validate.ts';
import { TOLD_ITEM } from '../../splits/results.ts';
import { clip, defineTool, internal } from './util.ts';
// SplitService.noteFor / tune (runtime/splits/service.ts) and Dispatcher.tell (agents/dispatch-lanes.ts) are module augmentations there.

const NOTE_CHARS = 2000;

type End = 'wake' | 'quiet';
type Args = { to: string | number; group?: string; text?: string; end?: End; stay?: string; stop?: boolean; model?: string; effort?: Effort; temperature?: number };
type Tune = { model?: string; effort?: Effort; temperature?: number };

/** The thread a split call belongs to: the turn's (the plan's threadKey); a part's own call – its origin's. */
export function ownThread(ctx: ToolContext): string {
  return ctx.split?.parentThread ?? threadKey({});
}

/** My group `groupId` – else a part's own group, else this thread's newest, else my newest (B-080: any thread). */
export function myGroup(ctx: ToolContext, groupId?: string): SplitGroupView | undefined {
  const splits = ctx.services.splits;
  const id = groupId ?? ctx.split?.groupId;
  if (id) return splits?.list({ groupId: id, agentId: ctx.agent.id, limit: 1 }).find((group) => group.id === id && group.agentId === ctx.agent.id);
  const mine = (splits?.list({ agentId: ctx.agent.id, limit: 20 }) ?? []).filter((group) => group.agentId === ctx.agent.id);
  const thread = ownThread(ctx);
  return mine.find((group) => group.thread === thread) ?? mine[0];
}

const DESCRIPTION = 'Writes to my split parts while they work, steers them, calls one back early with what it has (end) or stops it. '
  + 'From inside a part, to: "origin" with end is my last step: text is my whole result. "wake" wakes my origin now, when my result lets it start or decide something; "quiet" leaves it for its next step or turn, when it only counts beside the others. '
  + 'Without end it is a note that wakes my origin for a whole turn, or ends its wait; I write one when I need its answer to go on. '
  + 'With stay a part lives on in a task or chat, for days if need be, and answers what is written there.';

/**
 * A note for my origin: it rides in the result of the call that waits for me (decision 10) – else the origin's running
 * main turn folds it in, and else, or when that turn ends without it, the origin wakes there with it. A wake on a paused
 * task is dropped (turn-prepare.ts): the part hears that nobody reads its note, and one the turn left behind wakes without the task.
 */
async function toOrigin(ctx: ToolContext, group: SplitGroupView, note: string): Promise<string> {
  const { chats, db, dispatcher, wakes, splits, tasks } = ctx.services;
  if (ctx.split && splits?.tellWaiting?.(ctx.split.splitId, note)) return 'my origin reads it in the result of the call it waits in';
  // A part that stays can outlive the chat it was split in: its note then wakes no turn in a chat that is deleted.
  const outlived = ctx.split && group.conversationId && db && stayOf(db, ctx.split.splitId) && !chats.get(group.conversationId);
  const paused = () => { const task = group.taskId ? tasks.get(group.taskId) : undefined; return task !== undefined && isPaused(task); };
  const wake = () => wakes.wake({
    agentId: ctx.agent.id, reason: 'child', note, coalesceKey: noteKey(group.id),
    ...(group.conversationId && !outlived ? { conversationId: group.conversationId } : {}), ...(group.taskId && !paused() ? { taskId: group.taskId } : {}),
    ...(group.origin ? { origin: group.origin } : {}),
  });
  const running = dispatcher.activity().find((item) => item.agentId === ctx.agent.id && !item.split); // my one main turn
  if (running && (await dispatcher.tell?.(ctx.agent.id, running.runId, note, wake) ?? 'held') !== 'held') return 'my origin reads it at its next step';
  if (paused()) return 'the task of my origin is paused, so this wakes nobody: what someone waits for I answer myself';
  wake();
  return 'it wakes my origin';
}

/** Gives a part the place `stay` names (a chat of mine, a task's room), or with '' lets go of the one it has. `error`: why not, with my way on. */
function settle(ctx: ToolContext, splitId: string, stay: string): { place?: string; error?: string } {
  const splits = ctx.services.splits;
  if (!splits?.stayWith) return { error: 'A part cannot stay here.' };
  if (!stay) { splits.stayWith(splitId); return {}; }
  const where = lineTarget(ctx.services, ctx.agent.id, stay);
  if (!('conversationId' in where)) return { error: 'refused' in where ? where.refused : `I am no member of a chat ${stay} (chat.list shows mine).` };
  const { conversationId, taskRoom } = where;
  if (isCallChat(ctx.services, ctx.agent.id, conversationId)) return { error: 'No part stays in a private phone call: what is said there stays with its own turns.' };
  const read = seenOf(ctx.runId)?.(conversationId);
  const { tasks } = ctx.services;
  // A to-do of a quest is written to in its quest's room: the place is that room, the task the one that was named.
  const taskId = taskRoom ? (tasks.get(stay) ?? tasks.get(stay.replace(/^ch_/, '')))?.id ?? conversationId : undefined;
  try {
    splits.stayWith(splitId, { conversationId, ...(taskId ? { taskId } : {}), ...(read !== undefined ? { read } : {}) });
  } catch (error) {
    if (!(error instanceof WorkforceError)) throw error;
    const other = error.code === 'conflict' ? partIn(ctx.services, ctx.agent.id, conversationId) : undefined;
    return { error: other
      ? `My ${partName(other)} stays there already${taskId !== conversationId && taskId ? ' (a quest and its to-dos share one room)' : ''}. What it should know I tell it: agents.split_tell {to: ${other.split.idx}, group: "${other.group.id}", text}. Its place gets free with stay: "" from its origin or itself.`
      : error.message };
  }
  return { place: placeText(ctx.services, ctx.agent.id, conversationId, taskId) };
}

/** What a part reads of its new place, or that it has none any more. */
const stayLine = (place: string | undefined): string => (place ? staysFromNow(place) : STAYS_NOWHERE);

/** What changed, in a few words ("claude:claude-opus-5-5 · high · temperature 0.3"). */
const tuneText = (tune: Tune): string => [tune.model, tune.effort, tune.temperature !== undefined ? `temperature ${tune.temperature}` : undefined].filter(Boolean).join(' · ');

/** My working part ends now with what it has and comes back as I say: it reads so at its next step. */
async function callBack(ctx: ToolContext, part: SplitView, end: End, text?: string): Promise<Record<string, unknown>> {
  if (part.status !== 'running' && !resting(ctx.services.db, part)) return { idx: part.idx, error: 'It has not started, so it has nothing to bring back. stop: true ends it.' };
  const note = `My origin calls me back now${text ? `: ${text}` : '.'}\nI start nothing new and end at once: agents.split_tell {to: "origin", end: "${end}", text}, with what I have so far first, then what is still open.`;
  const told = await notePart(ctx.services, ctx.agent.id, part.id, note);
  if (!told) return { idx: part.idx, error: 'Its engine takes nothing while it works: it comes back when it is done. stop: true ends it now.' };
  ctx.services.splits?.callBack?.(part.id, end === 'wake');
  return { idx: part.idx, note: `${told}, ends and comes back` };
}

/** One part: stop it, call it back, or change it and tell it (`place`: where it stays from now on, with `args.stay`). */
async function toPart(ctx: ToolContext, part: SplitView, args: Args, from: string, place?: string): Promise<Record<string, unknown>> {
  const splits = ctx.services.splits!;
  const dispatcher = ctx.services.dispatcher;
  if (SPLIT_TERMINAL.includes(part.status)) return { idx: part.idx, ended: part.status };
  if (args.stop) return { idx: part.idx, stopped: splits.stop({ splitId: part.id }, ctx.agent.id) > 0 };
  if (args.end) return callBack(ctx, part, args.end, args.text?.trim());
  const tune: Tune = {
    ...(args.model !== undefined ? { model: args.model } : {}), ...(args.effort !== undefined ? { effort: args.effort } : {}),
    ...(args.temperature !== undefined ? { temperature: args.temperature } : {}),
  };
  const out: Record<string, unknown> = { idx: part.idx, ...(args.stay !== undefined ? { stays: place ?? 'nowhere now' } : {}) };
  const lane = part.status === 'running' ? dispatcher.splitLanes?.(ctx.agent.id).find((item) => item.splitId === part.id) : undefined;
  let changed = '';
  if (Object.keys(tune).length) {
    let next: Split | undefined;
    try { next = splits.tune?.(part.id, tune); } catch (error) {
      if (error instanceof WorkforceError) return { ...out, error: error.message };
      throw error;
    }
    if (!next) return { ...out, error: 'This part can no longer be changed.' };
    changed = tuneText({ ...tune, ...(tune.model !== undefined ? { model: next.model ?? 'my origin\'s model' } : {}) });
    // A working part switches inside its turn to a named model, or – effort alone – on what its turn runs on now (its
    // activity row: a run's model is written only when it ends); a word (same, cheap, strong) and a temperature are
    // routed at its next start.
    const live = lane ? dispatcher.activity().find((item) => item.runId === lane.runId) : undefined;
    const modelId = next.model?.includes(':') ? next.model : tune.model === undefined ? live?.model : undefined;
    const switched = lane !== undefined && modelId !== undefined && (tune.model !== undefined || tune.effort !== undefined)
      && (await dispatcher.switchPart?.(ctx.agent.id, lane.runId, { modelId, ...(next.effort ? { effort: next.effort } : {}) }) ?? false);
    const stays = live?.model ? tuneText({ model: live.model, ...(live.effort ? { effort: live.effort } : {}) }) : 'what it runs';
    const later = switched && tune.temperature !== undefined;
    out.changed = !lane ? 'from its start' : switched ? `switched inside its turn${later ? ' (its temperature from its next start)' : ''}` : `from its next start (its running turn stays on ${stays} to its end)`;
    if (lane) changed += switched ? (later ? ' – the temperature from my next start' : '') : ' from my next start';
  }
  const text = args.text?.trim();
  const placed = args.stay !== undefined && part.status === 'running' ? stayLine(place) : ''; // a part that starts reads it in its own section
  const note = [text ? `${from} tells me: ${text}` : '', placed, changed ? `${from} set me to ${changed}.` : ''].filter(Boolean).join('\n');
  if (!note) return out;
  out.note = (await notePart(ctx.services, ctx.agent.id, part.id, note)) ?? 'not delivered: its engine takes nothing mid-turn – I tell it through its next start or read its result';
  return out;
}

/** The place in the call's one-line summary. */
const stayWord = (stay: string | undefined): string => (stay === undefined ? '' : stay.trim() ? `stay with ${stay.trim()}` : 'stay nowhere');

export const tellTool = defineTool<Args>({
  name: 'agents.split_tell',
  oldFields: { groupId: 'group' },
  description: DESCRIPTION,
  inputSchema: {
    type: 'object',
    properties: {
      to: { anyOf: [{ type: 'string', enum: ['origin', 'all'] }, { type: 'integer', minimum: 1 }], description: 'origin (from a part), a part\'s number, or all.' },
      group: { type: 'string', minLength: 1, maxLength: 80, description: "Default this thread's newest group; from a part, its own." },
      text: { type: 'string', minLength: 1, maxLength: SPLIT_LIMITS.resultChars, description: `Read at its next step, or at its start; up to ${NOTE_CHARS} characters. With end from a part: the whole result.` },
      end: { type: 'string', enum: ['wake', 'quiet'], description: 'From a part: I am done, and this is how I come back. To a part: it ends now with what it has and comes back so.' },
      stay: { type: 'string', maxLength: 80, description: 'A task or chat id: there I stay (to: "origin"), or the part I name does, also before it starts. Its own worktree is merged only once it ended. "" lets go of the place, and the part lives on.' },
      stop: { type: 'boolean', description: 'true ends it without its last words; to: "all" without group ends every group of this thread.' },
      model: { type: 'string', minLength: 1, maxLength: 200, description: 'From its next start; a part at work switches inside its turn where its engine allows; the answer says whether it did.' },
      effort: { type: 'string', enum: [...EFFORT_ORDER] },
      temperature: { type: 'number', minimum: 0, maximum: TEMPERATURE_MAX },
    },
    required: ['to'], additionalProperties: false,
  },
  category: 'think',
  needs: {},
  describe: (args) => internal(clip(args.to === 'origin'
    ? `${TOLD_ORIGIN} ${[stayWord(args.stay), args.text ?? ''].filter(Boolean).join(' · ')}`
    : `To ${args.to === 'all' ? 'my other parts' : `my part #${args.to}`}: ${[args.stop ? 'stop' : '', args.end ? 'come back' : '', stayWord(args.stay), tuneText(args), args.text ?? ''].filter(Boolean).join(' · ')}`, 300)),
  async run(args, ctx) {
    if (!ctx.services.splits) return failure('Splitting is not available here.');
    const self = ctx.split; // set when a part of me calls
    const text = args.text?.trim();
    const tuned = args.model !== undefined || args.effort !== undefined || args.temperature !== undefined;
    const stay = args.stay?.trim();
    const from = self ? `My part #${self.idx} “${clip(self.title, 80)}”` : 'My origin';
    if (args.end && (args.stop || tuned)) return failure('end goes alone or with text: stop ends a part without its last words, and a part that ends needs no other model.');
    if (text && text.length > NOTE_CHARS && !(args.end && args.to === 'origin')) return failure(`A note holds ${NOTE_CHARS} characters, this one has ${text.length}. The long text goes into a file, the note names it.`);
    if (args.to === 'origin') {
      if (!self) return failure('I am the origin: my notes go to a part number or "all".');
      if (args.stop || tuned) return failure('My origin sets its own model and stops its own work – I tell it what I see (text).');
      if (stay !== undefined && args.end) return failure('end ends me, and a part that stays lives on: one of them.');
      if (!text && stay === undefined) return failure('Give the note (text).');
      const own = myGroup(ctx, self.groupId);
      if (!own) return failure('My group is no longer at work.');
      const set = stay === undefined ? undefined : settle(ctx, self.splitId, stay);
      if (set?.error) return failure(set.error);
      const stays = set ? { stays: stayLine(set.place) } : {};
      if (!text) return json({ ok: true, ...stays });
      if (args.end) {
        const closing = { id: ctx.callId ?? newId('ri'), wake: args.end === 'wake' };
        if (!journalAnswer(ctx.services, ctx.runId, text, 'internal', undefined, closing)) return failure('My result could not be kept. I end with it as my last words instead.');
        return askEnd(ctx.runId) ? json({ ok: true, ended: true }) : json({ ok: true, ended: true, next: 'My origin has this text as my result once my turn is over: I end it now with one word.' });
      }
      try { ctx.services.runs.item(ctx.runId, { kind: 'note', name: TOLD_ITEM, effectStatus: 'none', data: { text: ctx.services.secrets.redact(text) } }); } catch { /* the note still goes */ }
      return json({ ok: true, to: 'origin', ...stays, note: await toOrigin(ctx, own, `${from} (group ${own.id}) tells me: ${text}`) });
    }
    if (!self && args.to === 'all' && args.stop && !args.group) { // every active group of this thread
      if (text || tuned) return failure('Stopping every group takes stop alone.');
      const thread = ownThread(ctx);
      const groups = ctx.services.splits.list({ agentId: ctx.agent.id, active: true }).filter((group) => group.agentId === ctx.agent.id && group.thread === thread);
      return json({ ok: true, stopped: groups.reduce((sum, group) => sum + ctx.services.splits!.stop({ groupId: group.id }, ctx.agent.id), 0) });
    }
    if (stay !== undefined) {
      if (self) return failure('Only its origin places a part. I stay myself with to: "origin".');
      if (args.to === 'all') return failure('One part stays in a place: to is its number.');
      if (args.end) return failure('end calls the part back, stay keeps it: one of them.');
      if (args.stop) return failure('stop ends the part, stay keeps it: one of them.');
    }
    if (args.end && self) return failure('Only my origin calls a part back. I end myself with to: "origin".');
    const group = myGroup(ctx, args.group);
    if (!group) return failure(args.group ? `I have no split group ${clip(args.group, 80)}.` : 'I have no parts to talk with.');
    const idx = args.to === 'all' ? undefined : Number(args.to);
    const mine = (part: SplitView) => part.id === self?.splitId;
    if (idx !== undefined && group.splits.some((part) => part.idx === idx && mine(part))) return failure('That part is me.');
    const parts = group.splits.filter((part) => (idx === undefined ? !mine(part) : part.idx === idx));
    if (!parts.length) return failure(idx === undefined ? `Group ${group.id} has no other part.` : `Group ${group.id} has no part #${idx}.`);
    if (!text && !args.stop && !tuned && !args.end && stay === undefined) return failure('Say what: text, end, stay, model, effort, temperature or stop.');
    const set = stay === undefined || SPLIT_TERMINAL.includes(parts[0]!.status) ? undefined : settle(ctx, parts[0]!.id, stay);
    if (set?.error) return failure(set.error);
    const told: Array<Record<string, unknown>> = [];
    const sibling = self ? `My other part #${self.idx} “${clip(self.title, 80)}”` : from; // 08.12.2026: to another part, clearly another part of me
    told.push(...await Promise.all(parts.map((part) => toPart(ctx, part, args, sibling, set?.place)))); // side by side: an engine may take 10 s to answer a switch
    return json({ ok: true, groupId: group.id, told });
  },
});
