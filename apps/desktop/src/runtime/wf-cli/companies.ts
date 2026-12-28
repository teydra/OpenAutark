// A terminal opened outside the app can have a user home as its default folder. Never guess a company of another
// registered user, or the user's choice among several. Only runtime.json can report a home: the runtime that runs in it says so.
// Owns: candidate folders only. Never: reads a database, starts a process, or returns any part of a runtime file.
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { folderBinding, homeUser, registrationId } from '../../shared/home-user.ts';
import { isCompanyId, LOCAL_PROFILE_FILE, parseRuntimeFile, REMOVED_FILE, RUNTIME_FILE } from '../../shared/model/companies.ts';

function read(dir: string, name: string): string | undefined {
  const file = path.join(dir, name);
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return;
  if (!stat.isFile() || stat.nlink !== 1) throw new Error('Unreadable file.');
  return readFileSync(file, 'utf8');
}

function registered(root: string, id: string | undefined): boolean {
  let dir = root;
  for (const part of id ? ['.profiles', 'local', id] : ['.profiles', 'local']) {
    dir = path.join(dir, part);
    const stat = lstatSync(dir, { throwIfNoEntry: false });
    if (!stat) return false;
    if (!stat.isDirectory()) throw new Error('Unreadable local profile.');
  }
  return !!id || readdirSync(dir).some((name) => registrationId.test(name));
}

/** Promotion withdraws the publication before committing, even if an old mark turns up later. */
function home(dir: string, binding: ReturnType<typeof folderBinding>): boolean {
  if (!binding || binding.reserved) return false;
  const text = read(dir, 'user-home.json');
  if (!text || text.length > 1024) return false;
  const mark = JSON.parse(text);
  if (mark?.version !== 1 || mark.user !== binding.user) return false;
  const runtime = read(dir, RUNTIME_FILE);
  return !!runtime && (parseRuntimeFile(runtime)?.pid ?? 0) > 0 && JSON.parse(runtime).home === true;
}

export interface Candidate { dir: string; pending: boolean }

/** A follow mark can outlast the last page. Only the app can tell; wf must ask rather than skip a running candidate. */
export function fromHome(first: string): Candidate[] | undefined {
  let verified = false;
  try {
    if (!lstatSync(first).isDirectory()) return;
    const binding = folderBinding(read(first, LOCAL_PROFILE_FILE));
    if (!home(first, binding)) return;
    verified = true;
    if ([REMOVED_FILE, '.follow.json'].some((file) => lstatSync(path.join(first, file), { throwIfNoEntry: false }))) return [];
    const root = first + ' Companies';
    const bucket = (user?: string) => homeUser(user, (id) => registered(root, id));
    const own = bucket(binding?.user);
    if (own === undefined || !lstatSync(root, { throwIfNoEntry: false })?.isDirectory()) return [];
    return readdirSync(root, { withFileTypes: true }).flatMap((item) => {
      if (!item.isDirectory() || !isCompanyId(item.name)) return [];
      const dir = path.join(root, item.name);
      if (lstatSync(path.join(dir, REMOVED_FILE), { throwIfNoEntry: false })) return [];
      if (!lstatSync(path.join(dir, RUNTIME_FILE), { throwIfNoEntry: false })) return [];
      const other = folderBinding(read(dir, LOCAL_PROFILE_FILE));
      if (bucket(other?.user) !== own) return [];
      const pending = !!lstatSync(path.join(dir, '.follow.json'), { throwIfNoEntry: false });
      return pending || !home(dir, other) ? [{ dir, pending }] : [];
    }).sort((a, b) => a.dir.localeCompare(b.dir, 'en', { numeric: true }));
  } catch { return verified ? [] : undefined; }
}
