// What a command is, for after "Waiting for" (wait-words.ts, 2.1.189): "tests", "the checks of PR 975 on GitHub", "a build
// and tests" – and whether it does nothing but wait. Every statement is judged by the program it runs, never by what it
// mentions. A wrong word is worse than a neutral one: one statement that is not known for sure, or more than two known
// things, and the command stands there as itself ("a command: ./deploy.sh").
// Owns: these words and which commands only wait. Never: runs a command, or shows more of one than a short line.
import { statementsOf, type Word } from './command-words.ts';

const LINE_MAX = 60;

/** What one statement does. `quiet`: it only sets, looks or prints, so it neither is the work nor hides it. `write`: such a
 *  one that puts what it prints into a file, so it is no mere wait either. */
type Does =
  | { is: 'quiet' | 'loop' | 'write' | 'unknown' }
  | { is: 'pause'; seconds?: number }
  | { is: 'wait'; thing?: string }
  | { is: 'pull'; pulls: string[] }
  | { is: 'checks'; pulls: string[]; waits: boolean }
  | { is: 'run'; waits: boolean }
  | { is: 'work'; thing: string };

const QUIET: Does = { is: 'quiet' };
const UNKNOWN: Does = { is: 'unknown' };
const WRITE: Does = { is: 'write' };
const TESTS: Does = { is: 'work', thing: 'tests' };
const TYPES: Does = { is: 'work', thing: 'a type check' };
const BUILD: Does = { is: 'work', thing: 'a build' };
const INSTALL: Does = { is: 'work', thing: 'an install' };

const GIT_LOOKS = new Set(['status', 'log', 'rev-parse', 'merge-base', 'ls-remote']);
const LOOPS = new Set(['while', 'until', 'for', 'foreach', 'foreach-object', '%', 'do']);
/** Words before the program itself. */
const PREFIXES = new Set(['&', 'sudo', 'time', 'nice', 'nohup', 'env', 'exec', 'command', 'call', 'npx', 'pnpx', 'bunx', 'then', 'else', 'elif', 'if', 'return', 'try', '!', '-y', '--yes', '{}', '()']);
const QUIET_PROGRAMS = new Set([
  'cd', 'chdir', 'sl', 'set-location', 'pushd', 'popd', 'push-location', 'pop-location', 'chcp', 'export', 'set', 'setlocal',
  'echo', 'printf', 'write-host', 'write-output', 'true', 'false', ':', '[', '[[', 'test', 'break', 'continue', 'exit', 'done', 'fi',
  'catch', 'finally', 'elseif', 'param', 'test-path', 'split-path', 'join-path', 'resolve-path', 'select-object', 'select-string', 'select',
  'where-object', 'where', '?', 'measure-object', 'sort-object', 'group-object', 'format-table', 'format-list',
  'out-null', 'out-string', 'convertfrom-json', 'convertto-json', 'sort', 'uniq', 'tail', 'head', 'grep',
  'findstr', 'rg', 'jq', 'wc', 'cut', 'cat', 'type', 'ls', 'dir', 'ps', 'pgrep', 'tasklist', 'stat', 'date', 'seq',
]);
const OPERATOR = /^(?:[-+*/%,]|[-+*/]=|[=!]=|[<>]|-(?:not|and|or|i?eq|i?ne|lt|le|gt|ge|c?like|c?match|notlike|notmatch|contains|notcontains|in|notin|is|split|join|replace|f))$/i;
/** A value, no program: `18`, `1..40`, `0,9`, `@()`, `().Name`, `[math]::Round()`, `!$p`, `$_.Line,`; and only alone: `i++`, `i<5` (`g++ main.cpp` builds). */
const VALUE = /^(?:\d+(?:\.\.?\d+|,.*)?|[@(].*|\[[\w.]+(?:\[\])?\](?:::|[$@(]).*|(?:!|\+\+)\$.*|\$[\w.]+,.*)$/s;
const COUNTING = /^(?:\w+(?:\+\+|--)|\w+[<>]=?\d+)$/;
/** A method that only reckons or looks: `(Get-Date).AddMinutes(18)`. */
const CALM_METHOD = /^(?:Add(?:Milliseconds|Seconds|Minutes|Hours)|ToString|Contains|StartsWith|EndsWith|Trim(?:Start|End)?|To(?:Lower|Upper)|Substring|IndexOf|Split|Replace|Refresh|ToUniversalTime|Subtract|Round|Min|Max|Floor|Ceiling|Match(?:es)?|Escape|IsNullOr(?:Empty|WhiteSpace))$/i;
/** What `% Name` may read; any other bare word may be a method: `% Kill`. */
const FIELD = /^(?:Line|(?:Full|Base)?Name|Count|Length|Value|Id|Path|Message|Text|Status|State|Conclusion|Jobs|Trim|ToString)$/i;
const SCRIPT = /\.(?:ps1|sh|py|mjs|cjs|js|ts|bat|cmd)$/i;
/** Quoted text that sh would run: `"./deploy.sh"`. */
const PATH = /^(?:\S*[\\/]\S*|\S+\.(?:exe|ps1|sh|py|bat|cmd)|(?:\w:|~|\.{1,2})?[\\/].*\.(?:exe|ps1|sh|py|bat|cmd))$/i;
/** Where a redirect writes nothing to keep, or is a comparison: `2>&1`, `> /dev/null`, `i>=5`. */
/** What only sh runs, never a value of PowerShell: `"$DIR/deploy.sh"`, `"$@"`, `"${cmd[@]}"`. */
const SH_RUNS = /^\$(?:[@*]$|\{\w+(?:\[|:-)|\{?\w+\}?\/[a-z._]\S*$)/i;
/** A variable that sh runs, by the word before it: `until $CMD`, `do "$CMD"`, `sudo $CMD`. PowerShell has brackets there. */
const HELD = /^\$\{?\w+\}?$/;
const RUNS_NEXT = /^(?:do|then|else|elif|if|while|until|!|sudo|time|nice|nohup|env|exec|command|\w+=.*)$/i;
const NO_FILE = /^(?:&[\d-]|\/dev\/(?:null|stdout|stderr|tty)|\$null|nul|=?\d+)$/i;
/** A package script that does more than its first word says: `build-and-deploy`, `test:publish`. */
const DOES_MORE = /(?:^|[-_:.])(?:and|deploy|publish|release|push|upload|ship|migrate|seed|reset)(?=$|[-_:.])/i;
/** Our own scripts that wait for a pull request's checks. */
const OUR_WAITS = /^(?:merge-when-green|ci-watch|watch-ci)\.ps1$/i;
const NODE_TOOL = /(?:^|[\\/])(tsc|vitest|jest|mocha|playwright)(?:\.(?:mjs|cjs|js))?$/i;
const PACKAGES = new Set(['npm', 'pnpm', 'yarn', 'bun']);
const LINE_SWITCH = /^(?:-c|-lc|-ic|-command|\/c|\/k)$/i;
const DEPTH_MAX = 3;

const flat = (value: string): string => value.replace(/\s+/g, ' ').trim();
const cut = (value: string, max: number): string => (value.length > max ? `${value.slice(0, max - 1)}…` : value);
const baseOf = (path: string): string => path.split(/[\\/]/).pop() ?? '';
/** The value behind a switch: `-Kind test`, `-Kind:test`, `--kind=test`. */
function valueOf(args: string[], name: RegExp): string | undefined {
  for (const [at, arg] of args.entries()) {
    const [, flag, value] = /^(-{1,2}[\w-]+)(?:[:=](.*))?$/s.exec(arg) ?? [];
    if (flag && name.test(flag)) return value ?? args[at + 1];
  }
  return undefined;
}

/** The numbers of the pull requests named by one word: "975", "#975", "975,976", its address; undefined for anything else. */
function pullsIn(word: string | undefined): string[] | undefined {
  const address = /\/pull\/(\d+)\b/.exec(word ?? '');
  if (address) return [address[1]];
  return word && /^#?\d+(?:,#?\d+)*$/.test(word) ? word.split(',').map((one) => one.replace('#', '')) : undefined;
}

/** An address of GitHub's API that is only read. */
function apiLook(address: string): Does {
  const pull = /\/pulls\/(\d+)\b/.exec(address);
  if (/\/check-(?:runs|suites)\b/.test(address)) return { is: 'checks', pulls: [], waits: false };
  if (/\/actions\/(?:runs|jobs)\b/.test(address)) return { is: 'run', waits: false };
  return pull ? { is: 'pull', pulls: [pull[1]] } : QUIET;
}

function github(args: string[]): Does {
  const at = args.findIndex((arg, i) => !arg.startsWith('-') && !/^(?:-R|--repo)$/.test(args[i - 1] ?? ''));
  const [topic, verb] = args.slice(at);
  const rest = args.slice(at + 2);
  const watches = rest.includes('--watch');
  if (at < 0) return UNKNOWN;
  if (topic === 'pr' && verb === 'checks') return { is: 'checks', pulls: rest.map(pullsIn).find(Boolean) ?? [], waits: watches };
  if (topic === 'run' && (verb === 'watch' || verb === 'view')) return { is: 'run', waits: verb === 'watch' };
  if (topic === 'api') {
    const method = valueOf(args, /^(?:-X|--method)$/) ?? args.map((arg) => /^-X(\w+)$/.exec(arg)?.[1]).find(Boolean); // -XDELETE
    const sends = args.some((arg) => /^(?:-[fF]|--(?:raw-)?field|--input)/.test(arg));
    return (method ? method.toUpperCase() !== 'GET' : sends) ? UNKNOWN : apiLook(args.slice(at + 1).find((arg) => arg.includes('/')) ?? '');
  }
  return ['view', 'list', 'status'].includes(verb) ? QUIET : UNKNOWN;
}

/** A script of a package (`npm run X`): its own name says what it is, by its first word. */
function packageScript(name: string, args: string[]): Does {
  if (/watch/i.test(name) || args.includes('--watch') || DOES_MORE.test(name)) return UNKNOWN; // a watcher never ends by itself
  if (/^type-?check|^tsc\b|^types?\b/i.test(name)) return TYPES;
  if (/^(?:unit-?|e2e-?)?tests?\b/i.test(name)) return TESTS;
  return /^(?:build|dist)\b/i.test(name) ? BUILD : UNKNOWN;
}

function script(name: string, args: string[], depth: number): Does {
  if (/^heavy\.ps1$/i.test(name)) { // our queue for heavy work: what it runs is the thing
    const kind = valueOf(args, /^-Kind$/i)?.toLowerCase();
    if (kind === 'test') return TESTS;
    if (kind === 'types') return TYPES;
    return kind === 'build' ? BUILD : one(valueOf(args, /^-Run$/i) ?? '', depth);
  }
  if (OUR_WAITS.test(name)) {
    if (valueOf(args, /^-Runs?$/i)) return { is: 'run', waits: true };
    return { is: 'checks', pulls: pullsIn(valueOf(args, /^-Pr$/i) ?? args.find((arg, i) => !arg.startsWith('-') && !(args[i - 1] ?? '').startsWith('-'))) ?? [], waits: true };
  }
  return { is: 'work', thing: `the script ${cut(name, LINE_MAX - 20)}` };
}

/** A command line inside another (`bash -c "npm test"`): what it is, when it is one thing. */
function one(line: string, depth: number): Does {
  const all = depth < DEPTH_MAX ? (read(line, depth + 1) ?? [UNKNOWN]).filter((does) => does.is !== 'quiet') : [UNKNOWN];
  const [thing, ...more] = all.filter((does) => does.is !== 'write');
  return thing && !more.length && (thing.is === 'work' || !has(all, 'write')) ? thing : UNKNOWN;
}

/** What a program that runs scripts is given. */
function interpreter(program: string, args: string[], depth: number): Does {
  const shell = !/^(?:node|tsx|python3?|py)$/.test(program);
  const line = shell ? args.findIndex((arg) => LINE_SWITCH.test(arg)) : -1;
  if (line >= 0) return one(args.slice(line + 1).join(' '), depth);
  if (program === 'node' && args.includes('--test')) return args.includes('--watch') ? UNKNOWN : TESTS;
  const module = program.startsWith('py') ? valueOf(args, /^-m$/) : undefined;
  if (module) return /^(?:pytest|unittest)$/.test(module) ? TESTS : module === 'pip' && args.includes('install') ? INSTALL : UNKNOWN;
  if (args.some((arg) => /^(?:-e|-c|--eval|-)$/.test(arg))) return UNKNOWN;
  const at = args.findIndex((arg, i) => !arg.startsWith('-') && !/^(?:-r|--(?:import|loader|require|env-file)|-ExecutionPolicy|-ep|-WorkingDirectory|-wd)$/i.test(args[i - 1] ?? ''));
  const file = args[at] ?? '';
  const tool = program === 'node' ? NODE_TOOL.exec(file)?.[1] : undefined;
  if (tool) return programDoes(tool.toLowerCase(), args.slice(at + 1), depth);
  return SCRIPT.test(file) ? script(baseOf(file), args.slice(at + 1), depth) : UNKNOWN;
}

function pause(args: string[]): Does {
  const given = /^(\d+(?:\.\d+)?)([smh]?)$/.exec(valueOf(args, /^-(?:s|seconds)$/i) ?? args[0] ?? '');
  return { is: 'pause', ...(given ? { seconds: Number(given[1]) * (given[2] === 'h' ? 3600 : given[2] === 'm' ? 60 : 1) } : {}) };
}

function programDoes(program: string, args: string[], depth: number): Does {
  const verb = args.find((arg, i) => !arg.startsWith('-') && !/^(?:-C|-w|--(?:prefix|workspace|filter|cwd))$/.test(args[i - 1] ?? '')) ?? '';
  if (program === 'sleep' || program === 'start-sleep') return pause(args);
  if (program === 'wait-process') return { is: 'wait', thing: 'another program to end' };
  if (program === 'wait-job' || program === 'wait') return { is: 'wait' };
  if (program === 'gh') return github(args);
  if (program === 'tee' || program === 'tee-object') return WRITE;
  if (program === 'git') return GIT_LOOKS.has(args[args[0] === '-C' ? 2 : 0]) && !args.some((arg) => arg.startsWith('--output')) ? QUIET : UNKNOWN;
  if (QUIET_PROGRAMS.has(program) || program.startsWith('get-')) return QUIET;
  if (/^(?:curl|irm|iwr|invoke-restmethod|invoke-webrequest)$/.test(program)) { // read an address, or send and save?
    const calm = args.every((arg) => !arg.startsWith('-') || /^(?:-[sfSkLI]+|--(?:silent|fail|show-error|location|head|insecure|max-time)|-H|-m)$/.test(arg) // -F sends, -f does not
      || /^-(?:Uri|UseBasicParsing|Headers?|TimeoutSec)$/i.test(arg));
    return calm ? apiLook(args.find((arg) => /\bapi\.github\.com\//.test(arg)) ?? '') : UNKNOWN;
  }
  if (PACKAGES.has(program)) {
    if (verb === 'run' || verb === 'run-script') return packageScript(args.slice(args.indexOf(verb) + 1).find((arg) => !arg.startsWith('-')) ?? '', args);
    if (verb === 'test' || verb === 't') return packageScript('test', args);
    if (['ci', 'install', 'i', 'add'].includes(verb)) return INSTALL;
    return program === 'npm' ? UNKNOWN : packageScript(verb, args); // yarn build runs the script of that name
  }
  if (args.includes('--watch')) return UNKNOWN; // a watcher never ends by itself
  if (program === 'tsc' || program === 'vue-tsc') return args.some((arg) => /^(?:-b|--build|-w)$/.test(arg)) ? UNKNOWN : TYPES;
  if (/^(?:vitest|jest|mocha|pytest)$/.test(program)) return TESTS;
  if (/^(?:playwright|cargo|go|dotnet|swift)$/.test(program) && verb === 'test') return TESTS;
  if (/^(?:cargo|go|dotnet|swift|docker|vite)$/.test(program) && verb === 'build') return BUILD;
  if (program === 'electron-builder' || program === 'msbuild') return BUILD;
  if (program === 'gradle' || program === 'gradlew') {
    const tests = args.some((arg) => /test/i.test(arg));
    const builds = args.some((arg) => /^(?:[\w-]*:)*(?:assemble|bundle|build|compile)/i.test(arg));
    return tests === builds ? UNKNOWN : tests ? TESTS : BUILD;
  }
  if (/^(?:pip3?|winget)$/.test(program)) return verb === 'install' ? INSTALL : UNKNOWN;
  if (/^(?:node|tsx|python3?|py|pwsh|powershell|cmd|bash|sh|zsh)$/.test(program)) return interpreter(program, args, depth);
  return UNKNOWN;
}

/** True when a statement puts what it prints into a file: `> out.log`, `x>>y`. */
function writesFile(words: Word[]): boolean {
  return words.some((word, at) => {
    const target = word.quoted ? undefined : />>?(?!>)(.*)$/s.exec(word.text)?.[1];
    return target !== undefined && !NO_FILE.test(target || (words[at + 1]?.text ?? ''));
  });
}

function statementDoes(words: Word[], depth: number): Does[] {
  const all = statementIs(words, depth);
  return all.every((does) => does.is === 'quiet' || does.is === 'loop') && writesFile(words) ? [...all, WRITE] : all;
}

function statementIs(words: Word[], depth: number): Does[] {
  let at = 0;
  let loop = false;
  const called = () => words[at - 1]?.text === '&';
  for (; at < words.length; at++) {
    const word = words[at].text.toLowerCase().replace(/^(\w+)\(\)$/, '$1');
    if (LOOPS.has(word) && !words[at].quoted) {
      loop = true;
      if (word === '%' || word === 'foreach-object') { // what it runs stands in { }; a bare word is a method: `% Kill`
        return words.slice(at + 1).every((other) => /^(?:\{\}|-.+|\d+|\$.+)$/.test(other.text) || FIELD.test(other.text)) ? [{ is: 'loop' }] : [UNKNOWN];
      }
      if (word.startsWith('for')) { // `for f in *.png`: what it runs stands in { } or behind `do`, for cmd on the same line
        const body = words.findIndex((other, i) => i > at && !other.quoted && other.text.toLowerCase() === 'do');
        return [{ is: 'loop' }, ...(body < 0 ? [] : statementDoes(words.slice(body + 1), depth))];
      }
    } else if (words[at].quoted || !(PREFIXES.has(word) || /^\w+=/.test(word))) break;
  }
  const loops: Does[] = loop ? [{ is: 'loop' }] : [];
  const first = words[at];
  if (!first) return loops;
  const args = words.slice(at + 1).map((word) => word.text);
  const method = words.slice(at).some((word) => (word === first || !word.quoted) && [...word.text.matchAll(/(?:\.|::)(\w+)\(\)/g)].some((match) => !CALM_METHOD.test(match[1])));
  if (method) return [...loops, UNKNOWN];
  // An expression, no program: `$p.state -eq 'open'`, `"text"`, `18`, the `-lt $end` behind a bracket. What stands behind a
  // program is never an operator, whatever it looks like: `rm -f x`, `rm *`, `./deploy.sh > out.log`.
  const redirects = /^[<>]$/.test(args[0] ?? '') && !/^\d+$/.test(args[1] ?? ''); // `$CMD > /dev/null`, not `$i < 60`
  if (!called() && HELD.test(first.text) && (redirects || (args.length === 0 && RUNS_NEXT.test(words[at - 1]?.text ?? '')))) return [...loops, UNKNOWN];
  if (!called() && !SH_RUNS.test(first.text)) {
    const named = first.text.startsWith('$');
    const value = first.quoted ? !PATH.test(first.text) : /^(?:[$@(\d]|\w$)/.test(first.text);
    const operator = OPERATOR.test(args[0] ?? '') && !(named && args[0] === '-f'); // `$compose -f prod.yml up`
    if (VALUE.test(first.text) || (value && operator) || (OPERATOR.test(first.text) && (at === 0 || words[at - 1].text === '()'))) return [...loops, QUIET];
    if (args.length === 0 && ((first.quoted && value) || named || COUNTING.test(first.text))) return [...loops, QUIET];
  }
  if (first.text.toLowerCase() === 'timeout') { // cmd's pause, or sh's limit around a command: `timeout 600 gh run watch 1`
    const limit = args.findIndex((arg) => /^\d+[smh]?$/.test(arg));
    if (args.some((arg) => /^\/t$/i.test(arg))) return [...loops, pause(args.slice(limit))];
    return [...loops, ...(limit < 0 || HELD.test(args[limit + 1] ?? '') ? [UNKNOWN] : statementDoes(words.slice(at + 2 + limit), depth))];
  }
  const name = baseOf(first.text.replace(/^\$(?=\w+$)/, '')); // `& $gh` whose value is not in the line: a program of that name
  if (SCRIPT.test(name) && !/^(?:gradlew|npm|npx|pnpm|yarn|tsc|playwright)\.(?:bat|cmd|ps1)$/i.test(name)) return [...loops, script(name, args, depth)];
  return [...loops, programDoes(name.replace(/\.(?:exe|cmd|bat|ps1)$/i, '').toLowerCase(), args, depth)];
}

function read(line: string, depth = 0): Does[] | undefined {
  return statementsOf(line)?.flatMap((words) => statementDoes(words, depth));
}

const has = (all: Does[], ...kinds: Array<Does['is']>): boolean => all.some((does) => kinds.includes(does.is));

/** True for a command that does nothing but wait for something else to end. A look beside it (a file, a run's state) is no
 *  work; anything else is: `Start-Sleep 2; git push` pushes. */
export function onlyWaits(command: string): boolean {
  const all = read(command);
  return all !== undefined && waitsOnly(all);
}

function waitsOnly(all: Does[]): boolean {
  if (has(all, 'unknown', 'work', 'write')) return false;
  return all.some((does) => does.is === 'pause' || does.is === 'wait' || ((does.is === 'checks' || does.is === 'run') && does.waits));
}

function pauseWords(seconds: number): string {
  return seconds < 90 ? `a pause of ${seconds} s` : `a pause of ${Math.round(seconds / 60)} min`;
}

/** "the checks of PR 975 on GitHub"; without a number, or with more than two, "checks on GitHub". */
function checksWords(all: Does[]): string {
  const asked = all.filter((does) => does.is === 'checks');
  const named = asked.flatMap((does) => does.pulls);
  const looked = all.flatMap((does) => (does.is === 'pull' ? does.pulls : []));
  const pulls = [...new Set(named.length ? named : looked)];
  const sure = named.length === 0 || asked.every((does) => does.pulls.length > 0);
  return sure && (pulls.length === 1 || pulls.length === 2) ? `the checks of PR ${pulls.join(' and PR ')} on GitHub` : 'checks on GitHub';
}

const OWN_LOG = /\bbg_[0-9a-f]{8}\.log\b/i;
/** A loop that looks for a file: its name. */
const FILE = /(?:\bTest-Path\s+(?:-(?:Literal)?Path\s+)?|\[\s+(?:!\s+)?-[ef]\s+)["']?(?:[^\s"'()$]*[\\/])?([\w-][\w.-]*\.\w+)/i;
/** Values set before the command proper: `$gh='C:\\…\\gh.exe'; `. */
const SETTINGS = /^(?:\$[\w:]+\s*=\s*(?:(?:'[^']*'|"[^"]*");?\s+|[^;'"]*;\s*))+(?=\S)/;

/** The thing a command is, read kindly, for after "Waiting for": "tests", "the checks of PR 975 on GitHub". */
export function commandThing(command: string): string {
  const line = flat(command);
  if (!line) return 'a command';
  const itself = `a command: ${cut(flat(line.slice(0, 2000).replace(SETTINGS, '')), LINE_MAX)}`;
  const all = read(command);
  if (!all || has(all, 'unknown')) return itself;
  const things = new Set<string>();
  for (const does of all) {
    if (does.is === 'checks') things.add(checksWords(all));
    else if (does.is === 'run') things.add('a run on GitHub');
    else if (does.is === 'work') things.add(does.thing);
    else if (does.is === 'wait' && does.thing) things.add(does.thing);
  }
  if (things.size > 0) return things.size > 2 ? itself : [...things].join(' and ');
  if (!waitsOnly(all)) return itself;
  if (OWN_LOG.test(line)) return 'a background command';
  const pauses = all.filter((does) => does.is === 'pause');
  const seconds = pauses.reduce((sum, does) => sum + (does.seconds ?? NaN), 0);
  if (!has(all, 'loop', 'wait') && seconds > 0) return pauseWords(seconds);
  const file = has(all, 'loop') ? FILE.exec(line)?.[1] : undefined;
  return file ? `the file ${cut(file, LINE_MAX)}` : 'something else to finish';
}
