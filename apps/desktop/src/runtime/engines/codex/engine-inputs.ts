// Owns: Codex engine dependencies, wire tool definitions and the failed binding key.

import type { AccountLimits } from '../../../shared/model/providers.ts';
import type { EngineTurnInput } from '../types.ts';
import type { ManagedPathStore } from '../managed-session.ts';
import type { ToolNames } from '../shared.ts';
import type { SecurityLookup } from './native-gate.ts';
import type { Supervisor } from '../../system/supervisor.ts';
import type { ExecutableFinder } from '../../accounts/executables.ts';

/** Our tools as Codex dynamic tools (wire names, as at thread/start). */
export function dynamicTools(tools: EngineTurnInput['tools'], names: ToolNames): Array<Record<string, unknown>> {
  return tools.map((tool) => ({ type: 'function', name: names.wire(tool.name), description: tool.description, inputSchema: tool.inputSchema }));
}

// A ref can move between bindings and generation numbers can start over. Codex is implicit in this engine's map.
export function cutKey(input: Pick<EngineTurnInput, 'agentId' | 'account'>, thread: string, session: { ref: string; generation: number }): string {
  return JSON.stringify([input.agentId, thread, input.account.id, session.ref, session.generation]);
}

export interface CodexEngineDeps {
  supervisor: Supervisor;
  finder: ExecutableFinder;
  cwd: string; // the server process's own empty folder (system/paths.ts engineCwd); threads get their own cwd, never this one
  version: string;
  now?: () => number;
  idleMs?: number;
  /** Account-level limit pushes (also outside turns) → AccountService.updateLimits. */
  onLimits?: (accountId: string, limits: AccountLimits) => void;
  env?: NodeJS.ProcessEnv;
  /** A warning for the runtime log (CodexServer: why a connection closed). */
  log?: (message: string, data: Record<string, unknown>) => void;
  /** The real path of a thread's cwd (one more spelling to mark untrusted); default fs.realpath. */
  realpath?: (dir: string) => Promise<string>;
  /** Variables every agent shell gets (I02: gitSafeEnv; applied after Codex's KEY/SECRET/TOKEN excludes). */
  shellEnv?: Record<string, string>;
  /** Sicher-Runde 19.11.2026: services.security – Secure mode's sandbox and approval gate for agent turns (approvals.ts codexSecure). */
  security?: SecurityLookup;
  tempDir?: string; // 25.11.2026: <data>/tmp – TMP/TEMP/TMPDIR of a Secure-mode thread's shells (temp-env.ts secureShellEnv)
  managed?: ManagedPathStore; // 0.3.19: the persistent managed-shell marks (managed-path.ts); none: process memory only
}
