// Keeps recognizable phone commands out of agent shells (shell.exec and native permission requests that reach us).
// Like shell-deletes.ts, this looks at executable positions in literal commands, not the contents of arguments or files.
// It is a routing guard, not a sandbox: scripts, aliases, computed commands and direct USB/network access are not fenced.
// Owns: the phone command recognition and refusal. Never: runs a command or touches Autark's internal ADB driver.

import { cmdStatements, commandName, powershellStatements, shStatements, type Word } from './shell-words.ts';

const REFUSAL = 'Phones go through phone.* – ask for phone use on that phone; adb from the shell is off for agents.';
const PHONE_TOOLS = new Set(['adb', 'adb_usb', 'fastboot', 'scrcpy', 'sndcpy']);
const SH = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh']);
const PS = new Set(['pwsh', 'powershell']);
const PREFIX = new Set(['!', '{', 'if', 'then', 'elif', 'else', 'while', 'until', 'do', 'time', 'exec', 'nohup', 'sudo', 'doas', 'env']);
type Shell = 'sh' | 'ps' | 'cmd';

const literal = (word: Word): string => word.opaque ? '' : word.parts.map(({ text }) => text).join('');
const phoneTool = (text: string): boolean => PHONE_TOOLS.has(commandName(text)) || /(?:^|[\\/])platform-tools[\\/][^\\/]/i.test(text);

/** Literal inner program text, never an arbitrary argument after a script file. */
function scriptAt(args: string[], flag: RegExp): number {
  for (const [i, arg] of args.entries()) {
    if (flag.test(arg)) return i + 1;
    if (!arg.startsWith('-') || /^--?$/.test(arg) || /^-(?:f|file)$/i.test(arg)) break;
  }
  return -1;
}

function executable(args: string[], shell: Shell, depth: number, words?: Word[]): boolean {
  let i = 0;
  if (shell === 'sh') {
    // 'command -v adb' asks where a program is; it does not run it.
    while (i < args.length) {
      const arg = args[i]!;
      if (arg === 'command') {
        i++;
        if (args[i] === '-p') i++;
        if (/^-[vV]$/.test(args[i] ?? '')) return false;
        if (args[i] === '--') i++;
      } else if (PREFIX.has(arg) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(arg)) i++;
      else break;
    }
  } else if (shell === 'ps') {
    if (args[0] === '&' || args[0] === '.') i++;
    else if (words && /^['"$\[]/.test(words[0]!.raw)) return false; // a bare PowerShell string or variable expression is data
  } else if (commandName(args[0] ?? '') === 'call') i++;

  const head = args[i] ?? '';
  if (phoneTool(head)) return true;
  if (depth >= 4) return false;
  const name = commandName(head);
  const rest = args.slice(i + 1);
  if (SH.has(name)) {
    const at = scriptAt(rest, /^-[a-zA-Z]*c[a-zA-Z]*$/);
    return at >= 0 && rest[at] !== undefined && readsPhone(rest[at], 'sh', depth + 1);
  }
  if (PS.has(name)) {
    const at = scriptAt(rest, /^-(?:c|command)$/i);
    if (at < 0 || rest[at] === undefined) return false;
    const tail = words?.slice(i + 1 + at);
    return readsPhone(tail && tail.length > 1 ? tail.map((word) => word.raw).join(' ') : rest.slice(at).join(' '), 'ps', depth + 1);
  }
  if (name === 'cmd') {
    const at = rest.findIndex((one) => /^\/[ck]$/i.test(one)) + 1;
    if (!at || !rest[at]) return false;
    const tail = words?.slice(i + 1 + at);
    return readsPhone(tail && tail.length > 1 ? tail.map((word) => word.raw).join(' ') : rest.slice(at).join(' '), 'cmd', depth + 1);
  }
  return false;
}

function readsPhone(command: string, shell: Shell, depth: number): boolean {
  const statements = shell === 'ps' ? powershellStatements(command, true) : shell === 'cmd' ? cmdStatements(command, {}) : shStatements(command);
  return statements.some(({ words }) => executable(words.map(literal), shell, depth, words));
}

/** A shell source string, or the real argv of a native approval (never join argv and re-parse it as shell code). */
export function shellPhoneRefusal(command: string | readonly string[], platform: NodeJS.Platform = process.platform): string | undefined {
  const shell = platform === 'win32' ? 'ps' : 'sh';
  try {
    const hit = typeof command === 'string' ? readsPhone(command, shell, 0) : executable([...command], shell, 0);
    return hit ? REFUSAL : undefined;
  } catch { return undefined; } // the routing layer is not a shell parser or a sandbox
}
