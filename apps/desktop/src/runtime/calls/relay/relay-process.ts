// The meeting relay's own process as the runtime holds it (relay-main.ts is the other side, protocol.ts what they say).
// Started when a meeting needs this PC and ended when none does; it ends with the runtime too, because its input closes then.
// What strangers can reach gets as little as possible: a bare environment, and Node's permission model, so that it can read
// no file but its own program, write none and start no other program, whatever a packet might do to it.
// Owns: the child, its orders one after the other with an answer each, and the program it runs. Never: when a relay opens,
// or who gets a login (relay-host.ts).

import { existsSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { spawn, type ChildProcess } from '../../../host/child-process.ts';
import type { RelayNews, RelayOrder } from './protocol.ts';
import type { Word } from './turn.ts';

/** An order not answered by then: the process hangs and is ended. */
const ANSWER_MS = 10_000;
/** What a program needs of the environment to run at all. */
const KEPT = ['SystemRoot', 'windir', 'TEMP', 'TMP', 'HOME', 'LANG'];

export interface RelayEvents {
  /** A login was used from this address. */
  used?: (login: string, address: string, tcp: boolean) => void;
  log?: (line: string) => void;
  /** It ended without being asked to. */
  ended?: () => void;
}

/** What the relay host needs of the process (tests pass a fake). */
export interface RelayPort {
  open(addresses: readonly string[], port: number): Promise<{ port: number; addresses: string[] }>;
  hold(meeting: string, words: readonly Word[]): Promise<void>;
  stop(): void;
}

type Answer = Extract<RelayNews, { at: 'open' | 'failed' | 'held' | 'use' }>;

let program: string | null | undefined;
/** app/relay.mjs beside this bundle (app.asar.unpacked when packaged), or the source file beside this one; undefined in a build without it. */
export function relayProgram(): string | undefined {
  if (program === undefined) {
    program = null;
    try {
      const here = path.dirname(fileURLToPath(import.meta.url));
      for (const file of ['relay.mjs', 'relay-main.ts']) {
        const at = path.join(here, file).replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');
        if (existsSync(at)) { program = at; break; }
      }
    } catch { /* no file URL */ }
  }
  return program ?? undefined;
}

/** The one bundled file, or the folder of the sources when it runs from them. */
const readable = (file: string): string => (file.endsWith('.ts') ? path.join(path.dirname(file), '*') : file);

export class RelayProcess implements RelayPort {
  private readonly child: ChildProcess;
  private readonly events: RelayEvents;
  /** Whoever waits for an answer, in the order asked. */
  private readonly waiting: Array<{ take(answer: Answer): void; fail(error: Error): void }> = [];
  private over = false;

  constructor(events: RelayEvents = {}, file = relayProgram()) {
    if (!file) throw new Error('This build has no meeting relay.');
    this.events = events;
    const env: NodeJS.ProcessEnv = { ELECTRON_RUN_AS_NODE: '1' };
    for (const name of KEPT) if (process.env[name] !== undefined) env[name] = process.env[name];
    this.child = spawn(process.execPath, ['--permission', `--allow-fs-read=${readable(file)}`, file], { stdio: ['pipe', 'pipe', 'ignore'], cwd: path.dirname(file), env });
    this.child.on('error', () => this.end());
    this.child.on('exit', () => this.end());
    this.child.stdin!.on('error', () => undefined); // ended meanwhile: 'exit' says so
    createInterface({ input: this.child.stdout! }).on('line', (line) => {
      let news: RelayNews;
      try { news = JSON.parse(line) as RelayNews; } catch { return; } // no news of ours
      this.hear(news);
    });
  }

  get pid(): number | undefined { return this.child.pid; }

  async open(addresses: readonly string[], port: number): Promise<{ port: number; addresses: string[] }> {
    const answer = await this.ask({ op: 'open', addresses: [...addresses], port });
    if (answer.at !== 'open') throw new Error(`The relay's port did not open (${answer.at === 'failed' ? answer.code : 'no answer'}).`);
    return { port: answer.port, addresses: answer.addresses };
  }
  async hold(meeting: string, words: readonly Word[]): Promise<void> { await this.ask({ op: 'hold', meeting, words: [...words] }); }
  async use(): Promise<Extract<RelayNews, { at: 'use' }>> { return await this.ask({ op: 'use' }) as Extract<RelayNews, { at: 'use' }>; }

  /** Ends it: closing its input is its sign to go; what does not go is ended. */
  stop(): void {
    if (this.over) return;
    this.over = true;
    this.child.stdin!.end();
    const kill = setTimeout(() => this.child.kill(), 2_000);
    kill.unref?.();
    this.child.once('exit', () => clearTimeout(kill));
    this.dropAll();
  }

  private ask(order: RelayOrder): Promise<Answer> {
    if (this.over) return Promise.reject(new Error('The relay has ended.'));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.child.kill(); this.end(); }, ANSWER_MS);
      timer.unref?.();
      this.waiting.push({ take: (answer) => { clearTimeout(timer); resolve(answer); }, fail: (error) => { clearTimeout(timer); reject(error); } });
      this.child.stdin!.write(`${JSON.stringify(order)}\n`);
    });
  }

  private hear(news: RelayNews): void {
    if (news.at === 'used') this.events.used?.(news.login, news.address, news.tcp);
    else if (news.at === 'log') this.events.log?.(news.line);
    else this.waiting.shift()?.take(news);
  }

  private end(): void {
    if (this.over) return;
    this.over = true;
    this.dropAll();
    this.events.ended?.();
  }
  private dropAll(): void { for (const { fail } of this.waiting.splice(0)) fail(new Error('The relay has ended.')); }
}
