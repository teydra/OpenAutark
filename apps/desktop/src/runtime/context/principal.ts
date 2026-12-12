// Owns: the request attribution seam for Rebuild A. Only the runtime-owned run row may name a capture.
// Never: guesses a principal when the run row lacks trusted attribution. There is no capture without it. Reads
// separately stay closed until 0P authenticates the acting principal and binds agent callers to their exact run.
import type { Run } from '../../shared/model/runs.ts';

type RunRow = Run & { principal?: string };

export function contextPrincipal({ run }: { run: RunRow }): string | undefined {
  return run.principal || undefined;
}
