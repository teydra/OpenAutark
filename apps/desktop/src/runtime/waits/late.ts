// How long an agent stays with a tool call, whatever the tool (3.1.153, 2.1.2027): CALL_SECONDS, or what it chose. A call that takes
// longer is answered then – "still running", with its id – and goes on by itself: the end of the turn no longer reaches it, and
// its real output comes back like an alarm clock's ring, into the running turn or as a new one (tools/builtin/background.ts).
// Before, a command past its time asked its agent a question and waited for the answer, and any other tool held the turn until it was over.
// What comes in for the agent meanwhile – somebody calls or writes, a wait of its own rings – ends the stay early (let-go.ts, ctx.letGo).
// A tool that knows more of what it runs says it through `ctx.late`: how to end it, its output so far, its log.
// Owns: the stay, and the moment a call leaves its turn. Never: follows a call that left (background.ts), or decides that one is quiet.

import { randomUUID } from 'node:crypto';
import type { ToolContext, ToolDef, ToolOutput } from '../tools/types.ts';
import { startsWork } from '../tools/work-task.ts';
import { follow } from '../tools/builtin/background.ts';
import { commandWords, goesOn, notStartedFor, textResult, type CommandWords } from '../tools/builtin/command.ts';
import { News, within } from '../tools/builtin/command-news.ts';
import { tied } from '../tools/builtin/command-turn.ts';
import { safeRedact } from '../tools/outputs.ts';
import { stayOf } from './let-go.ts';

/** How long a call is waited for when nobody chose: measured over a week, 1 of 50 calls takes longer, and each of those costs one more message. */
export const CALL_SECONDS = 60;
/** The longest stay an agent may choose, and how long it waits for a running call when it has nothing else to do: that one ends with whatever comes in. */
export const MAX_STAY_SECONDS = 600;
/** A call given away at once is answered when it has begun, and a failure to start is its answer; one that says neither is not waited for longer. */
const BEGIN_MS = 2000;

/** What a running call can say of itself. `command`: it is this command, not a tool's work; `started`: undefined while it waits for memory, `turn` resolves when that is over and `ahead` is how
 *  many wait before it; `spawned`: it has begun to do something; `move`: its call is over, so its output goes to this log, what came before too. */
export type Runs = {
  command?: string; words?: CommandWords; stop?: () => void; sofar?: () => string; started?: () => number | undefined; spawned?: () => boolean;
  turn?: Promise<unknown>; ahead?: () => number; move?: (log: (masked: string) => void) => void;
};
/** `news`: what there is to hear of it while it runs; `gone`: its call was answered, so its step in the chat is over. */
export type LateCall = { news: News; began: (run: Runs) => void; gone: () => boolean };

/** What a late call is called: a command by its line, another tool by its name and step; `words` are its lines in the app. */
export type Called = { command: string; words: CommandWords; tool?: true };

/** Runs a tool call, and answers it in time. Not in a stay of its own: what holds on purpose (ToolDef.stays), a call whose result stays
 *  hidden, one inside another call (that one's stay holds), and a guest's – the PC or company that sent it keeps the time there. */
export async function stay(ctx: ToolContext, tool: Pick<ToolDef, 'name' | 'hideResult' | 'stays'>, args: Record<string, unknown>, step: { summary: string; guest: boolean }, run: (ctx: ToolContext) => Promise<ToolOutput>): Promise<{ output: ToolOutput; left: boolean }> {
  const chosen = tool.stays?.(args) ?? CALL_SECONDS;
  const seconds = step.guest || tool.hideResult || ctx.late || !ctx.agent?.id || chosen === 'idle' ? 'end' : chosen;
  if (seconds !== 'end') return inTime(ctx, { name: tool.name, summary: step.summary }, seconds, run);
  const here = stayOf(step.guest ? undefined : ctx.runId, ctx.letGo, chosen === 'idle'); // one that holds on purpose hears what comes in as well
  try { return { output: await run({ ...ctx, letGo: here.signal }), left: false }; } finally { here.over(); }
}

/** Stays with `run` for `seconds`. `left`: it was answered before its end, and its output comes by itself. */
export async function inTime(ctx: ToolContext, called: { name: string; summary: string }, seconds: number, run: (ctx: ToolContext) => Promise<ToolOutput>): Promise<{ output: ToolOutput; left: boolean }> {
  const given = Date.now();
  const { work, over } = startsWork(ctx);
  const turn = tied(ctx.signal);
  const here = stayOf(ctx.runId, ctx.letGo);
  const news = new News();
  let about: Runs = {};
  let [began, gone] = [() => {}, false];
  const begins = new Promise<undefined>((resolve) => { began = () => resolve(undefined); });
  /** Its step in the chat ends with its answer: what it still says of itself goes nowhere. */
  const mute = <A>(say: ((line: A) => void) | undefined) => say && ((line: A) => { if (!gone) say.call(ctx, line); });
  try {
    const done = run({ ...ctx, signal: turn.signal, letGo: here.signal, status: (line) => { if (!gone) ctx.status(line); }, waiting: mute(ctx.waiting), doing: mute(ctx.doing), late: { news, began: (runs) => { about = runs; began(); }, gone: () => gone } });
    done.catch(() => {}); // heard below, or by whoever follows it
    const { end, words } = seconds > 0 ? await news.wait(done, Math.min(seconds, MAX_STAY_SECONDS) * 1000, here.signal)
      : { end: await within(Promise.race([done, begins]), BEGIN_MS, here.signal), words: [] };
    if (end && end !== 'aborted') return { output: end, left: false };
    if (ctx.signal.aborted) return { output: await done, left: false }; // the turn ended, and its calls with it
    const stop = () => { about.stop?.(); turn.end(); };
    const why = over(); // dropped or stopped while it ran: nothing of that work goes on
    if (why) {
      const [spawned, sofar] = [about.spawned?.() ?? true, about.sofar?.()];
      stop();
      return { output: spawned ? textResult(`Stopped: its task was ${why} while it ran.${goesOn(why)}${sofar ? ` Output so far:\n${sofar}` : ''}`, true) : notStartedFor(why), left: false };
    }
    gone = true;
    ctx.waiting?.(undefined);
    const say = (line: string) => safeRedact(ctx.services.secrets, line);
    const name: Called = about.command !== undefined
      ? { command: say(about.command), words: about.words ?? commandWords(ctx, about.command) }
      : { command: say(`${called.name}: ${called.summary}`), words: about.words ?? commandWords(ctx, called.name, called.summary), tool: true };
    return { output: follow(ctx, { id: `bg_${randomUUID().slice(0, 8)}`, ...name, work, news, given, stop, done, about, heard: words, how: seconds <= 0 ? 'start' : end === 'aborted' ? 'news' : 'time' }), left: true };
  } finally { here.over(); turn.free(); }
}
