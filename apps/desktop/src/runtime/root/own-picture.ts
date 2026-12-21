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
import { sniffBinary } from '../../shared/files/mime.ts';
import type { Settings } from '../../shared/model/system.ts';
import type { FileStore, Logger } from '../contracts.ts';
import { otherCompanies } from '../accounts/company-homes.ts';
import { bound, type App } from './person.ts';

const FILE_ID = /^[0-9a-f]{64}$/;
/** A picture is never larger (an upload of a photo straight from a phone is a few MB). */
const MAX_BYTES = 40 * 1024 * 1024;
/** After a copy that found no bytes: the waits before it is tried again (about 15 minutes in all). */
const RETRY_MS: readonly number[] = [5_000, 20_000, 60_000, 3 * 60_000, 10 * 60_000];

export interface OwnPictureDeps {
  app: App;
  files: Pick<FileStore, 'get' | 'put'>;
  settings: { get(): Settings };
  bus: { on(event: 'settings.updated', listener: () => void): () => void };
  log: Pick<Logger, 'info' | 'warn'>;
  /** Tests: other waits than RETRY_MS. */
  retryMs?: readonly number[];
}

/** The bytes of file `id` from another company of this company's person here (undefined: none has them). */
export async function pictureFromSibling(app: App, id: string): Promise<Uint8Array | undefined> {
  const own = bound(app);
  if (!own || own.failed || !FILE_ID.test(id)) return undefined;
  let folders: string[];
  try { folders = otherCompanies(app); } catch { return undefined; } // one is being replaced: tried again later (startOwnPicture)
  for (const dataDir of folders) {
    if (existsSync(path.join(dataDir, REMOVED_FILE))) continue;
    let theirs;
    try { theirs = bound({ ...app, dataDir }); } catch { continue; }
    if (!theirs || theirs.failed || theirs.id !== own.id) continue; // another person's company keeps its files
    const file = path.join(dataDir, 'blobs', ...blobParts(id));
    try {
      if ((await stat(file)).size > MAX_BYTES) continue;
      const bytes = new Uint8Array(await readFile(file));
      if (!sniffBinary(bytes.subarray(0, 32))?.startsWith('image/')) continue; // a picture only, never another kind of file
      if (createHash('sha256').update(bytes).digest('hex') === id) return bytes;
    } catch { /* not there */ }
  }
  return undefined;
}

/**
 * Brings the picture's bytes whenever this company names one it lacks; returns the stop. A copy that finds no bytes (the
 * other company's file still on its way from another PC, a company folder being replaced) is tried again after each of
 * `retryMs` – by the timer only, so a burst of settings changes does not use the tries up – and then not before the next
 * start; another picture starts afresh.
 */
export function startOwnPicture(deps: OwnPictureDeps): () => void {
  const waits = deps.retryMs ?? RETRY_MS;
  const missed = new Map<string, number>(); // per picture: the copies that found no bytes since this start
  let running = false;
  let again = false;
  let due = false; // the retry timer ran: the picture that missed may be tried again
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const retry = (misses: number) => {
    if (stopped || timer || misses > waits.length) return;
    timer = setTimeout(() => { timer = undefined; due = true; void check(); }, waits[misses - 1]);
    timer.unref?.();
  };
  const check = async (): Promise<void> => {
    if (stopped) return;
    if (running) { again = true; return; }
    running = true;
    try {
      do {
        again = false;
        const id = deps.settings.get().profile?.avatarFileId;
        if (!id || !FILE_ID.test(id) || deps.files.get(id)) continue;
        const misses = missed.get(id) ?? 0;
        if (misses && !due) continue; // the timer tries it again (retry)
        due = false;
        let taken = false;
        try {
          const bytes = await pictureFromSibling(deps.app, id);
          if (bytes) {
            const ref = await deps.files.put(bytes, 'picture');
            deps.log.info('picture taken from another company of the person', { id: ref.id });
            taken = true;
          }
        } catch (error) {
          deps.log.warn('picture not taken from another company', { error: String(error) });
        }
        if (taken) { missed.delete(id); continue; }
        missed.set(id, misses + 1);
        retry(misses + 1);
      } while (again && !stopped);
    } finally { running = false; }
  };
  let off = () => {};
  try { off = deps.bus.on('settings.updated', () => void check()); } catch { /* no bus in tests */ }
  void check();
  return () => { stopped = true; if (timer) clearTimeout(timer); off(); };
}
