// Android's rules for the programs an app starts, for a runtime that lives inside the phone's app (host.noScreen). Since
// Android 12 the system ends such programs with signal 9 once all apps together have more than 32 ("phantom processes":
// frameworks/base PhantomProcessList), and ones that use much processor time while their app is in the background. From the
// app over the limit it takes the oldest first – here proot, and with it the runtime and every turn. So Autark stays below:
// - it counts what it has by reading /proc itself (a `ps` would be one more program);
// - a program ends with everything below it, also what went into a process group or session of its own: on a PC a process
//   left behind costs memory, here it takes a place. What lost its parent is known by the mark in its environment;
// - an end by signal 9 that was not Autark's own is told as what it probably was, never an ordinary failure.
// Owns: the numbers, that count, that end, telling Android's end from Autark's, and the words for it.
// Never: runs on a PC, holds a turn (agents/dispatch-memory.ts does), starts a program or polls while nothing waits.

import { readdirSync, readFileSync } from 'node:fs';
import type { ProcessEntry } from './supervisor.ts';

/** What Android allows, over all apps (ActivityManagerConstants max_phantom_processes). */
export const ANDROID_LIMIT = 32;
/** What Autark lets itself have: the rest is for other apps and for a command that starts more than usual. */
export const OWN_LIMIT = 24;
/** proot and the runtime (measured on the emulator, 22.12.2026). */
export const BASE_PROGRAMS = 2;
/**
 * The room one turn with a CLI gets. Measured: the real Claude Code and Codex, working side by side with small commands against a
 * stand-in model, were 4 to 7 processes with the runtime (Linux and the Android 16 emulator, 23.12.2026), so about three each.
 * The other three are an estimate, for a command that starts more (npm, its shell, a helper); what goes beyond shows in the count.
 */
export const PROGRAMS_PER_TURN = 6;

/** Marks what a lease started, however deep and wherever its parent went. */
export const PROGRAM_MARK = 'AUTARK_PROGRAM';

const GRACE_MS = 3000;
const POLL_MS = 100;
/** An end this soon after Autark's memory guard ended something is taken for the guard's. */
const GUARD_MS = 5000;
/** The person hears of it once this many ends came within an hour, and again a day later at the earliest. */
export const OFTEN = 3;
const OFTEN_MS = 60 * 60_000;
const TOLD_MS = 24 * 60 * 60_000;

/** For the agent, in front of a command's result. */
export const COMMAND_ENDED = 'Android probably ended this, not the command itself: a phone allows few programs side by side and little processor time in the background. What helps: look at what it already did, run fewer at once, then try again.';
/** For the agent, as the reason its turn's program stopped. */
export const PROGRAM_ENDED = 'Android probably ended the program this turn ran in: a phone allows few programs side by side.';
/** For the person, once it keeps happening. */
export const PERSON_REMEDY = 'Android keeps ending programs your agents need. Closing other apps helps. On Android 14 or newer it also helps to turn on "Disable child process restrictions" in Developer options.';

/** The processes this user can see; one that has ended and only waits for its parent is none. */
export function readProc(dir = '/proc'): ProcessEntry[] {
  let names: string[];
  try { names = readdirSync(dir); } catch { return []; }
  return names.flatMap((name) => {
    if (!/^\d+$/.test(name)) return [];
    try {
      const text = readFileSync(`${dir}/${name}/stat`, 'utf8'); // "12 (name, may hold spaces) S parent group session …"
      const end = text.lastIndexOf(')');
      const [state, parent, group] = text.slice(end + 2).split(' ');
      return state === 'Z' || state === 'X' ? [] : [{ pid: Number(name), parent: Number(parent), group: Number(group), name: text.slice(text.indexOf('(') + 1, end) }];
    } catch { return []; } // it ended meanwhile
  });
}

function readMark(pid: number): string | undefined {
  try {
    return readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').find((one) => one.startsWith(`${PROGRAM_MARK}=`))?.slice(PROGRAM_MARK.length + 1);
  } catch { return undefined; }
}

/** `roots` and everything below them. */
function withBelow(list: readonly ProcessEntry[], roots: Iterable<number>): Set<number> {
  const found = new Set(roots);
  for (const pid of found) for (const entry of list) if (entry.parent === pid) found.add(entry.pid); // a Set's loop also visits what it gains
  return found;
}

export interface PhoneProgramsDeps {
  /** This runtime's process. */
  runtime?: number;
  now?: () => number;
  list?: () => ProcessEntry[];
  /** The mark a process carries in its environment. */
  mark?: (pid: number) => string | undefined;
  kill?: (pid: number, signal: NodeJS.Signals) => void;
  wait?: (ms: number) => Promise<void>;
}

export class PhonePrograms {
  private readonly runtime: number;
  private readonly now: () => number;
  private readonly list: () => ProcessEntry[];
  private readonly mark: (pid: number) => string | undefined;
  private readonly send: (pid: number, signal: NodeJS.Signals) => void;
  private readonly wait: (ms: number) => Promise<void>;
  private readonly id: string;
  private guardAt = -Infinity;
  private toldAt = -Infinity;
  private commands = 0;
  /** What this class itself ended with signal 9: no end of Android's. */
  private readonly killed = new Set<number>();
  /** The ends taken for Android's, the last hour's; `owner`: a lease's, none for a command. */
  private ends: Array<{ at: number; owner?: string }> = [];

  constructor(deps: PhoneProgramsDeps = {}) {
    this.runtime = deps.runtime ?? process.pid;
    this.now = deps.now ?? Date.now;
    this.list = deps.list ?? readProc;
    this.mark = deps.mark ?? readMark;
    this.send = deps.kill ?? ((pid, signal) => { process.kill(pid, signal); });
    this.wait = deps.wait ?? ((ms) => new Promise((resolve) => { setTimeout(resolve, ms); })); // not unref'd: the runtime's end waits for it
    this.id = `${this.runtime}-${this.now().toString(36)}`;
  }

  /** The mark for one lease's environment. */
  markOf(lease: number): string { return `${this.id}-${lease}`; }

  /** The mark for one shell command's environment. */
  commandMark(): string { return `${this.id}-c${++this.commands}`; }

  /** The runtime and the proot it runs in: ending one of them ends everything. */
  private base(list: readonly ProcessEntry[]): number[] {
    const parent = list.find((entry) => entry.pid === this.runtime)?.parent;
    const proot = list.find((entry) => entry.pid === parent && /proot/.test(entry.name));
    return [this.runtime, ...(proot ? [proot.pid] : [])];
  }

  /**
   * All that is Autark's here. In the app only its own processes can be seen, process 1 is not among them: what has process 1
   * as its parent lost its own and is Autark's too. Where process 1 can be seen (a server, CI) that would be anybody's: there
   * the mark this runtime gave tells them apart.
   */
  private own(list: readonly ProcessEntry[]): Set<number> {
    const shared = list.some((entry) => entry.pid === 1);
    const lost = list.filter((entry) => (shared ? this.mark(entry.pid)?.startsWith(`${this.id}-`) : entry.parent === 1)).map((entry) => entry.pid);
    return withBelow(list, [...this.base(list), ...lost]);
  }

  /** How many of Android's places Autark takes now. */
  count(): number { return this.own(this.list()).size; }

  /** Ends the program `pid` with all below it and all its lease's `mark` names; how many there were. Resolves when they are gone. */
  end(pid: number, mark?: string): Promise<number> { return this.endAll((list) => this.tree(list, pid, mark), GRACE_MS); }

  /** `pid` and its group, what carries `mark`, and all below them – also what took a group of its own or lost its parent. */
  private tree(list: readonly ProcessEntry[], pid: number, mark?: string): Set<number> {
    return withBelow(list, list.filter((entry) => entry.pid === pid || entry.group === pid || (mark !== undefined && this.mark(entry.pid) === mark)).map((entry) => entry.pid));
  }

  /** The runtime ends: nothing it started stays. */
  endRest(): Promise<number> { return this.endAll((list) => this.own(list), GRACE_MS / 3); }

  /** A stopped command: at once, with all below it. `gone`: it has ended itself, only what it left behind is meant – a process with its number is another by now. */
  kill(pid: number, mark?: string, gone = false): void {
    const list = this.list();
    const base = this.base(list);
    const another = gone && list.some((entry) => entry.pid === pid);
    const found = this.tree(another ? list.filter((entry) => entry.pid !== pid && entry.group !== pid) : list, pid, mark);
    this.signal([...new Set([...(gone ? [] : [pid]), ...found])].filter((one) => !base.includes(one)), 'SIGKILL');
  }

  private signal(pids: readonly number[], name: NodeJS.Signals): void {
    if (this.killed.size > 200) this.killed.clear(); // most of them nobody asks about
    for (const pid of pids) {
      if (name === 'SIGKILL') this.killed.add(pid);
      try { this.send(pid, name); } catch { /* gone */ }
    }
  }

  private async endAll(find: (list: readonly ProcessEntry[]) => Set<number>, graceMs: number): Promise<number> {
    const known = new Map<number, number | undefined>(); // pid → group: what was found stays known when its parent ends first
    const alive = (): number[] => {
      const list = this.list();
      const base = this.base(list);
      for (const entry of list) if (known.has(entry.pid) && known.get(entry.pid) !== entry.group) known.delete(entry.pid); // another's by now
      const found = find(list);
      for (const entry of list) if (found.has(entry.pid) && !base.includes(entry.pid)) known.set(entry.pid, entry.group);
      return list.filter((entry) => known.has(entry.pid)).map((entry) => entry.pid);
    };
    let left = alive();
    const count = left.length;
    this.signal(left, 'SIGTERM');
    for (let waited = 0; left.length && waited < graceMs; waited += POLL_MS) { await this.wait(POLL_MS); left = alive(); }
    this.signal(left, 'SIGKILL');
    return count;
  }

  /** Autark's memory guard ends a command now (agents/runaway.ts): the signal 9 that follows is its own. */
  guardEnds(): void { this.guardAt = this.now(); }

  /** An end nobody at Autark asked for (the caller knows of a Stop or a time limit): by Android? Counted when it was. */
  ended(code: number | null, signal: NodeJS.Signals | null | undefined, owner?: string, pid?: number): boolean {
    const now = this.now();
    if (pid !== undefined && this.killed.delete(pid)) return false;
    if ((signal !== 'SIGKILL' && code !== 137) || now - this.guardAt < GUARD_MS) return false;
    this.ends = [...this.ends.filter((one) => now - one.at < OFTEN_MS), { at: now, ...(owner ? { owner } : {}) }];
    return true;
  }

  /** The program of a turn that failed since `since`, by the lease owners it can have (turnOwners): did Android end it? */
  async lost(owners: readonly string[], since: number): Promise<boolean> {
    // The program's output closes a moment before its end is reported.
    for (let waited = 0; ; waited += POLL_MS) {
      if (this.ends.some(({ at, owner }) => at >= since && owner !== undefined && owners.includes(owner))) return true;
      if (waited >= 5 * POLL_MS) return false;
      await this.wait(POLL_MS);
    }
  }

  /** It keeps happening and the person has not heard of it today: true once, and whoever asks tells them. */
  tellPerson(): boolean {
    const now = this.now();
    if (this.ends.filter((one) => now - one.at < OFTEN_MS).length < OFTEN || now - this.toldAt < TOLD_MS) return false;
    this.toldAt = now;
    return true;
  }
}

/** The lease owners a turn's program can have: Claude Code's is the run's, Codex and an ACP agent keep one for the account. */
export const turnOwners = (runId: string, accountId: string): string[] => [`claude:${runId}`, `codex:${accountId}`, `acp:${accountId}`];

/**
 * Where a program is named in a shell command: at its start, after what separates commands, or behind a word that runs another (with its
 * options). Each try stays short, so that a long command costs its length: no line break after a separator (it is one itself), few options,
 * and an option is taken whole or not at all.
 */
const STARTS = String.raw`(?:^|[;&|(){}\n\x60"'!]|\b(?:do|then|else|elif|if|while|until|sudo|doas|env|exec|command|nohup|setsid|nice|time|xargs|busybox)\b(?:\s+-\S+(?!\S)(?:\s+[^\s-]\S*(?!\S))?){0,6})[^\S\n]*(?:\w+=[^\s;&|(){}"'\x60]*[^\S\n]+){0,9}(?:/[^\s;&|(){}"'\x60]*/)?`;
/** A script's own way: process.kill(…), os.killpg(…), exit(137), exit $((128+9)). */
const IN_SCRIPT = String.raw`\.kill(?:pg)?\(|\b(?:exit|return)(?:\s+|\s*\(\s*)(?:137\b|\$\(\(\s*128\s*\+\s*9\b)|\bSIGKILL\b`;
const ENDS = new RegExp(`${STARTS}(?:p?kill|killall|timeout|(?:docker|podman)(?:-compose)?)(?![\\w./-])|${IN_SCRIPT}`, 'i');
/** A command that ends something itself, or passes a 137 on, explains its own end; one that only names such a word (`git log --grep timeout`) does not. */
export const endsItself = (command: string): boolean => ENDS.test(command);
