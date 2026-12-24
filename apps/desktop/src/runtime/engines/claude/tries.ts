// Models an account answers on although its Claude Code does not name them yet.
// 24.12.2026 (Opus 5.6 and Sonnet 5.6 could not be chosen on a PC with Claude Code 2.1.352): the program lists the models it
// was built with, but `--model claude-opus-5-6` works there – it hands the id to Anthropic, which decides. So a model Autark
// knows (models.ts newerKnown) that is newer than all the program names of its family is asked for once with a tiny run on
// that account, and listed when it answers. What helps a PC where the program cannot be renewed: no npm, or a phone.
// Owns: that run (as a helper turn: no tools, no hub, no transcript, user settings only, cwd = temp; about half a cent), what
// its answer means and how long it holds. A yes is kept in the store, so the model stays listed after a restart, and is
// asked again after a week. A no holds while this program stays (forget() after an update; a restart asks once more). Anything
// else (timeout, offline, limit, sign-in) says nothing about the model: asked again an hour later.
// Like a turn, a run is no part of the account's check group (accounts/cli.ts claudeLogin): a model list or an account check
// never waits for it. Like every Claude process it may be saving a refreshed sign-in and is never hard-killed at once (graceMs).
// Never: holds up a model list, runs for an account that is cooling or where the run could cost money beyond the plan (the
// cost lock's own rule, accounts/paid-lock.ts – also while paid use is on: nobody asked for this run; the program must have reported
// the limits just now, since another PC or company may have used the plan up after the stored reading), or logs what a run printed.

import type { Account, AccountLimits } from '../../../shared/model/providers.ts';
import { isCooling } from '../../../shared/model/account-order.ts';
import type { EngineModel } from '../types.ts';
import type { Supervisor } from '../../system/supervisor.ts';
import type { Executable } from '../../accounts/executables.ts';
import type { KvRepo } from '../../store/kv.ts';
import { runCli } from '../../accounts/cli.ts';
import { limitViews } from '../../accounts/limits.ts';
import { paidCause } from '../../accounts/paid-lock.ts';
import { isRecord, tryJson } from '../shared.ts';
import { LEAN_ENV, NO_HUB, baseArgs, promptArgs } from './lean.ts';
import { newerKnown, windowFor } from './models.ts';
import { CHECK_TIMEOUT_MS } from './status.ts';

const NS = 'claude-tries';
const YES_MS = 7 * 24 * 60 * 60_000;
const UNCLEAR_MS = 60 * 60_000;

export interface TriesHost {
  /** Where a yes outlives a restart. */
  store: Pick<KvRepo, 'get' | 'set' | 'delete'>;
  /** The account's list changed: the catalog reads it again. */
  onModels(accountId: string): void;
}

/** A model that answered: when, and the context window the program reported for it. */
interface Yes { at: number; window?: number }
export type TryAnswer = { say: 'yes'; window?: number } | { say: 'no' } | { say: 'unclear' };

/** The run's result line, once it is there whole. */
function resultOf(stdout: string): Record<string, unknown> | undefined {
  return stdout.split('\n').map((line) => tryJson(line.trim())).filter(isRecord).find((message) => message.type === 'result');
}

/**
 * What a run's stream says about `model` (shapes recorded live on 2.1.354, 24.12.2026). Yes: a result without an error whose
 * modelUsage names the model (`subtype` is no help: it says "success" on a failed sign-in too). No: Anthropic's 404 for it.
 */
export function readTry(stdout: string, model: string): TryAnswer {
  const result = resultOf(stdout);
  if (!result) return { say: 'unclear' };
  const usage = isRecord(result.modelUsage) ? result.modelUsage : {};
  const ran = Object.keys(usage).find((id) => id === model || id.startsWith(`${model}-`));
  if (result.is_error === false && ran) {
    const entry = usage[ran];
    const window = isRecord(entry) && typeof entry.contextWindow === 'number' && entry.contextWindow > 0 ? entry.contextWindow : undefined;
    return { say: 'yes', ...(window ? { window } : {}) };
  }
  return { say: result.is_error === true && result.api_error_status === 404 ? 'no' : 'unclear' };
}

export class ClaudeTries {
  private readonly deps: TriesHost & { supervisor: Supervisor; tempDir: string; now: () => number; graceMs: number; envFor(account: Account): NodeJS.ProcessEnv };
  /** "<account>:<model>" → from when it may be asked again, after a no or an unclear answer. */
  private readonly waits = new Map<string, number>();
  private readonly running = new Set<string>(); // account ids: one run at a time each
  /** Counts forget(): a no of the old program is not kept for the new one. */
  private generation = 0;

  constructor(deps: ClaudeTries['deps']) { this.deps = deps; }

  /** `models` (what the program names) with the newer ones this account is known to answer on; asks for the others in the
   *  background. `reading`: the limits the program just reported, beside the account's own; without it nothing is asked. */
  extend(exe: Executable, account: Account, reading: AccountLimits | undefined, models: EngineModel[], windows?: ReadonlyMap<string, number>): EngineModel[] {
    const newer = newerKnown(models);
    if (!newer.length) return models;
    const now = this.deps.now();
    const views = limitViews(account.limits, reading).map((limits) => ({ ...account, limits }));
    const known = newer.map((entry) => ({ entry, yes: this.deps.store.get<Yes>(NS, `${account.id}:${entry.model}`) }));
    const due = known.filter(({ entry, yes }) => (!yes || now - yes.at >= YES_MS) && now >= (this.waits.get(`${account.id}:${entry.model}`) ?? 0)
      && reading !== undefined && !isCooling(account, now) && views.every((view) => paidCause(view, now, entry.model) === undefined));
    if (due.length && !this.running.has(account.id)) {
      this.running.add(account.id);
      void this.ask(exe, account, due.map(({ entry }) => entry.model)).catch(() => undefined).finally(() => this.running.delete(account.id));
    }
    const found = known.flatMap(({ entry, yes }) => (yes
      ? [{ ...entry, efforts: [...entry.efforts], contextTokens: windowFor(windows, entry.model) ?? yes.window ?? entry.contextTokens }] : []));
    return [...found, ...models];
  }

  /** Claude Code changed: what the old program was refused may be asked again. */
  forget(): void {
    this.generation++;
    this.waits.clear();
  }

  private async ask(exe: Executable, account: Account, models: string[]): Promise<void> {
    let changed = false;
    for (const model of models) {
      const { store, now } = this.deps;
      const key = `${account.id}:${model}`;
      const generation = this.generation;
      const answer = await this.run(exe, account, model);
      const listed = store.get<Yes>(NS, key) !== undefined;
      if (answer.say === 'yes') store.set(NS, key, { at: now(), ...(answer.window ? { window: answer.window } : {}) } satisfies Yes, now());
      else if (answer.say === 'no') store.delete(NS, key);
      if (answer.say !== 'yes' && generation === this.generation) this.waits.set(key, answer.say === 'no' ? Infinity : now() + UNCLEAR_MS);
      changed ||= answer.say === 'yes' ? !listed : answer.say === 'no' && listed;
    }
    if (changed) this.deps.onModels(account.id);
  }

  private async run(exe: Executable, account: Account, model: string): Promise<TryAnswer> {
    const args = [...baseArgs(model, 'low', new Set()), '--system-prompt', 'Answer with OK.', ...promptArgs(undefined, []), ...NO_HUB, '--no-session-persistence'];
    try {
      const { stdout } = await runCli(this.deps.supervisor, exe, args, {
        env: { ...this.deps.envFor(account), ...LEAN_ENV }, cwd: this.deps.tempDir, timeoutMs: CHECK_TIMEOUT_MS, maxBytes: 1024 * 1024,
        stdin: `${JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'OK?' }] } })}\n`,
        owner: `claude-try:${account.id}`, graceMs: this.deps.graceMs,
        until: (text) => resultOf(text) !== undefined,
      });
      return readTry(stdout, model);
    } catch {
      return { say: 'unclear' }; // it could not start
    }
  }
}
