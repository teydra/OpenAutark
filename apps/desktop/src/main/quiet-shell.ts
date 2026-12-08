// UI tests (WORKFORCE_TEST_QUIET_SHELL, set by scripts/test-network-env.mjs): opening a file, a folder or a link stays a
// main.log line instead of a window on the PC's real desktop (Lea 08.12).
// Owns: installQuietShell. Never: opens anything or decides when it applies (desktop.ts does).
import type { shell } from 'electron';

export function installQuietShell(real: typeof shell, enabled: boolean, log: { line(message: string): void }): void {
  if (!enabled) return;
  real.openPath = async (target: string) => { log.line(`test: openPath not shown: ${target}`); return ''; };
  real.showItemInFolder = (target: string) => { log.line(`test: showItemInFolder not shown: ${target}`); };
  real.openExternal = async (url: string) => { log.line(`test: openExternal not shown: ${url}`); };
}
