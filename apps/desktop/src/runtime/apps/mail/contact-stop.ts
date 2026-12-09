// Owns: explicit contact stops from a configured local DNC file, read for every delivery.
// Never: infers stops from message text or keeps a second contact list.
import { readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { domainToASCII } from 'node:url';
import { MailError } from './mailbox.ts';

function domain(value: string): string {
  const out = domainToASCII(value.trim().toLowerCase().replace(/\.$/, ''));
  if (!out || !/^[a-z0-9.-]+$/.test(out) || out.split('.').some((s) => !s || s.startsWith('-') || s.endsWith('-'))) throw new Error();
  return out;
}
function address(value: string): string {
  const parts = value.trim().toLowerCase().split('@');
  if (parts.length !== 2 || !parts[0] || /[\s<>]/.test(parts[0])) throw new Error();
  return `${parts[0]}@${domain(parts[1])}`;
}
/**
 * 09.12.2026 (4.4.4: mail.json syncs and agents move between PCs): the list file a configured path names on this PC. A relative
 * path (`/` or `\` alike) is the company workspace's file, so one list in the workspace works on every PC; an absolute one stays.
 * A path that can't be one here (another system's drive path, outside the workspace, no workspace) stays as written, and the
 * check refuses it by name.
 */
export function contactStopPath(configured: string, workspace: string | undefined): string {
  if (isAbsolute(configured) || !workspace || /^[a-zA-Z]:[\\/]|^[\\/]{2}/.test(configured)) return configured;
  const full = resolve(workspace, configured.replace(/\\/g, '/'));
  const inside = relative(workspace, full);
  return inside && inside !== '..' && !inside.startsWith(`..${sep}`) && !isAbsolute(inside) ? full : configured;
}

export function assertContactRecipients(file: string | undefined, recipients: string[]): void {
  if (file === undefined) return;
  let stopped = false;
  try {
    if (!isAbsolute(file)) throw new Error();
    const rows: unknown = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    if (!Array.isArray(rows)) throw new Error();
    const addresses = new Set<string>();
    const domains: string[] = [];
    for (const row of rows) {
      if (!row || typeof row !== 'object' || row.status !== 'DNC') throw new Error();
      for (const [key, normalize, dest] of [['addresses', address, addresses], ['organization_domains', domain, domains]] as const) {
        const values = row[key] ?? [];
        if (!Array.isArray(values)) throw new Error();
        for (const value of values) {
          if (typeof value !== 'string') throw new Error();
          const normalized = normalize(value);
          if (dest instanceof Set) dest.add(normalized); else dest.push(normalized);
        }
      }
    }
    stopped = recipients.some((recipient) => {
      const normalized = address(recipient), host = normalized.split('@')[1];
      return addresses.has(normalized) || domains.some((d) => host === d || host.endsWith(`.${d}`));
    });
  } catch { throw new MailError(`Not sent: the contact-stop list ${file} could not be read or is not valid (a relative path is read from the company workspace).`); }
  if (stopped) throw new MailError('Not sent: recipient matches an explicit contact stop.');
}
