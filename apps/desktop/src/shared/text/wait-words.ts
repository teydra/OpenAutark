// What a waiting step waits for, in plain words (23.12.2026, 2.1.189 – Stanislaus saw a step clock at 17 and 21 minutes
// and could not tell work from hanging: the line said "Wait for command run_7dbaa38e"). One rule for every wait: a wait on
// a command by its id, a command that itself only waits (gh run watch, a loop that sleeps), one that waits for memory.
// The command's own `why` – a sentence its agent wrote for the person, in their language – comes first; without one the
// command is read kindly: "the checks of PR 975 on GitHub", "tests", "a build", at last its own short line.
// Owns: these words and which commands only wait. Never: runs or looks up a command, or shows more of one than a short line.

const LINE_MAX = 60;

const flat = (value: string): string => value.replace(/\s+/g, ' ').trim();
const cut = (value: string, max: number): string => (value.length > max ? `${value.slice(0, max - 1)}…` : value);

const PULL = /\bpr\s+checks\s+#?(\d+)|(?:^|\s)-Pr\s+#?(\d+)|merge-when-green\S*\s+(?:-\w+\s+)?#?(\d+)|\/pulls\/(\d+)\b(?=.*\/check-runs\b)/i;
const CHECKS = /\bpr\s+checks\b|merge-when-green|\bci-watch\b|\bwatch-ci\b|\/check-runs\b/i;
const GITHUB_RUN = /\brun\s+(?:watch|view)\b|\bactions\/(?:runs|jobs)\b|(?:^|\s)-Runs?\s+["']?\d{9,}/i;
const OWN_LOG = /\bbg_[0-9a-f]{8}\.log\b/i;
/** A loop that looks for a file: its name. */
const FILE = /\bTest-Path\s+(?:-(?:Literal)?Path\s+)?["']?(?:[^\s"'()$]*[\\/])?([\w-][\w.-]*\.\w+)/i;
/** Values set before the command proper: `$gh='C:\\…\\gh.exe'; `. */
const SETTINGS = /^(?:\$[\w:]+\s*=\s*(?:(?:'[^']*'|"[^"]*");?\s+|[^;'"]*;\s*))+(?=\S)/;
const SLEEP = /^\s*(?:Start-Sleep(?:\s+-(?:s|seconds))?|sleep)\s+(\d+)(m?)\b/i;
const SCRIPT = /([\w.-]+\.(?:ps1|sh|py|mjs|cjs|js|ts|bat|cmd))\b/gi;
/** What a command is, by the first pattern that fits. */
const KINDS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\btypecheck\b|\btsc\b|-Kind\s+types\b/i, 'a type check'],
  [/\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test\b|\s--test\b|\b(?:vitest|jest|pytest)\b|\b(?:playwright|cargo|go|dotnet)\s+test\b|\bgradlew?\b.*\btest|-Kind\s+test\b/i, 'tests'],
  [/\b(?:npm|pnpm|yarn|bun)\s+run\s+(?:build|dist)|\b(?:cargo|go|dotnet|docker|vite)\s+build\b|\bgradlew?\b|\belectron-builder\b|\bmsbuild\b|-Kind\s+build\b/i, 'a build'],
  [/\b(?:npm|pnpm|yarn|bun)\s+(?:ci|install|i|add)\b|\bpip3?\s+install\b|\bwinget\s+install\b/i, 'an install'],
];

function pause(seconds: number): string {
  return seconds < 90 ? `a pause of ${seconds} s` : `a pause of ${Math.round(seconds / 60)} min`;
}

/** The thing a command is, read kindly, for after "Waiting for": "tests", "the checks of PR 975 on GitHub". */
export function commandThing(command: string): string {
  const line = flat(command);
  if (!line) return 'a command';
  if (CHECKS.test(line) || PULL.test(line)) {
    const pull = PULL.exec(line);
    const number = pull?.[1] ?? pull?.[2] ?? pull?.[3] ?? pull?.[4];
    return number ? `the checks of PR ${number} on GitHub` : 'checks on GitHub';
  }
  if (GITHUB_RUN.test(line)) return 'a run on GitHub';
  if (OWN_LOG.test(line)) return 'a background command';
  for (const [pattern, thing] of KINDS) if (pattern.test(line)) return thing;
  if (/\bWait-Process\b/i.test(line)) return 'another program to end';
  const script = [...line.matchAll(SCRIPT)].map((match) => match[1]).find((name) => !/^heavy\.ps1$/i.test(name));
  if (script) return `the script ${cut(script, LINE_MAX)}`;
  const sleep = SLEEP.exec(line);
  if (sleep) return pause(Number(sleep[1]) * (sleep[2] ? 60 : 1));
  if (onlyWaits(line)) { const file = FILE.exec(line)?.[1]; return file ? `the file ${cut(file, LINE_MAX)}` : 'something else to finish'; }
  return `a command: ${cut(line.replace(SETTINGS, ''), LINE_MAX)}`;
}

/** True for a command that does nothing but wait for something else to end. */
export function onlyWaits(command: string): boolean {
  return SLEEP.test(command) || /^\s*Wait-Process\b/i.test(command)
    || /\brun\s+watch\b|\bpr\s+checks\b.*\s--watch\b/i.test(command)
    || /merge-when-green\.ps1|\bci-watch\.ps1|\bwatch-ci\.ps1/i.test(command)
    || (/\b(?:while|until|for|do)\b/i.test(command) && /\b(?:Start-Sleep|sleep)\s/i.test(command));
}

/** The agent's own sentence as the line: "Waits for the checks" → "Waiting for the checks"; a German "Wartet auf …" stands
 *  as it is; any other says what the awaited command does: "Waiting: Runs the tests". */
function ownWords(why: string): string {
  const said = flat(why).replace(/\.$/, '');
  if (/^(?:ich\s+)?(?:wartet?|warten)\b/i.test(said)) return said.charAt(0).toUpperCase() + said.slice(1);
  const wait = /^(?:I(?:'m| am)?\s+)?wait(?:s|ing)?\b\s*(.*)$/i.exec(said);
  if (wait) return `Waiting ${wait[1].replace(/^on\s/i, 'for ')}`.trim();
  return `Waiting: ${said}`;
}

/** The running line of a wait: what it waits for, from the awaited command's `why`, else from the command; with neither
 *  "Waiting for a command". `queued`: the command has not started, it waits for memory. */
export function waitWords(command?: string, why?: string, queued = false): string {
  if (queued) return `Waiting for free memory to start ${command?.trim() ? commandThing(command) : 'a command'}`;
  if (why?.trim()) return ownWords(why);
  return `Waiting for ${command?.trim() ? commandThing(command) : 'a command'}`;
}

/** A wait's line in a step's three pieces: [done, running, what] – "Waited for" / "Waiting for" "tests". The person's own
 *  language stands whole. A journal row from before 2.1.189 ("Wait for command run_…") waits for "a command". */
export function waitPieces(line: string): [string, string, string] {
  if (/^Wait for command\b/.test(line) || !line.trim()) return ['Waited for', 'Waiting for', 'a command'];
  const split = /^Waiting(:| for| until)?\s+(.+)$/.exec(flat(line));
  return split ? [`Waited${split[1] ?? ''}`, `Waiting${split[1] ?? ''}`, split[2]] : ['', '', flat(line)];
}
