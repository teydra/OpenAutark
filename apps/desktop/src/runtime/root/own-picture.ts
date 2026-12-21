// The person's picture in every company of theirs on this PC (Stanislaus 21.12.2026: "überall dasselbe Bild"). Which file
// it is, profile.avatarFileId, is one value for all their companies here (shared/model/settings-scope.ts, settings/
// shared-values.ts); its bytes lie in the company that stored it. A company that names the picture without having it
// takes the same bytes from another company of the same person here: read from that company's blobs folder, kept only
// when their hash is the id (the file is the same file), stored through this company's own store (files/store.ts).
// Owns: that copy. Never: writes into another company, takes bytes from a company of another person, or picks a picture.

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { REMOVED_FILE } from '../../shared/model/companies.ts';
import { blobParts } from '../../shared/files/serving.ts';
import type { Settings } from '../../shared/model/system.ts';
import type { FileStore, Logger } from '../contracts.ts';
import { otherCompanies } from '../accounts/company-homes.ts';
import { bound, type App } from './person.ts';

const FILE_ID = /^[0-9a-f]{64}$/;
/** A picture is never larger (an upload of a photo straight from a phone is a few MB). */
const MAX_BYTES = 40 * 1024 * 1024;

export interface OwnPictureDeps {
  app: App;
  files: Pick<FileStore, 'get' | 'put'>;
  settings: { get(): Settings };
  bus: { on(event: 'settings.updated', listener: () => void): () => void };
  log: Pick<Logger, 'info' | 'warn'>;
}

/** The bytes of file `id` from another company of this company's person here (undefined: none has them). */
export async function pictureFromSibling(app: App, id: string): Promise<Uint8Array | undefined> {
  const own = bound(app);
  if (!own || own.failed || !FILE_ID.test(id)) return undefined;
  let folders: string[];
  try { folders = otherCompanies(app); } catch { return undefined; } // one is being replaced: the next change tries again
  for (const dataDir of folders) {
    if (existsSync(path.join(dataDir, REMOVED_FILE))) continue;
    let theirs;
    try { theirs = bound({ ...app, dataDir }); } catch { continue; }
    if (!theirs || theirs.failed || theirs.id !== own.id) continue; // another person's company keeps its files
    const file = path.join(dataDir, 'blobs', ...blobParts(id));
    try {
      if ((await stat(file)).size > MAX_BYTES) continue;
      const bytes = new Uint8Array(await readFile(file));
      if (createHash('sha256').update(bytes).digest('hex') === id) return bytes;
    } catch { /* not there */ }
  }
  return undefined;
}

/** Brings the picture's bytes whenever this company names one it lacks; returns the stop. */
export function startOwnPicture(deps: OwnPictureDeps): () => void {
  const tried = new Set<string>(); // once per id and start: a company without the bytes waits for the next start or sync
  let running = false;
  let again = false;
  const check = async (): Promise<void> => {
    if (running) { again = true; return; }
    running = true;
    try {
      do {
        again = false;
        const id = deps.settings.get().profile?.avatarFileId;
        if (!id || !FILE_ID.test(id) || tried.has(id) || deps.files.get(id)) continue;
        tried.add(id);
        const bytes = await pictureFromSibling(deps.app, id);
        if (!bytes) continue;
        const ref = await deps.files.put(bytes, 'picture');
        deps.log.info('picture taken from another company of the person', { id: ref.id });
      } while (again);
    } catch (error) {
      deps.log.warn('picture not taken from another company', { error: String(error) });
    } finally { running = false; }
  };
  let off = () => {};
  try { off = deps.bus.on('settings.updated', () => void check()); } catch { /* no bus in tests */ }
  void check();
  return () => off();
}
