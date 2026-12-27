// The volatile prompt sections of splits (context/prompt-volatile.ts); a part is the agent itself, no bans.
// - 'split', a part's own turn (thread `split:<id>`): its piece and the whole, its other parts (for agents.split_tell),
//   where its last words go and the files line; it leaves out its origin's own sections (SPLIT_SKIP). Name and role
//   stand once, in SYSTEM.md.
// - 'splits', an agent's own turn while groups of its parts work – "## My parts": per group (this thread's first, others
//   named with their chat's title) one line per part: status, model · effort · temperature, a working part's last
//   RECENT_STEPS steps, its last note and its result's first line; above PARTS_FULL parts only working and unfinished
//   ones, the rest as counts (shownParts); beyond ACTIVE_SHOWN groups one line each. A part that stays with a task or chat
//   (stay-words.ts) always has its line, however old or large its group: where, since when, whether it rests, its last line there. What parts said is splits/live-lines.ts. ULTRA_NOTE stays for older messages.
// Owns: those texts and which sections a part leaves out. Never: carries a part's brief, decides a split's lifecycle,
// or shows another agent's work.

import type { RuntimeServices } from '../contracts.ts';
import type { SplitProgress } from '../contracts/splits.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { AgentActivity, RunItem } from '../../shared/model/runs.ts';
import { ACTIVE_SHOWN, SPLIT_LIMITS, SPLIT_TERMINAL, TOLD_ORIGIN, isSplitThread, splitThread, type SplitGroupView, type SplitView } from '../../shared/model/splits.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { answerOf } from '../splits/results.ts';
import { stayOf } from '../splits/stays.ts';
import { chatTitle, lastSaid, stayingParts, staysSince, type StayServices, type StayingPart } from './stay-words.ts';
import { roomTitle } from './plugin-lines.ts';

/** Sections a part's turn leaves out: its origin's own work, and the receipts its origin is told once (context/read-receipts.ts). */
export const SPLIT_SKIP: ReadonlySet<string> = new Set(['quests', 'people-lists', 'todo-care', 'related', 'read']);

/** B-083: older messages only (the composer's Ultra cell went – the agent sees for itself when parts help). */
export const ULTRA_NOTE = '(the person thought splitting could help)';

/** ' ' + ULTRA_NOTE for a person's message that carried the Ultra hint (meta.ultra), '' otherwise – never on an agent's line. */
export function ultraNote(message: { authorKind?: string; meta?: { ultra?: unknown } }): string {
  return message.authorKind === 'human' && message.meta?.ultra === true ? ` ${ULTRA_NOTE}` : '';
}

/**
 * Owner 07.12.2026 ("du bist ein aufgesplitteter Teil, aber trotzdem noch diese ganzen Sachen mit wie aktiv man arbeiten
 * soll"): a part runs on my whole system prompt like my own turns (the engines get it in place of their own – Claude Code
 * --system-prompt-file, Codex baseInstructions), and this line says that it holds for the part in full.
 */
export const PART_STANDS = 'All of my standing text holds here as in my own turns: I carry the piece to its end the way I would. '
  + 'What my brief leaves open I decide; a limit it names is my origin\'s word.';

/** A split turn's facts as the split service has them (both absent when it does not know the split); `stay`: where it stays and since when, `stayTask`: the task it stays with. */
export interface SplitFacts { split?: SplitView; group?: SplitGroupView; stay?: string; stayTask?: string }

/** The facts of a split's thread; undefined for every other thread. */
export function splitFacts(services: StayServices & Pick<RuntimeServices, 'log'>, thread: string | undefined): SplitFacts | undefined {
  if (!thread || !isSplitThread(thread)) return undefined;
  try {
    const found = services.splits?.get(thread.slice(splitThread('').length));
    const stay = found && services.db ? stayOf(services.db, found.split.id) : undefined;
    return found ? { split: found.split, group: found.group, ...(stay ? { stay: staysSince(services, stay), ...(stay.taskId ? { stayTask: stay.taskId } : {}) } : {}) } : {};
  } catch (error) {
    services.log?.debug('split facts unavailable', { thread, error: String(error) });
    return {};
  }
}

const TELLS = 'What would change another\'s piece I tell them as soon as I see it (`agents.split_tell`).';
/** Where a part's work goes when it ends with this turn, and that it may take a place itself (owner 25.12.2026: "or when they self want to") … */
const ENDS = 'My result goes back to my origin the moment I end, also while my other parts still work: finished, with what shows it, or not finished, with what is missing. My last step is `agents.split_tell` {to: "origin", end, text}: end "wake" when my result lets my origin start or decide something now, "quiet" when it only counts beside the others. What a chat should see now I post there myself.'
  + ' Only when my piece goes on in one task or chat for days do I stay there instead of ending: `agents.split_tell` {to: "origin", stay: "<its id>"}, and new lines there come to me.';
/** … and when it stays with a task or chat. */
const staysOn = (place: string, task?: string) => `I stay with ${place}: new lines there come to me and not to my origin, and my answer goes out there with \`chat.send\`, because nobody reads my last words. Whoever writes there writes to all of me, and only I see it. So a line beside my piece gets its answer too, also when my brief holds me to one job: I give it myself, or where I cannot, I ask my origin (\`agents.split_tell\` {to: "origin", text}) and say there what comes of it. When a turn is over I rest until something new comes. ${task ? `How that task and the to-dos around it stand I read with \`tasks.list\` {id: "${task}"}. ` : ''}`
  + 'When the work there is over I end myself: `agents.split_tell` {to: "origin", end, text}, end "wake" when my origin can start or decide something with it now, else "quiet"; text is my result and names the lines there that hold for longer.';

/** The 'split' section of a part's turn: which piece of the whole is mine, who has the rest, and where my work goes. */
export function splitSection(facts: SplitFacts): string {
  const { split, group } = facts;
  if (!split) return `## My part\nThis turn is a part of me that owns one piece, the one in my input; my origin and my other parts carry the rest. ${PART_STANDS}`;
  const piece = `“${excerpt(split.title, 80)}”`;
  const all = (group?.splits ?? []).filter((item) => item.id !== split.id);
  // One that stays for days adds helpers again and again: beyond a full group only those that have not ended are named.
  const others = (all.length > SPLIT_LIMITS.partsPerCall ? all.filter((item) => !SPLIT_TERMINAL.includes(item.status)) : all).map((item) => `#${item.idx} ${excerpt(item.title, 80)}`);
  return [
    `## My part #${split.idx} of ${split.of}`,
    `This turn is a part of me that owns ${piece}${group?.goal ? ` (the whole: ${excerpt(group.goal, 400)})` : ''}; my origin${others.length ? ' and my other parts carry' : ' carries'} the rest. ${PART_STANDS}`,
    ...(others.length ? [`My other parts: ${others.join('; ')}.`] : []),
    `${TELLS} ${facts.stay ? staysOn(facts.stay, facts.stayTask) : ENDS}`,
    split.worktree
      ? `I work in my own git worktree${split.branch?.name ? ` (branch ${split.branch.name})` : ''} and leave my changes uncommitted: the app commits them on that branch when I end, and my origin merges it.`
      : 'We share the working folder, so I keep to the files of my part.',
  ].join('\n');
}

export const ACTIVE_HEADER = '## My parts';
export const ACTIVE_TAIL = 'Each comes back on its own when it ends: at my next step while I work, else with my next turn, or it wakes me. What a result opens up I hand on at once, without waiting for the rest. '
  + 'agents.split_tell talks to them or calls one back early (end), agents.split_results {lastSteps} shows more of what one does.';
const LINE_CHARS = 640;
/** A working part's newest steps shown here (owner 13.11.2026: "was die gerade sagen … nicht Kontext überfüllt"). */
export const RECENT_STEPS = 3;

type ActiveServices = StayServices & Partial<Pick<RuntimeServices, 'runs' | 'dispatcher'>>;

/** B-080: where a group was split, when that is not this turn's thread – '' for this thread (and for this chat's other threads). */
function splitWhere(services: ActiveServices, agentId: string, group: SplitProgress, thread: string, conversationId: string | undefined): string {
  if (group.thread === thread) return '';
  if (group.conversationId) return group.conversationId === conversationId ? '' : ` (split in ${roomTitle(services, group.conversationId, excerpt(chatTitle(services, agentId, group.conversationId), 80))})`;
  return ' (split outside a chat)';
}

/** How far a group is, in a few words (`rest`: how many of its parts rest where they stay). */
function groupState(group: SplitProgress, rest: number): string {
  const waiting = group.waiting - rest;
  return group.status === 'pending' ? `${group.parts} parts, not started yet (they start when the turn that split them ends)`
    : `${group.done} of ${group.parts} done, ${group.running} running${rest ? `, ${rest} at rest` : ''}${waiting ? `, ${waiting} not started yet` : ''}${group.ended ? `, ${group.ended} did not finish` : ''}`;
}

function partStatus(part: SplitView): string {
  switch (part.status) {
    case 'running': return 'working';
    case 'pending': return part.after.length ? `waits for #${part.after.join(', #')}` : 'not started yet';
    case 'queued': return 'waiting to start';
    case 'done': return 'done';
    default: return `${part.status}${part.error ? ` (${excerpt(part.error, 80)})` : ''}`;
  }
}

const restsNow = (part: StayingPart): boolean => part.split.status === 'queued' && part.stay.rests;

/** A part that stays somewhere: where and since when, and what it does there now. */
function stayStatus(services: ActiveServices, part: StayingPart): string {
  const now = part.split.status === 'running' ? 'works now' : restsNow(part) ? 'rests' : partStatus(part.split);
  return `stays with ${staysSince(services, part.stay)}, ${now}`;
}

/**
 * model · effort · temperature: what a working part's turn runs on now (its activity row, once routed – a run's model is
 * written only when it ends), else its newest run's, else what it was asked to run on.
 */
function partModel(part: SplitView, live: AgentActivity | undefined): string {
  const now = live?.model ? live : undefined;
  const model = now ? now.modelName ?? now.model : part.run?.model ?? part.model;
  const effort = now ? now.effort : part.run?.effort ?? part.effort;
  const temperature = now ? now.temperature : part.temperature;
  return [model, effort, temperature !== undefined ? `temperature ${temperature}` : undefined].filter(Boolean).join(' · ');
}

/** Its last step (tool and short subject) and its last note to me, from its newest run's journal. */
function partActivity(services: ActiveServices, part: SplitView): string[] {
  if (!part.run || !services.runs) return [];
  let items: RunItem[];
  try { items = services.runs.items(part.run.id); } catch { return []; }
  const calls = items.filter((item) => item.kind === 'tool_call');
  const note = calls.findLast((item) => item.name === 'agents.split_tell' && String(item.data.summary ?? '').startsWith(TOLD_ORIGIN));
  const working = part.status === 'running';
  const steps = working ? calls.filter((item) => item.name !== 'agents.split_tell').slice(-RECENT_STEPS) : [];
  const out: string[] = [];
  if (steps.length) out.push(`last steps: ${steps.map((step) => `${step.name}${step.data.summary ? ` ${excerpt(String(step.data.summary), 80)}` : ''}`).join(' → ')}`);
  if (note) out.push(`told me: "${excerpt(String(note.data.summary).slice(TOLD_ORIGIN.length).trim(), 140)}"`);
  if (part.status === 'done') {
    const first = answerOf(services.runs, part.run)?.split('\n').find((line) => line.trim());
    if (first) out.push(`result: ${excerpt(first.trim(), 140)}`);
  }
  return out;
}

/** One line of "My parts" (`live`: the part's activity row while its turn runs; `staying`: its place, when it stays somewhere). */
function partLine(services: ActiveServices, part: SplitView, live: AgentActivity | undefined, staying: StayingPart | undefined): string {
  const said = staying && lastSaid(services, staying.stay);
  const facts = [staying ? stayStatus(services, staying) : partStatus(part), partModel(part, live), ...partActivity(services, part),
    ...(said ? [`last said there: "${excerpt(said, 140)}"`] : [])].filter(Boolean);
  return excerpt(`- #${part.idx} ${excerpt(part.title, 80)} – ${facts.join(' · ')}`, LINE_CHARS);
}

/** 08.12.2026 (with up to 100 parts a group's lines grew to ~64K characters a turn): a group up to PARTS_FULL parts shows each. */
export const PARTS_FULL = 12;
/** Beyond it: at most this many part lines – the working ones first, then those that ended without finishing. */
export const NEEDS_SHOWN = 24;

/** 22.12.2026: beyond the ACTIVE_SHOWN groups shown part by part, this many get one line each; the rest is a number. */
export const GROUPS_NAMED = 12;

/** The state word a folded part is counted under. */
function foldedState(part: SplitView): string {
  switch (part.status) {
    case 'running': return 'working';
    case 'done': return 'done';
    case 'pending': case 'queued': return 'not started yet';
    default: return 'did not finish';
  }
}

/**
 * 08.12.2026: which parts of a group get their own line – every part in a group up to PARTS_FULL; in a bigger one the
 * parts that need me (working, ended without finishing; NEEDS_SHOWN at most) and those that stay somewhere (`staying`, by
 * id) – and the rest as one count line per state.
 */
export function shownParts(parts: readonly SplitView[], staying: ReadonlyMap<string, unknown> = new Map()): { full: SplitView[]; folded?: string } {
  if (parts.length <= PARTS_FULL) return { full: [...parts] };
  const working = parts.filter((part) => part.status === 'running');
  const unfinished = parts.filter((part) => part.status !== 'running' && foldedState(part) === 'did not finish');
  const picked = new Set([...[...working, ...unfinished].slice(0, NEEDS_SHOWN), ...parts.filter((part) => staying.has(part.id))].map((part) => part.id));
  const full = parts.filter((part) => picked.has(part.id));
  const counts = new Map<string, number>();
  for (const part of parts) if (!picked.has(part.id)) counts.set(foldedState(part), (counts.get(foldedState(part)) ?? 0) + 1);
  if (!counts.size) return { full };
  const rest = parts.length - full.length;
  return { full, folded: `- ${rest} more: ${[...counts].map(([state, count]) => `${count} ${state}`).join(', ')} – agents.split_results {"group", "part"} shows one.` };
}

/**
 * R1-4 / B-083: "My parts" of an agent's own turn – its groups still at work (pending or running; B-080: from every chat,
 * this thread's first) with one line per part, so it knows what each part of it does, neither redoes their pieces nor
 * says they are finished or not started. '' for a part's turn and without such groups, so the volatile prompt of an agent
 * without parts at work stays as it was.
 */
export function activeSplitsLine(services: ActiveServices, agentId: string, thread: string | undefined, conversationId?: string): string {
  if (!thread || isSplitThread(thread)) return '';
  const all = services.splits?.activeOn?.(agentId, thread) ?? [];
  const groups = all.slice(0, ACTIVE_SHOWN);
  if (!groups.length) return '';
  let live: AgentActivity[] = [];
  try { live = services.dispatcher?.activity() ?? []; } catch { live = []; }
  const staying = new Map(stayingParts(services, agentId).map((part) => [part.split.id, part]));
  const line = (part: SplitView) => partLine(services, part, live.find((item) => item.split?.id === part.id), staying.get(part.id));
  const staysOf = (group: SplitProgress) => [...staying.values()].filter((part) => part.group.id === group.id);
  const head = (group: SplitProgress) => `Group ${group.id} "${excerpt(group.goal, 120)}"${splitWhere(services, agentId, group, thread, conversationId)} – ${groupState(group, staysOf(group).filter(restsNow).length)}`;
  const blocks = groups.map((group) => {
    let view: SplitGroupView | undefined;
    try { view = services.splits?.list({ groupId: group.id, limit: 1 })[0]; } catch { view = undefined; }
    const { full, folded } = shownParts(view?.splits ?? [], staying);
    return [`${head(group)}:`, ...full.map(line), ...(folded ? [folded] : [])].join('\n');
  });
  const older = all.slice(ACTIVE_SHOWN);
  const named = older.filter((group, at) => at < GROUPS_NAMED || staysOf(group).length); // a part that stays is seen from however old a group
  const others = named.map((group) => {
    const kept = staysOf(group).map((part) => line(part.split));
    return kept.length ? `${head(group)}:\n${kept.join('\n')}` : head(group);
  });
  if (older.length > named.length) others.push(`+ ${older.length - named.length} more groups`);
  if (others.length) blocks.push(...others, 'agents.split_results {"group"} shows one of these groups.');
  // A header, so a resumed session's delta names it "My parts" (agents/volatile-delta.ts sectionTitle).
  return `${ACTIVE_HEADER}\n${blocks.join('\n')}\n${ACTIVE_TAIL}`;
}
