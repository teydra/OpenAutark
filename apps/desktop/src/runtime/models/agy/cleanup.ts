// Owns: bounded cleanup of Antigravity run files. Never: scans or removes paths other than the supplied target.
import { rm } from 'node:fs/promises';

// Windows can keep a run's cwd busy after its CLI exits. Do not hold up the caller:
// give EBUSY one more bounded chance in the background after Node's own retries.
export async function removeAgyFile(target: string, warn: (error: unknown) => void,
  remove: typeof rm = rm, later: (fn: () => void) => void = (fn) => { setTimeout(fn, 5000).unref(); }): Promise<void> {
  const attempt = () => remove(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  try { await attempt(); } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'EBUSY') { warn(error); return; }
    later(() => { void attempt().catch(warn); });
  }
}
