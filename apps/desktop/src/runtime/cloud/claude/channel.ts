// The channel to a Claude cloud machine: a cloud session of the person's own Claude Code plan. A session is made only in an
// ordinary terminal window (Claude Code refuses a pipe), where Claude Code asks its own questions – may this folder be
// trusted, may it be uploaded –, and those are the person's to answer: Autark types nothing there. The session's id stands
// only in that window, so the window keeps its last lines in a file (accounts/terminal-login.ts).
// A machine an agent starts opens its window minimised (Windows); it comes to the front when Claude Code is not done
// soon, because then it most likely asks something.
// Owns: starting a session and finding out its id. Never: answers a question of Claude Code, opens a window on a plan the person
// switched off, or judges a job.

import { mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import type { Account } from '../../../shared/model/providers.ts';
import { openTerminal, type TerminalDeps } from '../../accounts/terminal-login.ts';
import { homeEnv } from '../../accounts/sign-in-flows.ts';
import { planOffText } from '../../../shared/text/cloud-text.ts';
import { CloudError, type MachineChannel } from '../channel.ts';
import { classify, cloudEnv, readText, sendText, type CloudCliDeps } from './cli.ts';
import { readTranscript } from './transcript.ts';

export interface ClaudeChannelDeps extends CloudCliDeps {
  account(id: string): Account | undefined;
  terminal?: Partial<Omit<TerminalDeps, 'supervisor'>>;
  /** How long the person has for Claude Code's questions, and how often we look for the answer (tests). */
  startMs?: number;
  pollMs?: number;
}

const START_MS = 15 * 60_000;
const POLL_MS = 500;
/** How long a quiet window may stay minimised: a start without a question packs and sends a small folder. Too short only shows a window too many. */
const QUIET_MS = 20_000;
/** What the window waits for before it closes by itself. */
const SESSION = 'session_[A-Za-z0-9]{16,}';
/** The cheapest model: it only runs one waiting command, never sees a script, a file or an output. */
const MODEL = ['--model', 'haiku', '--effort', 'low'];

export class ClaudeChannel implements MachineChannel {
  private readonly deps: ClaudeChannelDeps;
  constructor(deps: ClaudeChannelDeps) { this.deps = deps; }

  async start(machine: Parameters<MachineChannel['start']>[0], folder: string, first: string, quiet = false, still?: () => boolean): Promise<string | undefined> {
    const { supervisor, finder, terminal, cwd } = this.deps;
    const account = this.account(machine.account);
    const exe = await finder.find('claude');
    if (!exe) throw new CloudError('other', 'Claude Code is not installed on this PC.');
    await mkdir(cwd, { recursive: true });
    const file = path.join(path.dirname(cwd), `${machine.id}.window.txt`);
    const clear = () => Promise.all([file, `${file}.tmp`].map((left) => rm(left, { force: true })));
    await clear();
    const extra = { ...homeEnv(account), CCR_FORCE_BUNDLE: '1' }; // the folder itself goes up, no GitHub repository is asked for
    let withdrawn = false;
    const before = () => { // what was true when this began may be over by the time the window opens
      withdrawn = still?.() === false;
      if (withdrawn) throw new Error('The start was withdrawn.');
      if (!this.account(machine.account).enabled) throw new CloudError('other', `${planOffText()}.`, { why: 'setup' });
    };
    const lease = await openTerminal({ supervisor, ...terminal }, {
      exe, args: ['--cloud', first, ...MODEL, '-n', machine.name], env: { ...cloudEnv(account, this.deps.env), ...extra }, extra,
      title: `Claude Code – ${machine.name}`, cwd: folder, keep: { file, done: SESSION }, ...(quiet ? { quiet: QUIET_MS } : {}), before,
    }, `cloud-start:${machine.id}`).catch((error: unknown) => { if (withdrawn) return undefined; throw error; });
    if (!lease) return undefined;
    try {
      const said = await this.windowText(file, lease.exited);
      const session = new RegExp(SESSION).exec(said)?.[0];
      if (session) return session;
      const error = classify(said, Date.now());
      throw error.fault === 'other' ? new CloudError('other', error.message, { why: 'no_session' }) : error;
    } finally { await clear(); }
  }

  send(machine: Parameters<MachineChannel['send']>[0], text: string): Promise<void> {
    return sendText(this.deps, this.account(machine.account), `cloud:${machine.id}`, this.session(machine), text);
  }

  async look(machine: Parameters<MachineChannel['look']>[0]) {
    return readTranscript(await readText(this.deps, this.account(machine.account), `cloud:${machine.id}`, this.session(machine)), machine.key);
  }

  /** The window's last lines once Claude Code ended in it. On Windows the launcher ends with the window; elsewhere it may end at once, and a window that was closed leaves an empty file. */
  private async windowText(file: string, closed: Promise<number | null>): Promise<string> {
    const platform = this.deps.terminal?.platform ?? process.platform;
    let gone = false;
    if (platform === 'win32') void closed.then(() => { gone = true; }, () => { gone = true; });
    const until = Date.now() + (this.deps.startMs ?? START_MS);
    while (Date.now() < until) {
      const last = gone; // the file is written before the window closes: one look after that decides
      const text = await readFile(file, 'utf8').catch(() => undefined);
      if (text?.trim()) return text.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '');
      if (last || text !== undefined) break;
      await new Promise((resolve) => { setTimeout(resolve, this.deps.pollMs ?? POLL_MS); });
    }
    throw new CloudError('other', 'The window was closed before it finished.', { why: 'window_closed' });
  }

  private account(id: string): Account {
    const account = this.deps.account(id);
    if (!account || account.state === 'needs_login') throw new CloudError('signed_out', 'Claude Code is signed out on this PC.');
    return account;
  }

  private session(machine: { session?: string }): string {
    if (!machine.session) throw new CloudError('gone', 'This machine has no session.');
    return machine.session;
  }
}
