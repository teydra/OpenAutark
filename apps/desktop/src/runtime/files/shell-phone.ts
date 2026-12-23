// Keeps recognizable phone commands out of agent shells (shell.exec and native permission requests that reach us).
// Like shell-deletes.ts, this looks at executable positions in literal commands, not the contents of arguments or files.
// It is a routing guard, not a sandbox: scripts, aliases, computed commands and direct USB/network access are not fenced.
// One form runs (2.1.145): `adb -s <serial> <step>` with a serial phone.connect gave this agent, a phone whose person switched on
// Full access. That call went through the phone's own gate, and the link behind the serial ends with their switches (phone/app-shell.ts).
// Owns: the phone command recognition and refusal, and who was given which serial. Never: runs a command or touches Autark's internal ADB driver.

import { SOCKET_FILE } from '../phone/adb-exec.ts';
import { cmdStatements, commandName, powershellStatements, shStatements, type Word } from './shell-words.ts';

const REFUSAL = 'Phones go through phone.* – ask for phone use on that phone. From my shell only `adb -s <serial> <step>` runs, with the serial phone.connect {phone} gave me (Full access on that phone).';
const NO_PORT_THERE = ` On this phone itself every app reaches 127.0.0.1, so \`forward\` listens on a file there, never on a port: adb -s <serial> forward ${SOCKET_FILE}/tmp/<name> <remote>.`;
/** The steps that stay on the one phone; the rest (connect, kill-server, tcpip …) would change the PC's adb or the link itself, or open the PC to the phone (reverse). */
const ON_THE_PHONE = new Set(['shell', 'exec-out', 'exec-in', 'push', 'pull', 'sync', 'install', 'install-multiple', 'install-multi-package', 'uninstall',
  'logcat', 'bugreport', 'forward', 'get-state', 'get-serialno', 'wait-for-device']);
const given = new Map<string, Set<string>>();

/** phone.connect opened this phone for this agent. */
export function giveSerial(serial: string, agentId: string): void {
  given.set(serial, (given.get(serial) ?? new Set()).add(agentId));
}

/** Its link has ended. */
export function takeSerial(serial: string): void { given.delete(serial); }

/** A runtime that lives on the phone gets a file as serial (phone/app-shell.ts): a forward there opens no port either. */
const opensPort = ([, serial = '', step, ...rest]: string[]): boolean =>
  step === 'forward' && serial.startsWith(SOCKET_FILE) && !(rest.find((word) => !word.startsWith('-')) ?? SOCKET_FILE).startsWith(SOCKET_FILE);
const mine = (args: string[], agentId: string | undefined): boolean =>
  agentId !== undefined && args[0] === '-s' && given.get(args[1] ?? '')?.has(agentId) === true && ON_THE_PHONE.has(args[2] ?? '') && !opensPort(args);
const onItsPhone = (agentId: string | undefined): boolean =>
  agentId !== undefined && [...given].some(([serial, agents]) => serial.startsWith(SOCKET_FILE) && agents.has(agentId));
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

function executable(args: string[], shell: Shell, depth: number, agentId: string | undefined, words?: Word[]): boolean {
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
  if (phoneTool(head)) return !(commandName(head) === 'adb' && mine(args.slice(i + 1), agentId));
  if (depth >= 4) return false;
  const name = commandName(head);
  const rest = args.slice(i + 1);
  if (SH.has(name)) {
    const at = scriptAt(rest, /^-[a-zA-Z]*c[a-zA-Z]*$/);
    return at >= 0 && rest[at] !== undefined && readsPhone(rest[at], 'sh', depth + 1, agentId);
  }
  const script = (at: number) => {
    const tail = words?.slice(i + 1 + at);
    return tail && tail.length > 1 ? tail.map((word) => word.raw).join(' ') : rest.slice(at).join(' ');
  };
  if (PS.has(name)) {
    const at = scriptAt(rest, /^-(?:c|command)$/i);
    if (at < 0 || rest[at] === undefined) return false;
    return readsPhone(script(at), 'ps', depth + 1, agentId);
  }
  if (name === 'cmd') {
    const at = rest.findIndex((one) => /^\/[ck]$/i.test(one)) + 1;
    if (!at || !rest[at]) return false;
    return readsPhone(script(at), 'cmd', depth + 1, agentId);
  }
  return false;
}

function readsPhone(command: string, shell: Shell, depth: number, agentId: string | undefined): boolean {
  const statements = shell === 'ps' ? powershellStatements(command, true) : shell === 'cmd' ? cmdStatements(command, {}) : shStatements(command);
  return statements.some(({ words }) => executable(words.map(literal), shell, depth, agentId, words));
}

/** A shell source string, or the real argv of a native approval (never join argv and re-parse it as shell code). */
export function shellPhoneRefusal(command: string | readonly string[], agentId?: string, platform: NodeJS.Platform = process.platform): string | undefined {
  const shell = platform === 'win32' ? 'ps' : 'sh';
  try {
    const hit = typeof command === 'string' ? readsPhone(command, shell, 0, agentId) : executable([...command], shell, 0, agentId);
    return hit ? onItsPhone(agentId) && /\bforward\b/.test(String(command)) ? REFUSAL + NO_PORT_THERE : REFUSAL : undefined;
  } catch { return undefined; } // the routing layer is not a shell parser or a sandbox
}
