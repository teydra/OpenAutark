// The Update button of this PC, pressed from another of the owner's PCs.
// Owns: what this PC answers that other one (host op app.update). The update itself is updates-wiring.ts.
import type { UpdateAnswer } from '../../shared/model/devices.ts';
import type { UpdateState } from '../../shared/model/system.ts';
import { WorkforceError } from '../../shared/errors.ts';

/** 19.11.2026 (host op app.update – system.update {device}): this PC's Update button, pressed from another of the owner's PCs; E4: what its updater said. */
export async function updateFromElsewhere(updates: { updateNow(): Promise<UpdateState> } | null | undefined, log: (line: string) => void): Promise<UpdateAnswer> {
  if (!updates) throw new WorkforceError('unavailable', 'The updater on this PC is not ready yet.');
  const { status, version, availableVersion, message, automaticInstall, needsPassword } = await updates.updateNow();
  log(`update from another PC: ${status}${availableVersion ? ` ${availableVersion}` : ''}`);
  // A .deb waits for its password at this PC: the other one hears "installs it by hand there".
  const waits = needsPassword && (status === 'available' || status === 'downloading' || status === 'downloaded');
  return { ok: true, status: waits ? 'available' : status, version, automaticInstall: waits ? false : automaticInstall, ...(availableVersion ? { availableVersion } : {}), ...(message ? { message } : {}) };
}
