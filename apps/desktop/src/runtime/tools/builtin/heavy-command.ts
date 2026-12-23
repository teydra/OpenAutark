// Which shell commands take much memory: builds, tests, type checks, installs (2.1.131, 23.12.2026: on a 12 GB PC two type
// checks side by side held 1.2 GB, more than all of Autark's agent engines really held in RAM). They queue while memory is
// low (agents/heavy-queue.ts), so this reads what a line runs, not what it mentions: `Select-String 'tsc|vitest'`, a
// here-string holding "npm test" and `git log -- build.ps1` are no builds. command-kinds.ts guesses more loosely; it only times.
// A command it does not know starts at once; the runaway guard (agents/runaway.ts) stays behind it.
// Owns: that reading. Never: holds, stops or changes a command.

/** Programs that are heavy whatever they are asked, except for their version or help. */
const HEAVY = new Set([
  'tsc', 'vitest', 'jest', 'mocha', 'pytest', 'tox', 'playwright', 'gradle', 'gradlew', 'mvn', 'mvnw', 'msbuild', 'make', 'cmake', 'ninja',
  'esbuild', 'webpack', 'rollup', 'electron-builder', 'xcodebuild',
]);
const NODE_PACKAGES = new Set(['run', 'run-script', 'test', 't', 'ci', 'install', 'i', 'add', 'exec', 'build']);
/** Programs that are heavy with one of these words near their start. */
const HEAVY_WITH: Readonly<Record<string, ReadonlySet<string>>> = {
  npm: NODE_PACKAGES, pnpm: NODE_PACKAGES, yarn: NODE_PACKAGES, bun: NODE_PACKAGES,
  cargo: new Set(['build', 'b', 'test', 't', 'check', 'c', 'clippy', 'run', 'r', 'install', 'bench', 'doc']),
  dotnet: new Set(['build', 'test', 'publish', 'run', 'restore', 'pack']),
  go: new Set(['build', 'test', 'vet', 'install', 'run']), swift: new Set(['build', 'test', 'run']),
  docker: new Set(['build', 'buildx']),
};
/** A server is no build: it stays, and nothing should wait for its end. So is a watcher (`--watch`). */
const SERVERS = new Set(['dev', 'start', 'serve', 'watch', 'preview']);
/** Where -w means --watch. Elsewhere it is something else: npm's workspace, jest's workers, gradle's warnings. */
const WATCH_W = new Set(['tsc', 'vitest', 'mocha', 'webpack', 'rollup']);
/** Only asks: a version, the help. */
const ASKS = new Set(['--version', '-v', '-version', '--help', '-h', 'help', 'version']);
/** Words before the program itself. */
const PREFIXES = new Set(['&', '.', 'sudo', 'time', 'nice', 'env', 'exec', 'command', 'call', 'npx', 'pnpx', 'bunx', 'corepack', 'then', 'do', 'else', 'return', 'try', '!']);
const SHELLS = new Set(['pwsh', 'powershell', 'cmd', 'wsl', 'bash', 'sh', 'zsh']);
/** … and the switch whose rest is a command line of its own. */
const LINE_SWITCH = /^(-c|-lc|-ic|-command|\/c|\/k)$/i;
/** A script named after such work: build-wsl.sh, run-tests.cmd, build.mjs. Not one named "heavy" (until 0.3.76-beta.7): such a
 *  script keeps a line of its own, so its command waited twice, and while it stood in its own line it held all others up. */
const SCRIPT = /(^|[\\/])([\w.]+-)*(build|tests?|typecheck|compile)(-[\w.]+)*\.(ps1|sh|bat|cmd|mjs|cjs|js|py)$/i;
/** A tool node runs from its package: node_modules/typescript/bin/tsc, vitest.mjs. */
const NODE_TOOL = /(^|[\\/])(tsc|vitest|jest|mocha|playwright|webpack|rollup|esbuild|electron-builder)(\.(mjs|cjs|js))?$/i;
const DEPTH = 3;

/** The command starts a build, a test, a type check or an install. `windows`: the line is PowerShell, else sh. */
export function isHeavyCommand(command: string, windows = process.platform === 'win32', depth = 0): boolean {
  return statementsOf(command, windows).some((words) => heavyStatement(words, windows, depth));
}

function heavyStatement(given: string[], windows: boolean, depth: number): boolean {
  let at = 0;
  while (at < given.length && (PREFIXES.has(given[at].toLowerCase()) || /^\w+=/.test(given[at]))) at++;
  const [first, ...rest] = given.slice(at);
  if (!first || rest.some((word) => word.toLowerCase() === '--watch')) return false; // wherever it stands: npm run test -w app -- --watch
  if (SCRIPT.test(first)) return true;
  const program = (first.split(/[\\/]/).pop() ?? '').replace(/\.(exe|cmd|bat)$/i, '').toLowerCase();
  const words = rest.map((word) => word.toLowerCase());
  if (words.length > 0 && words.length <= 2 && ASKS.has(words[0])) return false;
  if (HEAVY.has(program)) return !words.some((word) => SERVERS.has(word)) && !(WATCH_W.has(program) && rest.includes('-w'));
  const near = HEAVY_WITH[program];
  if (near) return words.slice(0, 5).some((word) => near.has(word)) && !words.slice(0, 5).some((word) => SERVERS.has(word));
  if (program === 'node') return (words.includes('--test') && !fewTests(words)) || rest.some((word) => NODE_TOOL.test(word) || SCRIPT.test(word));
  if (program === 'python' || program === 'python3' || program === 'py') return words.includes('pytest');
  if (!SHELLS.has(program) || depth >= DEPTH) return false;
  const line = rest.findIndex((word) => LINE_SWITCH.test(word));
  if (line >= 0) return isHeavyCommand(rest.slice(line + 1).join(' '), program === 'pwsh' || program === 'powershell', depth + 1);
  return rest.some((word) => SCRIPT.test(word)) || (program === 'wsl' && heavyStatement(rest.filter((word) => word !== '--' && word !== '-e'), false, depth + 1));
}

/** `node --test` of up to three named unit test files: over in seconds and small, so it never waits behind a build. */
function fewTests(words: string[]): boolean {
  const files = words.filter((word) => /\.test\.\w+$/.test(word));
  return files.length > 0 && files.length <= 3 && !words.some((word) => /[*$]|e2e/.test(word));
}

/** The line's statements as words without their quotes; here-strings, here-documents and comments left out. */
function statementsOf(command: string, windows: boolean): string[][] {
  const text = windows
    ? command.replace(/@(['"])[ \t]*\r?\n[\s\S]*?\r?\n\1@/g, "''").replace(/<#[\s\S]*?#>/g, ' ')
    : command.replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n[ \t]*\2(?=\s|$)/g, '$3');
  const escape = windows ? '`' : '\\';
  const statements: string[][] = [];
  let words: string[] = [];
  let word: string | undefined;
  // PowerShell: a statement that begins with a quote is a value (`$p = "scripts\build.mjs"`), a program only behind & or a dot.
  let value = false;
  // … and `$b = "scripts\build.ps1"; & $b -Release` runs what the variable holds.
  const variables = new Map<string, string>();
  let assigned: string | undefined;
  const endWord = () => { if (word !== undefined) words.push((words.length ? variables.get(word.toLowerCase()) : undefined) ?? word); word = undefined; };
  const endStatement = () => {
    endWord();
    if (value && assigned && words.length === 1) variables.set(assigned, words[0]);
    if (words.length && !value) statements.push(words);
    words = []; value = false; assigned = undefined;
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === escape) { const next = text[++i]; if (next !== undefined && next !== '\n' && next !== '\r') word = (word ?? '') + next; continue; }
    if (char === '"' || char === "'") {
      if (windows && word === undefined && words.length === 0) value = true;
      word ??= '';
      for (i++; i < text.length && text[i] !== char; i++) {
        if (text[i] === escape && char === '"') i++;
        word += text[i] ?? '';
      }
      continue;
    }
    if (char === '#' && word === undefined) { while (i + 1 < text.length && text[i + 1] !== '\n') i++; continue; }
    if (char === '&' && text[i + 1] !== '&' && windows) { endWord(); words.push('&'); continue; } // PowerShell's call operator
    if (char === '&' && (text[i - 1] === '>' || text[i + 1] === '>')) { word = (word ?? '') + char; continue; } // 2>&1, &>
    if (/[;|&\n(){}]/.test(char)) { endStatement(); continue; }
    if (/\s/.test(char)) { endWord(); continue; }
    // `$log = npm test`: the program stands behind the assignment.
    if (char === '=' && windows && words.length === 0 && word?.startsWith('$')) { assigned = word.toLowerCase(); word = undefined; continue; }
    if (char === '=' && windows && words.length === 1 && word === undefined && words[0].startsWith('$')) { assigned = words[0].toLowerCase(); words = []; continue; }
    word = (word ?? '') + char;
  }
  endStatement();
  return statements;
}
