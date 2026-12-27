// The plugins' own code while Autark runs: who may run now, one process each (host/process.ts), and what they offer.
// Every plugin has one row of work. Whatever happens – a saved file, a pause, the person's yes, a removal – only counts up
// `seen`; the row then looks at the folder as it is, ends the old process, waits until it is gone and starts the new one,
// again until nothing new was seen meanwhile. So saves in quick succession end in one process of the last version, and an
// ask that comes in between waits for that version instead of asking the old one.
// A folder that cannot be read just now says nothing about what lies in it: what runs goes on, unless it may not run by what is
// known (paused, removed, no yes), and the row looks again some seconds later.
// In Trust AI code runs at once. In Secure mode it runs only while the person's yes (plugins.allow) is to exactly the files
// that lie there: the hash (fingerprint.ts) is taken from the files before every start, also the one after a rest or a
// crash, and once more when it runs; a changed file ends the process and asks anew.
// The yes lies in the database (kv 'plugin-yes'), beside the copy of the security section that settings/service.ts holds
// against a hand edit: the file tools never reach it, no call but plugins.allow writes it, and no sync carries it.
// What this does not close:
// - A file changed after the hash was taken and before Node read it (some tenths of a second, or while it runs for a file it
//   loads later) runs; the look right after the start, or the watched folder, then ends it. Whoever can do that can already
//   write into <data>, which Secure mode asks about. While the folder cannot be read this lasts until it can.
// - A file that got a second name on the disk after the yes and is written under that one is met at the next look only.
// - Code with a yes may do what any program of the person may, also write this database. The yes is to all of that.
// - The yes covers the plugin's folder. Code that loads a file from elsewhere, or from the web, brings what it finds there.
// What a plugin offered last is kept (kv 'plugin-offers') under the hash of its code, so that its tools are listed after a
// restart of Autark before its process is up.
// Owns: these rows, the yes, the kept offers and PluginInfo.code. Never: tool names (tools.ts), the list of plugins (service.ts),
// the sentences about why code does not run (code-words.ts), or the count of changes right after a start (code-row.ts).

import path from 'node:path';
import type { PluginCodeInfo } from '../../shared/api/methods-plugins.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { Bus } from '../bus.ts';
import type { Logger } from '../contracts.ts';
import { cleanServerText } from '../apps/tools-schema.ts';
import type { PluginCode, PluginOffers } from '../contracts/plugins.ts';
import { ROOT_PLUGINS } from '../root/layout.ts';
import type { KvRepo } from '../store/kv.ts';
import { changedAgain, fresh, newRow, noted, settled, STILL_MS, wake, type Row } from './code-row.ts';
import { holdProblem, refusal, type Hold } from './code-words.ts';
import { dataFolder } from './data-folder.ts';
import { canRun, readCode, type CodeFiles } from './fingerprint.ts';
import { pluginFolders } from './folder.ts';
import { pluginProgram, PluginProcess, type AskOptions, type PluginProcessDeps, type PluginRunState } from './host/process.ts';
import { isRecord, problemLine, readOffers, type AskKind, type Offers } from './host/protocol.ts';
import type { PluginSettingsStore, SettingsForCode } from './settings.ts';

const YES = 'plugin-yes';
const OFFERS = 'plugin-offers';
/** Files saved one after the other are one change. */
const QUIET_MS = 300;
/** What could not be read is looked at again after this. */
const AGAIN_MS = 5000;
/** An ask waits this long for a plugin that is being changed. */
const CHANGE_MS = 45_000;
const MAX_KEPT = 1024 * 1024; // larger offers are listed only once its process is up

export interface PluginRunnerDeps {
  dataDir: string;
  logDir: string;
  bus: Pick<Bus, 'onAny' | 'on'>;
  kv: Pick<KvRepo, 'get' | 'set' | 'delete'>;
  now(): number;
  supervisor: PluginProcessDeps['supervisor'];
  attach: PluginProcessDeps['attach'];
  own: PluginProcessDeps['own'];
  /** Trust AI: code runs without a yes. False also when the mode cannot be read. */
  trusts(): boolean;
  paused(): readonly string[];
  /** The store took it out, and nobody has switched it on again. */
  taken?(id: string): boolean;
  title(id: string): string;
  /** What it asks the person for (settings.ts): the labels of what is missing, and what its program gets. */
  settings?: Pick<PluginSettingsStore, 'needs' | 'code'> & Partial<Pick<PluginSettingsStore, 'mask'>>;
  /** PluginInfo.code or the problem of one may be another now. */
  changed(): void;
  log?: Pick<Logger, 'warn'>;
  /** Tests: the program in the process, its times, and the quiet after a change. */
  program?: string;
  times?: PluginProcessDeps['times'];
  quietMs?: number;
}

export class PluginRunner implements PluginCode {
  private readonly deps: PluginRunnerDeps;
  private readonly rows = new Map<string, Row>();
  private readonly listeners = new Set<() => void>();
  private readonly offs: Array<() => void> = [];
  private readonly quiet: number;
  private readonly program: string | undefined;
  /** The starts at the start of Autark come one after the other: each is a program of its own. */
  private line: Promise<unknown> = Promise.resolve();
  private told = '[]';
  private opening = true;
  private closed = false;
  private readonly over = (): boolean => this.closed;
  /** The next look at all of them, when the last one failed. */
  private later: NodeJS.Timeout | undefined;

  constructor(deps: PluginRunnerDeps) {
    this.deps = deps;
    this.quiet = deps.quietMs ?? QUIET_MS;
    this.program = deps.program ?? pluginProgram();
  }

  /** Starts what may run, and follows pause and mode. Files that change are said by touched() (service.ts hears the folder). */
  async start(): Promise<void> {
    const settings = (): [boolean, string] => [this.deps.trusts(), JSON.stringify(this.deps.paused())];
    let before = settings();
    this.offs.push(this.deps.bus.on('settings.updated', () => {
      const now = settings();
      if (now[0] === before[0] && now[1] === before[1]) return;
      before = now;
      for (const row of this.rows.values()) {
        if (this.hold(row) === 'paused') fresh(row); // here, because it may be over before the row looks
        this.see(row, 0);
      }
      this.tell();
    }));
    await this.touched(undefined, 0);
    await Promise.all([...this.rows.values()].map((row) => settled(row, this.over)));
    this.opening = false;
  }

  /** Ends every process and waits until they are gone. Nothing starts any more. */
  async stop(): Promise<void> {
    this.closed = true;
    clearTimeout(this.later);
    for (const off of this.offs.splice(0)) off();
    await Promise.all([...this.rows.values()].map(async (row) => {
      clearTimeout(row.timer);
      await row.process?.stop();
      await row.work;
      await row.process?.stop();
      wake(row);
    }));
  }

  /** Something in <data>/plugins changed: below `id` at `parts`; without an id it can be anything. */
  async touched(id: string | undefined, quiet = this.quiet, parts: readonly string[] = []): Promise<void> {
    if (this.closed) return;
    if (id !== undefined) {
      const row = this.row(id);
      // Trust AI: a file that cannot run is the plugin's own business, unless it broke and the file may be what it lacked.
      if (parts.length && this.deps.trusts() && row.files && !canRun(parts) && row.process?.state.status !== 'failed') return;
      this.see(row, quiet);
      return;
    }
    let ids: string[] = [];
    try {
      ids = await pluginFolders(this.deps.dataDir);
      clearTimeout(this.later);
      this.later = undefined;
    } catch (error) {
      if (this.closed) return;
      if (!this.later) this.deps.log?.warn('the plugins folder could not be read', { error: String(error) });
      clearTimeout(this.later);
      this.later = setTimeout(() => { void this.touched(undefined, 0); }, AGAIN_MS).unref();
    }
    for (const one of new Set([...ids, ...this.rows.keys()])) this.see(this.row(one), quiet);
  }

  // ---- the contract ----

  offers(): readonly PluginOffers[] {
    return [...this.rows.values()]
      .filter((row) => row.offers && !this.hold(row) && row.process?.state.status !== 'failed')
      .map((row) => ({ id: row.id, title: this.deps.title(row.id), ...row.offers! }))
      .sort((a, b) => (a.id < b.id ? -1 : 1));
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  async ask(id: string, kind: AskKind, name: string, input: unknown, options: AskOptions = {}): Promise<unknown> {
    const row = this.rows.get(id);
    if (row) await settled(row, this.over, options.signal, Math.min(options.timeoutMs ?? CHANGE_MS, CHANGE_MS));
    const process = row?.process;
    const why = !row?.files || this.closed ? `The plugin "${id}" has no code that runs here now.` : this.refused(row);
    if (!process || why) throw new WorkforceError('unavailable', why ?? `The plugin "${id}" is off.`);
    try {
      return await process.ask(kind, name, input, options);
    } catch (error) {
      if (row.process === process || !(error instanceof WorkforceError) || error.code !== 'unavailable') throw error;
      throw new WorkforceError('unavailable', this.refused(row) ?? `The plugin "${id}" was changed while it worked on this, so there is no answer. Its new version can be asked now.`);
    }
  }

  // ---- for the list and the person ----

  /** What Settings shows of its code; undefined: it has none. `mark` is the hash of the files as they were read last. */
  info(id: string): { code: PluginCodeInfo; problem?: string } | undefined {
    const row = this.rows.get(id);
    if (!row?.files) return undefined;
    const { file, mark } = row.files;
    const hold = this.hold(row);
    const state = row.process?.state;
    const offers = hold ? undefined : row.offers;
    const status = hold === 'waiting' ? 'waiting' : hold === 'loop' ? 'failed' : hold ? 'off' : !state || state.status === 'off' ? 'starting' : state.status;
    const problem = hold ? holdProblem(hold, { ...row, files: row.files }, this.yes(id) !== undefined) : state?.problem ? problemLine(state.problem) : undefined;
    return {
      code: {
        file, status, mark,
        ...(offers?.tools.length ? { tools: offers.tools.map((tool) => cleanServerText(tool.name, 80)) } : {}),
        ...(offers?.turn ? { turns: true as const } : {}),
        ...(offers?.providers.length ? { providers: offers.providers.map((provider) => cleanServerText(provider.name || provider.id, 80)) } : {}),
        ...(row.calls.size ? { calls: [...row.calls].sort() } : {}),
      },
      ...(problem ? { problem: cleanServerText(problem, 1500) } : {}), // a file's name and an error's text are the plugin's words
    };
  }

  /** The person's yes to the files with this mark. Only a click of theirs comes here (rpc/handlers/plugins.ts). */
  async allow(id: string, mark: string): Promise<void> {
    const row = this.rows.get(id);
    const files = row && !row.removing ? await this.read(row).catch(() => {
      throw new WorkforceError('unavailable', 'Its files cannot be read just now, so nothing was allowed. Try again in a moment.');
    }) : undefined;
    if (!row || !files) throw new WorkforceError('not_found', 'This plugin has no code any more.');
    if (files.mark !== mark) {
      this.see(row, 0);
      throw new WorkforceError('conflict', 'Its files have changed since you saw them. Look at the plugin again, then allow it.');
    }
    if (files.unsure !== undefined) throw new WorkforceError('conflict', `Its code cannot be allowed: ${files.unsure}`);
    this.deps.kv.set(YES, id, { mark }, this.deps.now());
    row.allowed = files;
    this.see(row, 0);
  }

  /** Before its folder goes: ends its code and keeps it off. `gone` says how it went. */
  async release(id: string): Promise<{ gone(yes: boolean): void }> {
    const row = this.row(id);
    row.removing = true;
    this.see(row, 0);
    await settled(row, this.over);
    return {
      gone: (yes) => {
        delete row.removing;
        if (yes) for (const kept of [YES, OFFERS]) this.deps.kv.delete(kept, id);
        this.see(row, 0);
      },
    };
  }

  /** The offers may read differently (a title). */
  tell(): void {
    if (this.closed) return;
    this.deps.changed();
    const now = JSON.stringify(this.offers());
    if (now === this.told) return;
    this.told = now;
    for (const listener of [...this.listeners]) {
      try { listener(); } catch (error) { this.deps.log?.warn('a listener of the plugins\' offers failed', { error: String(error) }); }
    }
  }

  // ---- one plugin's row of work ----

  private row(id: string): Row {
    let row = this.rows.get(id);
    if (!row) this.rows.set(id, (row = newRow(id, path.join(this.deps.dataDir, ROOT_PLUGINS, id))));
    return row;
  }

  private see(row: Row, quiet: number): void {
    if (this.closed) return;
    if (row.done === row.seen) row.seenAt = this.deps.now();
    row.seen++;
    clearTimeout(row.timer);
    row.timer = setTimeout(() => {
      row.work ??= this.run(row).catch((error: unknown) => {
        this.deps.log?.warn('a plugin\'s code could not be looked at', { plugin: row.id, error: String(error) });
        row.done = row.seen;
      }).finally(() => { row.work = undefined; wake(row); });
    }, quiet);
  }

  private async run(row: Row): Promise<void> {
    while (!this.closed && row.done !== row.seen) {
      const { seen } = row;
      const error: unknown = await this.settle(row, () => !this.closed && row.seen === seen).catch((reason: unknown) => reason ?? 'unknown');
      if (error === undefined) delete row.unread;
      if (row.seen === seen) {
        row.done = seen;
        if (error !== undefined) this.lookAgain(row, error);
        break;
      }
      // More came meanwhile. It is quiet once nothing was added for a while.
      for (let before = -1; before !== row.seen && !this.closed;) { before = row.seen; await pause(this.quiet); }
    }
    if (!row.files && !row.process && !row.removing && !row.unread && row.done === row.seen) this.rows.delete(row.id);
    this.tell();
  }

  private lookAgain(row: Row, error: unknown): void {
    if (this.closed) return;
    if (!row.unread) this.deps.log?.warn('a plugin\'s code could not be looked at', { plugin: row.id, error: String(error) });
    row.unread = true;
    row.timer = setTimeout(() => this.see(row, 0), AGAIN_MS).unref();
  }

  /** Its code as it lies there; undefined: none. Throws when that cannot be read. */
  private async read(row: Row): Promise<CodeFiles | undefined> {
    return (await pluginFolders(this.deps.dataDir)).includes(row.id) ? readCode(row.dir) : undefined;
  }

  /** Makes it so that what runs is what lies there and may run. `still`: nothing new was seen since. */
  private async settle(row: Row, still: () => boolean): Promise<void> {
    const files = await this.read(row).catch(async (error: unknown) => {
      if (this.hold(row)) await this.end(row);
      throw error;
    });
    if (!still()) return;
    const old = row.process;
    const same = old !== undefined && files !== undefined && row.files?.run === files.run && row.files.file === files.file;
    if (old && files && !same && this.deps.trusts()) changedAgain(row, files);
    row.files = files;
    if (files && files.mark === this.yes(row.id)) row.allowed = files;
    const hold = this.hold(row);
    const may = files !== undefined && !hold;
    if (hold !== 'loop' && (!may || row.loop)) fresh(row); // other code: a new try
    const { again } = row;
    row.again = undefined;
    if (old && same && may && !again) {
      if (old.state.status !== 'failed') return;
      row.brokeAt ??= files.mark; // as it was when it broke, with what it wrote itself before that
      if (row.brokeAt === files.mark) return;
    }
    await this.end(row, may);
    if (hold === 'loop' && row.loop) { // with what it wrote at its end
      row.files = await readCode(row.dir).catch(() => undefined) ?? files;
      row.loop.run = row.files?.run;
    }
    for (const end = this.deps.now() + (STILL_MS[row.soon] ?? 0); may && still() && this.deps.now() < end;) await pause(100);
    if (may && still() && !this.hold(row)) this.begin(row, files);
  }

  private async end(row: Row, keepOffers = false): Promise<void> {
    const old = row.process;
    if (!keepOffers) row.offers = undefined;
    if (!old) return;
    row.process = undefined; // first: whoever waits for the old one hears why it went (ask)
    this.tell();
    await old.stop();
  }

  private begin(row: Row, files: CodeFiles): void {
    const calls = new Set<string>();
    row.calls = calls;
    row.brokeAt = undefined;
    row.upAt = undefined;
    const kept = this.deps.kv.get<{ run?: unknown; offers?: unknown }>(OFFERS, row.id);
    if (isRecord(kept) && kept.run === files.run) row.offers = readOffers(kept.offers);
    let before: PluginRunState['status'] = 'off';
    const process = new PluginProcess({ id: row.id, dir: row.dir, data: dataFolder(this.deps.dataDir, row.id), file: files.file }, {
      supervisor: this.deps.supervisor, bus: this.deps.bus, logDir: this.deps.logDir, program: this.program, times: this.deps.times,
      attach: (connection, scope) => this.deps.attach(noted(connection, calls, () => this.deps.changed()), scope), own: () => this.deps.own(),
      mask: (text) => this.deps.settings?.mask?.(row.id, text) ?? text, settings: () => this.given(row),
      refuse: () => this.changedSince(row).catch(() => this.another(row, 'Its files cannot be read just now.')),
      onChange: (state) => {
        const started = state.status === 'running' && before !== 'running';
        before = state.status;
        if (row.process === process) this.turned(row, files, state, started);
      },
    });
    row.process = process;
    this.tell();
    const start = (): Promise<unknown> => process.start().catch(() => undefined); // its state says why
    if (this.opening) this.line = this.line.then(start); else void start();
  }

  /** Secure mode, before a start and right after it: whether the files are still the ones with the yes. */
  private async changedSince(row: Row): Promise<string | undefined> {
    if (this.deps.trusts()) return undefined;
    const now = await readCode(row.dir);
    if (now && now.unsure === undefined && now.mark === this.yes(row.id)) return undefined;
    return this.another(row, 'Its files have changed, so it waits for a new yes.');
  }

  /** What the person gave it. A key that turns out to be unreadable only now is no reason to look again and again. */
  private async given(row: Row): Promise<SettingsForCode['values'] | string> {
    const got = await this.deps.settings?.code(row.id);
    if (!got?.needs.length) return got?.values ?? {};
    return this.needs(row).length ? this.another(row, refusal(row.id, 'needs', got.needs)) : `This cannot be read just now: ${got.needs.join(', ')}.`;
  }

  /** What the person gave it is another now: it starts again with that, if it may run. */
  restart(id: string): void {
    const row = this.rows.get(id);
    if (row && !row.removing) this.another(row, '');
  }

  /** This process does not start: the row looks again and makes another one. */
  private another(row: Row, why: string): string {
    row.again = true;
    this.see(row, 0);
    return why;
  }

  private turned(row: Row, files: CodeFiles, state: PluginRunState, started: boolean): void {
    if (started || state.status === 'failed') row.upAt = this.deps.now();
    if (started && state.offers) {
      row.offers = state.offers;
      const next = { run: files.run, offers: state.offers };
      const text = JSON.stringify(next);
      if (text.length > MAX_KEPT) this.deps.kv.delete(OFFERS, row.id);
      else if (JSON.stringify(this.deps.kv.get(OFFERS, row.id)) !== text) this.deps.kv.set(OFFERS, row.id, next, this.deps.now());
      void this.changedSince(row).catch(() => this.see(row, 0));
    }
    if (state.status === 'failed') {
      row.offers = undefined;
      this.see(row, this.quiet); // brokeAt
    }
    this.tell();
  }

  // ---- who may run ----

  private yes(id: string): string | undefined {
    const kept = this.deps.kv.get<{ mark?: unknown }>(YES, id);
    return isRecord(kept) && typeof kept.mark === 'string' ? kept.mark : undefined;
  }

  private hold(row: Row): Hold | undefined {
    if (row.removing || this.closed) return 'removed';
    if (this.deps.taken?.(row.id)) return 'taken';
    if (this.deps.paused().includes(row.id)) return 'paused';
    if (this.program === undefined) return 'unable';
    const needs = (): Hold | undefined => (this.needs(row).length ? 'needs' : undefined);
    if (this.deps.trusts()) return row.loop && row.loop.run === row.files?.run ? 'loop' : needs();
    if (row.files?.unsure !== undefined) return 'unsure';
    return row.files && row.files.mark === this.yes(row.id) ? needs() : 'waiting';
  }

  private refused(row: Row): string | undefined {
    const hold = this.hold(row);
    return hold && refusal(row.id, hold, hold === 'needs' ? this.needs(row) : []);
  }

  private needs(row: Row): readonly string[] { return this.deps.settings?.needs(row.id) ?? []; }
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });
