// How Claude Code is started in a terminal nobody sees: the command for each system, the few environment variables it gets
// and its settings for this one start (nothing is written into the login's own settings).
// Seen on Windows (conhost) and Linux (script); the macOS command follows its manual and has not been tried.
// Two hooks answer each prompt: the first hands the words over and blocks, the second blocks when the first cannot be
// reached. On top the program gets no tools, so a prompt that passed both could still do nothing on this PC.
// Owns: these three. Never: starts anything, hands over an API key (with one, Claude Code refuses to listen), or reads a sign-in.

import { NO_CLI_CRON, USER_SETTINGS_ONLY } from '../../engines/claude/status.ts';

export const COLS = 160;
export const ROWS = 40;

export interface Program { command: string; args: string[] }

/** The languages Claude Code's dictation knows (BCP 47). */
const LANGUAGES: ReadonlySet<string> = new Set(['cs', 'da', 'nl', 'en', 'fr', 'de', 'el', 'hi', 'id', 'it', 'ja', 'ko', 'no', 'pl', 'pt', 'ru', 'es', 'sv', 'tr', 'uk']);

/** `de-AT` → `de`; one it does not know is left out (it would hear English then, as without any). */
export function voiceLanguage(language: string | undefined): string | undefined {
  const short = language?.trim().toLowerCase().split(/[-_]/)[0] ?? '';
  const known = short === 'nb' || short === 'nn' ? 'no' : short;
  return LANGUAGES.has(known) ? known : undefined;
}

export function earSettings(hookUrl: string, language: string | undefined): Record<string, unknown> {
  return {
    voice: { enabled: true, mode: 'tap' },
    ...(language ? { language } : {}),
    prefersReducedMotion: true,
    hooks: { UserPromptSubmit: [{ hooks: [{ type: 'http', url: hookUrl, timeout: 10 }, { type: 'command', command: 'exit 2', timeout: 10 }] }] },
  };
}

export const earArgs = (settingsFile: string): string[] => ['--strict-mcp-config', ...USER_SETTINGS_ONLY, '--tools', '', '--settings', settingsFile];

const WINDOWS = ['SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA',
  'ProgramData', 'ProgramFiles', 'USERNAME', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE'];
/** The sound server is found through the session's own folders and addresses. */
const POSIX = ['PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TMPDIR', 'XDG_RUNTIME_DIR', 'XDG_CONFIG_HOME', 'DBUS_SESSION_BUS_ADDRESS',
  'PULSE_SERVER', 'PULSE_RUNTIME_PATH', 'PULSE_COOKIE', 'PIPEWIRE_REMOTE', 'PIPEWIRE_RUNTIME_DIR'];
/** How this network reaches the internet. */
const NETWORK = ['HTTP_PROXY', 'HTTPS_PROXY', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR'];

export function earEnv(base: NodeJS.ProcessEnv, platform: NodeJS.Platform, home: string): NodeJS.ProcessEnv {
  const given = new Map(Object.entries(base).map(([name, value]) => [name.toLowerCase(), value]));
  const env: NodeJS.ProcessEnv = {};
  for (const name of [...(platform === 'win32' ? WINDOWS : POSIX), ...NETWORK]) {
    const value = platform === 'win32' ? given.get(name.toLowerCase()) : base[name] ?? (NETWORK.includes(name) ? base[name.toLowerCase()] : undefined);
    if (value) env[name] = value;
  }
  if (env.HTTP_PROXY || env.HTTPS_PROXY) env.NO_PROXY = [given.get('no_proxy'), '127.0.0.1', 'localhost'].filter(Boolean).join(',');
  if (platform === 'win32') {
    const root = env.SystemRoot ?? 'C:\\Windows';
    // PowerShell runs the second hook on a PC without Git Bash
    env.Path = `${root}\\System32;${root};${root}\\System32\\WindowsPowerShell\\v1.0`;
  } else Object.assign(env, { TERM: 'xterm-256color', SHELL: '/bin/sh' });
  return Object.assign(env, NO_CLI_CRON, {
    CLAUDE_CONFIG_DIR: home,
    DISABLE_AUTOUPDATER: '1',
    IS_DEMO: '1', // a login made for agents never saw the first-start questions; this skips them
    CLAUDE_CODE_SKIP_PROMPT_HISTORY: '1', // what a person said stays out of the login's history
    CLAUDE_CODE_DISABLE_TERMINAL_TITLE: '1',
    CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION: 'false',
    CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY: '1',
    CLAUDE_CODE_DISABLE_OFFICIAL_MARKETPLACE_AUTOINSTALL: '1',
  });
}

const quoted = (word: string) => `'${word.replaceAll("'", "'\\''")}'`;

/** The program inside a terminal of COLS × ROWS whose keys and screen are our pipes. */
export function inTerminal(program: Program, platform: NodeJS.Platform, env: NodeJS.ProcessEnv): Program {
  if (platform === 'win32') {
    return { command: `${env.SystemRoot ?? 'C:\\Windows'}\\System32\\conhost.exe`, args: ['--headless', '--width', String(COLS), '--height', String(ROWS), '--', program.command, ...program.args] };
  }
  const sized = `stty cols ${COLS} rows ${ROWS}; exec ${[program.command, ...program.args].map(quoted).join(' ')}`;
  if (platform === 'darwin') return { command: 'script', args: ['-q', '/dev/null', '/bin/sh', '-c', sized] };
  return { command: 'script', args: ['-qfec', sized, '/dev/null'] };
}
