// tasks.remind – my own time, the one "look again later" an agent has (CONTRACT "Reminder"): my own note at a time, once
// or repeating (a routine is a repeating note), about a quest or to-do (default the task my turn is about – tasks-util.ts
// turnTask; a chat line's turn tied to a task names it, or "none"; a turn without a task: none). A note once is how I wait:
// set it and end my turn, and it wakes me then ("I am awake again …", schedules/fire.ts), with the quest as it stands now
// (context/quest-text.ts). `list` shows my notes and posts and those of agents I manage – a scheduled post the person or an older
// build set up among them – that still run; `all` adds the paused and ended ones (owner 21.11.2026: what no longer runs
// reaches me only when I ask for it – shared/model/tasks.ts Schedule.active). `cancel` ends one (a new time is a
// new note). Times in the person's zone (schedules/when.ts); my next ones stand in "## My calendar" (context/calendar.ts).
// 12.12.2026 (one home): a note once about my own waiting task is that wait's next look, held on the task (tasks/wait-note.ts)
// – one wake, not two; its id is the task's.
// 04.12.2026: this tool only sets notes – the check-in after a turn that left work open comes by itself (runtime/idle), and
// the schema refuses any other field.
// 3.4.53 Watch (Stanislaus 10.12.2026: general abilities, no special features; Vera: one "wake me when X changes" inside
// this tool, no second trigger system): `when` instead of a time – a page or the value after some words on it, a folder,
// mail from or about something (automatic mail too), or a URL to call – makes the note a watch (runtime/watch): it wakes
// me with its note and what changed, every time, until I cancel it or repeat.count / repeat.until ends it.
// Owns: this tool. Never: changes or cancels a schedule of the person's or of an agent I do not manage, or makes hidden
// recurring work (every note is listed and the person sees it).

import type { ToolContext } from '../types.ts';
import { WHEN_PROPERTY, failure, json, text } from '../types.ts';
import { HUMAN_ID } from '../../../shared/ids.ts';
import { type Schedule } from '../../../shared/model/tasks.ts';
import { profileZone } from '../../context/time.ts';
import { previewTimes } from '../../schedules/preview.ts';
import { WHEN_SCHEMA, isoIn, ruleWords, specFromWhen, type RepeatArgs } from '../../schedules/when.ts';
import { clip, defineTool, internal } from './util.ts';
import { askForId, requireTask, turnTask } from './tasks-util.ts';
import { WATCH_SCHEMA, watchMade, watchSpec, watchUrl, type WhenWatch } from './tasks-watch.ts';
import { canHold, pendingLook, waitingLooks } from '../../tasks/wait-note.ts';

/** My own schedules or those of agents I manage – never the person's. */
function mayChange(ownerId: string, ctx: ToolContext): boolean {
  return ownerId === ctx.agent.id || (ownerId !== HUMAN_ID && ctx.services.org.canManage(ctx.agent.id, ownerId));
}

/** " · of <name>" for another's line. */
const ofWhom = (ownerId: string, ctx: ToolContext) => (ownerId === ctx.agent.id ? '' : ` · of ${ctx.services.org.get(ownerId)?.name ?? ownerId}`);

/** One schedule as a line: id, kind, rule, next time, whose, what it is about. */
function scheduleLine(schedule: Schedule, ctx: ToolContext): string {
  const next = !schedule.active ? (schedule.pausedBy ? ' · paused' : ' · ended') : schedule.nextAt !== undefined ? ` · next ${isoIn(schedule.nextAt, schedule.spec.tz)}` : '';
  const about = schedule.taskId ? ` · about ${schedule.taskId}` : '';
  const kind = schedule.spec.watch ? 'watch' : schedule.kind === 'reminder' ? 'note' : 'post';
  const url = watchUrl(schedule, ctx);
  return `- ${schedule.id} · ${kind} · ${ruleWords(schedule.spec)}${url ? ` (${url})` : ''}${next}${ofWhom(schedule.ownerId, ctx)}${about} · ${clip(schedule.payload.note ?? schedule.payload.body ?? schedule.title, 120)}`;
}

/** What a new note answers: its id, rule and the next three times as the scheduler takes them. */
function made(schedule: Schedule, ctx: ToolContext): Record<string, unknown> {
  let next: string[] = [];
  if (schedule.nextAt !== undefined) {
    const spec = schedule.spec.everyMs !== undefined && schedule.spec.at === undefined ? { ...schedule.spec, at: schedule.nextAt } : schedule.spec;
    try { next = previewTimes(spec, ctx.services.clock.now(), { runs: schedule.runs }).map((at) => isoIn(at, schedule.spec.tz)); } catch { next = [isoIn(schedule.nextAt, schedule.spec.tz)]; }
  }
  return { ok: true, noteId: schedule.id, rule: ruleWords(schedule.spec), next, ...(schedule.taskId ? { about: schedule.taskId } : {}) };
}

export const remindTool = defineTool<{ text?: string; at?: string; repeat?: RepeatArgs; when?: WhenWatch; about?: string; list?: boolean; all?: boolean; cancel?: string }>({
  name: 'tasks.remind',
  description: 'Sends me my own note at a time, once or repeating, in the words I want to read then. With when, it wakes me at each change instead of at a time. It arrives with the quest\'s open to-dos under it. To wait until a moment: a note once, then I end my turn – it wakes me then; every "later" I promise stands as a note before I end with <idle/>. On my own waiting task with no follow-up time of its own, my first note once is the next look of that wait (one wake); any other note stays a note of its own. When I leave no note for an open quest or a standalone to-do, the next morning brings it up (except standalone to-dos that are paused or waiting on another task).',
  inputSchema: {
    type: 'object',
    properties: {
      text: { type: 'string', minLength: 1, maxLength: 4000, description: 'The note, in my words.' },
      at: { ...WHEN_PROPERTY, description: `Once, at this time. ${String(WHEN_PROPERTY.description)}` },
      repeat: WHEN_SCHEMA.properties.repeat,
      when: WATCH_SCHEMA,
      about: { type: 'string', description: 'The quest or to-do it is about, or "none"; default the one my turn is about when it began in its thread or from a note or wake on it.' },
      list: { type: 'boolean', description: 'My notes and posts that still run, and those of agents I manage.' },
      all: { type: 'boolean', description: 'With list: my paused and ended ones too – what no longer runs I see when I ask for it.' },
      cancel: { type: 'string', description: 'The id of a note or post that ends.' },
    },
    additionalProperties: false,
  },
  category: 'think',
  needs: {},
  describe: (args) => internal(args.list ? 'List my notes' : args.cancel ? `Cancel note ${args.cancel}` : `Note: ${clip(args.text ?? '', 60)}`, args.cancel),
  async run(args, ctx) {
    const scheduler = ctx.services.scheduler;
    if (args.list) {
      const mine = scheduler.list().filter((schedule) => mayChange(schedule.ownerId, ctx) && (args.all === true || schedule.active));
      const zone = profileZone(ctx.services);
      const lines = [
        ...waitingLooks(ctx.services.db).filter((look) => mayChange(look.ownerId, ctx))
          .map((look) => `- ${look.id} · note · once · next ${isoIn(look.at, zone)}${ofWhom(look.ownerId, ctx)} · waiting task · ${clip(look.note, 120)}`),
        ...mine.map((schedule) => scheduleLine(schedule, ctx)),
      ];
      return text(lines.length ? lines.join('\n') : args.all ? 'No notes or posts.' : 'No notes or posts that still run.');
    }
    if (args.cancel) {
      const schedule = scheduler.get(args.cancel.trim());
      const held = schedule ? undefined : ctx.services.tasks.get(args.cancel.trim());
      if (held && pendingLook(held)) {
        if (!mayChange(held.assigneeId!, ctx)) return failure('This one belongs to someone I do not manage; it stays.');
        ctx.services.tasks.setLook(held.id, null);
        return json({ ok: true, cancelled: held.id });
      }
      if (!schedule) return failure('No such note.');
      if (!mayChange(schedule.ownerId, ctx)) return failure('This one belongs to someone I do not manage; it stays.');
      scheduler.remove(schedule.id);
      return json({ ok: true, cancelled: schedule.id });
    }
    if (!args.text?.trim()) return failure('A note says in text what I want to read then.');
    const watch = args.when !== undefined ? watchSpec(args.when, args.repeat, args.at, ctx) : undefined;
    if (typeof watch === 'string') return failure(watch);
    if (!watch && (args.at === undefined) === (args.repeat === undefined)) return failure('A note has one time: at, or repeat with every, times or cron – or when, to wake on a change.');
    const spec = watch ?? specFromWhen(args.at !== undefined ? { at: args.at } : { repeat: args.repeat }, ctx.services.clock.now(), profileZone(ctx.services));
    if (typeof spec === 'string') return failure(spec);
    const named = args.about?.trim();
    // Without `about`: the task my turn is about (turnTask); a chat line's turn tied to a task names one – or "none".
    const about = named === 'none' ? undefined : named ? requireTask(ctx, named).id : turnTask(ctx)?.id;
    if (!named && !about && ctx.taskId) return failure(askForId(ctx));
    // A note once on my own waiting task that has no time of its own is that wait's next look, not a second wake; any other
    // note – a second one, one beside a follow-up time – is a note of its own (tasks/wait-note.ts).
    const waiting = !watch && args.at !== undefined && about ? ctx.services.tasks.get(about) : undefined;
    if (waiting && canHold(waiting) && waiting.assigneeId === ctx.agent.id && spec.at !== undefined) {
      ctx.services.tasks.setLook(waiting.id, { at: spec.at, note: args.text.trim() });
      return json({ ok: true, noteId: waiting.id, rule: ruleWords(spec), next: [isoIn(spec.at, spec.tz)], about: waiting.id });
    }
    const schedule = scheduler.create({
      ownerId: ctx.agent.id, ...(ctx.conversationId ? { conversationId: ctx.conversationId } : {}), ...(about ? { taskId: about } : {}),
      kind: 'reminder', title: clip(args.text.trim(), 60), spec, payload: { note: args.text.trim() },
    });
    return json(watch ? watchMade(schedule, ctx) : made(schedule, ctx));
  },
});
