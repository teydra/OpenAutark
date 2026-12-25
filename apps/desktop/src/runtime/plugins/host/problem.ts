// Why a plugin's code failed, in words its author can act on: the file, the line, and what to write instead where Node's
// own message leaves that out. Runs in the plugin's process (host-main.ts), where the error still has its stack.
// Owns: reading an error into a Problem, and the slips of an author that would fail the same way at every start (Slip).
// Never: what happens after one (process.ts).

import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isRecord, type Problem } from './protocol.ts';

/** Something the author wrote that cannot work; the message says what to write. */
export class Slip extends Error {}

const MAX_MESSAGE = 800;
/** Syntax in TypeScript that needs a compiler, by the words of Node's message. */
const NEEDS_COMPILER: ReadonlyArray<[RegExp, string]> = [
  [/enum/i, 'TypeScript\'s "enum" does not run here. Write a plain object instead: const Color = { Red: \'red\', Blue: \'blue\' } as const'],
  [/parameter property/i, 'A constructor with "private", "public" or "readonly" before a parameter does not run here. Write the field in the class and set it in the constructor: this.name = name'],
  [/namespace|module/i, 'TypeScript\'s "namespace" does not run here. Write a plain object, or put the code in a file of its own and import it.'],
  [/import .*=|export .*=|import equals|export assignment/i, 'This form of import or export does not run here. Write: import x from \'…\' and export default …'],
];

/** The plugin's folder in every form a stack may name it: as given, as it really lies on the disk, and as an address. */
function formsOf(dir: string): string[] {
  const dirs = [dir];
  try { dirs.push(realpathSync.native(dir)); } catch { /* the folder is gone */ }
  const all = dirs.flatMap((at) => [at, at.replaceAll('\\', '/'), pathToFileURL(at).href]);
  return [...new Set(all)].sort((a, b) => b.length - a.length);
}

/** The first place in `text` that lies in the plugin's own files, not in a package it brought. */
export function placeIn(text: string, dir: string): Pick<Problem, 'file' | 'line'> {
  const forms = formsOf(dir);
  for (const line of text.split('\n')) {
    for (const form of forms) {
      const at = line.toLowerCase().indexOf(form.toLowerCase());
      if (at < 0) continue;
      const rest = /^[\\/](.+?):(\d+)(?::\d+)?(?:\)|\s|$)/.exec(line.slice(at + form.length));
      if (!rest) continue;
      const file = readable(rest[1], form).replaceAll('\\', '/').replace(/\?.*$/, '');
      if (/(^|\/)node_modules\//.test(file)) break;
      return { file, line: Number(rest[2]) };
    }
  }
  return {};
}

function readable(file: string, form: string): string {
  if (!form.startsWith('file:')) return file;
  try { return decodeURIComponent(file); } catch { return file; }
}

/** What went wrong, from whatever the plugin's code threw. */
export function problemOf(error: unknown, dir: string): Problem {
  if (!(error instanceof Error) && !(isRecord(error) && typeof error.message === 'string')) {
    return { message: `Its code threw ${typeof error === 'string' ? `"${error.slice(0, 300)}"` : shown(error)}.` };
  }
  const { code, message, stack } = error as { code?: unknown; message: string; stack?: unknown };
  const trace = typeof stack === 'string' ? stack : '';
  const place = placeIn(trace, dir);
  if (code === 'ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX') {
    const known = NEEDS_COMPILER.find(([word]) => word.test(message));
    return { message: known?.[1] ?? `This TypeScript needs a compiler and does not run here: ${short(message)}`, ...place };
  }
  if (code === 'ERR_INVALID_TYPESCRIPT_SYNTAX') return { message: `The code cannot be read: ${short(message)}`, ...place };
  if (code === 'ERR_MODULE_NOT_FOUND' || code === 'MODULE_NOT_FOUND') return missing(message, dir, place);
  if (error instanceof SyntaxError && !place.file) return unreadable(message, dir);
  return { message: short(message) || String((error as Error).name || 'Error'), ...place };
}

/** A sentence the author wrote for whoever asked (throw new Error('Which town?')), not a mistake in the code: it is told as it stands. */
export function isSaid(error: unknown): boolean {
  return error instanceof Error && error.name === 'Error' && !(error instanceof Slip) && error.message.trim() !== '' && (error as { code?: unknown }).code === undefined;
}

/** True when the code would fail the same way at every start: starting it again changes nothing. */
export function failsAlways(error: unknown): boolean {
  if (error instanceof Slip) return true;
  const { code, stack } = (isRecord(error) ? error : {}) as { code?: unknown; stack?: unknown };
  if (code === 'ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX' || code === 'ERR_INVALID_TYPESCRIPT_SYNTAX' || code === 'ERR_MODULE_NOT_FOUND') return true;
  return error instanceof SyntaxError && !/JSON\.parse|parseJSON/.test(String(stack));
}

/** Several lines of a message become the ones that say it. */
const short = (text: string): string => text.split('\n').map((line) => line.trim()).filter((line) => line && !/^[-^~`╭╰│·\s]+$/.test(line)).slice(0, 4).join(' ').slice(0, MAX_MESSAGE);

function shown(value: unknown): string {
  try { return (JSON.stringify(value) ?? String(value)).slice(0, 300); } catch { return typeof value; }
}

/** Node tells no file and no line for JavaScript it cannot read; its own TypeScript reader does, over the same text. */
function unreadable(message: string, dir: string): Problem {
  let files: string[] = [];
  try { files = readdirSync(dir).filter((name) => /\.[cm]?js$/.test(name)).slice(0, 50); } catch { /* the folder is gone */ }
  for (const name of files.sort((a, b) => Number(b.startsWith('plugin.')) - Number(a.startsWith('plugin.')))) {
    const file = path.join(dir, name);
    try { stripTypeScriptTypes(readFileSync(file, 'utf8'), { mode: 'strip', sourceUrl: file }); } catch (error) {
      if ((error as { code?: unknown }).code !== 'ERR_INVALID_TYPESCRIPT_SYNTAX') continue;
      const line = /:(\d+)\s*$/m.exec(String((error as Error).stack).split('\n')[0])?.[1];
      return { message: `The code cannot be read: ${short(message)}`, file: name, ...(line ? { line: Number(line) } : {}) };
    }
  }
  return { message: short(message) }; // a SyntaxError of its own work, for example JSON it could not read
}

/** An import that leads nowhere: which one, where it stands, and the ending it lacks. */
function missing(message: string, dir: string, place: Pick<Problem, 'file' | 'line'>): Problem {
  const [, wanted = '', from = ''] = /Cannot find (?:package|module) '([^']+)'(?: imported from (.+?))?\s*$/m.exec(message) ?? [];
  const own = path.isAbsolute(wanted) || /^\.{1,2}[\\/]/.test(wanted);
  const at = from ? inside(from.replace(/^['"]|['"]$/g, ''), dir) : place.file;
  const name = own ? path.basename(wanted) : wanted;
  const line = at ? lineWith(path.join(dir, at), name) ?? place.line : place.line;
  const where = { ...(at ? { file: at } : {}), ...(line ? { line } : {}) };
  if (!own) return { message: `The package "${wanted}" is not there. A plugin has everything that comes with Node; any other package has to lie in its folder, in node_modules.`, ...where };
  const ending = path.isAbsolute(wanted) ? endingOf(wanted) : undefined;
  if (ending) return { message: `The import of "${name}" lacks the ending of the file. Write "${name}${ending}".`, ...where };
  return { message: `The file "${name}" that it imports is not there.`, ...where };
}

function endingOf(wanted: string): string | undefined {
  try {
    const names = readdirSync(path.dirname(wanted));
    return ['.ts', '.js', '.mjs', '.cjs', '.mts', '.json'].find((ending) => names.includes(path.basename(wanted) + ending));
  } catch { return undefined; }
}

function inside(file: string, dir: string): string | undefined {
  for (const form of formsOf(dir)) {
    if (file.toLowerCase().startsWith(form.toLowerCase())) return readable(file.slice(form.length + 1), form).replaceAll('\\', '/');
  }
  return undefined;
}

function lineWith(file: string, name: string): number | undefined {
  try {
    const at = readFileSync(file, 'utf8').split('\n').findIndex((line) => line.includes(name) && /\b(import|from|require)\b/.test(line));
    return at < 0 ? undefined : at + 1;
  } catch { return undefined; }
}
