// What a CLI engine's own tool needs from the security gate – one table for Claude Code's tools, ACP's tool-call kinds and
// Codex's approval requests, read by the three engine adapters (engines/claude/permissions.ts, engines/acp/permissions.ts,
// engines/codex/approvals.ts) before they ask the one gate (engines/codex/native-gate.ts gateNative). Secure mode only:
// in Trust mode the engines keep their own flags and nothing asks.
// Each entry: the switch, whether the files the step names are what it is about (`files`), and how a web step finds its
// site ('search': none, a search; 'url': its URL's host). `*` is an engine's step this table does not know – Claude Code's:
// commands with the files it names (a closed folder stays closed), ACP's: commands. Codex's keys are the kinds of request
// its adapter tells apart: a command (`network` when it asks for a host, `outside` when it wants to leave the sandbox
// while commands are open), a file change, more permissions (`permissionsNetwork` when only the network).
// Owns: the table and nativeNeed. Never: reads a request (each adapter does), decides (policy.ts) or asks (native-gate.ts).

import type { SecuritySwitch } from '../../shared/model/security-settings.ts';

/** One native step's need: its switch, whether its files are what it is about, how a web step names its site. */
export interface NativeNeed { capability: SecuritySwitch; files?: true; web?: 'search' | 'url' }

/** The engines whose own tools ask the gate. */
export type NativeEngine = 'claude' | 'acp' | 'codex';

const READ: NativeNeed = { capability: 'read', files: true };
const WRITE: NativeNeed = { capability: 'write', files: true };
const COMMANDS: NativeNeed = { capability: 'commands' };
const FETCH: NativeNeed = { capability: 'web', web: 'url' };

/** Per engine: its tool (or kind) → the need; `null`: nothing to ask (a step that only thinks). */
const NATIVE_NEEDS: Readonly<Record<NativeEngine, Readonly<Record<string, NativeNeed | null>>>> = {
  claude: {
    Read: READ, Glob: READ, Grep: READ, LS: READ, NotebookRead: READ,
    Edit: WRITE, Write: WRITE, NotebookEdit: WRITE, MultiEdit: WRITE,
    Bash: COMMANDS, PowerShell: COMMANDS,
    WebSearch: { capability: 'web', web: 'search' }, WebFetch: FETCH,
    '*': { capability: 'commands', files: true },
  },
  acp: {
    read: READ, search: READ, edit: WRITE, delete: WRITE, move: WRITE, execute: COMMANDS, fetch: FETCH, think: null,
    '*': COMMANDS,
  },
  codex: {
    command: COMMANDS, network: { capability: 'web' }, outside: WRITE, fileChange: WRITE, permissions: WRITE, permissionsNetwork: { capability: 'web' },
  },
};

/** The need of one engine's own tool by its name or kind (its `*` when the table does not know it; null: nothing to ask). */
export function nativeNeed(engine: NativeEngine, tool: string): NativeNeed | null {
  const table = NATIVE_NEEDS[engine];
  const own = Object.hasOwn(table, tool) ? table[tool] : table['*'];
  return own === undefined ? COMMANDS : own;
}
