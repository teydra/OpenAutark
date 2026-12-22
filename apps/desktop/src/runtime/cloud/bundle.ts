// 2.1.87 (zero-setup cloud PC): the folder a Claude Code cloud session is started from – `claude --cloud` uploads it as a
// git repository (at most 100 MB) and brings its files back after the VM was reclaimed. It carries the headless runtime
// as it is, so the VM's own Node 22 runs it with nothing downloaded or installed, and .claude/settings.json with a
// SessionStart hook (resources/cloud/session-start.sh) that Claude Code runs in the background at the session's start
// and on every resume: it starts the runtime once, keeps its data on the VM's disk outside the repository, and joins with
// the code in autark/join only when that data is gone.
//   <out>/.claude/settings.json    the hook
//   <out>/autark/session-start.sh  the hook's script
//   <out>/autark/runtime/          app/runtime-cli.mjs, app/build.json, resources/, node_modules/ (pdf.js), package.json
//   <out>/autark/relay, join       one line each, only when given
// Files are copied by reading and writing them, so the source may lie inside the desktop app's asar archive.
// Owns: what goes into the folder and its checks. Never: makes the git repository or starts a session (the caller does,
// through host/child-process.ts), prints or logs the join code.

import { chmod, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { readInvite } from '../../shared/company/invite.ts';
import { relayAddress } from '../../shared/model/relay.ts';

/** What `claude --cloud` uploads at most. */
export const BUNDLE_LIMIT = 100 * 1024 * 1024;
/** The hook's command: Claude Code sets CLAUDE_PROJECT_DIR to the repository's folder on the VM. */
export const HOOK_COMMAND = 'sh "$CLAUDE_PROJECT_DIR/autark/session-start.sh"';
/** Seconds; the hook is async (never holds the session's start), and its own wait for the runtime ends after 30 s. */
export const HOOK_TIMEOUT = 120;
/** What the runtime imports of pdfjs-dist – scripts/runtime-tarball.mjs takes the same files (the package is 35 MB). */
const PDFJS_FILES = ['package.json', 'LICENSE', 'legacy/build/pdf.mjs', 'legacy/build/pdf.worker.mjs'];

export interface CloudBundleInput {
  /** The folder to write; made if missing. Only autark/ in it is replaced and our hook added to .claude/settings.json (a .git stays). */
  out: string;
  /** The built app's root: app/runtime-cli.mjs and app/build.json – the desktop app's root or an unpacked runtime tarball. */
  source: string;
  /** Default <source>/resources (it holds cloud/session-start.sh). */
  resources?: string;
  /** node_modules with pdfjs-dist and @thednp/dommatrix; default <source>/node_modules. */
  modules?: string;
  /** The meeting server there (wss://…, or 'off'); absent: the runtime's default (settings.devices.relay). */
  relay?: string;
  /** A join code (devices.invite) for the first start; absent: the PC starts only while its data is still on the VM. */
  join?: string;
}

export interface CloudBundle {
  out: string;
  /** Every file written, relative to out with '/' (sorted). */
  files: string[];
  bytes: number;
}

/** The SessionStart entry of .claude/settings.json. */
export function hookSettings(): { hooks: { SessionStart: Array<{ hooks: Array<Record<string, unknown>> }> } } {
  return { hooks: { SessionStart: [{ hooks: [{ type: 'command', command: HOOK_COMMAND, async: true, timeout: HOOK_TIMEOUT }] }] } };
}

/**
 * The folder's .claude/settings.json with our hook: a file that is there keeps everything else (other hooks, permissions),
 * and our entry stands once however often the bundle is made. One that is not a JSON object is refused, never overwritten.
 */
function withHook(text: string | undefined, file: string): Record<string, unknown> {
  let settings: Record<string, unknown> = {};
  if (text !== undefined) {
    let parsed: unknown;
    try { parsed = JSON.parse(text); } catch { parsed = undefined; }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`${file} is not a JSON object: the bundle adds its hook to the Claude Code settings there – fix or remove that file.`);
    }
    settings = parsed as Record<string, unknown>;
  }
  const hooks = settings.hooks && typeof settings.hooks === 'object' && !Array.isArray(settings.hooks) ? { ...settings.hooks as Record<string, unknown> } : {};
  const others = Array.isArray(hooks.SessionStart) ? hooks.SessionStart.filter((entry) => !JSON.stringify(entry).includes('autark/session-start.sh')) : [];
  hooks.SessionStart = [...others, ...hookSettings().hooks.SessionStart];
  return { ...settings, hooks };
}

/** A code the runtime's join reads as it is (remote/headless-join.ts): one line, the full AJ1 form with a valid Company ID. */
function wholeInvite(code: string): boolean {
  if (/\s/.test(code)) return false;
  try { readInvite(code); return true; } catch { return false; }
}

/** Copies a file or a folder tree by content (asar-safe), following links; returns the files written. */
async function copyTree(from: string, to: string): Promise<string[]> {
  const info = await stat(from);
  if (!info.isDirectory()) {
    await mkdir(path.dirname(to), { recursive: true });
    await writeFile(to, await readFile(from));
    return [to];
  }
  await mkdir(to, { recursive: true });
  const written: string[] = [];
  for (const name of (await readdir(from)).sort()) written.push(...await copyTree(path.join(from, name), path.join(to, name)));
  return written;
}

export async function makeCloudBundle(input: CloudBundleInput): Promise<CloudBundle> {
  const relayText = input.relay?.trim() || undefined;
  const relay = relayText === 'off' ? 'off' : relayText && relayAddress(relayText);
  if (relayText && !relay) throw new Error('The meeting server must be a wss:// address (or off).');
  const join = input.join?.trim() || undefined;
  if (join && !wholeInvite(join)) throw new Error('The join code is not a whole join code from Settings › Devices.');
  const out = path.resolve(input.out);
  const source = path.resolve(input.source);
  const resources = path.resolve(input.resources ?? path.join(source, 'resources'));
  const modules = path.resolve(input.modules ?? path.join(source, 'node_modules'));
  const hook = path.join(resources, 'cloud', 'session-start.sh');
  // Everything copied is checked before autark/ goes, so a rerun with a module missing keeps the bundle that was there.
  for (const needed of [path.join(source, 'app', 'runtime-cli.mjs'), path.join(source, 'app', 'build.json'), hook,
    ...PDFJS_FILES.map((file) => path.join(modules, 'pdfjs-dist', file)), path.join(modules, '@thednp', 'dommatrix')]) {
    await stat(needed).catch(() => { throw new Error(`${needed} is missing: the bundle needs a built runtime (node scripts/build.mjs).`); });
  }
  const version = (JSON.parse(await readFile(path.join(source, 'app', 'build.json'), 'utf8')) as { version?: string }).version ?? 'dev';
  const settingsFile = path.join(out, '.claude', 'settings.json');
  const settings = withHook(await readFile(settingsFile, 'utf8').catch(() => undefined), settingsFile);

  const autark = path.join(out, 'autark');
  const runtime = path.join(autark, 'runtime');
  await rm(autark, { recursive: true, force: true });
  const written: string[] = [];
  for (const file of ['runtime-cli.mjs', 'runtime-cli.mjs.LEGAL.txt', 'build.json']) {
    const from = path.join(source, 'app', file);
    if (file.endsWith('.txt') && !(await stat(from).catch(() => undefined))) continue;
    written.push(...await copyTree(from, path.join(runtime, 'app', file)));
  }
  written.push(...await copyTree(resources, path.join(runtime, 'resources')));
  for (const file of PDFJS_FILES) written.push(...await copyTree(path.join(modules, 'pdfjs-dist', file), path.join(runtime, 'node_modules', 'pdfjs-dist', file)));
  written.push(...await copyTree(path.join(modules, '@thednp', 'dommatrix'), path.join(runtime, 'node_modules', '@thednp', 'dommatrix')));
  const put = async (file: string, text: string, mode = 0o644) => {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, text, { mode });
    await chmod(file, mode);
    written.push(file);
  };
  await put(path.join(runtime, 'package.json'), `${JSON.stringify({ name: 'autark-runtime', version, private: true, engines: { node: '>=22.16' } }, null, 2)}\n`);
  await put(path.join(autark, 'session-start.sh'), (await readFile(hook, 'utf8')).replaceAll('\r\n', '\n'), 0o755); // sh reads a CR as part of the word
  await put(path.join(autark, '.gitattributes'), '* -text\n'); // a Windows checkout of the bundle never turns the script into CRLF
  if (relay) await put(path.join(autark, 'relay'), `${relay}\n`);
  if (join) await put(path.join(autark, 'join'), `${join}\n`, 0o600);
  await put(settingsFile, `${JSON.stringify(settings, null, 2)}\n`);

  let bytes = 0;
  for (const file of written) bytes += (await stat(file)).size;
  if (bytes >= BUNDLE_LIMIT) throw new Error(`The cloud bundle is ${Math.round(bytes / 1048576)} MB; claude --cloud takes at most 100 MB.`);
  const files = written.map((file) => path.relative(out, file).split(path.sep).join('/')).sort();
  return { out, files, bytes };
}
