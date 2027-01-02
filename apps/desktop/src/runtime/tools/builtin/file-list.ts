// What files.list shows (files.ts): a folder's entries, at most LIST_ENTRIES, or a file's own size and time. A step's
// waitFor {file} and a wait on files.list look through it too: in such a look (ctx.look) a path still to come is an
// answer (NOT_THERE), and any other failure is thrown, so the wait reports it and never takes it for "not there yet".
// Owns: the listing's lines and bound. Never: resolves or gates a path (files.ts), or says what lies near a miss (file-miss.ts).

import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { NOT_THERE } from '../../waits/short.ts';

/** How many entries of a folder files.list shows; the rest is counted (B-089). */
export const LIST_ENTRIES = 500;

/** The lines for dir, or undefined when nothing can be read there (a miss). */
export async function listing(dir: string, look: boolean): Promise<string | undefined> {
  try {
    const found = await stat(dir);
    if (found.isFile()) return `file ${path.basename(dir)} · ${found.size} bytes · changed ${new Date(found.mtimeMs).toISOString()}`;
    const entries = await readdir(dir, { withFileTypes: true });
    const lines = entries.slice(0, LIST_ENTRIES).map((entry) => `${entry.isDirectory() ? 'dir ' : 'file'} ${entry.name}`);
    const rest = entries.length - lines.length; // B-089: what is not shown is said, with the call that finds it
    if (rest > 0) lines.push(`[${LIST_ENTRIES} of ${entries.length} entries shown; ${rest} more are in this folder – files.search with a part of a name and this path finds them.]`);
    return lines.length ? lines.join('\n') : '(empty)';
  } catch (error) {
    if (!look) return undefined;
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return NOT_THERE;
    throw error;
  }
}
