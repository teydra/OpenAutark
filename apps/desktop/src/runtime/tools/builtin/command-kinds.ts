// The soft wait of a shell.exec command by its kind (Stanislaus 20.12.2026, after an agent's turn sat ~40 minutes in one
// test call without a word: "a grep shorter than the others"). When a waited command runs past its kind's seconds, the call
// answers "Timeout reached – keep waiting?" and the command runs on (command.ts runCommand `soft`, held under an id); its
// hard limit (timeoutSeconds) stays the upper bound. One table, read from the command text alone – a guess about time, never
// a gate: a kind read wrongly only makes the question come sooner or later.
// The other long tools are bounded at their source (web.fetch 30 s, waitFor at most 120 s, decide, models.ask, media.listen).
// Owns: SOFT_SECONDS and the reading of a command's kind. Never: stops, refuses or changes a command.

export type CommandKind = 'read' | 'search' | 'network' | 'default' | 'build';

/** Seconds a waited command of each kind runs before its call answers and asks whether to keep waiting. */
export const SOFT_SECONDS: Readonly<Record<CommandKind, number>> = Object.freeze({ read: 15, search: 30, network: 90, default: 120, build: 300 });

/** How the question names a kind: "{words} gets 30 s at a time". */
export const KIND_WORDS: Readonly<Record<CommandKind, string>> = Object.freeze({ read: 'reading', search: 'a search', network: 'a network call', default: 'a command', build: 'a build or test' });

/** Builds, tests, type checks and installs – anywhere in the line: a wrapper (heavy.ps1, wsl, cd … &&) does not hide them. */
const BUILD = [
  /\b(npm|pnpm|yarn|bun)(\.cmd)?\s+(run|test|t|ci|install|i|add|exec|build)\b/i, /\bnode(\.exe)?\s+(--[\w-]+\s+)*--test\b/i,
  /(^|[\s"'&;|(\\/])(tsc|vitest|jest|mocha|pytest|tox|playwright|gradlew?|mvnw?|cargo|dotnet|msbuild|make|cmake|ninja|esbuild|webpack|electron-builder|xcodebuild|swift\s+(build|test)|go\s+(build|test|vet)|pip3?\s+install|uv\s+(sync|pip)|docker\s+(build|compose))(\.exe|\.cmd|\.bat)?\b/i,
  /\b(heavy|test|build)\.ps1\b/i, /\btest-wsl\.sh\b/i, /\b(winget|choco|apt(-get)?|brew)\s+(install|upgrade)\b/i,
];
/** Calls over the network. */
const NETWORK = [
  /(^|[\s"'&;|(\\/])(curl|wget|ssh|scp|rsync|ftp|sftp|ping|tracert|traceroute|nslookup|gh|Invoke-WebRequest|iwr|Invoke-RestMethod|irm|Test-NetConnection)(\.exe)?\b/i,
  /\bgit(\.exe)?\s+(-C\s+("[^"]*"|'[^']*'|\S+)\s+)?(fetch|pull|clone|push|ls-remote|submodule)\b/i,
];
/** Programs that search – recursive listing included. */
const SEARCHES = new Set(['grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack', 'findstr', 'select-string', 'sls', 'find', 'fd', 'locate', 'where', 'where.exe', 'es']);
/** Programs that list folders: a search with a recursive switch, else a read. */
const LISTS = new Set(['ls', 'dir', 'gci', 'get-childitem', 'tree']);
const RECURSIVE = /(^|\s)(-r|-R|-Recurse|\/s|-Depth)\b/i;
/** Programs that read or print and end at once. */
const READS = new Set([
  'cat', 'type', 'gc', 'get-content', 'head', 'tail', 'wc', 'echo', 'write-output', 'write-host', 'printf', 'test-path', 'get-item', 'gi',
  'get-itemproperty', 'resolve-path', 'pwd', 'get-location', 'whoami', 'hostname', 'date', 'get-date', 'stat', 'file', 'sort', 'sort-object',
  'uniq', 'select-object', 'select', 'measure-object', 'format-table', 'ft', 'format-list', 'fl', 'out-string', 'convertfrom-json', 'jq',
  'get-filehash', 'get-command', 'gcm', 'get-process', 'ps', 'tasklist', 'git',
]);
/** git subcommands that only read (fetch and the like are NETWORK, the rest default). */
const GIT_READS = /\bgit(\.exe)?\s+(-C\s+("[^"]*"|'[^']*'|\S+)\s+)?(status|log|diff|show|branch|rev-parse|ls-files|blame|grep|remote|tag|config\s+--get|worktree\s+list|stash\s+list)\b/i;
/** Statements that run no program of their own. */
const NO_PROGRAM = new Set(['cd', 'chdir', 'pushd', 'popd', 'set-location', 'sl', 'push-location', 'pop-location']);

/** The program a statement starts, lower case, without its folder, quotes, a leading & and .exe. */
function programOf(statement: string): string {
  const word = statement.trim().replace(/^&\s*/, '').match(/^("[^"]*"|'[^']*'|\S+)/)?.[0] ?? '';
  return (word.replace(/^["']|["']$/g, '').split(/[\\/]/).pop() ?? '').replace(/\.(exe|cmd|bat)$/i, '').toLowerCase();
}

/** The kind of one command line: a build or test anywhere wins, then a network call; a line of nothing but reads and
 *  searches is a search (any search in it) or a read; everything else the default. */
export function commandKind(command: string): CommandKind {
  const line = command.trim();
  if (!line) return 'default';
  if (BUILD.some((pattern) => pattern.test(line))) return 'build';
  if (NETWORK.some((pattern) => pattern.test(line))) return 'network';
  let search = false;
  for (const statement of line.split(/\|\||&&|[;|\n]/)) {
    const program = programOf(statement);
    if (!program || NO_PROGRAM.has(program)) continue;
    if (SEARCHES.has(program) || (LISTS.has(program) && RECURSIVE.test(statement))) { search = true; continue; }
    if (program === 'git' ? GIT_READS.test(statement) : READS.has(program) || LISTS.has(program)) continue;
    return 'default';
  }
  return search ? 'search' : 'read';
}

/** The soft wait of a command under its hard limit; undefined when the hard limit comes first or at the same time (then it
 *  alone ends the call, as before). */
export function softSeconds(command: string, hardSeconds: number): number | undefined {
  const soft = SOFT_SECONDS[commandKind(command)];
  return soft < hardSeconds ? soft : undefined;
}
