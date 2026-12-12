// "An export is in progress since T" (0.3.55, Sara's real runs): the browser's password export is a plain-text file the guided
// export deletes itself – unless Autark is gone before it can (a crash, a power cut, the person quitting). So the click leaves one
// small marker, just the time of the first click, and it is removed once no export file is left; at the next look (secrets.browserLeft) a marker
// that is still there means "look in the person's folders for a password file written since then". A marker nobody clicked again for
// a day is not believed any more: else a CSV the person keeps on purpose (their own backup) would be named as left behind.
// Owns: the marker file. Never: holds a name, a folder, a browser or a password – only the time of the first click.

import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const markerFile = (temp: string): string => path.join(temp, 'browser-export-since.json');

/** How long after the last click the marker counts (the wait itself is 10 minutes, WAIT_MS). */
const MARKER_MAX_MS = 24 * 60 * 60_000;

/** The click at `since`: from now on a crash leaves this behind. A second click keeps the first one's time – a file saved between the two is still found. */
export function markExportStarted(temp: string, since: number): void {
  try {
    const first = Math.min(exportStartedAt(temp) ?? since, since);
    mkdirSync(temp, { recursive: true });
    writeFileSync(markerFile(temp), JSON.stringify({ since: first }), { mode: 0o600 });
  } catch { /* no marker: an export still works, only the look after a crash is lost */ }
}

/** The time of an export that did not end cleanly; undefined when there is none (or the marker is too old or no number). */
export function exportStartedAt(temp: string): number | undefined {
  try {
    if (Date.now() - statSync(markerFile(temp)).mtimeMs > MARKER_MAX_MS) return undefined; // written anew at every click
    const { since } = JSON.parse(readFileSync(markerFile(temp), 'utf8')) as { since?: unknown };
    return typeof since === 'number' && Number.isFinite(since) && since > 0 && since <= Date.now() ? since : undefined;
  } catch { return undefined; }
}

/** The export ended and no password file is left. */
export function clearExportMarker(temp: string): void {
  try { rmSync(markerFile(temp), { force: true }); } catch { /* the next look clears it */ }
}
