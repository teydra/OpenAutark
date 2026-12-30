// Whether a website says that an Android app is its own: the file it publishes for this (Digital Asset Links).
// Owns: reading that file and what in it counts. Never: sends anything about the login or the job, only the site's name goes out;
// and never says more than the package: which key signed the app on the phone is not known here.

import { fetchPublicBytes } from '../http/public-fetch.ts';

const FILE = '/.well-known/assetlinks.json';
const MAX_BYTES = 512 * 1024;
const WAIT_MS = 5000;
/** What a site lets its app do: use its logins, or open its links. */
const COUNTS = new Set(['delegate_permission/common.get_login_creds', 'delegate_permission/common.handle_all_urls']);

type Fetch = (url: URL, maxBytes: number, signal: AbortSignal) => Promise<Buffer>;

/** Whether one of the statements in such a file names this app. */
export function namesApp(statements: unknown, pkg: string): boolean {
  if (!Array.isArray(statements)) return false;
  return statements.some((one: { relation?: unknown; target?: { namespace?: unknown; package_name?: unknown } } | null) =>
    Array.isArray(one?.relation) && one.relation.some((relation) => COUNTS.has(relation))
    && one.target?.namespace === 'android_app' && one.target.package_name === pkg);
}

/** Asks the site itself, then its www address. Without a clear yes it is a no. */
export async function siteOwnsApp(host: string, pkg: string, fetch: Fetch = fetchPublicBytes): Promise<boolean> {
  for (const name of host.startsWith('www.') ? [host] : [host, `www.${host}`]) {
    try {
      const file = await fetch(new URL(`https://${name}${FILE}`), MAX_BYTES, AbortSignal.timeout(WAIT_MS));
      if (namesApp(JSON.parse(file.toString('utf8')), pkg)) return true;
    } catch { /* no such file, or none that can be read: the next address, then no */ }
  }
  return false;
}
