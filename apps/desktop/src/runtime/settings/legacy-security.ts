// Settings bridge 0.3.20 (sicher-1119), retained for skipped-version upgrades.
// Run before SettingsStore: it does not recognize the old profile keys. Keep the person's
// rules in both modes and the old Careful guidance in Trust, as the original bridge did.
// Use today's shipped text for new topic files (no obsolete template to remove later).
// Owns: the old profile settings conversion and its safety copy. Never: changes agent instructions.

import { constants, copyFileSync, mkdirSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { AGENT_CORE_DIR } from '../../shared/model/agent-core.ts';
import { MAX_SCOPE_ITEMS, SECURITY_DIR, SECURITY_MODES, securityDefaults, type SecurityMode } from '../../shared/model/security-settings.ts';

import type { Logger } from '../contracts.ts';
import { backupDir } from '../db/upgrade.ts';
import { ROOT_SETTINGS } from '../root/layout.ts';
import { readText, writeAtomic } from '../root/text-doc.ts';
import { parseText } from './schema.ts';
import { fillName } from '../security/topics.ts';

const LIMITS = { maxBytes: 1024 * 1024 };
type Plain = Record<string, unknown>;
const isPlain = (value: unknown): value is Plain => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Where a path starts in free text: a drive (C:\ or C:/), a share (\\server) or a / after a space, quote or the start. */
const PATH_START = /[A-Za-z]:[\\/]|\\\\(?=[^\\\s])|(?<=^|[\s"'`(,;])\/(?=[^\s/])/g;

/** A path cut out of a sentence: the words and marks that join it to the next one off, a trailing separator off (not a root's). */
function tidyPath(raw: string): string {
  let value = raw.trim();
  for (let next = ''; next !== value; ) {
    next = value;
    value = value.replace(/\s+(?:and|und|or|oder|&)$/i, '').replace(/[\s,;:"'`()]+$/, '').replace(/\.$/, '');
  }
  return /[\\/]$/.test(value) && !/^(?:[A-Za-z]:)?[\\/]$/.test(value) ? value.slice(0, -1) : value;
}

/** Every absolute path in a "Released folders: …" line, whatever words stand around them (none: []). */
function releasedFolders(line: string): string[] {
  const starts = [...line.matchAll(PATH_START)].map((match) => match.index);
  return starts.map((start, index) => tidyPath(line.slice(start, starts[index + 1] ?? line.length))).filter((value) => value.length >= 2 && value.length <= 1024);
}

/** The folders every agent at home here had released in its old careful line (agents/<id>/SYSTEM.md), each once. */
function releasedOfAgents(dataDir: string): string[] {
  const found = new Map<string, string>();
  let ids: string[] = [];
  try { ids = readdirSync(path.join(dataDir, AGENT_CORE_DIR)); } catch { return []; }
  for (const id of ids) {
    const read = readText(path.join(dataDir, AGENT_CORE_DIR, id, 'SYSTEM.md'), LIMITS);
    if (read.kind !== 'ok') continue;
    for (const match of read.text.matchAll(/Released folders:([^\n]*)/g)) {
      for (const folder of releasedFolders(match[1])) {
        const key = process.platform === 'win32' ? folder.toLowerCase() : folder;
        if (!found.has(key) && found.size < MAX_SCOPE_ITEMS) found.set(key, folder);
      }
    }
  }
  return [...found.values()];
}

/** The old text for every agent without the old default robot line ('' when nothing else is in it). */
function ownLines(text: unknown): string {
  if (typeof text !== 'string') return '';
  const robot = new Set([
    '„Ich bin kein Roboter“-Prüfungen (CAPTCHAs) löse ich nicht.',
    `I don't solve "I'm not a robot" checks (CAPTCHAs).`,
  ]);
  return text.replace(/\r\n?/g, '\n').split('\n').filter((line) => !robot.has(line.trim())).join('\n').trim();
}

/** Appends `extra` below the mode's general text (its file, else the default with the name); no-op when already there. */
function appendGeneral(dataDir: string, resourcesDir: string, mode: SecurityMode, extra: string, name: string): void {
  const file = path.join(dataDir, SECURITY_DIR, mode, 'general.md');
  const own = readText(file, LIMITS);
  if (own.kind === 'problem') throw new Error('Could not read the security general topic.');
  const shipped = readText(path.join(resourcesDir, SECURITY_DIR, mode, 'general.md'), LIMITS);
  const base = own.kind === 'ok' ? own.text.trim() : fillName(shipped.kind === 'ok' ? shipped.text.trim() : '', name);
  if (base.includes(extra)) return;
  mkdirSync(path.dirname(file), { recursive: true });
  writeAtomic(file, `${[base, extra].filter(Boolean).join('\n\n')}\n`, undefined, () => {
    const current = readText(file, LIMITS);
    if (current.kind !== own.kind || (current.kind === 'ok' && own.kind === 'ok' && current.text !== own.text)) {
      throw new Error('The security general topic changed during migration.');
    }
  });
}

/** Write topics first, then consume the old keys; a retry after any interruption is safe. */
export function migrateLegacySecurity(dataDir: string, resourcesDir: string, log?: Logger): void {
  const file = path.join(dataDir, ROOT_SETTINGS);
  const read = readText(file, LIMITS);
  if (read.kind !== 'ok') return;
  const data = parseText(read.text).data;
  if (!data || !isPlain(data.profile)) return;
  const profile = data.profile;
  if (!('pcAccess' in profile) && !('forEveryAgent' in profile)) return;
  // The DB safety copy cannot restore settings.json. Keep the exact original file (including JSONC comments).
  const backup = backupDir(dataDir);
  mkdirSync(backup, { recursive: true, mode: 0o700 });
  try { copyFileSync(file, path.join(backup, 'legacy-security-settings.jsonc'), constants.COPYFILE_EXCL); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  const legacyCareful = !isPlain(data.security) && profile.pcAccess === 'careful';
  const folders = legacyCareful ? releasedOfAgents(dataDir) : [];
  if (!isPlain(data.security)) data.security = { ...securityDefaults('trust'), writeFolders: folders, ...(legacyCareful ? { write: 'chosen' } : {}) };
  const extra = ownLines(profile.forEveryAgent);
  const name = typeof profile.name === 'string' ? profile.name : '';
  if (extra) for (const mode of SECURITY_MODES) appendGeneral(dataDir, resourcesDir, mode, extra, name);
  if (legacyCareful) {
    const released = folders.length ? ' Released folders: ' + folders.join(', ') + '.' : '';
    appendGeneral(dataDir, resourcesDir, 'trust',
      'I can read and look where it helps. I change, install and delete on my own only in our workspace, my home project, this company’s data folder and released folders, or at the person’s request. For other changes I ask first.' + released, name);
  }
  delete profile.pcAccess;
  delete profile.forEveryAgent;
  writeAtomic(file, `${JSON.stringify(data, null, 2)}\n`, undefined, () => {
    const current = readText(file, LIMITS);
    if (current.kind !== 'ok' || current.text !== read.text) throw new Error('Settings changed during security migration.');
  });
  log?.info('legacy security settings migrated');
}
