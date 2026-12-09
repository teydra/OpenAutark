// Old data takeover (product wish 05.12.2026, built 07.12.2026): after a start that set the earlier data aside (main/old-profile.ts
// – its note OLD_PROFILE_FILE names the folder), what still means the same here is taken over from that folder, read-only:
// memory notes, shared skills and theme.css (files.ts), the profile and window settings that are still the defaults here,
// and each secret this app's own key can still decrypt (on Windows the key lived in the old folder, so usually none – on
// macOS and Linux the keyring's key stays the same). Chats and open tasks are not imported as rows (their ids, numbers and
// sync units would collide, and old open work would wake agents that no longer exist): they are written as readable
// Markdown into <data>/old-data/ (report.ts). The report (REPORT.md there) says what was taken over and what was not, and
// the marker (takeover.json) that it ran – so a second start imports nothing twice. What happens next is the person's
// question (consent.ts). Runs in the background after the start steps; never throws.
// Owns: the order of the steps, the settings and secrets rules, the marker. Never: writes, locks or deletes anything in
// the old folder, writes a secret's value anywhere but the secret store, or overwrites what the new folder already has.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { RuntimeServices } from '../contracts.ts';
import { OLD_PROFILE_FILE, parseOldProfileNote, type OldProfileNote } from '../../shared/model/old-profile.ts';
import { parseText } from '../settings/schema.ts';
import { readTotp, toOtpauth } from '../secrets/totp.ts';
import { agentFolders, copyMemory, copySkills, copyTheme, leftEntries, workspaceInside, type CopyCount } from './files.ts';
import { OldDb, type OldSecret } from './read-db.ts';
import { reportText, writeTranscripts } from './report.ts';

export const OLD_DATA_DIR = 'old-data';
export const MARKER = 'takeover.json';
export const REPORT = 'REPORT.md';
/** Lines per chat in its Markdown file (the newest). */
export const PER_CHAT = 2000;
/** How long one decrypt may wait for the keychain. */
const DECRYPT_MS = 5000;

export type Services = Pick<RuntimeServices, 'paths' | 'log' | 'clock' | 'settings' | 'secrets'> & { host: Pick<RuntimeServices['host'], 'decrypt'> };

export interface SecretsOutcome { taken: string[]; unreadable: string[]; existing: string[]; failed: string[] }

export interface Takeover {
  version: 1;
  source: string;
  reason: string;
  schema?: number;
  at: number;
  database: 'read' | 'missing' | 'unreadable';
  problem?: string;
  memory: CopyCount & { keyed: Record<string, number> };
  skills: CopyCount & { names: string[] };
  theme: boolean;
  settings: string[];
  secrets: SecretsOutcome;
  agents: Array<{ name: string; role: string; folder?: string; archived: boolean; system: boolean; human: boolean; skills: number }>;
  chats: { count: number; messages: number; cut: number };
  tasks: number;
  left: Array<{ entry: string; what: string }>;
  workspaceInside: boolean;
  /** consent.ts: the person's to-do, their answer, the Manager's task after a yes. */
  consentTaskId?: string;
  answer?: 'yes' | 'no' | 'restore';
  recoverTaskId?: string;
  /** consent.ts (bridge, 08.12.2026): the to-do that only offers to bring the folder back, how often it was asked, and that its answer was read. */
  restoreTaskId?: string;
  restoreAsked?: number;
  restoreSettled?: boolean;
}

export const oldDataDir = (dataDir: string) => path.join(dataDir, OLD_DATA_DIR);

/** The note of the start that set data aside, or undefined. */
export function oldProfileNote(dataDir: string): OldProfileNote | undefined {
  try { return parseOldProfileNote(readFileSync(path.join(dataDir, OLD_PROFILE_FILE), 'utf8')); } catch { return undefined; }
}

/** consent.ts: the note says the to-do offered to bring its folder back (and a problem from the last try was told). */
export function markRestoreOffered(dataDir: string, note: OldProfileNote): void {
  const file = path.join(dataDir, OLD_PROFILE_FILE);
  writeFileSync(`${file}.part`, `${JSON.stringify({ ...note, restoreOffered: true, restoreProblem: undefined }, null, 2)}\n`, { mode: 0o600 });
  renameSync(`${file}.part`, file);
}

export function readMarker(dataDir: string): Takeover | undefined {
  try {
    const value = JSON.parse(readFileSync(path.join(oldDataDir(dataDir), MARKER), 'utf8')) as Takeover;
    return value && value.version === 1 && typeof value.source === 'string' ? value : undefined;
  } catch { return undefined; }
}

export function writeMarker(dataDir: string, value: Takeover): void {
  const file = path.join(oldDataDir(dataDir), MARKER);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(`${file}.part`, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(`${file}.part`, file);
}

/** Settings that mean the same in every version, taken only while the new value is still its default. */
const SETTINGS: ReadonlyArray<{ section: 'profile' | 'preferences'; key: string; unset: (value: unknown) => boolean }> = [
  { section: 'profile', key: 'name', unset: (value) => !value },
  { section: 'profile', key: 'company', unset: (value) => !value },
  { section: 'profile', key: 'notes', unset: (value) => !value },
  { section: 'profile', key: 'language', unset: (value) => !value || value === 'en' },
  { section: 'preferences', key: 'theme', unset: (value) => !value || value === 'system' },
  { section: 'preferences', key: 'enterSends', unset: (value) => value === undefined || value === true },
];

function takeSettings(s: Services, oldDir: string): string[] {
  let old: Record<string, unknown> | undefined;
  try { old = parseText(readFileSync(path.join(oldDir, 'settings.json'), 'utf8')).data; } catch { return []; }
  if (!old) return [];
  const taken: string[] = [];
  for (const { section, key, unset } of SETTINGS) {
    const value = (old[section] as Record<string, unknown> | undefined)?.[key];
    if (value === undefined || value === null || value === '') continue;
    const now = (s.settings.get() as unknown as Record<string, Record<string, unknown>>)[section]?.[key];
    if (!unset(now) || now === value) continue;
    try { s.settings.update({ [section]: { [key]: value } } as never); taken.push(`${section}.${key}`); } catch { /* not valid here: left out */ }
  }
  return taken;
}

async function plainOf(s: Services, row: OldSecret): Promise<string> {
  const plain = await s.host.decrypt(row.cipher!, { deadlineMs: DECRYPT_MS });
  if (row.kind !== 'totp') return plain;
  try { return toOtpauth(readTotp(plain)); } catch { return plain; } // an older key form is read as typed
}

/** Each secret whose value this app's key decrypts, saved again under its own id; the rest by name only. */
export async function takeSecrets(s: Services, rows: OldSecret[], groups: ReturnType<OldDb['groups']>): Promise<SecretsOutcome> {
  const out: SecretsOutcome = { taken: [], unreadable: [], existing: [], failed: [] };
  const have = new Set([...s.secrets.list().map((info) => info.id), ...s.secrets.groups().map((group) => group.id)]);
  for (const row of rows.filter((item) => !item.groupId && item.cipher)) {
    if (have.has(row.id)) { out.existing.push(row.label); continue; }
    let value: string;
    try { value = await plainOf(s, row); } catch { out.unreadable.push(row.label); continue; }
    try {
      await s.secrets.save({ id: row.id, label: row.label, kind: row.kind as never, value, ...(row.description ? { description: row.description } : {}), ...(row.source ? { source: row.source } : {}), ...(row.route ? { route: row.route } : {}), ...(row.tags ? { tags: row.tags } : {}) });
      out.taken.push(row.label);
    } catch { out.failed.push(row.label); }
  }
  for (const group of groups) {
    const fields = rows.filter((row) => row.groupId === group.id && row.cipher);
    if (!fields.length) continue;
    if (have.has(group.id)) { out.existing.push(group.label); continue; }
    const values: Array<{ id: string; field: string; kind: never; value: string }> = [];
    try { for (const row of fields) values.push({ id: row.id, field: row.field ?? row.kind, kind: row.kind as never, value: await plainOf(s, row) }); } catch { out.unreadable.push(group.label); continue; }
    try {
      await s.secrets.saveGroup({ id: group.id, label: group.label, kind: group.kind as never, ...(group.description ? { description: group.description } : {}), ...(group.source ? { source: group.source } : {}), ...(group.route ? { route: group.route } : {}), ...(group.tags ? { tags: group.tags } : {}), fields: values });
      out.taken.push(group.label);
    } catch { out.failed.push(group.label); }
  }
  return out;
}

/**
 * Takes over the old data once (see the header): undefined when this start set nothing aside, or it ran before (the
 * marker); else the outcome, with REPORT.md and the marker written.
 */
export async function takeOverOldData(s: Services): Promise<Takeover | undefined> {
  const dataDir = s.paths.data;
  const note = oldProfileNote(dataDir);
  // A marker of another folder (this folder was itself set aside and brought back) does not count: this note's folder is new.
  if (!note || readMarker(dataDir)?.source === note.path) return undefined;
  const oldDir = note.path;
  const result: Takeover = {
    version: 1, source: oldDir, reason: note.reason, ...(note.schema !== undefined ? { schema: note.schema } : {}), at: s.clock.now(),
    database: 'missing', memory: { copied: 0, skipped: 0, failed: 0, keyed: {} }, skills: { copied: 0, skipped: 0, failed: 0, names: [] }, theme: false,
    settings: [], secrets: { taken: [], unreadable: [], existing: [], failed: [] }, agents: [], chats: { count: 0, messages: 0, cut: 0 }, tasks: 0,
    left: [], workspaceInside: false,
  };
  if (existsSync(oldDir)) {
    result.memory = copyMemory(oldDir, dataDir);
    result.workspaceInside = workspaceInside(oldDir);
    if (result.workspaceInside) result.skills = copySkills(oldDir, s.paths.workspace);
    result.theme = copyTheme(oldDir, dataDir);
    result.settings = takeSettings(s, oldDir);
    result.left = leftEntries(oldDir);
    await fromDatabase(s, oldDir, result);
  }
  try {
    mkdirSync(oldDataDir(dataDir), { recursive: true });
    writeFileSync(path.join(oldDataDir(dataDir), REPORT), reportText(result), { mode: 0o600 });
    writeMarker(dataDir, result);
  } catch (error) {
    s.log.warn('old data report not written', { error: error instanceof Error ? error.message : String(error) });
    return undefined; // tried again at the next start (each step skips what it already did)
  }
  s.log.info('old data taken over', { memory: result.memory.copied, skills: result.skills.copied, settings: result.settings.length, secrets: result.secrets.taken.length, unreadableSecrets: result.secrets.unreadable.length, chats: result.chats.count, database: result.database });
  return result;
}

/** The parts that come from the old database: agents (listed), chats and open tasks (Markdown), secrets. */
async function fromDatabase(s: Services, oldDir: string, result: Takeover): Promise<void> {
  const folders = agentFolders(oldDir);
  let db: OldDb;
  try {
    db = OldDb.open(oldDir, s.paths.temp);
  } catch (error) {
    result.database = existsSync(path.join(oldDir, 'workforce.db')) ? 'unreadable' : 'missing';
    if (result.database === 'unreadable') result.problem = (error instanceof Error ? error.message : String(error)).split('\n')[0].slice(0, 200);
    result.agents = folders.map((item) => ({ name: item.label ?? item.folder, role: '', folder: item.folder, archived: false, system: item.system, human: item.human, skills: item.skills }));
    return;
  }
  try {
    result.database = 'read';
    if (!result.schema) { const schema = db.schema(); if (schema > 0) result.schema = schema; }
    const agents = db.agents();
    const byFolder = new Map(folders.map((item) => [item.folder, item]));
    result.agents = agents.map((agent) => {
      const files = byFolder.get(agent.id);
      byFolder.delete(agent.id);
      return { name: agent.name, role: agent.role, archived: agent.archived, system: files?.system ?? false, human: files?.human ?? false, skills: files?.skills ?? 0, ...(files ? { folder: files.folder } : {}) };
    });
    for (const item of byFolder.values()) result.agents.push({ name: item.label ?? item.folder, role: '', folder: item.folder, archived: false, system: item.system, human: item.human, skills: item.skills });
    const names = new Map(agents.map((agent) => [agent.id, agent.name]));
    const written = writeTranscripts(oldDataDir(s.paths.data), db.chats(PER_CHAT), db.openTasks(), names);
    result.chats = written.chats;
    result.tasks = written.tasks;
    result.secrets = await takeSecrets(s, db.secrets(), db.groups());
  } catch (error) {
    result.problem = (error instanceof Error ? error.message : String(error)).split('\n')[0].slice(0, 200);
    s.log.warn('old database only partly read', { error: result.problem });
  } finally {
    db.close();
  }
}
