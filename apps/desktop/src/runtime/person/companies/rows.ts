// The only words about a company that travel before a tap. There is no user, code, name of a folder, role or size here.
// Owns: making and reading the complete set of rows, and reading small pictures. Never: ties, storage, sending or granting.

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { AppInfo } from '../../../shared/api/host-bridge.ts';
import type { CompanyEntry } from '../../../shared/model/companies.ts';
import { isKey } from '../../../shared/person/index.ts';
import { heldKey, offeredKey } from '../../remote/company-keys.ts';
import { companyFolder, withPictures } from '../../root/companies.ts';
import { companiesOfUser } from '../../root/local-users.ts';
import { loadingOf } from '../../remote/loading.ts';
import { bound } from '../../root/person.ts';

export type App = Pick<AppInfo, 'dataDir' | 'companies'>;
export interface Row { key: string; shifted?: true; name: string; digest?: string; state: 'here' | 'loading' }
export interface Here { rows: Row[]; pictures: Map<string, string>; current?: string }
export const MAX_ROWS = 60;
export const MAX_PICTURES = 8;
export const MAX_BYTES = 64 * 1024;
export const isDigest = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
export const digestOf = (icon: string): string => createHash('sha256').update(icon).digest('hex');
export const isPicture = (v: unknown): v is string => typeof v === 'string' && v.length <= 48_000 && /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v);

export function belongs(app: App, person: string): boolean {
  try {
    const who = bound(app);
    return !!who?.written && who.id === person;
  } catch { return false; }
}

export const loadingHere = (dir: string): boolean => !!loadingOf(dir);

/** A process without the lines needs only its own company's key, not another full scan of this PC. */
export function currentHere(app: App, person: string): string | undefined {
  const dir = app.dataDir;
  if (!belongs(app, person) || existsSync(path.join(dir, 'user-home.json')) || loadingHere(dir)) return undefined;
  const key = heldKey(dir);
  return isKey(key) && belongs(app, person) && !loadingHere(dir) ? key : undefined;
}

/** Only confirmed companies go to the person's other devices. Local duplicate
 * checks still count every held key, including a pending reservation. */
export const companiesToOffer = (app: App, person: string): Here =>
  companiesHere(app, person, loadingOf, offeredKey);

export function companiesHere(app: App, person: string, loading: (dir: string) => boolean | ReturnType<typeof loadingOf> = loadingOf, read: (dir: string) => { key?: string | null; shifted?: true } | undefined = (dir) => ({ key: heldKey(dir) })): Here {
  const here: Here = { rows: [], pictures: new Map() };
  if (!belongs(app, person)) return here;
  for (const entry of companiesOfUser(app)) {
    const dir = companyFolder(app, entry.id)!;
    if ((entry as CompanyEntry & { home?: boolean }).home || existsSync(path.join(dir, 'user-home.json'))) continue;
    const stage = loading(dir);
    if (!belongs({ ...app, dataDir: dir }, person) || (stage && stage !== 'filling')) continue;
    const { key, shifted } = read(dir) ?? {}; // also for this process: a stored key, no removed-here
    if (!isKey(key) || loading(dir) !== stage || !belongs({ ...app, dataDir: dir }, person)) continue;
    if (entry.current && !stage) here.current = key;
    if (here.rows.length === MAX_ROWS || here.rows.some((row) => row.key === key)) continue;
    const icon = withPictures(app, [entry])[0]?.logo;
    const digest = isPicture(icon) ? digestOf(icon) : undefined;
    if (digest && icon) here.pictures.set(digest, icon);
    here.rows.push({ key, ...(shifted && { shifted }), name: entry.label.trim().slice(0, 80), state: stage ? 'loading' : 'here', ...(digest ? { digest } : {}) });
  }
  return here;
}

/** Never store or relay the received object. Invalid snapshots cannot replace the last good one. */
export function rowsOf(value: unknown): Row[] | undefined {
  if (!Array.isArray(value) || value.length > MAX_ROWS || Buffer.byteLength(JSON.stringify(value)) > MAX_BYTES) return undefined;
  const rows: Row[] = [];
  for (const item of value) {
    const { key, name, digest, state, shifted } = (item ?? {}) as Partial<Row>;
    if (shifted !== undefined && shifted !== true) return undefined;
    if (!isKey(key) || rows.some((row) => row.key === key) || typeof name !== 'string' || name.length > 80 || !name.trim()) return undefined;
    if (digest !== undefined && !isDigest(digest)) return undefined;
    if (state !== 'here' && state !== 'loading') return undefined;
    rows.push({ key, ...(shifted && { shifted }), name: name.trim(), state, ...(digest ? { digest } : {}) });
  }
  return rows;
}

export function said(value: unknown): { n: string; rows: Row[] } | undefined {
  const { n, rows } = (value ?? {}) as { n?: unknown; rows?: unknown };
  if (typeof n !== 'string' || !/^[a-zA-Z0-9_-]{22}$/.test(n) || Buffer.byteLength(JSON.stringify(value)) > MAX_BYTES) return undefined;
  const read = rowsOf(rows);
  return read && { n, rows: read };
}
