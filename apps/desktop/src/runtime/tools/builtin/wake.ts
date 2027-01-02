// wake.me: an agent's alarm clock and its ears. It sets what it waits for and goes on with other work, or sleeps; what comes
// reaches it as the same message either way (waits/deliver.ts). One tool, so that an alarm, a wait and a nap are one thought,
// and its source is any command or tool the agent has, so that nothing has to be built for the next app.
// Owns: reading the arguments and the answer. Never: looks, rings or wakes (waits/service.ts).

import { dueText } from '../../context/time.ts';
import { repeatWord, nextRepeat } from '../../../shared/model/repeat.ts';
import { dayZone } from '../../day/clock.ts';
import { askEnd } from '../../agents/chat-tool.ts';
import { MAX_WAITS, waitFrom } from '../../waits/go-on.ts';
import { fallAsleep, missedSend } from '../../waits/sleep.ts';
import { clipEnd, type Wait } from '../../waits/record.ts';
import { sourceOf, WAKE_TOOL, type SourceInput } from '../../waits/source.ts';
import { aboutSteps, whenError, WHEN_MAX } from '../../waits/when.ts';
import { sourceLabel, waitLine } from '../../waits/words.ts';
import type { SetResult } from '../../waits/service.ts';
import { failure, WHEN_PROPERTY, type ToolContext, type ToolOutput } from '../types.ts';
import { clip, defineTool, internal, parseWhen } from './util.ts';

interface WakeArgs { note?: string; at?: string; source?: SourceInput; when?: string; every?: string; again?: boolean; sleep?: boolean; off?: string }

const EVERY_MS = 30_000;
const EVERY_MIN_MS = 5_000;
const STEP: Record<string, number> = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };

/** "10s", "2m", "1h": how often a source is read. */
function everyOf(text: string): number | undefined {
  const parts = /^(\d{1,5})\s*(s|m|h|d)[a-z]*$/i.exec(text.trim());
  return parts ? Number(parts[1]) * STEP[parts[2].toLowerCase()] : undefined;
}

const text = (said: string): ToolOutput => ({ content: [{ type: 'text', text: said }] });

function waitOf(args: WakeArgs, ctx: ToolContext, now: number, zone: string): Wait | { error: string } {
  const wait = waitFrom(ctx, now, args.note?.trim() ?? '');
  if (args.at !== undefined) {
    const at = parseWhen(args.at, now, zone);
    if (at === undefined) return { error: `I can't read "${clip(args.at, 60)}" as a time. ${WHEN_PROPERTY.description}` };
    if (at <= now) return { error: `${dueText(at, zone, now)} is over already; it is ${dueText(now, zone, now)}.` };
    wait.at = at;
  }
  if (!args.source) {
    if (args.when !== undefined) return { error: '`when` is a condition over what a source gives: it needs `source`. A moment goes into `at`.' };
    if (args.every !== undefined) {
      const every = repeatWord(args.every);
      if (!every) return { error: 'An alarm comes again "daily", "weekdays", "weekly", "monthly" or at an interval such as "30m", "2h", "3d"; 1m is the shortest.' };
      wait.every = every;
      wait.at ??= nextRepeat(every, now, now, zone);
    } else if (args.again) return { error: 'An alarm comes again with `every`, such as "30m" or "daily"; `again` is for a source.' };
    if (wait.at === undefined) return { error: 'It needs `at` (a time), `every`, or a `source`.' };
    return wait;
  }
  const source = sourceOf(ctx, args.source);
  if ('error' in source) return source;
  wait.source = source;
  if (args.when?.trim()) {
    const wrong = whenError(args.when);
    if (wrong) return { error: `\`when\` is no JavaScript expression: ${wrong}` };
    wait.when = args.when.trim();
  }
  if (args.again) wait.again = true;
  if (source.listen) { if (args.every !== undefined) return { error: 'What is listened to has no `every`: each line is heard as it comes.' }; return wait; }
  const everyMs = args.every === undefined ? EVERY_MS : everyOf(args.every);
  if (everyMs === undefined) return { error: 'Beside a source `every` is how often it is read, such as "10s", "2m", "1h".' };
  wait.everyMs = Math.max(EVERY_MIN_MS, everyMs);
  return wait;
}

/** What is set now, and what the first look gave: the agent sees at once whether its source and its condition are right. */
function answer(result: SetResult, wait: Wait, now: number, zone: string): { said: string; set: boolean; wrong?: true } {
  if ('error' in result) return { said: `Nothing is set. ${result.error}`, set: false, wrong: true };
  if ('over' in result) {
    const { over, why } = result;
    const gave = clipEnd(over.failed ?? over.value, 2000) || '(empty)';
    if (why === 'holds') return { said: `It holds already, so nothing is set. ${sourceLabel(wait.source!)} gives${over.code ? ` (exit ${over.code})` : ''}:\n${gave}`, set: false };
    if (why === 'refused') return { said: `Nothing is set; the source was not allowed or could not start:\n${gave}`, set: false, wrong: true };
    return { said: `Nothing is set: the command ended at once (exit ${over.cut ?? over.code ?? 0}), so there is nothing to listen to. It printed:\n${gave}`, set: false, wrong: true };
  }
  const { set, first, still } = result;
  const line = `Set: ${waitLine({ ...set, value: undefined, fails: undefined }, now, zone)}`;
  if (still) return { said: `${line}\nThe first look still runs after 20 s; what it gives is judged when it is there.`, set: true };
  if (!first) return { said: line, set: true };
  if (first.failed !== undefined || first.cut) return { said: `${line}\nThe first look failed; it is looked at again all the same:\n${clipEnd(first.failed ?? `exit ${first.cut}\n${first.value}`, 1000)}`, set: true };
  const shown = clipEnd(first.value, 600) || '(empty)';
  return { said: `${line}\nIt gives now${first.code ? ` (exit ${first.code}, which counts as normal from here on)` : ''}${aboutSteps(set.when) ? '' : ', and the condition does not hold for it'}:\n${shown}`, set: true };
}

const wake = defineTool<WakeArgs>({
  name: WAKE_TOOL,
  description: 'My alarm clock and my ears: wakes me at a time, or when something I wait for comes. I set it and go on with other work, or sleep; '
    + 'what comes reaches me as the same message, in the middle of my work or as a new turn. Waiting costs nothing, only waking does.\n'
    + 'A source is any command or tool of mine, so I can wait for everything this PC can tell: a file, a page, a build, a pixel, a sound, a click. '
    + 'It is read again and again, every 30 s unless every says otherwise, and what comes and goes between two looks stays unseen; '
    + 'with listen the command stays open, looks as often as it likes, and each line it prints counts. '
    + 'The first look runs at once and I see what it gives. A source that fails or ends is told to me too. It lives through a restart.\n'
    + 'Examples: {at: "in 20 min", note: "look whether the upload went through", sleep: true} · '
    + '{source: {command: "gh run view 123 --json status"}, when: "json.status === \'completed\'", at: "+1h"} · '
    + '{source: {command: "Get-Content app.log -Wait -Tail 0", listen: true}, when: "/error/i.test(value)", again: true}.\n'
    + 'Without arguments: what I have set, each with the last value it saw.\n'
    + 'sleep alone, with nothing set: I sleep until someone writes or something set before comes. It can stand in the same step as my last chat.send.\n'
    + 'How I find a source for something nobody built one for: knowledge.open tasks/waiting.',
  inputSchema: {
    type: 'object',
    properties: {
      note: { type: 'string', maxLength: 2000, description: 'To myself: what I do when it comes. By then it may be all I know.' },
      at: { ...WHEN_PROPERTY, maxLength: 60, description: `When it rings; beside a source the latest moment, and I hear that it has not come. ${WHEN_PROPERTY.description}` },
      source: {
        type: 'object', additionalProperties: false,
        description: 'What I wait for: {command} or {tool, args}.',
        properties: {
          command: { type: 'string', maxLength: 8000, description: 'As in shell.exec; cwd, env, device or timeoutSeconds go into args.' },
          tool: { type: 'string', maxLength: 120, description: 'Any tool of mine that only looks.' },
          args: { type: 'object' },
          listen: { type: 'boolean', description: 'true: the command keeps running and each line it prints is a value, an error too; the list shows the last one.' },
        },
      },
      when: { type: 'string', maxLength: WHEN_MAX, description: 'A JavaScript expression over value (the text), json (it as JSON), code (the exit code) and before (the value before), e.g. "value > 0.2" or "value !== before && /done/.test(value)". Comes when it turns true, with `before` at each step. Number() reads only a decimal point, no comma. Without it: the value changed, or any line.' },
      every: { type: 'string', maxLength: 20, description: 'How often a source is read: "10s", "2m" (default 30s, at least 5s). For an alarm: it comes again, "30m", "daily", "weekdays".' },
      again: { type: 'boolean', description: 'true: the source stays set after it came. What comes close together is one message.' },
      sleep: { type: 'boolean', description: 'true: I have nothing else to do now and sleep; my turn ends with this call. Also alone.' },
      off: { type: 'string', maxLength: 80, description: 'An id from the list, or "all": takes it off.' },
    },
    additionalProperties: false,
  },
  category: 'think',
  needs: {},
  describe: (args) => internal(args.off ? `Take off ${clip(args.off, 40)}` : args.note ? `Wake me: ${clip(args.note, 80)}` : 'What wakes me'),
  async run(args, ctx) {
    const service = ctx.services.waits;
    if (!service || ctx.fromCompany || ctx.fromPc) return failure('Alarms and waits are set where I work.');
    const now = ctx.services.clock.now();
    const zone = dayZone(ctx.services);
    const mine = service.list(ctx.agent.id, ctx.split?.splitId);
    if (args.off !== undefined) {
      const gone = args.off.trim() === 'all' ? mine : mine.filter((wait) => wait.id === args.off?.trim());
      for (const wait of gone) service.off(wait);
      const off = gone.length ? `Off:\n${gone.map((wait) => waitLine(wait, now, zone)).join('\n')}` : 'Nothing was set.';
      if (gone.length || args.off.trim() === 'all') return args.sleep ? asleep(ctx, off) : text(off);
      return failure(`${clip(args.off, 80)} is not set. ${mine.length ? `Set is:\n${mine.map((wait) => waitLine(wait, now, zone)).join('\n')}` : 'Nothing is.'}`);
    }
    const asks = args.at !== undefined || args.every !== undefined || args.source !== undefined || args.when !== undefined;
    if (!asks) {
      const list = mine.length ? mine.map((wait) => waitLine(wait, now, zone)).join('\n') : args.sleep ? 'Nothing is set: I sleep until someone writes.' : 'Nothing is set.';
      return args.sleep ? asleep(ctx, list) : text(list);
    }
    if (mine.length >= MAX_WAITS) return failure(`${mine.length} are set already, more than I can keep in mind; off takes some away.`);
    const wait = waitOf(args, ctx, now, zone);
    if ('error' in wait) return failure(wait.error);
    const { said, set, wrong } = answer(await service.set(wait, ctx), wait, ctx.services.clock.now(), zone);
    if (wrong) return failure(said);
    return args.sleep && set ? asleep(ctx, said) : text(said);
  },
});

/** It sleeps from now (waits/sleep.ts). The turn ends with this call where the engine can do that; elsewhere with the next words. */
function asleep(ctx: ToolContext, said: string): ToolOutput {
  if (missedSend(ctx.runId)) return text(`${said}\nNot asleep: my last message did not go out.`);
  if (!ctx.split) fallAsleep(ctx.services, ctx.agent.id, ctx.runId);
  return text(askEnd(ctx.runId) ? said : `${said}\nI sleep as soon as my turn is over: it ends when I write nothing more.`);
}

export const wakeTools = [wake];
