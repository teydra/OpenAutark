// The one filesystem reader for agent.json, used by agent core and the native home folder picker.
// Owns: the manifest file read and its size/type checks. Never: applies a manifest or grants permissions.
import { lstatSync, readFileSync } from 'node:fs';

/** agent.json as it is on disk; undefined for missing, linked, oversized or unreadable files. */
export function readManifest(file: string): string | undefined {
  try {
    const info = lstatSync(file);
    return info.isFile() && info.size <= 64 * 1024 ? readFileSync(file, 'utf8') : undefined;
  } catch {
    return undefined;
  }
}
