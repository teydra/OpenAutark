// The background commands of parts (2.1.177, 23.12.2026: four of them ended in one night and each woke the agent's main
// turn, though its parts had started them). The end of a command goes to the part that started it:
//   at work        – it reads the end at its next step; what that turn does not take, its next one has in its input;
//   turn over      – a part that ended its turn with plain last words while a command of it runs waits for that end
//                    (COMMAND_WAIT, no attempt used, its session kept) and goes on with it (ended.ts waitsForCommand). A
//                    note to it, or its origin calling it back, starts it at once;
//   ended for good – nobody is woken. How the command stands is one line under the part's result, and an end that comes
//                    after its origin read that result is one quiet line at the origin's next step or in its next turn.
// Word of a command that runs on (2.1.204: it shows no sign of work, say) goes to the part the same way; once the part has
// read it, it can wait for that command again. Of a part that ended for good nobody is woken: its line says it.
// A stopped part's commands end with it. One kv row per command holds all of this from its start until its end was read,
// so a restart loses none: a command that Autark did not see end is told as "outcome unknown".
// 6.1.6 (23.12.2026: of 20 parts that came back together, the ends of 8 were cut off and still taken as read): an end counts
// as shown only when its own line (which command, how it ended) stands whole in the finished text its origin reads (seen).
// Whatever cut that text, an end it does not hold stays here and comes with the next turn (late).
// Owns: those rows, who is told and the words. Never: runs a command (tools/builtin/background.ts), or starts a part (runner.ts).

import type { Db } from '../db/database.ts';
import { SPLIT_TERMINAL, splitThread, type Split, type SplitGroup } from '../../shared/model/splits.ts';
import { foldPending, readFold } from '../agents/compact.ts';
import { KvRepo } from '../store/kv.ts';
import { waitWords } from '../../shared/text/wait-words.ts';
import type { SplitServiceDeps } from './core.ts';

/** Why a part whose turn is over has not ended: the `error` of its queued row. */
export const COMMAND_WAIT = 'It waits for its background command to end.';
const LAST_WORDS = 'My last words now are my whole result, so what I said before belongs in them too.';
const LATE_LEAD = 'A background command that a part of me had left running ended after I read that part\'s result:';
const LATE_CHARS = 8_000;
const NS = 'split.command';

/** `note`: the command ended, and this is what its part reads; none: it runs. `news`: word of one that runs, not read yet. `log`: the file with its whole output. `line`:
 *  the wait on it for the person, made of the whole command, masked (tools/builtin/command.ts commandWords) – `command` is
 *  cut and stays as it was written. */
type Row = { splitId: string; id: string; command: string; log?: string; line?: string; note?: string; news?: string };
type Live = { splitId: string; stop: (why: string) => void };
/** What a part hands over as it starts a command (tools/builtin/background.ts); `log` and `line` as in its row. */
export type StartedCommand = { id: string; command: string; log?: string; line?: string; stop: (why: string) => void };
/** How one command a part left stands: `line` says it in one line, `tail` is the last of its output ('' when there is none). */
export interface CommandEnd { line: string; tail: string; log?: string }
type CommandDeps = Pick<SplitServiceDeps, 'clock' | 'dispatcher' | 'log' | 'repo' | 'runs'> & { db: Db };

const keyOf = (row: Pick<Row, 'splitId' | 'id'>) => `${row.splitId} ${row.id}`;
const over = (split: Split) => SPLIT_TERMINAL.includes(split.status);
/** A note's first line – which command, by its id, and how it ended – and the output after it. */
const inTwo = (note: string): [line: string, tail: string] => { const at = note.indexOf('\n'); return at < 0 ? [note, ''] : [note.slice(0, at), note.slice(at + 1)]; };

/** The newest of a command's last lines within `room` characters; '' when that is too little to say anything. */
export function newestLines(tail: string, room: number): string {
  if (tail.length <= room) return tail;
  if (room < 40) return '';
  const kept = tail.slice(2 - room).replace(/^[\udc00-\udfff]/, '');
  const at = kept.indexOf('\n');
  return `…\n${at >= 0 && at < kept.length / 2 ? kept.slice(at + 1) : kept}`;
}

/** Where the output is that a text left out, for the ends it cut; '' when no log is known. */
export function logHint(cut: readonly Pick<CommandEnd, 'log'>[]): string {
  const log = cut.find((end) => end.log)?.log;
  return log ? `Where the output of a background command is cut or left out here, its log has it whole: ${log.replace(/[^\\/]+$/, '<its id>.log')}` : '';
}

/** What a part whose turn is over waits for (2.1.189, for the person; views.ts): its command that still runs, or the memory
 *  that one waits for, and since when it does. */
export function waitOf(db: Db | undefined, split: Pick<Split, 'id' | 'status' | 'error'>): { line: string; since: number } | undefined {
  if (!db || split.status !== 'queued' || split.error !== COMMAND_WAIT) return undefined;
  const row = new KvRepo(db).list<Row>(NS, `${split.id} `).find((one) => one.value.note === undefined);
  return row && { line: row.value.line ?? waitWords(), since: row.updatedAt };
}

export class PartCommands {
  private readonly deps: CommandDeps;
  private readonly noteRead: (runId: string, splitIds: readonly string[]) => void;
  /** The commands of this process that run, by their id. */
  private readonly live = new Map<string, Live>();
  /** Ends the running attempt of a part has in its input: read once that attempt ran (ran). */
  private readonly given = new Set<string>();
  /** The same for word of a command that runs on, by its text: a newer one is still to be read. */
  private readonly givenNews = new Map<string, string>();
  /** Ends an origin's turn was shown: read once that turn ended done (gathered). */
  private readonly shown = new Set<string>();
  /** Parts that go on after they waited (goesOn): the input of that attempt says so. */
  private readonly waited = new Set<string>();

  constructor(deps: CommandDeps, noteRead: (runId: string, splitIds: readonly string[]) => void) {
    this.deps = deps;
    this.noteRead = noteRead;
  }

  private kv(): KvRepo { return new KvRepo(this.deps.db); }
  private rows(splitId?: string): Row[] { return this.kv().list<Row>(NS, splitId ? `${splitId} ` : '').map((row) => row.value); }
  private row(splitId: string, id: string): Row | undefined { return this.kv().get<Row>(NS, keyOf({ splitId, id })); }
  private remove(row: Pick<Row, 'splitId' | 'id'>): void {
    this.kv().delete(NS, keyOf(row));
    this.given.delete(keyOf(row));
    this.givenNews.delete(keyOf(row));
    this.shown.delete(keyOf(row));
  }

  // ---------------------------------------------------------------- the command
  /** A part started this command; false when the part is unknown – its end is then the agent's own. */
  started(splitId: string, command: StartedCommand): boolean {
    if (!this.deps.repo.getSplit(splitId)) return false;
    const { id, command: words, log, line } = command;
    this.kv().set(NS, keyOf({ splitId, id }), { splitId, id, command: words, ...(log ? { log } : {}), ...(line ? { line } : {}) } satisfies Row, this.deps.clock.now());
    this.live.set(command.id, { splitId, stop: command.stop });
    return true;
  }

  /** What the wait on it says now: that it waits for memory, then that it runs. False when it is not running here. */
  says(splitId: string, id: string, line: string): boolean {
    const row = this.row(splitId, id);
    if (!row || row.note !== undefined) return false;
    this.kv().set(NS, keyOf(row), { ...row, line } satisfies Row, this.deps.clock.now());
    return true;
  }

  /** Word of one that runs on; a newer one takes the place of one not read yet. */
  news(splitId: string, id: string, text: string): void {
    const row = this.row(splitId, id);
    const split = this.deps.repo.getSplit(splitId);
    if (!row || row.note !== undefined || !split) return;
    this.setNews(row, text);
    if (split.status === 'running') this.tellPart(split, id, text);
  }

  /** Its row keeps its time: since when the part waits for it (waitOf). */
  private setNews(row: Row, news: string | undefined): void {
    const at = this.kv().list<Row>(NS, keyOf(row)).find((one) => one.key === keyOf(row))?.updatedAt;
    this.kv().set(NS, keyOf(row), { ...row, news } satisfies Row, at ?? this.deps.clock.now());
  }

  /** It ended with `note`; none: its part ended it itself and needs no word. False when nobody here waits for its end. */
  ended(splitId: string, id: string, note: string | undefined): boolean {
    this.live.delete(id);
    const row = this.row(splitId, id);
    const split = this.deps.repo.getSplit(splitId);
    if (!row || !split) { if (row) this.remove(row); return false; }
    if (note === undefined) { this.remove(row); return true; }
    this.kv().set(NS, keyOf(row), { ...row, news: undefined, note } satisfies Row, this.deps.clock.now());
    if (split.status === 'running') this.tellPart(split, id, note);
    else if (over(split) && split.gatheredAt !== undefined) this.tellOrigin(split, id);
    return true;
  }

  /** The part is stopped: its commands end, and nobody hears of them. */
  drop(splitId: string, why: string): void {
    this.waited.delete(splitId);
    for (const [id, live] of [...this.live]) if (live.splitId === splitId) { this.live.delete(id); live.stop(why); }
    for (const row of this.rows(splitId)) this.remove(row);
  }

  // ---------------------------------------------------------------- the part
  /** A command of this part runs, or ended and the part has not read it. */
  open(splitId: string): boolean { return this.rows(splitId).some((row) => !this.given.has(keyOf(row))); }

  /** A part that waits for its commands stays where it is: all of them still run, and there is no word of any. */
  holds(split: Pick<Split, 'id' | 'error'>): boolean {
    if (split.error !== COMMAND_WAIT) return false;
    const rows = this.rows(split.id);
    return rows.length > 0 && rows.every((row) => row.note === undefined && row.news === undefined);
  }

  /** The ends this part has not read, and word of what runs on, for the input of the attempt that starts now. */
  input(splitId: string): Array<{ text: string; at: number }> {
    const rows = this.rows(splitId);
    const lines = rows.flatMap((row) => row.note ?? row.news ?? []);
    const ends = rows.some((row) => row.note !== undefined);
    for (const row of rows) if (row.note !== undefined) this.given.add(keyOf(row)); else if (row.news !== undefined) this.givenNews.set(keyOf(row), row.news);
    if (this.waited.has(splitId)) {
      const what = ends || !rows.length ? 'this' : `${rows.map((row) => `"${row.command}" (${row.id})`).join(' and ')}, which still runs`;
      lines.push(`I had ended my turn to wait for ${what}; I go on from here.${lines.length && !ends ? ' Ending my turn again waits on.' : ''} ${LAST_WORDS}`);
    }
    return lines.length ? [{ text: lines.join('\n'), at: this.deps.clock.now() }] : [];
  }

  /** A part that waited starts again (runner.ts). */
  goesOn(splitId: string): void { this.waited.add(splitId); }

  /** The part's attempt is over: what it had in its input is read when its turn came to its end (`read`), else the next attempt gets it again. */
  ran(splitId: string, read: boolean): void {
    if (read) this.waited.delete(splitId);
    for (const row of this.rows(splitId)) {
      const news = this.givenNews.get(keyOf(row));
      this.givenNews.delete(keyOf(row));
      if (this.given.delete(keyOf(row)) && read) this.remove(row);
      else if (news !== undefined && news === row.news && read) this.setNews(row, undefined);
    }
  }

  /** Offers the running part `text`, the end of a command or word of it. The offer is for this text alone: one that still waits
   *  when a newer text stands in the row says nothing, for that text has an offer of its own. */
  private tellPart(split: Split, id: string, text: string): void {
    const lost = (reason: unknown) => this.deps.log.debug('word of a command did not reach the running part; its next turn has it', { splitId: split.id, id, error: String(reason) });
    try {
      const dispatcher = this.deps.dispatcher();
      const runId = dispatcher.splitLanes?.(split.agentId).find((lane) => lane.splitId === split.id)?.runId;
      if (!runId) return;
      const unread = () => {
        const row = this.row(split.id, id);
        if (!row || (row.note ?? row.news) !== text || this.given.has(keyOf(row)) || this.givenNews.get(keyOf(row)) === text) return undefined;
        return this.compacted(split.agentId, splitThread(split.id), runId) ? undefined : row;
      };
      dispatcher.tell?.(split.agentId, runId, () => (unread() ? text : ''), undefined, () => {
        const row = unread();
        if (row?.note !== undefined) this.remove(row); else if (row) this.setNews(row, undefined);
      }).catch(lost);
    } catch (reason) { lost(reason); }
  }

  /** Did this turn compact already? Its handover does not know what it reads after that (as gather.ts compacted). */
  private compacted(agentId: string, thread: string, runId: string): boolean {
    const fold = readFold(this.deps.db, agentId, thread);
    return fold !== undefined && foldPending(fold) && fold.at >= (this.deps.runs.get(runId)?.startedAt ?? 0);
  }

  // ---------------------------------------------------------------- its origin
  /** How the commands of a part that ended stand, for the lines under its head (results.ts); [] when it left none. */
  ends(split: Split): CommandEnd[] {
    if (!over(split)) return [];
    return this.rows(split.id).map((row) => {
      if (row.note === undefined && row.news === undefined) return { line: `Its background command "${row.command}" (${row.id}) still runs.`, tail: '' };
      const [line, tail] = inTwo(row.note ?? row.news!);
      return { line: `Its background command: ${line}`, tail, ...(row.log ? { log: row.log } : {}) };
    });
  }

  /** The origin's own turn reads `text`, finished and cut as it is: the ends of these parts it holds are shown, and no
   *  others – also not one that an earlier turn was shown and never read. */
  seen(text: string, splitIds: readonly string[]): void {
    for (const id of splitIds) for (const row of this.rows(id)) {
      if (row.note === undefined) continue;
      if (text.includes(inTwo(row.note)[0])) this.shown.add(keyOf(row)); else this.shown.delete(keyOf(row));
    }
  }

  /** Ends its origin on this thread has not read although it read their part's result: they came later, or that text had no
   *  room for them. Each has its own line whole; their output shares LATE_CHARS. */
  late(agentId: string, thread: string): { splitIds: string[]; text: string } | undefined {
    const found = this.rows().flatMap((row) => {
      const split = row.note === undefined ? undefined : this.deps.repo.getSplit(row.splitId);
      if (!split || split.agentId !== agentId || !over(split) || split.gatheredAt === undefined) return [];
      const group = this.deps.repo.getGroup(split.groupId);
      return group?.thread === thread ? [{ row, split, group }] : [];
    });
    if (!found.length) return undefined;
    const ends = found.map(({ row, split, group }) => { const [line, tail] = inTwo(lateLine(group, split, row)); return { line, tail, log: row.log }; });
    const room = Math.floor((LATE_CHARS - ends.reduce((sum, end) => sum + end.line.length + 2, 0)) / ends.length);
    const tails = ends.map((end) => newestLines(end.tail, room));
    const hint = logHint(ends.filter((end, index) => tails[index] !== end.tail));
    const text = [LATE_LEAD, ...(hint ? [hint] : []), ...ends.flatMap((end, index) => [end.line, ...(tails[index] ? [tails[index]] : [])])].join('\n');
    const splitIds = [...new Set(found.map(({ split }) => split.id))];
    this.seen(text, splitIds);
    return { splitIds, text };
  }

  /** Its origin was shown how a command of this part ended, and that is not marked as read yet. */
  wasShown(splitId: string): boolean { return this.rows(splitId).some((row) => row.note !== undefined && this.shown.has(keyOf(row))); }

  /** The origin's turn that was shown these parts ended done: what it read of their commands is read. */
  gathered(splitIds: readonly string[]): void {
    for (const id of new Set(splitIds)) for (const row of this.rows(id)) if (row.note !== undefined && this.shown.has(keyOf(row))) this.remove(row);
  }

  private tellOrigin(split: Split, id: string): void {
    const lost = (reason: unknown) => this.deps.log.debug('the end of a part\'s command did not reach the running turn; the next one has it', { splitId: split.id, id, error: String(reason) });
    try {
      const group = this.deps.repo.getGroup(split.groupId);
      const dispatcher = this.deps.dispatcher();
      const runId = dispatcher.activity().find((item) => item.agentId === split.agentId && !item.split)?.runId;
      if (!group || !runId) return;
      const unread = () => { const row = this.row(split.id, id); return row && !this.shown.has(keyOf(row)) && !this.compacted(split.agentId, group.thread, runId) ? row : undefined; };
      dispatcher.tell?.(split.agentId, runId, () => { const row = unread(); return row ? `${LATE_LEAD}\n${lateLine(group, split, row)}` : ''; }, undefined, () => {
        const row = unread();
        if (row) { this.shown.add(keyOf(row)); this.noteRead(runId, [split.id]); }
      }).catch(lost);
    } catch (reason) { lost(reason); }
  }

  // ---------------------------------------------------------------- a restart
  /** At start: what ran then ended unseen, and what nobody will read goes. */
  recover(): void {
    for (const row of this.rows()) {
      const split = this.deps.repo.getSplit(row.splitId);
      const group = split && this.deps.repo.getGroup(split.groupId);
      if (!split || !group || group.status === 'stopped' || split.status === 'stopped') this.remove(row);
      else if (row.note === undefined && !this.live.has(row.id)) {
        this.kv().set(NS, keyOf(row), { ...row, news: undefined, note: `Autark restarted while my background command "${row.command}" (${row.id}) ran; its outcome is unknown – I check its result before running it again.` } satisfies Row, this.deps.clock.now());
      }
    }
  }
}

/** One line up to the note's own first break: seen() looks for that line whole, so a break in the title would bring the end back every turn. */
const lateLine = (group: SplitGroup, split: Split, row: Row): string => `- #${split.idx} "${split.title.replace(/\s+/g, ' ')}" (group ${group.id}): ${row.note}`;
