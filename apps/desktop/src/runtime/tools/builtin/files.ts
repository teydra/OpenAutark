// Workspace file and shell tools. files.write and shell.exec are direct for engines that bring no tools of their own
// (HTTP APIs, local models – tools/core-sets.ts) and reachable for every engine through tools.call – a CLI engine uses
// shell.exec for a linked PC's terminal or a command with a stored secret, and files.write for bytes or a large text from
// its script; files.write runs on this PC. A path is relative to the workspace or absolute anywhere on the PC – the data
// folder included. files.read, files.list and shell.exec are remote tools: with `device` (or an agent homed on another
// PC) that PC runs them (registry.ts, devices/tools.ts runRemoteTool), by the same path rule as this PC's own agents
// (readPath). shell.exec is offered in every mode (registry.ts: every tool in every mode; core-sets.ts BASE_CORE) and takes `env`, whose values may hold
// secret://<id> handles resolved at spawn (command.ts, secrets/handles.ts). A command without cwd runs in a split part's
// folder (ToolContext.split.cwd), else in the workspace (commandCwd). On Windows it runs in PowerShell itself
// (defaultShell: the engines' PowerShell 7 where found, else Windows PowerShell 5.1; the command as one -Command
// argument, UTF-8 out of and into programs, no progress records); macOS and Linux keep sh. A miss of files.read /
// files.list shows what is there (file-miss.ts missText); files.list counts the entries past its first 500.
// task_7ja3mcr6 (28.11.2026): files.delete (files-delete.ts) is the structured way to delete; shell.exec refuses a command
// whose recognizable recursive delete reaches a kept folder, or recursive search a browser profile, before it starts
// (files/shell-deletes.ts, shell-searches.ts) – a layer, no sandbox.
// Recognizable phone commands use phone.* instead (files/shell-phone.ts); Autark’s internal driver is not an agent shell.
// 08.12.2026: a .pdf that files.write is given as text (Markdown or an HTML page) is printed by the app (host.printPdf).
// 20.12.2026: shell.exec `commands` runs a list side by side or one after another (command-batch.ts); every command of it
// is checked as a single one (commandRefusal) before any starts.
// Owns: files.read, files.write, files.edit, files.list, shell.exec, the path rule (resolvePath) and the resource of a workspace
// path (workspaceResource: one spelling per file); isInside / realInside for the worktrees (git/).
// Never: lets a command run unbounded (timeout + output cap; killed on run abort).

import { spawn as nodeSpawn, type SpawnOptions } from '../../../host/child-process.ts';
import { realpathSync } from 'node:fs';
import { mkdir, open, readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ActionDescription, ToolContext, ToolDef } from '../types.ts';
import { failure, json, ownerKey, text } from '../types.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { keyedQueue } from '../../../shared/serial.ts';
import { clip, defineTool } from './util.ts';
import { runInBackground, stopBackground, toBackground, waitBackground, waitLine } from './background.ts';
import { commandAction, DEFAULT_BACKGROUND_SECONDS, DEFAULT_COMMAND_SECONDS, ENV_SCHEMA, MAX_BACKGROUND_SECONDS, MAX_COMMAND_SECONDS, runCommand, waitHeld } from './command.ts';
import { BATCH_HINT, BATCH_PROPERTIES, batchAction, batchFolders, batchRefusal, batchWire, runList, type ShellArgs } from './command-batch.ts';
import { searchTool } from './files-search.ts';
import { printPage, printsAsPdf } from '../../files/print-page.ts';
import { missText } from './file-miss.ts'; // B-080: a miss shows what is there
import { LINE_READ_BYTES, lineWindow } from './file-window.ts';
import { drainJobOutput, keepShellCommand, shellJobArgs, shellJobBroker, type ShellOwner } from '../../system/shell-job.ts';
import { pwshDir } from '../../engines/wf-shim.ts'; // B-080 wave 3: the engines' PowerShell 7
import { deleteTool, zonesFor } from './files-delete.ts'; // task_7ja3mcr6: files.delete and the kept folders
import { recursiveSearches, shellDeleteRefusal } from '../../files/shell-deletes.ts';
import { searchRefusal } from '../../files/shell-searches.ts';
import { refusalOf } from '../../files/delete-zones.ts';
import { undoTask, writeKeeping } from '../../files/undo.ts';
import { shellPhoneRefusal } from '../../files/shell-phone.ts';
import { gitLookup } from '../../git/itself.ts'; // 6.1.34: git itself, not its wrapper
import os from 'node:os';
import { isInside } from '../../system/paths.ts';

const MAX_READ = 256 * 1024;
const NO_COMMAND = 'Nothing ran: command says what to run, stop names a command of mine to end, or wait one to wait for.';
const PATH = { type: 'string', minLength: 1, maxLength: 1024 };
/** Entries one files.list answer shows; the rest is counted in its last line. */
export const LIST_ENTRIES = 500;
const outside = () => new WorkforceError('forbidden', 'Path is outside the folder.');
const notUtf8 = (file: string) => `${file} is not UTF-8 text (an older code page such as Windows-1252, UTF-16 or binary). I read and change it with a shell command that keeps its encoding – files.write would lose its characters.`;
/** 17.12.2026: changes of one file (its real path) take turns, read to write – two together kept only the later one. */
const inTurn = keyedQueue();

/** 16.12.2026: where old would match if spaces at the start and end of each line did not count – those real lines, numbered. Never applied. */
function nearMatch(body: string, old: string): string {
  const lines = body.split(/\r?\n/);
  const want = old.trim().split(/\r?\n/).map((line) => line.trim());
  const hits = lines.flatMap((_, i) => (want.every((line, j) => lines[i + j]?.trim() === line) ? [i] : []));
  if (hits.length !== 1) return '';
  const at = hits[0]!;
  return ` Only spaces differ from ${want.length > 1 ? `lines ${at + 1}-${at + want.length}` : `line ${at + 1}`}, which read (number: line):\n${lines.slice(at, at + want.length).map((line, j) => `${at + j + 1}: ${line}`).join('\n')}`;
}

/** 16.12.2026: body cut wherever old stands, a line break in old matching LF and CRLF alike: kept, hit, kept, …, kept. */
function cut(body: string, old: string): string[] {
  const flat = (value: string) => value.replace(/\r\n/g, '\n');
  const want = flat(old);
  const breaks = Array.from(body.matchAll(/\r\n/g), (hit, n) => hit.index - n); // where each CRLF stands in the flat text
  let passed = 0, at = 0;
  const back = (flatAt: number) => { while (breaks[passed]! < flatAt) passed++; return flatAt + passed; };
  const ends = flat(body).split(want).slice(0, -1).flatMap((piece) => [back(at += piece.length), back(at += want.length)]);
  return [0, ...ends].map((start, i) => body.slice(start, ends[i]));
}

/** A path as given: relative to the workspace, or absolute anywhere on this PC. */
export function resolvePath(ctx: Pick<ToolContext, 'services'>, given: string | undefined): string {
  return path.resolve(ctx.services.paths.workspace, given ?? '.');
}

/** Where a command runs: `cwd` as given (resolvePath); without one, a split part's own folder (its worktree), else the workspace. */
export function commandCwd(ctx: Pick<ToolContext, 'services' | 'split'>, given: string | undefined): string {
  const asked = given?.trim();
  return asked ? resolvePath(ctx, asked) : ctx.split?.cwd ?? resolvePath(ctx, undefined);
}

/** The real path of `target`: of its deepest existing ancestor, plus the parts that do not exist yet. */
async function realExisting(target: string): Promise<string> {
  const rest: string[] = [];
  let probe = target;
  for (;;) {
    try { return path.join(await realpath(probe), ...rest); } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') throw new WorkforceError('forbidden', 'This path cannot be checked (no access or a broken link).');
      const parent = path.dirname(probe);
      if (parent === probe) throw outside();
      rest.unshift(path.basename(probe));
      probe = parent;
    }
  }
}

/**
 * Resolves `relative` inside `root` with symlinks and junctions followed: a link inside the
 * workspace that points elsewhere counts as outside. Returns the real path; throws 'forbidden'.
 */
export async function realInside(root: string, relative: string | undefined): Promise<string> {
  const base = path.resolve(root);
  const target = path.resolve(base, relative ?? '.');
  if (!isInside(base, target)) throw outside();
  const realBase = await realpath(base).catch(() => base);
  const real = await realExisting(target);
  if (!isInside(realBase, real)) throw outside();
  return real;
}

/** The real path of a read (resolvePath, links followed) – one rule for this PC's agents and a linked PC's calls (B-080). */
export async function readPath(ctx: ToolContext, given: string | undefined): Promise<string> {
  const target = resolvePath(ctx, given);
  return realpath(target).catch(() => target);
}

/** realExisting for describe() (sync): the same walk with the same native realpath. */
function realExistingSync(target: string): string {
  const rest: string[] = [];
  let probe = target;
  for (;;) {
    try { return path.join(realpathSync.native(probe), ...rest); } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      const parent = path.dirname(probe);
      if ((code !== 'ENOENT' && code !== 'ENOTDIR') || parent === probe) throw error;
      rest.unshift(path.basename(probe));
      probe = parent;
    }
  }
}

/**
 * The resource of a workspace path: its real path relative to the real workspace root,
 * '/'-separated ('.' = the root). './a', 'b/../a', an absolute path into the workspace and a link
 * to the file all give one spelling, so the journal names one file one way. A path outside the
 * workspace, or one that cannot be checked, keeps its spelling.
 */
export function workspaceResource(root: string, relative: string | undefined): string {
  const given = relative ?? '.';
  try {
    const base = path.resolve(root);
    let realBase = base;
    try { realBase = realpathSync.native(base); } catch { /* not created yet: as written */ }
    const real = realExistingSync(path.resolve(base, given));
    if (!isInside(realBase, real)) return given;
    return path.relative(realBase, real).split(path.sep).join('/') || '.';
  } catch {
    return given;
  }
}

/** What a read asks for: its summary and the workspace resource of the path (on another PC the registry adds its name). */
function readAction(ctx: ToolContext, summary: string, given: string | undefined): ActionDescription {
  return { summary, resource: workspaceResource(ctx.services.paths.workspace, given), reversible: true, external: false };
}

export type ShellSpawn = (command: string, options: { cwd: string; signal: AbortSignal; env?: NodeJS.ProcessEnv; /** Ends the command and all below it (on a phone, system/phone-programs.ts), `gone`: what it left behind; default: its process group. */ killTree?: (pid: number, gone?: boolean) => void; owner?: ShellOwner }) => {
  readonly pid?: number;
  stdout: NodeJS.ReadableStream | null; stderr: NodeJS.ReadableStream | null;
  on(event: 'close', listener: (code: number | null, signal?: NodeJS.Signals | null) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  kill(): boolean;
};

/** B-080: what every Windows command starts with – no progress records, UTF-8 out of and into native programs. */
export const WINDOWS_PREAMBLE = "$ProgressPreference='SilentlyContinue'; [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); $OutputEncoding=[Console]::OutputEncoding";

/**
 * B-080 wave 3 (live 09.11.2026: a command that did not parse stopped the preamble too, and its ParserError came back in
 * the OEM code page – "nicht zul�ssig"): the command as it runs after the preamble – its text travels as UTF-16 base64
 * (no quoting on the way), is parsed by [ScriptBlock]::Create once the preamble ran (a parse error comes back UTF-8 and
 * the call exits 1) and runs dot-sourced in the script's own scope. The line after it keeps -Command's exit rule: a last
 * statement that failed (a native program's non-zero exit, Write-Error) exits 1; `exit N` exits N.
 */
export function windowsScript(command: string): string {
  const encoded = Buffer.from(command, 'utf16le').toString('base64');
  return `. ([ScriptBlock]::Create([ScriptBlock]::Create([Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('${encoded}'))).ToString() + "\`n\`nif (-not \`$?) { exit 1 }"))`;
}

/**
 * B-080: how Windows runs a command – PowerShell itself, the command as one -Command argument (no cmd.exe in between, no
 * -EncodedCommand: its errors would come back as CLIXML), UTF-8 output and no progress records first; and
 * $OutputEncoding UTF-8 too, so text piped into a program ('Grüße' | python -, '<json>' | wf call … -) keeps its
 * letters (5.1's default there is ASCII: "Gr??e"). B-080 wave 3: PowerShell 7 (pwsh.exe, engines/wf-shim.ts pwshDir of
 * `env`) where it is found, as the engines have it; Windows PowerShell 5.1 otherwise; then gitLookup, the command as windowsScript.
 */
export function windowsShell(command: string, env: NodeJS.ProcessEnv = process.env): { file: string; args: string[] } {
  const pwsh = pwshDir(env);
  return {
    file: pwsh ? path.win32.join(pwsh, 'pwsh.exe') : path.win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', `${WINDOWS_PREAMBLE}\n${gitLookup(env)}${windowsScript(command)}`],
  };
}

export const defaultShell = (command: string, options: Parameters<ShellSpawn>[1]) => {
  const win = process.platform === 'win32';
  const spawnOptions: SpawnOptions = { cwd: options.cwd, env: options.env, windowsHide: true, detached: !win, stdio: ['ignore', 'pipe', 'pipe'] };
  const powershell = win ? windowsShell(command, options.env) : undefined;
  const broker = powershell ? shellJobBroker() : undefined;
  const child = powershell
    ? broker ? nodeSpawn(broker, shellJobArgs(powershell.file, powershell.args), { ...spawnOptions, stdio: ['pipe', 'pipe', 'pipe'] })
      : nodeSpawn(powershell.file, powershell.args, spawnOptions)
    : nodeSpawn(command, { ...spawnOptions, shell: true });
  keepShellCommand(child, options.owner);
  if (broker) drainJobOutput(child);
  const kill = () => {
    if (broker) {
      // Kill only the handle-owning process. On timeout/cancel the kernel takes down its job.
      child.kill();
    } else if (win && child.pid) {
      // Compatibility for source runs and old/missing broker resources: don't target a PID after its exit.
      if (child.exitCode !== null || child.signalCode !== null) return;
      nodeSpawn(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => { child.kill(); });
    } else if (options.killTree && child.pid) {
      options.killTree(child.pid, child.exitCode !== null || child.signalCode !== null);
    } else {
      try { if (child.pid) process.kill(-child.pid, 'SIGKILL'); else child.kill('SIGKILL'); } catch { child.kill('SIGKILL'); }
    }
  };
  options.signal.addEventListener('abort', kill, { once: true });
  child.once('close', () => options.signal.removeEventListener('abort', kill));
  child.once('error', () => options.signal.removeEventListener('abort', kill));
  if (options.signal.aborted) kill();
  return child;
};

/** The resource of a shell command: its text (whitespace folded, clipped) and the working folder. */
function shellResource(command: string, cwd: string | undefined): string {
  return `${clip(command.trim().replace(/\s+/g, ' '), 300)}@${cwd?.trim() || '.'}`;
}

/** Why a command does not start (a phone command, a kept folder's recursive delete, a browser profile's recursive search), else undefined. */
function commandRefusal(ctx: ToolContext, command: string, cwd: string, env: Record<string, string> | undefined): string | undefined {
  const phone = shellPhoneRefusal(command, ctx.agent?.id);
  if (phone) return phone;
  // task_7ja3mcr6: a recognizable recursive delete that reaches a kept folder does not start (files/shell-deletes.ts)
  // task 3.4.8: a recognizable recursive search that would walk into a browser profile does not start either (files/shell-searches.ts)
  const scope = { platform: process.platform, cwd, env: { ...process.env, ...env }, home: os.homedir() };
  try { return shellDeleteRefusal(command, scope, zonesFor(ctx)) ?? searchRefusal(recursiveSearches(command, scope), scope); } catch { return undefined; } // a layer, not a gate: when the zones cannot be known the command runs as before
}

export function fileTools(deps: { shell?: ShellSpawn } = {}): ToolDef[] {
  const shell = deps.shell ?? defaultShell;

  const readFileTool = defineTool<{ path: string; maxBytes?: number; fromLine?: number; lines?: number }>({
    name: 'files.read',
    description: 'Reads a text file anywhere on the PC in windows of whole lines. The last line says which lines came and where I go on. With device it reads on a linked PC.',
    inputSchema: {
      type: 'object',
      properties: { path: PATH, maxBytes: { type: 'integer', minimum: 1, maximum: MAX_READ, description: 'Default 256 KB.' }, fromLine: { type: 'integer', minimum: 1 }, lines: { type: 'integer', minimum: 1 } },
      required: ['path'], additionalProperties: false,
    },
    category: 'read', remote: true,
    needs: { gate: 'read', files: ['path'] },
    describe: (args, ctx) => readAction(ctx, `Read ${args.path}`, args.path),
    async run(args, ctx) {
      const file = await readPath(ctx, args.path);
      const info = await stat(file).catch(() => undefined);
      if (!info?.isFile()) return failure(await missText(ctx, args.path, file)); // B-080: what is there (a folder: its listing)
      // Only the bytes needed are read: the start (maxBytes, default MAX_READ), or up to LINE_READ_BYTES for lines
      // further down – a big file (or one a linked PC asks for) never fills memory. B-048: lines in windows (file-window.ts).
      const limit = args.fromLine !== undefined && args.fromLine > 1 ? LINE_READ_BYTES : (args.maxBytes ?? MAX_READ);
      const handle = await open(file, 'r');
      let body: string;
      try {
        const buffer = Buffer.alloc(Math.min(limit, info.size));
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
        // 16.12.2026: other bytes are refused, not handed back garbled (written back they would be lost); a character cut at the window's end is left out
        try { body = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer.subarray(0, bytesRead), { stream: bytesRead < info.size }); } catch { return failure(notUtf8(file)); }
      } finally { await handle.close(); }
      return text(lineWindow(body, args, { size: info.size, readBytes: Math.min(limit, info.size) }));
    },
  });
  // A command line ends at 32,767 characters (os error 206), so files.write takes bytes too – base64 or a whole data: URL.
  const writeFileTool = defineTool<{ path: string; content: string; append?: boolean; base64?: boolean }>({
    name: 'files.write',
    description: 'Creates, overwrites or appends to a file anywhere on this PC, as text or bytes. Folders are created, and no command-line limit applies, so it is also the way to save a long script. What it overwrites, files.undo puts back for 7 days. It writes on the PC I work on; files.send takes a file on to a linked one. A .pdf path with Markdown or a whole HTML page as content is printed to an A4 PDF (letters, forms): nothing is loaded from outside, so styles go inline and pictures and fonts as data: URLs, and <link> and <iframe> are left out; a fragment without <html> is read as Markdown.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', minLength: 1 }, content: { type: 'string', maxLength: 20_000_000, description: 'With base64: base64 or a whole data: URL.' }, append: { type: 'boolean' }, base64: { type: 'boolean' } },
      required: ['path', 'content'], additionalProperties: false,
    },
    category: 'write_local',
    needs: { gate: 'write', files: ['path'] },
    describe: (args) => ({ summary: `Write ${args.path}`, external: false }),
    async run(args, ctx) {
      // 17.12.2026: a data URL not marked ;base64 holds text; decoded as base64 it replaced the file with unrelated bytes
      if (args.base64 && /^data:(?![^,]*;base64,)[^,]*,/i.test(args.content)) return failure('Nothing was written: this data URL has no ;base64 marker, so it holds text. I send that text itself, without base64.');
      const file = resolvePath(ctx, args.path);
      // 16.12.2026: Buffer drops what it cannot decode, so a cut-off paste would replace the file with a fragment
      const code = args.base64 ? args.content.replace(/^data:[^,]*,/, '').replace(/\s+/g, '') : '';
      if (!/^[\w+/-]*={0,2}$/.test(code) || (code.endsWith('=') ? code.length % 4 !== 0 : code.length % 4 === 1)) return failure('Nothing was written: content is not complete base64 (cut off, or other characters in it). I send it whole.');
      let data: string | Uint8Array = args.base64 ? Buffer.from(code, 'base64') : args.content;
      const printed = printsAsPdf(file, args.content, args.base64);
      if (printed) {
        if (args.append) return failure('A PDF cannot be appended to: I write the whole document in one call.');
        const { host } = ctx.services;
        if (!host.printPdf) return failure('No PDF was written: this Autark runs without its window, so it cannot print here. An agent on a PC with the desktop app can make the PDF; otherwise I hand over .docx or .md and say so.');
        data = await host.printPdf(printPage(args.content, path.basename(file).replace(/\.pdf$/i, '')));
      }
      return inTurn(await readPath(ctx, args.path), async () => {
        await mkdir(path.dirname(file), { recursive: true });
        // 16.12.2026: the old version first, for files.undo (files/undo.ts); a skipped copy is said
        const kept = await writeKeeping(ctx.services.paths.data, ctx.taskId, file, () => refusalOf(file, zonesFor(ctx)),
          () => writeFile(file, data, { ...(typeof data === 'string' ? { encoding: 'utf8' as const } : {}), flag: args.append ? 'a' : 'w' }));
        const pages = printed ? Buffer.from(data as Uint8Array).toString('latin1').match(/\/Type\s*\/Page\b/g)?.length : undefined; // a letter that spills over is seen
        return json({ ok: true, path: file, bytes: typeof data === 'string' ? Buffer.byteLength(data) : data.length, ...(pages ? { pages } : {}), ...(kept ? { undo: kept } : {}) });
      });
    },
  });

  // 16.12.2026: one exact text changed in place, so an engine without its own edit tool need not rewrite a whole file.
  type Change = { old: string; new: string; all?: boolean };
  const CHANGE = { old: { type: 'string', minLength: 1 }, new: { type: 'string' }, all: { type: 'boolean' } };
  const editFileTool = defineTool<{ path: string; old?: string; new?: string; all?: boolean; edits?: Change[] }>({
    name: 'files.edit',
    description: 'Replaces an exact text in a file on this PC. old must stand there exactly once, else nothing changes and the answer says how often it was found; with all, every occurrence is replaced. Several changes go as edits, applied in order; if one fails, nothing is written. The file keeps its line endings, and files.undo puts the old state back for 7 days. It changes files on the PC I work on; on a linked one, a command through shell.exec with device does it.',
    inputSchema: {
      type: 'object',
      properties: { path: PATH, ...CHANGE, all: { ...CHANGE.all, description: 'true: every occurrence.' }, edits: { type: 'array', minItems: 1, maxItems: 100, description: 'In place of old and new: several changes, in order.', items: { type: 'object', properties: CHANGE, required: ['old', 'new'], additionalProperties: false } } },
      required: ['path'], additionalProperties: false,
    },
    category: 'write_local',
    needs: { gate: 'write', files: ['path'] },
    describe: (args) => ({ summary: `Edit ${args.path}`, external: false }),
    async run(args, ctx) {
      // 17.12.2026: beside edits, old/new/all were dropped without a word and the answer still said ok
      if (args.edits && (args.old !== undefined || args.new !== undefined || args.all)) return failure('No change: I give old and new, or edits, not both (all goes inside its edit).');
      const changes = args.edits ?? [{ old: args.old!, new: args.new!, all: args.all }];
      if (changes.some((change) => typeof change.old !== 'string' || typeof change.new !== 'string')) return failure('No change: I give old and new, or edits.');
      const file = resolvePath(ctx, args.path);
      return inTurn(await readPath(ctx, args.path), async () => {
        const raw = await readFile(file).catch(() => undefined);
        if (!raw) return failure(await missText(ctx, args.path, file));
        const before = raw.toString('utf8'); // a BOM stays as U+FEFF and is written back
        if (!Buffer.from(before, 'utf8').equals(raw)) return failure(`No change: ${notUtf8(file)}`);
        const eol = before.includes('\r\n') ? '\r\n' : before.includes('\n') ? '\n' : undefined; // new lines end as the file's do
        let after = before;
        let replaced = 0;
        for (const [i, change] of changes.entries()) { // all on the text in memory, written once: one failure writes nothing
          const which = args.edits && changes.length > 1 ? `edit ${i + 1} of ${changes.length}: ` : '';
          if (change.old === change.new) return failure(`No change: ${which}old and new are the same.`);
          const next = eol ? change.new.replace(/\r?\n/g, eol) : change.new;
          const parts = cut(after, change.old);
          const found = parts.length >> 1;
          if (!found) return failure(`No change: ${which}old was not found in ${file}. I read the file and copy old exactly, spaces and line breaks included.${nearMatch(after, change.old)}`);
          const lf = after.replace(/\r\n/g, '\n'), want = change.old.replace(/\r\n/g, '\n');
          if (!change.all && lf.indexOf(want) !== lf.lastIndexOf(want)) return failure(`No change: ${which}old was found ${found > 1 ? `${found} times` : 'at two overlapping places'} in ${file}. I give a longer old that appears once, or all: true.`); // two starts, also overlapping ones
          after = parts.map((part, j) => (j % 2 ? next : part)).join('');
          replaced += found;
        }
        const kept = await writeKeeping(ctx.services.paths.data, ctx.taskId, file, () => refusalOf(file, zonesFor(ctx)), () => writeFile(file, after, 'utf8')); // as files.write
        return json({ ok: true, path: file, replaced, ...(kept ? { undo: kept } : {}) });
      });
    },
  });

  const listDir = defineTool<{ path?: string }>({
    name: 'files.list',
    description: 'Lists a folder anywhere on the PC; past 500 entries the rest is counted. With device it lists on a linked PC.',
    inputSchema: { type: 'object', properties: { path: { type: 'string', maxLength: 1024, description: 'Default the workspace.' } }, additionalProperties: false },
    category: 'read', remote: true,
    needs: { gate: 'read', files: ['path'] },
    describe: (args, ctx) => readAction(ctx, `List ${args.path ?? '.'}`, args.path),
    async run(args, ctx) {
      const dir = await readPath(ctx, args.path);
      const entries = await readdir(dir, { withFileTypes: true }).catch(() => undefined);
      if (!entries) return failure(await missText(ctx, args.path ?? '.', dir, 'folder')); // B-080: the nearest folder's listing
      const lines = entries.slice(0, LIST_ENTRIES).map((entry) => `${entry.isDirectory() ? 'dir ' : 'file'} ${entry.name}`);
      const rest = entries.length - lines.length; // B-089: what is not shown is said, with the call that finds it
      if (rest > 0) lines.push(`[${LIST_ENTRIES} of ${entries.length} entries shown; ${rest} more are in this folder – files.search with a part of a name and this path finds them.]`);
      return text(lines.length ? lines.join('\n') : '(empty)');
    },
  });

  const shellExec = defineTool<ShellArgs>({
    name: 'shell.exec',
    shape: (args) => { // an empty command beside stop or wait is none
      if (args.command !== '' || !(args.stop || args.wait)) return args;
      const { command: _none, ...rest } = args;
      return rest;
    },
    description: 'Runs a shell command on this PC or a linked one and returns its output. Windows: PowerShell (7 where installed, else 5.1); a step that needs the one before follows "&&" (not in 5.1), because after ";" an earlier failure still ends as exit 0; cmd syntax: cmd /c "…". Output is capped: long output into a file, then I read the part I need. Past the time its kind gets (search 30 s, build or test 5 min, most others 2 min) a command runs on, and the call answers "Timeout reached" with its output so far: background, wait or stop, my choice. What a command deletes is gone for good; files.delete can use the Recycle Bin and shows first what would go. A process I did not start may be someone\'s work, so I end only my own, by PID. With a shell of my own, this one is for a linked PC or a stored secret. ' + BATCH_HINT,
    inputSchema: {
      type: 'object',
      properties: {
        command: { type: 'string', minLength: 1, maxLength: 8000, description: 'Up to 8,000 characters; a longer script goes into a file. Not needed with stop or wait.' },
        ...BATCH_PROPERTIES,
        why: { type: 'string', maxLength: 200, description: 'What it does, one sentence for the person in their language, e.g. "Runs the tests of the login page". They read it when the app asks them first and while I wait.' },
        cwd: { type: 'string', description: 'Default the workspace; in a split part, its own folder.' },
        timeoutSeconds: { type: 'integer', minimum: 1, maximum: MAX_BACKGROUND_SECONDS, description: `Stops the command after this long, at most ${MAX_COMMAND_SECONDS} (background ${MAX_BACKGROUND_SECONDS}). Without it ${DEFAULT_COMMAND_SECONDS} (background ${DEFAULT_BACKGROUND_SECONDS}), and a command still working then goes on, up to that most.` }, env: { ...ENV_SCHEMA },
        background: { type: 'boolean', description: 'true: runs without me. Returns at once with an id and a log file; I do other work or end my turn. Its exit code and last lines bring me back when it ends, a part of me too; so does a word after 5 min without a sign of work, which stops nothing. For whatever takes minutes – builds, test runs, checks on GitHub – and for servers. With wait it takes over a command that already runs.' },
        stop: { type: 'string', maxLength: 40, description: 'Ends a command of mine, by its id: a background one, or one a "Timeout reached" answer named.' },
        wait: { type: 'string', maxLength: 40, description: 'The id of a background command of mine, or one a "Timeout reached" answer named: I stay until its result, for a short rest. With background: true it runs on without me instead.' },
        seconds: { type: 'integer', minimum: 1, maximum: MAX_COMMAND_SECONDS, description: 'With wait: how long I stay; default the same time again, 2 min for a background command. 5 min without a sign of work end the stay early. Nothing else of mine moves meanwhile.' },
      },
      additionalProperties: false,
    },
    category: 'write_system', remote: true, waitsOn: 'screen', wire: batchWire,
    // commands, and write for each folder it runs in (as given: the call's cwd, each listed command's); the step is its command, folder and list
    refusedNow: (ctx, args) => (args.commands !== undefined ? batchRefusal(args, ctx.agent?.id) : args.command || args.stop || args.wait ? shellPhoneRefusal(args.command ?? '', ctx.agent?.id) : NO_COMMAND), // a rule, not a permission: refused before the gate asks anyone (S11, 10.12.2026)
    needs: { gate: 'commands', effect: ['command', 'cwd', 'commands'], more: (args) => batchFolders(args).map((cwd) => ({ capability: 'write', path: cwd })) },
    describe: (args, ctx) => commandAction(ctx, args.commands?.length ? batchAction(args, shellResource) : { summary: args.stop ? `Stop command ${clip(args.stop, 40)}` : args.wait ? waitLine(args.wait, ownerKey(ctx), args.background) : `Run: ${clip(args.command ?? '', 200)}`, resource: shellResource(args.command ?? '', args.cwd), reversible: false, external: false, ask: { detail: args.command ?? (args.stop ? `stop ${args.stop}` : `wait ${args.wait ?? ''}`), ...(args.why ? { why: args.why } : {}) } }, args.env),
    async run(args, ctx) {
      if (args.commands !== undefined) return runList(shell, ctx, args, { cwd: (given) => commandCwd(ctx, given), refusal: (command, cwd) => commandRefusal(ctx, command, cwd, args.env) });
      if (args.stop) return stopBackground(args.stop, ownerKey(ctx), ctx.split?.splitId) ? text(`Stopped ${args.stop}.`) : failure(`No command ${args.stop} of mine runs now.`);
      const away = args.background && (ctx.fromPc || ctx.fromCompany !== undefined || !ctx.agent?.id) ? failure(ctx.fromCompany === undefined ? 'A background command runs on its agent\'s own PC; run it there or without background.' : 'A background command runs in its agent\'s own company. Here it runs without background: past its time it goes on under an id, and wait and stop reach it in this company.') : undefined;
      if (args.wait) return args.background ? away ?? toBackground(args.wait, ctx, args.timeoutSeconds) : (await waitBackground(args.wait, ctx, args.seconds)) ?? waitHeld(args.wait, ctx, args.seconds);
      const { command } = args;
      if (!command) return failure(NO_COMMAND);
      const cwd = commandCwd(ctx, args.cwd);
      const refused = commandRefusal(ctx, command, cwd, args.env);
      if (refused) return failure(refused);
      const input = { command, cwd, timeoutSeconds: args.timeoutSeconds, env: args.env, why: args.why };
      if (ctx.look) return runCommand(shell, ctx, ctx.look.output ? { ...input, timeoutSeconds: args.timeoutSeconds ?? MAX_BACKGROUND_SECONDS, log: ctx.look.output } : input); // a wait's source
      return args.background ? away ?? runInBackground(shell, ctx, input) : runCommand(shell, ctx, { ...input, soft: true });
    },
  });

  const undoTool = defineTool<{ task?: string }>({
    name: 'files.undo',
    description: "Puts back the files a task changed through files.write or files.edit. They return as they were before the task first touched them; that state is kept 7 days. It knows only those two tools: what a shell command, git or my engine's own file tools changed is not kept here.",
    inputSchema: { type: 'object', properties: { task: { type: 'string', maxLength: 128, description: 'Default this task.' } }, additionalProperties: false },
    category: 'write_local',
    needs: { gate: 'write' },
    describe: (args) => ({ summary: `Undo file changes of ${args.task ?? 'this task'}`, external: false }),
    async run(args, ctx) {
      const task = args.task ?? ctx.taskId;
      if (!task) return failure('This call belongs to no task: task names one.');
      const result = await undoTask(ctx.services.paths.data, task);
      return result.ok ? text(result.text) : failure(result.text);
    },
  });

  return [readFileTool, writeFileTool, editFileTool, listDir, shellExec, deleteTool, undoTool, searchTool({ resolve: readPath })];
}

