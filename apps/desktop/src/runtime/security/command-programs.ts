// Which programs a shell command runs, for the plain sentence of a Secure-mode ask ("I want to run uname and grep on this
// PC", shared/text/permission-words.ts). Read with the shell readers of the delete guards (files/shell-words.ts) – no
// splitter of its own – once as sh (Claude Code's Bash, macOS, Linux) and once as PowerShell (shell.exec on Windows):
// a program is named only where both readings agree. The sentence must never name fewer or other programs than will
// run (Vera on #654: `"rm" -rf / ; echo ok` must not read as "run echo"), so anything it cannot read for sure – a
// substitution, a variable or wildcard as the program, eval, a shell or launcher inside the shell (wsl, runas), find -exec,
// xargs, more than two programs, an interpreter that is not given a script file first (python -c, node -pe, awk '…',
// deno eval, python -m x) – leaves the generic "run a command". An allow-list, not a list of bad flags: a new flag spelling
// or subcommand can only make a sentence more generic, never name the wrong program.
// Owns: that reading. Never: decides a step or writes the sentence.

import { commandName, powershellStatements, shStatements, type Statement, type Word } from '../files/shell-words.ts';

/** At most this many programs are named; a longer chain keeps the generic sentence. */
const MAX_NAMED = 2;
/** Shell words that open or close a block: the program, if any, is the word after them. */
const BLOCK_WORDS = new Set(['do', 'then', 'else', 'elif', 'if', 'while', 'until', '!', '{', '}', 'done', 'fi']);
/** Statements that run no program of their own (`cd /tmp && uname`, a loop's head). */
const NO_PROGRAM = new Set(['cd', 'chdir', 'pushd', 'popd', 'set-location', 'sl', 'push-location', 'pop-location', 'for', 'foreach', 'select', 'true', 'false', ':']);
/** Wrappers that start the next word as the program: read on when no option follows them. */
const WRAPPERS = new Set(['sudo', 'doas', 'env', 'nohup', 'nice', 'time', 'command', 'exec', 'setsid']);
/** Words that run another command the sentence would hide, or change what a later name runs – and programs whose argument IS
 *  the program (awk, sed's `e` command, npx's package), never named: a file reaches them only through an option (`awk -f x.awk`). */
const HIDES = new Set([
  'sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'ash', 'csh', 'tcsh', 'fish', 'nu', 'xonsh', 'elvish', 'yash', 'busybox', 'toybox',
  'cmd', 'powershell', 'pwsh', 'eval', 'source', '.', 'xargs', 'parallel', 'watch', 'timeout',
  'su', 'runuser', 'chroot', 'nsenter', 'ssh', 'wsl', 'runas', 'iex', 'invoke-expression', 'invoke-command', 'icm', 'start-process', 'saps', 'start',
  'export', 'set', 'unset', 'alias', 'declare', 'typeset', 'local', 'readonly', 'trap', 'function', 'case', 'builtin', 'set-alias', 'new-alias', 'set-item', 'set-variable',
  'awk', 'gawk', 'mawk', 'nawk', 'sed', 'gsed', 'npx', 'bunx', 'pnpx', 'uvx', 'pipx',
]);
const EXEC_OPTIONS = new Set(['-exec', '-execdir', '-ok', '-okdir']);
/** Interpreters run their first argument: named only when it is a script file (`python build.py`), else the code is hidden. */
const INTERPRETERS = new Set([
  'python', 'pythonw', 'ipython', 'py', 'pyw', 'pypy', 'pypy3', 'node', 'nodejs', 'deno', 'bun', 'tsx', 'ts-node', 'perl', 'ruby', 'php', 'lua', 'luajit', 'osascript',
  'rscript', 'tclsh', 'wish', 'julia', 'groovy', 'expect', 'elixir', 'escript', 'raku', 'swift', 'kotlin', 'scala',
]);
/** A script file: one plain word (no space, quote, brace or parenthesis, not an option) that ends in a script extension. */
const SCRIPT_FILE = /^(?!-)[\w.+@~:\\/-]*\w\.(py|pyw|js|mjs|cjs|ts|mts|cts|pl|pm|rb|php|lua|ps1|sh|awk|r|tcl|groovy|jl|exs|raku|swift|kts|sc)$/i;
/** `python3.12`, `node22`, `pwsh7` → `python`, `node`, `pwsh`: the version never changes what the program is. */
const baseName = (name: string): string => name.replace(/\d[\d.]*$/, '');
const NAME = /^[a-z0-9][a-z0-9_.+-]{0,39}$/i;
/** The name as typed, for the sentence: without its folder and `.exe` (commandName, lower case, is for the lists above). */
const typed = (text: string): string => (text.replace(/^@/, '').split(/[\\/]/).pop() ?? '').replace(/\.(exe|cmd|bat|com)$/i, '');

type Reading = string[] | 'unreadable';

const textOf = (word: Word): string | undefined => {
  if (word.opaque || word.glob || word.parts.some((part) => part.expand && part.text.includes('$'))) return undefined;
  return word.parts.map((part) => part.text).join('');
};

/** The program one statement runs: a name, null for none, 'unreadable' when it cannot be said for sure. */
function programOf(statement: Statement): string | null | 'unreadable' {
  const words = statement.words;
  if (words.some((word) => word.opaque || EXEC_OPTIONS.has(word.raw))) return 'unreadable';
  let i = 0;
  let assigned = false; // `NODE_OPTIONS=… node x.js`: a variable in front can change what an interpreter runs
  for (;;) {
    for (; i < words.length; i++) {
      if (BLOCK_WORDS.has(words[i].raw)) continue;
      if (!/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i].raw)) break;
      assigned = true;
    }
    if (i >= words.length) return null;
    const text = textOf(words[i]);
    if (text === undefined) return 'unreadable';
    const name = commandName(text);
    if (NO_PROGRAM.has(name)) return null;
    const base = baseName(name);
    if (HIDES.has(name) || HIDES.has(base) || !NAME.test(name)) return 'unreadable';
    if (INTERPRETERS.has(base)) {
      const script = words[i + 1] && textOf(words[i + 1]); // the very first argument, no option before it
      if (assigned || !script || !SCRIPT_FILE.test(script)) return 'unreadable';
    }
    if (!WRAPPERS.has(name)) return typed(text);
    i++;
    if (words[i]?.raw.startsWith('-')) return 'unreadable'; // `sudo -u x rm`: an option may take the next word
  }
}

function read(statements: Statement[]): Reading {
  const names: string[] = [];
  for (const statement of statements) {
    const name = programOf(statement);
    if (name === 'unreadable') return 'unreadable';
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}

/** The programs a command runs, each once in order – undefined when none, more than two, or any part can't be read for sure. */
export function commandPrograms(command: string | undefined): string[] | undefined {
  const line = (command ?? '').trim();
  if (!line || /[<>]\(/.test(line)) return undefined; // process substitution runs a hidden command
  const plain = line.replace(/&>/g, '>').replace(/\d*[<>]&(\d+|-)/g, ' '); // `2>&1`, `&>file` are redirections, not a statement break
  const sh = read(shStatements(plain));
  const ps = read(powershellStatements(plain, true));
  if (sh === 'unreadable' || ps === 'unreadable' || sh.join('\n') !== ps.join('\n')) return undefined;
  return sh.length && sh.length <= MAX_NAMED ? sh : undefined;
}
