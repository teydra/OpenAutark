// Asks a model what the words after "Hey Autark" want (spoken-reading.ts holds the question and reads the answer), with
// the chats and open tasks they may be for in front of it. A person stands there and waits, so the direct request on the
// ChatGPT plan goes first (engines/lean-codex.ts, purpose 'spoken'; about 2 s); without one the decisions' model is asked,
// each time in a new conversation (spoken-stand-in.ts), with what is left of the time. The phone waits ten seconds for its
// PC (WakeTalk.READ_MS): no answer by then is no answer. That is never an error here: the caller still has the exact names and keeps the words.
// The time of a reminder, whether the person has said all of it, and whether a call was taken back are small questions of their own,
// sent at the same moment (spoken-reading.ts TIME_SYSTEM says why). What a locked phone or a doubtful take needs besides stands in the reading itself.
// A small model (purpose 'spoken check') also says whether a take began with the name at all, when the phone's own check of its text cannot tell
// (nameModel; the question is spoken-name.ts), and whether words after the phone's own line are for Autark (afterModel;
// spoken-after.ts). Only the one they were measured with: any other, or none, is no answer there; the stand-in then opens for
// the reading that comes next.
// Owns: which places are shown, and those asks. Never: what a reading leads to (spoken-command.ts); the words stay out of the log.

import { isPluginAuthor } from '../../shared/model/external-contacts.ts';
import { isPersonId } from '../../shared/model/people.ts';
import type { Task } from '../../shared/model/tasks.ts';
import { said } from '../../shared/text/plugin-label.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { NameDeps } from '../chat/titles.ts';
import { LEAN_DECISIONS, leanCodex, leanDecides, type LeanCall } from '../engines/lean-codex.ts';
import { relatedWork } from '../tasks/related.ts';
import type { CallTarget } from './auto-target.ts';
import { AFTER_SCHEMA, AFTER_SYSTEM, afterSure } from './spoken-after.ts';
import { NAME_SCHEMA, NAME_SYSTEM, nameSure, type AskName } from './spoken-name.ts';
import { standInOf, type StandIn } from './spoken-stand-in.ts';
import { BACK_SCHEMA, BACK_SYSTEM, backInput, DONE_SCHEMA, DONE_SYSTEM, doneInput, mayBeLater, readingInput, readingOf, readingSchema, readingSystem, TIME_SCHEMA, TIME_SYSTEM, timeInput, withBack, withDone, withLater, withTime, type ReadingAsk, type SpokenPlace, type SpokenReading, type Want } from './spoken-reading.ts';
import { pieces } from './spoken-words.ts';

/** What is dictated: it may have a time, and it goes out once the person has said all of it. */
const DICTATED: ReadonlySet<Want> = new Set(['tell', 'add', 'task', 'note']);

export type ReadSpoken = (ask: ReadingAsk) => Promise<SpokenReading | undefined>;

/** The same words are read once in one request: its one deadline has no room for a second reading of them. */
export function readOnce(model: ReadSpoken): ReadSpoken {
  const given = new Map<string, ReturnType<ReadSpoken>>();
  return (ask) => {
    const key = JSON.stringify({ ...ask, by: 0, now: 0 });
    const reading = given.get(key) ?? model(ask);
    given.set(key, reading);
    return reading;
  };
}

/** The reading, on a strong model; whoever picked the small one for decisions gets it from that one, just as directly. */
const PURPOSE = 'spoken';
/** Whether it was the name, whether the words go on, and what is for Moonwalk: measured with the small model, and asked of no other. */
const CHECK = 'spoken check';
/** All of one request, however often it reads (ReadingAsk.by), a second under what the phone waits. */
export const TOTAL_MS = 9_000;
const LEAN_MS = 6_000;
/** The question for the name, a second under what the phone waits for it (WakeCheck.NAME_MS): its take is undecided until then. */
const NAME_MS = 4_000;
/** With less time left nothing is asked any more. */
const LEAST_MS = 1_000;
/** Asked once more when no answer came by then: nearly every answer is there (p95 1.7 s, 22.12.2026). */
const HEDGE_MS = 2_500;

/** Open tasks the model reads: those the words are about first, then the newest ones and the person's own. */
const TASKS_NAMED = 8;
const TASKS_NEW = 24;
const TASKS_OWN = 12;
const TITLE_CHARS = 90;

/** The model's reading; undefined when none can answer now, or in time, or in the asked form. */
export function spokenModel(s: RuntimeServices, plan: typeof leanCodex = leanCodex, standIn: (s: RuntimeServices) => Pick<StandIn, 'ask'> = standInOf): ReadSpoken {
  return async (ask) => {
    const by = ask.by ?? s.clock.now() + TOTAL_MS;
    const input = readingInput(ask), system = readingSystem(ask), schema = readingSchema(ask);
    try {
      const soon = Math.min(LEAN_MS, by - s.clock.now());
      const purpose = (ask.moonwalk ? [CHECK] : [PURPOSE, CHECK]).find((one) => leanDecides(s, one));
      if (soon >= LEAST_MS && purpose) {
        const lean = (question: Pick<LeanCall, 'system' | 'input' | 'schema' | 'signal'>) => plan(s, { ...question, tier: LEAN_DECISIONS.get(purpose), effort: 'low', purpose, timeoutMs: soon, hedgeMs: HEDGE_MS });
        if (ask.moonwalk) {
          const answer = await lean({ system, input, schema });
          return answer && readingOf(answer.text, ask);
        }
        // All are asked at the same moment, so a reminder waits no longer than a call does. An answer to a question back has none, after a long quiet nobody asks whether more comes, and in one piece nothing is taken back.
        const unused = new AbortController();
        const beside = (system: string, input: string, schema: Record<string, unknown>) => lean({ system, input, schema, signal: unused.signal }).catch(() => undefined);
        const time = ask.question ? undefined : beside(TIME_SYSTEM, timeInput(ask), TIME_SCHEMA);
        const done = ask.question || ask.final || ask.amid ? undefined : beside(DONE_SYSTEM, doneInput(ask), DONE_SCHEMA);
        const back = ask.question || pieces(ask.words).length < 2 ? undefined : beside(BACK_SYSTEM, backInput(ask), BACK_SCHEMA);
        try {
          const answer = await lean({ system, input, schema });
          const read = answer && readingOf(answer.text, ask);
          const meant = read && (read.want === 'call' || read.want === 'join' || DICTATED.has(read.want)) ? withBack(read, (await back)?.text, ask) : read;
          const reading = meant && (meant.back || mayBeLater(meant, ask)) ? withLater(meant, (await time)?.text, ask) : meant;
          if (reading && !DICTATED.has(reading.want)) return reading;
          if (reading) return withDone(reading.want === 'task' || reading.want === 'note' ? withTime(reading, (await time)?.text, ask) : reading, (await done)?.text);
        } finally { unused.abort(); }
      }
      const left = by - s.clock.now();
      if (left < LEAST_MS || !s.decisions.available()) return undefined;
      return readingOf(await standIn(s).ask(ask, left), ask);
    } catch (error) {
      s.log.warn('spoken words not read by a model', { error: error instanceof Error ? error.message : 'unknown' });
      return undefined;
    }
  };
}

/** How sure the model is that a take began with the name; undefined when it cannot answer now, or in time, or in the asked form. */
export const nameModel = (s: RuntimeServices, standIn?: (s: RuntimeServices) => Pick<StandIn, 'warm'>): AskName => yesModel(s, NAME_SYSTEM, NAME_SCHEMA, nameSure, standIn);

/** … that the words go on with the phone's line. */
export const afterModel = (s: RuntimeServices): AskName => yesModel(s, AFTER_SYSTEM, AFTER_SCHEMA, afterSure);

function yesModel(s: RuntimeServices, system: string, schema: Record<string, unknown>, sureOf: (answer: string) => number | undefined, standIn: (s: RuntimeServices) => Pick<StandIn, 'warm'> = standInOf): AskName {
  return async (input) => {
    if (!leanDecides(s, CHECK)) {
      if (s.decisions?.available()) standIn(s).warm();
      return undefined;
    }
    const answer = await leanCodex(s, { system, input, schema, tier: LEAN_DECISIONS.get(CHECK), effort: 'low', purpose: CHECK, timeoutMs: NAME_MS, hedgeMs: HEDGE_MS });
    return answer && sureOf(answer.text);
  };
}

type PlaceDeps = NameDeps & Partial<Pick<RuntimeServices, 'tasks' | 'db' | 'log'>>;

/** The chats, agents and rooms of this person, then the open tasks `words` may belong to. */
export function spokenPlaces(s: PlaceDeps, targets: readonly CallTarget[], words: string, roleOf: (chatId: string) => string | undefined = () => undefined): SpokenPlace[] {
  const chats = targets.map((target): SpokenPlace => {
    const role = roleOf(target.id);
    const label = target.label.replace(/^\d+\. /, '');
    return { kind: 'chat', id: target.id, ...(target.chatRef ? { chatRef: target.chatRef } : {}), name: target.name, label: role ? `${label}, ${role}` : label, ...(target.people ? { people: true } : {}) };
  });
  const tasks = new Map<string, Pick<Task, 'title' | 'createdBy' | 'assigneeId'> & { createdAt?: number }>();
  const add = (rows: readonly Pick<Task, 'id' | 'title' | 'createdBy' | 'assigneeId'>[]) => { for (const row of rows) if (!tasks.has(row.id)) tasks.set(row.id, row); };
  try {
    if (s.db) add(relatedWork({ db: s.db, tasks: s.tasks }, words, TASKS_NAMED).map((hit) => s.tasks?.get?.(hit.id) ?? hit));
    if (s.tasks) {
      add(s.tasks.list({ status: ['open', 'waiting'], limit: 200 }).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, TASKS_NEW));
      add(s.tasks.todos(TASKS_OWN));
    }
  } catch (error) {
    s.log?.warn('open tasks not read for spoken words', { error: error instanceof Error ? error.message : 'unknown' });
  }
  return [...chats, ...[...tasks].map(([id, { title, createdBy, assigneeId, createdAt }]): SpokenPlace => ({ kind: 'task', id, ...(createdAt !== undefined ? { taskCreatedAt: createdAt } : {}), name: title, label: isPluginAuthor(createdBy) ? said(createdBy, title, TITLE_CHARS) : title.replace(/\s+/g, ' ').trim().slice(0, TITLE_CHARS), ...(isPersonId(assigneeId) ? { people: true } : {}) }))];
}
