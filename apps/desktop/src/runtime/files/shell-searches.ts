// The search guard of shell.exec (task 3.4.8, after the doctor's-date trial of 9.12.2026: a recursive `grep -r` / `find` from
// the home folder walked into ~/.mozilla and printed a Firefox profile's cookies and site storage, though the standard text
// says "a search across their home I run with files.search, which skips them"). Sibling of the delete guard: shell-deletes.ts
// reads the command as the shell would and hands every recognizable recursive search here as the folders it starts in
// (`searchRoots`); `searchRefusal` stops the command when one of them holds a browser profile (browserProfiles() in
// delete-zones.ts – their one home) and points to files.search, which never enters hidden folders or app data.
// Recognized: sh grep/egrep/fgrep/zgrep -r|-R|--recursive, rg, ag, ack, fd, find (rg, ag, fd skip dot folders unless --hidden/-u); PowerShell Get-ChildItem|gci|ls|dir -Recurse
// (read in shell-deletes.ts; it skips AppData without -Force); cmd findstr /s, dir /s (strict: not known to skip hidden folders). A search that starts inside a profile is a deliberate look (the task is
// about that browser) and passes, as does one in a folder that holds none (~/Documents, the workspace). Excludes are not parsed.
// A layer, not a fence: a search through a variable the command computes, a script, xargs, python or `ls -R` is not seen.
// Owns: the recognition of a search's start folders and the refusal text. Never: runs a command, reads file contents, throws.

import { existsSync } from 'node:fs';
import { browserProfiles, pathOf, within } from './delete-zones.ts';
import type { ShellScope } from './shell-deletes.ts';

/** How a grep-like program takes its arguments: options with a value, the ones that bring the pattern, whether it is recursive
 *  without -r; `hidden`: it skips hidden (dot) folders by default, and these options make it enter them. */
interface Tool { value: Set<string>; pattern: Set<string>; always: boolean; hidden?: { short: string; long: Set<string> }; dotNamesOnly?: true }
/** A recursive search's start folder; `hidden` false when the program skips hidden folders below it (rg, ag, fd without --hidden/-u;
 *  Get-ChildItem without -Force/-Hidden/-Attributes Hidden). */
export interface SearchRoot { dir: string; hidden: boolean }
const names = (list: string) => new Set(list.split(' '));
const TOOLS: Record<string, Tool> = {
  grep: { always: false, pattern: names('e f regexp file'), value: names('e f m A B C d D regexp file max-count after-context before-context context devices directories binary-files label include exclude exclude-from exclude-dir group-separator') },
  rg: { always: true, hidden: { short: 'u.', long: names('hidden unrestricted') }, pattern: names('e f regexp file files'), value: names('e f g t T m A B C j M r E d regexp file glob iglob type type-not type-add max-count max-depth max-filesize after-context before-context context replace threads encoding ignore-file sort sortr') },
  ag: { always: true, dotNamesOnly: true, hidden: { short: 'u', long: names('hidden unrestricted') }, pattern: names('g'), value: names('A B C G g m p ignore ignore-dir depth file-search-regex max-count path-to-ignore') },
  ack: { always: true, pattern: names('g'), value: names('A B C g m ignore-dir ignore-file type max-count') },
  fd: { always: true, hidden: { short: 'Hu', long: names('hidden unrestricted') }, pattern: names(''), value: names('e E t d S j c o extension exclude type max-depth min-depth size threads owner ignore-file changed-within changed-before') },
};
const ALIASES: Record<string, string> = { egrep: 'grep', fgrep: 'grep', zgrep: 'grep', fdfind: 'fd', 'ack-grep': 'ack' };

/** The folders a grep-like command searches: its path operands (after the pattern), else the folder it runs in; undefined when it is no recursive one. */
function grepRoots(tool: Tool, args: Array<string | undefined>): Found | undefined {
  const operands: Array<string | undefined> = [];
  let recursive = tool.always;
  let hidden = !tool.hidden;
  let patterned = false;
  let options = true;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === undefined || !options || !arg.startsWith('-') || arg === '-') { operands.push(arg); continue; }
    if (arg === '--') { options = false; continue; }
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      const name = arg.slice(2, eq < 0 ? undefined : eq);
      if (name === 'recursive' || name === 'dereference-recursive') recursive = true;
      if (tool.hidden?.long.has(name)) hidden = true;
      if (tool.pattern.has(name)) patterned = true;
      if (tool.value.has(name) && eq < 0) i++;
      continue;
    }
    for (let k = 1; k < arg.length; k++) { // a cluster such as -rli or -rie PATTERN; the rest after a value option is its value
      const c = arg[k];
      if (c === 'r' || c === 'R') recursive = true;
      if (tool.hidden?.short.includes(c)) hidden = true;
      if (tool.pattern.has(c)) patterned = true;
      if (tool.value.has(c)) { if (k === arg.length - 1) i++; break; }
    }
  }
  if (!recursive) return undefined;
  const paths = patterned ? operands : operands.slice(1);
  return { roots: paths.length ? paths : ['.'], hidden };
}

/** cmd's findstr and dir: switches start with `/`; `findstr /s PATTERN files` (or /c:… /g:…), `dir /s [paths]`. */
function cmdRoots(name: string, args: Array<string | undefined>): Array<string | undefined> | undefined {
  const switches = args.filter((a): a is string => a?.startsWith('/') === true).map((a) => a.toLowerCase());
  if (!switches.includes('/s')) return undefined;
  const operands = args.filter((a) => a === undefined || !a.startsWith('/'));
  if (name === 'dir') return operands.length ? operands : ['.'];
  const dirs = switches.flatMap((s) => (s.startsWith('/d:') ? s.slice(3).split(';') : []));
  if (dirs.length) return dirs;
  return switches.some((s) => s.startsWith('/c:') || s.startsWith('/g:')) ? operands : operands.slice(1);
}

/** `find [-H|-L|-P…] [root …] [expression]`: the roots up to the first `-test`, `(` or `!`; none means the folder it runs in. */
function findRoots(args: Array<string | undefined>): Array<string | undefined> {
  const from = args.findIndex((a) => a === undefined || !/^-(?:[HLPEXxsd]|O\d)$/.test(a));
  const rest = from < 0 ? [] : args.slice(from);
  const end = rest.findIndex((a) => a !== undefined && /^[-(!]/.test(a));
  const roots = end < 0 ? rest : rest.slice(0, end);
  return roots.length ? roots : ['.'];
}

/** Start folders as written (a missing text is one the reader cannot know), and whether the search enters dot folders. */
interface Found { roots: Array<string | undefined>; hidden: boolean }

/** The start folders of `name args` when it is a recursive search, else undefined. */
export function searchRoots(name: string, given: Array<string | undefined>, platform: NodeJS.Platform): Found | undefined {
  const tool = ALIASES[name] ?? name;
  const redirect = /^\d*(?:>>?|<|&>)/; // `2>/dev/null`, `> out.txt`: no operand of the search
  const args = given.filter((a, i) => !(a !== undefined && redirect.test(a)) && !(i > 0 && given[i - 1] !== undefined && /^\d*(?:>>?|<|&>)$/.test(given[i - 1]!)));
  if (tool === 'find') return { roots: findRoots(args), hidden: true };
  if (tool === 'findstr' || tool === 'dir') { const roots = cmdRoots(tool, args); return roots && { roots, hidden: true }; }
  if (!TOOLS[tool]) return undefined;
  const found = grepRoots(TOOLS[tool], args);
  // ag skips only dot names, not Windows' hidden attribute: there it walks into AppData, so it counts as entering hidden folders
  return found && TOOLS[tool].dotNamesOnly && platform === 'win32' ? { ...found, hidden: true } : found;
}

/** The refusal when a search starting in one of `roots` (absolute) would walk into a browser profile that exists; undefined when none would. */
export function searchRefusal(roots: SearchRoot[], scope: Pick<ShellScope, 'platform' | 'env' | 'home' | 'exists'>): string | undefined {
  const exists = scope.exists ?? existsSync;
  const m = pathOf(scope.platform);
  const profiles = browserProfiles(scope.platform, scope.home, scope.env).filter((zone) => exists(zone.dir));
  // A search that skips hidden folders reaches a profile only along a path without one: a dot folder, or Windows' hidden
  // AppData (rg and fd skip hidden-attribute folders there too, gci without -Force does). macOS Library is not hidden to them.
  const hiddenPart = (part: string) => part.startsWith('.') || (scope.platform === 'win32' && part.toLowerCase() === 'appdata');
  const reaches = (root: SearchRoot, dir: string) => within(scope.platform, root.dir, dir) && (root.hidden || !m.relative(root.dir, dir).split(m.sep).some(hiddenPart));
  const held = new Set<string>();
  for (const root of roots) for (const zone of profiles) if (reaches(root, zone.dir)) held.add(zone.browser ?? zone.dir);
  return held.size
    ? `BLOCKED – not executed. This search would also read your browser profiles (${[...held].join(', ')}). Use files.search – it skips them – or search a narrower folder such as your Documents folder.`
    : undefined;
}
