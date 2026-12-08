// The file system as it is on disk, for walks that delete (task 3.4.11). Inside Electron – the runtime is a utility
// process – Node's fs is patched for .asar archives: lstat calls `app.asar` a folder and opendir lists its inside, so a
// recursive delete walks into an archive and ends in ENOTDIR with the folder half gone. Electron's `original-fs` is the
// unpatched fs; outside Electron (tests, the CLI under plain Node) node:fs/promises is already that.
// Owns: which fs a delete walk uses. Never: decides what may be deleted (delete-zones.ts).

import * as nodeFs from 'node:fs/promises';
import { createRequire } from 'node:module';

const load = createRequire(import.meta.url);

/** fs/promises without Electron's asar patch: an .asar file is a file. */
export const rawFs: typeof nodeFs = process.versions.electron !== undefined
  ? (load('original-fs') as typeof import('node:fs')).promises
  : nodeFs;
