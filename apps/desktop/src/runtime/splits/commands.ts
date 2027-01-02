// The background commands of parts (2.1.177, 23.12.2026: four of them ended in one night and each woke the agent's main
// turn, though its parts had started them). The end of a command goes to the part that started it:
//   at work        – it reads the end at its next step; what that turn does not take, its next one has in its input;
//   turn over      – a part that ended its turn with plain last words while a command of it runs waits for that end
//                    (COMMAND_WAIT, no attempt used, its session kept) and goes on with it (ended.ts waitsForCommand). A
//                    note to it, or its origin calling it back, starts it at once. One that stays somewhere (stays.ts) rests
//                    there meanwhile, and that end starts it like a line does;
//   ended for good – nobody is woken. How the command stands is one line under the part's result, and an end that comes
//                    after its origin read that result is one quiet line at the origin's next step or in its next turn.
// Word of a command that runs on (2.1.204: it shows no sign of work, say) goes to the part the same way; once the part has
// read it, it can wait for that command again. Of a part that ended for good nobody is woken: its line says it.
// A stopped part's commands end with it. A pause ends them too, but there the part goes on later: its next turn reads that they
// did not run to their end (pause). One kv row per command holds all of this from its start until its end was read,
// so a restart loses none: a command that Autark did not see end is told as "outcome unknown".
// 6.1.6 (23.12.2026: of 20 parts that came back together, the ends of 8 were cut off and still taken as read): an end counts
// as shown only when its own line (which command, how it ended) stands whole in the finished text its origin reads (seen).
// Whatever cut that text, an end it does not hold stays here and comes with the next turn (late).
// 23.12.2026 (three cloud jobs of one part cost the main turn three wakes): a cloud job a part started is such a row too
// (`cloud`), with one difference: it lives on while Autark is off. So a restart leaves its row as running (recover), its end
// comes from cloud/jobs.ts as always, and settle() compares the rows with the jobs once both are there, in whatever order
// they came back. It is stopped by its id (cloud/jobs.ts stop), which works after a restart as before it.
// A job on a machine whose plan is signed out or switched off has no end in sight: its part is told so once (`held`) and does not wait for it;
// its row stays, so the end still finds the part, or its origin. If the job goes on before the part has read that, the part waits for it again (resumed).
// Owns: those rows, who is told and the words. Never: runs a command (tools/builtin/background.ts), or starts a part (runner.ts).

import type { Db } from '../db/database.ts';
import { OPEN_JOB } from '../../shared/model/cloud-machine.ts';
import { SPLIT_TERMINAL, splitThread, type Split, type SplitGroup } from '../../shared/model/splits.ts';
import { jobNote } from '../../shared/text/cloud-text.ts';
import { foldedSince } from '../agents/compact.ts';
import { profileZone, stampText } from '../context/time.ts';
import { KvRepo } from '../store/kv.ts';
import { stayOf } from './stays.ts';
import { afterRestart, cloudWaitWords, waitWords } from '../../shared/text/wait-words.ts';
import '../contracts/cloud.ts';
import type { SplitServiceDeps } from './core.ts';

/** Why a part whose turn is over has not ended: the `error` of its queued row. */
export const COMMAND_WAIT = 'It waits for its background command to end.';
const LAST_WORDS = 'My last words now are my whole result, so what I said before belongs in them too.';
const lateLead = (rows: readonly Pick<Row, 'cloud'>[]): string => {
  const what = [...(rows.some((row) => !row.cloud) ? ['background command'] : []), ...(rows.some((row) => row.cloud) ? ['cloud job'] : [])].join(' or ');
  return `A ${what} that a part of me had left running ended after I read that part's result:`;
};
const LATE_CHARS = 8_000;
const NS = 'split.command';

/** `note`: the command ended, and this is what its part reads; none: it runs. `news`: word of one that runs, not read yet. `log`: the file with its whole output. `line`:
 *  the wait on it for the person, made of the whole command, masked (tools/builtin/command.ts commandWords) – `command` is
 *  cut and stays as it was written. `cloud`: a cloud job, `id` its job and `command` its name. `held`: only a person brings its
 *  end, and this is what its part reads; '' once it did. `heldAt`: when that was so. A command has news, a cloud job can be held. `waits`: the command waits for memory and has not started. `dropped`: its part was stopped before the cloud jobs were there (settle). `kept`: no command but a wait (waits/service.ts), which outlives a restart. */
type Row = { splitId: string; id: string; command: string; log?: string; line?: string; cloud?: true; note?: string; held?: string; heldAt?: number; news?: string; waits?: true; dropped?: true; kept?: true };
type Live = { splitId: string; stop: (why: string) => void };
/** What a part hands over as it starts a command (tools/builtin/background.ts) or a cloud job (cloud/tools.ts); `log` and `line` as in its row. */
export type StartedCommand = { id: string; command: string; log?: string; line?: string } & ({ cloud: true } | { cloud?: undefined; kept?: true; stop: (why: string) => void });
/** How one command a part left stands: `line` says it in one line, `tail` is the last of its output ('' when there is none). */
export interface CommandEnd { line: string; tail: string; log?: string }
type CommandDeps = Pick<SplitServiceDeps, 'clock' | 'dispatcher' | 'log' | 'repo' | 'runs' | 'services'> & { db: Db };

const keyOf = (row: Pick<Row, 'splitId' | 'id'>) => `${row.splitId} ${row.id}`;
const over = (split: Split) => SPLIT_TERMINAL.includes(split.status);
/** What its part has to read of this command: its end, that none is in sight, or word of one that runs on; undefined: nothing now. */
const wordOf = (row: Row): string | undefined => row.note ?? (row.held || row.news);
/** Its end is still to come, and by itself: a part can wait for it. */
const runs = (row: Row): boolean => row.note === undefined && row.held === undefined;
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
  const row = new KvRepo(db).list<Row>(NS, `${split.id} `).find((one) => one.value.note === undefined && one.value.held === undefined);
  return row && { line: row.value.line ?? waitWords(), since: row.updatedAt };
}

/** Has a command of this part a word it did not read yet? Read from the rows alone: the work state asks without the service. */
export const commandWord = (db: Db, splitId: string): boolean =>
  new KvRepo(db).list<Row>(NS, `${splitId} `).some((row) => wordOf(row.value) !== undefined);

export class PartCommands {
  private readonly deps: CommandDeps;
  private readonly noteRead: (runId: string, splitIds: readonly string[]) => () => void;
  /** The commands of this process that run, by their id. */
  private readonly live = new Map<string, Live>();
  /** The words (wordOf) the running attempt of a part has in its input, by their row: read once that attempt ran (ran). */
  private readonly given = new Map<string, string>();
  /** Ends an origin's turn was shown, each with the mark of its newest showing: read once that turn ended done (gathered). */
  private readonly shown = new Map<string, object>();
  /** Parts that go on after they waited (goesOn): the input of that attempt says so. */
  private readonly waited = new Set<string>();

  constructor(deps: CommandDeps, noteRead: (runId: string, splitIds: readonly string[]) => () => void) {
    this.deps = deps;
    this.noteRead = noteRead;
  }

  private kv(): KvRepo { return new KvRepo(this.deps.db); }
  private rows(splitId?: string): Row[] { return this.kv().list<Row>(NS, splitId ? `${splitId} ` : '').map((row) => row.value); }
  private row(splitId: string, id: string): Row | undefined { return this.kv().get<Row>(NS, keyOf({ splitId, id })); }
  private remove(row: Pick<Row, 'splitId' | 'id'>): void {
    this.kv().delete(NS, keyOf(row));
    this.given.delete(keyOf(row));
    this.shown.delete(keyOf(row));
  }

  /** The cloud jobs; none before they are wired (compose/cloud.ts) or where there are none (fakes). */
  private jobs() { try { return this.deps.services().cloud?.jobs; } catch { return undefined; } }
  /** It was stopped, by itself or with its group: nobody goes on with what it started. */
  private stopped(split: Split): boolean { return split.status === 'stopped' || this.deps.repo.getGroup(split.groupId)?.status === 'stopped'; }

  // ---------------------------------------------------------------- the command
  /** A part started this command; false when the part is unknown – its end is then the agent's own. */
  started(splitId: string, command: StartedCommand): boolean {
    const split = this.deps.repo.getSplit(splitId);
    if (!split) return false;
    const { id, command: words, log, line, cloud } = command;
    if (cloud && this.stopped(split)) { this.jobs()?.stop(id); return true; } // stopped while its files were read
    this.kv().set(NS, keyOf({ splitId, id }), { splitId, id, command: words, ...(log ? { log } : {}), ...(line ? { line } : {}), ...(cloud ? { cloud } : command.kept ? { kept: true } : {}) } satisfies Row, this.deps.clock.now());
    if (!command.cloud) this.live.set(id, { splitId, stop: command.stop });
    return true;
  }

  /** What the wait on it says now: that it waits for memory, then that it runs. False when it is not running here. */
  says(splitId: string, id: string, line: string, waits?: true): boolean {
    const row = this.row(splitId, id);
    if (!row || row.note !== undefined) return false;
    this.kv().set(NS, keyOf(row), { ...row, line, waits } satisfies Row, this.deps.clock.now());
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

  /** It ended with `note`; none: its part ended it itself and needs no word. False when nobody here waits for its end: then
   *  it is the agent's. An end told a second time (a stop from here in time adds none, a restart before a cloud job was marked
   *  as told) changes nothing, and that of a stopped part is nobody's. */
  ended(splitId: string, id: string, note: string | undefined): boolean {
    this.live.delete(id);
    const row = this.row(splitId, id);
    const split = this.deps.repo.getSplit(splitId);
    if (!split) { if (row) this.remove(row); return false; }
    if (!row) return this.stopped(split);
    if (note === undefined) { this.remove(row); return true; }
    if (row.note !== undefined || row.dropped) return true; // dropped: told before settle() took the row out
    const { held: _held, heldAt: _heldAt, news: _news, ...rest } = row;
    this.kv().set(NS, keyOf(row), { ...rest, note } satisfies Row, this.deps.clock.now());
    if (split.status === 'running') this.tellPart(split, id, note);
    else if (over(split) && split.gatheredAt !== undefined) this.tellOrigin(split, id);
    return true;
  }

  /** Only a person brings its end now (the plan its machine runs on is signed out or switched off): the part reads `note` and does not wait for
   *  it. False when no such part is known: then the agent hears it. A part that ended for good is not started for it. */
  held(splitId: string, id: string, note: string): boolean {
    const split = this.deps.repo.getSplit(splitId);
    if (!split) return false;
    const row = this.row(splitId, id);
    if (!row || row.note !== undefined || row.dropped) return true;
    this.kv().set(NS, keyOf(row), { ...row, held: over(split) ? '' : note, heldAt: this.deps.clock.now() } satisfies Row, this.deps.clock.now());
    this.given.delete(keyOf(row)); // a second sign-out in one attempt has the same words and is not read yet
    if (split.status === 'running') this.tellPart(split, id, note);
    return true;
  }

  /** The job goes on: a part that has not read yet that it stood still never does, and waits for it as before. One that read it went on without it. */
  resumed(splitId: string, id: string): void {
    const row = this.row(splitId, id);
    if (!row?.held || row.note !== undefined || this.given.get(keyOf(row)) === row.held) return;
    const { held: _held, heldAt: _heldAt, ...rest } = row;
    this.kv().set(NS, keyOf(row), rest satisfies Row, this.deps.clock.now());
  }

  /** The part read what this row had for it: an end is done with; what has none yet stays for it. */
  private settled(row: Row): void {
    if (row.note !== undefined) { this.remove(row); return; }
    if (!row.held) { this.setNews(row, undefined); return; }
    this.kv().set(NS, keyOf(row), { ...row, held: '' } satisfies Row, this.deps.clock.now());
  }

  /** Nobody is left to read what these parts left running: their agent was archived, or their chat is gone. One that lives on in another chat (stays.ts) reads it itself. */
  dropAll(q: { agentId?: string; conversationId?: string }, why: string): void {
    for (const id of new Set(this.rows().map((row) => row.splitId))) {
      const split = this.deps.repo.getSplit(id);
      if (split && (q.agentId ? split.agentId === q.agentId : this.deps.repo.getGroup(split.groupId)?.conversationId === q.conversationId && (over(split) || !stayOf(this.deps.db, id)))) this.drop(id, why);
    }
  }

  /** The part is stopped: its commands end, and nobody hears of them. Before the cloud jobs are there (a restart) the row says so to settle. */
  drop(splitId: string, why: string): void {
    this.waited.delete(splitId);
    for (const [id, live] of [...this.live]) if (live.splitId === splitId) { this.live.delete(id); live.stop(why); }
    for (const row of this.rows(splitId)) {
      const jobs = this.jobs();
      if (row.cloud && row.note === undefined && !jobs) { this.kv().set(NS, keyOf(row), { ...row, news: undefined, held: '', dropped: true } satisfies Row, this.deps.clock.now()); continue; }
      if (row.cloud && row.note === undefined) jobs?.stop(row.id); // before its row goes: a crash in between leaves the row to tell it by
      this.remove(row);
    }
  }

  /** A pause, or all work stopped, reached a part that goes on later: its commands end, and as nobody said no to that work, its
   *  next turn hears what became of them. What it had not read before stays. Its row no longer says 'running' here. */
  pause(splitId: string, why: string): void {
    for (const [id, live] of [...this.live]) if (live.splitId === splitId) { this.live.delete(id); live.stop(why); }
    for (const row of this.rows(splitId)) {
      if (row.note !== undefined) continue;
      if (row.cloud) this.jobs()?.stop(row.id); // before its row says so: after a crash in between its job tells it (settle)
      this.ended(splitId, row.id, `My ${row.cloud ? 'cloud job' : 'background command'} "${row.command}" (${row.id}) did not run to its end. ${why}${row.log ? ` What it wrote until then: ${row.log}` : ''}`);
    }
  }

  // ---------------------------------------------------------------- the part
  /** A command of this part runs, or has a word for it that it has not read. */
  open(splitId: string): boolean { return this.rows(splitId).some((row) => { const word = wordOf(row); return runs(row) || (word !== undefined && this.given.get(keyOf(row)) !== word); }); }

  /** One of this part's commands has word for it that it has not read. */
  hasWord(splitId: string): boolean { return commandWord(this.deps.db, splitId); }

  /** A part that waits for its commands stays where it is: all of them still run, and none has a word for it. */
  holds(split: Pick<Split, 'id' | 'error'>): boolean {
    if (split.error !== COMMAND_WAIT) return false;
    const rows = this.rows(split.id).filter((row) => row.held !== '' || row.note !== undefined);
    return rows.length > 0 && rows.every((row) => wordOf(row) === undefined);
  }

  /** The ends this part has not read, and word of what runs on, for the input of the attempt that starts now. */
  input(splitId: string): Array<{ text: string; at: number }> {
    const rows = this.rows(splitId);
    const lines = rows.flatMap((row) => wordOf(row) ?? []);
    const running = rows.filter(runs);
    const ends = rows.some((row) => !runs(row) && wordOf(row) !== undefined);
    for (const row of rows) { const word = wordOf(row); if (word !== undefined) this.given.set(keyOf(row), word); }
    if (this.waited.has(splitId)) {
      const what = ends || !running.length ? 'this' : `${running.map((row) => `"${row.command}" (${row.id})`).join(' and ')}, which still runs`;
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
      const word = this.given.get(keyOf(row));
      this.given.delete(keyOf(row));
      if (read && word !== undefined && word === wordOf(row)) this.settled(row); // a newer word is still to be read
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
        return row && wordOf(row) === text && this.given.get(keyOf(row)) !== text && !this.compacted(split.agentId, splitThread(split.id), runId) ? row : undefined;
      };
      dispatcher.tell?.(split.agentId, runId, () => (unread() ? text : ''), undefined, () => {
        const row = unread();
        if (!row) return undefined;
        this.given.set(keyOf(row), text); // read for good once its attempt comes to its end (ran)
        return () => { if (this.given.get(keyOf(row)) === text) this.given.delete(keyOf(row)); };
      }).catch(lost);
    } catch (reason) { lost(reason); }
  }

  /** Did this turn compact already? Its handover does not know what it reads after that (as gather.ts compacted). */
  private compacted(agentId: string, thread: string, runId: string): boolean {
    return foldedSince(this.deps.db, agentId, thread, this.deps.runs.get(runId)?.startedAt ?? 0);
  }

  // ---------------------------------------------------------------- its origin
  /** How the commands of a part that ended stand, for the lines under its head (results.ts); [] when it left none. */
  ends(split: Split): CommandEnd[] {
    if (!over(split)) return [];
    return this.rows(split.id).map((row) => {
      const what = row.cloud ? 'cloud job' : 'background command';
      const word = row.note ?? row.news;
      if (word === undefined) return { line: `Its ${what} "${row.command}" (${row.id}) ${row.held === undefined ? 'still runs' : this.stoodStill(row)}.`, tail: '' };
      const [line, tail] = inTwo(word);
      return { line: `Its ${what}: ${line}`, tail, ...(row.log ? { log: row.log } : {}) };
    });
  }

  /** Its plan may be back by the time this is read, so it says when that was, not that it is. */
  private stoodStill({ heldAt }: Row): string {
    const at = heldAt === undefined ? '' : ` at ${stampText(heldAt, profileZone(this.deps.services()), this.deps.clock.now())}`;
    return `stood still${at}, as only the person could bring its machine back (Settings › Models); its end still comes by itself`;
  }

  /** The origin's own turn reads `text`, finished and cut as it is: the ends of these parts it holds are shown, and no
   *  others – also not one that an earlier turn was shown and never read. */
  seen(text: string, splitIds: readonly string[]): void {
    for (const id of splitIds) for (const row of this.rows(id)) {
      if (row.note === undefined) continue;
      if (text.includes(inTwo(row.note)[0])) this.shown.set(keyOf(row), {}); else this.shown.delete(keyOf(row));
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
    const text = [lateLead(found.map(({ row }) => row)), ...(hint ? [hint] : []), ...ends.flatMap((end, index) => [end.line, ...(tails[index] ? [tails[index]] : [])])].join('\n');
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
      dispatcher.tell?.(split.agentId, runId, () => { const row = unread(); return row ? `${lateLead([row])}\n${lateLine(group, split, row)}` : ''; }, undefined, () => {
        const row = unread();
        if (!row) return undefined;
        const mark = {};
        this.shown.set(keyOf(row), mark);
        const untell = this.noteRead(runId, [split.id]);
        // 6.1.44: it runs once the new attempt's input is built (turn.ts bindTurn); an end that stands in there stays shown.
        return () => { if (this.shown.get(keyOf(row)) === mark) this.shown.delete(keyOf(row)); untell(); };
      }).catch(lost);
    } catch (reason) { lost(reason); }
  }

  // ---------------------------------------------------------------- a restart
  /** At start: what ran then ended unseen – a cloud job did not, it is asked for (cloud/jobs.ts recover) –, and what nobody will read goes. */
  recover(): void {
    for (const row of this.rows()) {
      const split = this.deps.repo.getSplit(row.splitId);
      const group = split && this.deps.repo.getGroup(split.groupId);
      if (!split || !group || group.status === 'stopped' || split.status === 'stopped') this.remove(row);
      else if (row.note === undefined && !row.cloud && !row.kept && !this.live.has(row.id)) {
        this.kv().set(NS, keyOf(row), { ...row, news: undefined, note: afterRestart(`my background command "${row.command}" (${row.id})`, row.waits) } satisfies Row, this.deps.clock.now());
      }
    }
    this.settle();
  }

  /** Once the cloud jobs are there too (compose/cloud.ts, or recover when they were first): a job whose part was stopped ends,
   *  one that was given right before Autark ended gets the row it has not yet, so that its part can stop and hear it, one that
   *  went on meanwhile is waited for again, and a row whose job will bring no end any more gets its word. Every other end is still to come. */
  settle(): void {
    const jobs = this.jobs();
    if (!jobs) return;
    for (const row of this.rows()) if (row.dropped) { jobs.stop(row.id); this.remove(row); }
    for (const job of jobs.open()) {
      const split = job.splitId && !job.stopping ? this.deps.repo.getSplit(job.splitId) : undefined;
      if (!split) continue;
      if (this.stopped(split) || !this.row(split.id, job.id)) this.started(split.id, { id: job.id, command: job.name, line: cloudWaitWords(job.name), cloud: true });
      else if (job.held === undefined) this.resumed(split.id, job.id);
    }
    for (const row of this.rows()) {
      if (!row.cloud || row.note !== undefined) continue;
      const job = jobs.get(row.id);
      if (job?.notice) continue; // its stop is still to be told, with the reason (cloud/jobs.ts say)
      const open = job !== undefined && OPEN_JOB.has(job.state);
      if (job && (open ? !job.stopping : !job.told)) continue;
      this.ended(row.splitId, row.id, job ? jobNote(job)
        : `My cloud job "${row.command}" (${row.id}) is no longer known here; its outcome is unknown – I check its result before giving it again.`);
    }
  }
}

/** One line up to the note's own first break: seen() looks for that line whole, so a break in the title would bring the end back every turn. */
const lateLine = (group: SplitGroup, split: Split, row: Row): string => `- #${split.idx} "${split.title.replace(/\s+/g, ' ')}" (group ${group.id}): ${row.note}`;
