// SecretService: encrypted secret store (OS keychain via host.encrypt/decrypt) with handles.
// Owns: the `secrets` table, last-use tracking and the use count (F19, migration 103: use() counts the field and its login;
// no metadata change is told for it, so the device sync never carries it), the redaction
// matcher that turns leaked values into `secret://<id>` and generated passwords (crypto.randomInt).
// Host helpers (hosts.ts) name where a value came from or goes, never to restrict it.
// Owner 29.10.2026 (secrets as a catalog like skills, with its Nachtrag): the store is a
// catalog like a skill with ZERO restrictions – no entry is tied to a site, neither by the app nor by the person, card
// data included: every secret works everywhere (browser fills on any site, command env, headers to any host, apps).
// Each entry has a route (its catalog area, chosen automatically unless named), usage tags (information only) and a
// source (where the value came from – provenance only). Every entry is for every agent.
// X05: grouped secrets (groups.ts) – a login or card is a group whose fields have their own handles. A 2FA setup key
// ('totp') is stored as canonical JSON and use() returns only the current code (RFC 6238, totp.ts) – also to the
// person; the redactor learns the key in any spelling, never a 'text' field, and a single secret changes to or from
// those kinds only with a new value. What an agent creates is recorded as its own (created_by, information only).
// B-044: every change of an entry's metadata – saved, described, generated, captured, removed – is told to the
// observers (the route files <data>/secrets/<route>.md, files.ts) with the id of the single secret or group.
// Owner 04.11.2026: a text field's hint is the text itself (groups.ts textHint); init() brings older hints up to that.
// Sicher-Runde 19.11.2026: the one exception to "zero restrictions" – in Secure mode an agent's use() of card data is refused
// (options.refuse, security/policy.ts vaultRefusal); the person's and the app's own uses are never refused.
// Owner 24.12.2026 (GOTCHA): a key the app holds for one agent ('app-key', app-key.ts) is no entry of that catalog: use()
// refuses it for everyone, save() takes no value for it, and only ownKey reads it, by the agent it belongs to.
// task_e0x770nd (Konrad 29.11.2026): a value Linux stored with Chromium's fixed key (no keyring, prefix 'v10') stays readable and
// is written anew with the keyring's key at the next start that has one (init(), options.staleCipher); the old bytes stay
// unless the new ones decrypt to the same value – nothing is deleted.
// Never: returns values to prompts, logs or the UI (a text field – a username – is no secret: its hint shows it); stores
// plaintext; returns a 2FA key at all. Tools call `use()` at the last possible moment.

import { createHmac, randomBytes } from 'node:crypto';
import type { Clock, Logger, SecretService } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import { json, toJson } from '../db/database.ts';
import type { Host } from '../host.ts';
import type { SecretGroup, SecretGroupInput, SecretGroupSaved, SecretInfo, SecretInputLog } from '../../shared/model/security.ts';
import { APP_KEY, appKeyId, keepAppKey, refuseAppKey } from './app-key.ts';
import { inputLogOf, readInput, refuseSink } from './input-vault.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { Redactor } from './redact.ts';
import { RuntimeValues, type RuntimeValuesOptions } from './runtime-values.ts';
import {
  claimId, cleanRoute, cleanTags, deleteGroup, fieldRows, generatedLogin, groupList, groupRow, moveEntry, planGroup, redactionOf, SECRET_KINDS,
  storedForm, textHint, toGroup, toInfo, writeGroup, type GroupRow, type SecretRow,
} from './groups.ts';
import { autoSecretRoute } from '../../shared/model/security.ts';
import { readTotp, totpCode } from './totp.ts';
import { newEntryId } from './entry-id.ts';
import { generatePassword } from './password.ts';
import { registrableDomain } from './hosts.ts';
export { generatePassword };
export { hostOf, registrableDomain, secretHostRank, secretWebHost } from './hosts.ts';

/** A code with less time left than this is not filled: the next window's code is (after one wait). */
const MIN_CODE_MS = 3000;
/** Kinds whose stored form differs from what was typed (a 2FA key's JSON) or that the redactor never learns: changed to or from only with a new value. */
const RESHAPED: ReadonlySet<string> = new Set(['totp', 'text', 'input-sequence']);

export interface SecretServiceOptions {
  db: Db;
  host: Pick<Host, 'encrypt' | 'decrypt'>;
  clock: Clock;
  log?: Logger;
  /** X05: waits once before a 2FA code with under 3 s left (default: an unref'd setTimeout). */
  sleep?: (ms: number) => Promise<void>;
  /** Sicher-Runde 19.11.2026: why `agentId` may not use this entry now (Secure mode: card data – security/policy.ts vaultRefusal). */
  refuse?: (entry: { id?: string; kind: string; groupKind?: string; route?: string | null }, agentId: string) => string | undefined;
  /** task_e0x770nd: true for a value written with a key this PC no longer encrypts with (Linux desktop: fixedKeyCipher); init() writes it anew. */
  staleCipher?: (cipher: Uint8Array) => boolean;
}

/** Chromium on Linux: 'v10' = the fixed built-in key (no keyring), 'v11' = the keyring's key. */
export function fixedKeyCipher(cipher: Uint8Array): boolean {
  return cipher.byteLength > 3 && cipher[0] === 0x76 && cipher[1] === 0x31 && cipher[2] === 0x30;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => { const timer = setTimeout(resolve, ms); (timer as { unref?: () => void }).unref?.(); });

export type SecretSaveInput = Parameters<SecretService['save']>[0];
type AppKeyDraft = ReturnType<Parameters<NonNullable<SecretService['ownKey']>>[2]>;

/** B-044: hears the id of a single secret, a group or a grouped field whose metadata changed or went (files.ts). `swapped`:
 *  that id now holds another value than before, whoever on this PC wrote it – never the value (accounts/new-key.ts keySwapped).
 *  A value the device sync brought (`synced`) is no swap: what it means for an account travels with that account's own row. */
export type SecretObserver = (id: string, swapped?: boolean) => void;

export class SecretVault implements SecretService {
  private options: SecretServiceOptions;
  private redactor = new Redactor();
  private runtimeValues?: RuntimeValues;
  private readonly unreadable = new Set<string>();
  private readonly observers = new Set<SecretObserver>();
  private readonly printKey = randomBytes(32);
  /** ownKey's calls under way, one per entry. */
  private readonly ownKeys = new Map<string, Promise<{ id: string; value: string }>>();

  constructor(options: SecretServiceOptions) {
    this.options = options;
  }

  /** B-044: `listener` hears every metadata change (see the header); returns the unsubscribe function. */
  observe(listener: SecretObserver): () => void {
    this.observers.add(listener);
    return () => { this.observers.delete(listener); };
  }

  private changed(ids: readonly string[], swapped?: ReadonlySet<string>): void {
    for (const listener of [...this.observers]) {
      for (const id of ids) {
        try { listener(id, swapped?.has(id) === true); } catch (error) { this.options.log?.warn('secret observer failed', { id, error: String(error) }); }
      }
    }
  }

  /** Whether `stored` is another value than the one this id holds; an entry that is new, or holds one nobody can read, says yes. */
  private async differs(id: string, stored: string): Promise<boolean> {
    const cipher = this.options.db.get<SecretRow>('SELECT * FROM secrets WHERE id = ?', [id])?.cipher;
    if (!cipher) return true;
    try { return await this.options.host.decrypt(cipher) !== stored; } catch { return true; }
  }

  /** Decrypts every stored value once into the in-memory redaction matcher (call at startup); a text field's older hint becomes the text. */
  async init(): Promise<void> {
    let rewrapped = 0;
    for (const row of this.options.db.all<SecretRow>('SELECT * FROM secrets WHERE cipher IS NOT NULL')) {
      let value: string;
      try { value = await this.options.host.decrypt(row.cipher!); }
      catch { this.markUnreadable(row.id); continue; }
      this.teach(row.id, row.kind, value);
      const hint = row.kind === 'text' ? textHint(value) ?? null : row.hint;
      if (hint !== row.hint) this.options.db.run('UPDATE secrets SET hint = ? WHERE id = ?', [hint, row.id]);
      if (this.options.staleCipher?.(row.cipher!) && await this.rewrap(row.id, row.cipher!, value)) rewrapped++;
    }
    if (rewrapped) this.options.log?.info('secrets re-encrypted with the system keyring', { count: rewrapped }); // never a value
  }

  /** task_e0x770nd: one stale value encrypted anew; kept as it is unless the new bytes are current and decrypt to the same value. */
  private async rewrap(id: string, old: Uint8Array, value: string): Promise<boolean> {
    try {
      const cipher = await this.options.host.encrypt(value);
      if (this.options.staleCipher!(cipher) || await this.options.host.decrypt(cipher) !== value) return false;
      return this.options.db.run('UPDATE secrets SET cipher = ? WHERE id = ? AND cipher = ?', [cipher, id, old]).changes === 1;
    } catch (error) {
      this.options.log?.warn('secret not re-encrypted', { id, error: error instanceof Error ? error.name : 'error' });
      return false;
    }
  }

  list(): SecretInfo[] {
    const groups = new Map(groupList(this.options.db).map((group) => [group.id, group]));
    return this.options.db.all<SecretRow>('SELECT * FROM secrets ORDER BY label COLLATE NOCASE, id')
      .map((row) => this.info(row, row.group_id ? groups.get(row.group_id) : undefined));
  }

  hasToken(id: string): boolean {
    return !!this.options.db.get("SELECT 1 FROM secrets WHERE id = ? AND kind = 'token' AND group_id IS NULL AND cipher IS NOT NULL", [id]);
  }

  /** X05: a grouped row (or `groupId` + `field`) is saved through its group – route and tags go to the GROUP. */
  async save(input: SecretSaveInput, options?: { updateOnly?: true; synced?: boolean; app?: true; beforeWrite?: () => void }): Promise<SecretInfo> {
    const label = input.label.trim();
    if (!label) throw new WorkforceError('bad_request', 'A secret needs a label.');
    if (label.length > 120) throw new WorkforceError('bad_request', 'A secret name may have at most 120 characters.');
    if (!SECRET_KINDS.includes(input.kind)) throw new WorkforceError('bad_request', `Unknown secret kind: ${String(input.kind).slice(0, 20)}.`);
    const db = this.options.db;
    const existing = input.id ? db.get<SecretRow>('SELECT * FROM secrets WHERE id = ?', [input.id]) : undefined;
    if (options?.updateOnly && (!existing || existing.group_id || input.groupId)) throw new WorkforceError('not_found', 'Secret not found.');
    if (!options?.app) keepAppKey(existing?.kind, input);
    const description = this.redact(input.description ?? existing?.description ?? '').trim();
    if (description.length > 4000) throw new WorkforceError('bad_request', 'A secret description may have at most 4000 characters.');
    if (existing && existing.kind !== input.kind && !input.value && (RESHAPED.has(existing.kind) || RESHAPED.has(input.kind))) {
      throw new WorkforceError('bad_request', 'Changing a secret to or from a 2FA key, a text field or an input recording needs its value again.');
    }
    const groupId = existing?.group_id ?? input.groupId;
    if (groupId) {
      if (options?.beforeWrite) throw new WorkforceError('conflict', 'Chat capture needs a standalone entry.');
      const field = { id: existing?.id ?? input.id, field: existing?.field ?? input.field ?? '', kind: input.kind, value: input.value };
      const saved = await this.saveGroup({ id: groupId, route: input.route, tags: input.tags, ...(input.source !== undefined ? { source: input.source } : {}), fields: [field] }, { synced: options?.synced });
      return saved.fields.find((info) => info.field === field.field)!;
    }
    const id = existing?.id ?? input.id ?? newEntryId(this.list(), this.groups(), label); // owner 29.10.2026: generated from the name
    const form = input.value ? storedForm(input.kind, input.value) : undefined;
    const swapped = form && !options?.synced && await this.differs(id, form.stored) ? new Set([id]) : undefined;
    const cipher = form ? await this.options.host.encrypt(form.stored) : existing?.cipher ?? null;
    options?.beforeWrite?.(); // the chat may have moved during encryption; no await up to the write
    if (input.createOnly) claimId(db, id); // taken while this one encrypted
    const hint = input.hint ?? form?.hint ?? existing?.hint ?? null;
    const source = input.source !== undefined ? input.source || null : existing?.source ?? null; // '' takes it off
    const route = cleanRoute(input.route) ?? existing?.route ?? autoSecretRoute(input.kind, `${label} ${description}`);
    const tags = cleanTags(input.tags) ?? (existing ? json<string[]>(existing.tags ?? '[]', []) : []);
    const safe = (text: string) => this.redact(input.value ? text.split(input.value).join(`secret://${id}`) : text);
    if (existing) {
      const guard = options?.updateOnly ? ' AND group_id IS NULL AND cipher IS ?' : '';
      const result = db.run(`UPDATE secrets SET label = ?, kind = ?, cipher = ?, hint = ?, domains = '[]', description = ?, source = ?, route = ?, tags = ? WHERE id = ?${guard}`,
        [safe(label), input.kind, cipher, hint, safe(description), source, route, toJson(tags.map(safe)), id, ...(options?.updateOnly ? [existing.cipher] : [])]);
      if (options?.updateOnly && !result.changes) this.slotChanged(id);
    } else {
      db.run(`INSERT INTO secrets (id, label, kind, cipher, hint, agents, domains, created_at, description, conversation_id, created_by, source, route, tags) VALUES (?, ?, ?, ?, ?, '["*"]', '[]', ?, ?, ?, ?, ?, ?, ?)`,
        [id, safe(label), input.kind, cipher, hint, this.options.clock.now(), safe(description), input.conversationId ?? null, input.createdBy ?? null, source, route, toJson(tags.map(safe))]);
    }
    if (form) this.teach(id, input.kind, form.stored);
    this.changed([id], swapped);
    return this.info(db.get<SecretRow>('SELECT * FROM secrets WHERE id = ?', [id])!);
  }

  /** X05: the groups (metadata only). */
  groups(): SecretGroup[] {
    return groupList(this.options.db).map(toGroup);
  }

  /** X05: creates or edits a group and its fields – every field is checked before anything is encrypted or written (groups.ts); a known value in the name or purpose is stored as its handle, like save(). `createdBy`: the agent creating it. */
  async saveGroup(input: SecretGroupInput, options: { createdBy?: string; createOnly?: boolean; synced?: boolean } = {}): Promise<SecretGroupSaved> {
    const now = this.options.clock.now();
    const text = {
      ...(input.label !== undefined ? { label: this.redact(input.label) } : {}), ...(input.description !== undefined ? { description: this.redact(input.description) } : {}),
      ...(input.tags !== undefined ? { tags: input.tags.map((tag) => this.redact(String(tag ?? ''))) } : {}),
    };
    const plan = planGroup(this.options.db, { ...input, ...text }, now, options.createdBy);
    const ciphers = new Map<string, Uint8Array>();
    const swapped = new Set<string>();
    for (const field of plan.fields) {
      if (field.stored === undefined) continue;
      if (!options.synced && await this.differs(field.id, field.stored)) swapped.add(field.id);
      ciphers.set(field.id, await this.options.host.encrypt(field.stored));
    }
    if (options.createOnly) claimId(this.options.db, input.id); // another import wrote it while this one encrypted (no await from here to the write)
    writeGroup(this.options.db, plan, ciphers, now);
    for (const id of plan.remove) this.forget(id);
    for (const field of plan.fields) if (field.stored !== undefined) this.teach(field.id, field.kind, field.stored);
    this.options.log?.info('secret group saved', { id: plan.id, fields: plan.fields.length, removed: plan.remove.length }); // never a value
    const group = groupRow(this.options.db, plan.id)!;
    this.changed([plan.id, ...plan.fields.map((field) => field.id)], swapped); // a single secret moved in loses its own file
    return { group: toGroup(group), fields: fieldRows(this.options.db, plan.id).map((row) => this.info(row, group)) };
  }

  /** X05: deletes a group, its fields and their redaction. */
  removeGroup(id: string): void {
    for (const field of deleteGroup(this.options.db, id)) this.forget(field);
    this.changed([id]);
  }

  remove(id: string): void {
    this.options.db.run('DELETE FROM secrets WHERE id = ?', [id]);
    this.forget(id);
    this.changed([id]);
  }

  /** The device sync: an entry this PC cannot read makes room for the other device's under its id and stays as it is stored, under a new one (returned). */
  setAside(id: string): string {
    const db = this.options.db;
    const label = (groupRow(db, id) ?? db.get<SecretRow>('SELECT * FROM secrets WHERE id = ?', [id]))?.label ?? '';
    const copy = newEntryId(this.list(), this.groups(), label);
    for (const old of moveEntry(db, id, copy, this.options.clock.now())) this.forget(old);
    for (const moved of groupRow(db, copy) ? fieldRows(db, copy) : [{ id: copy }]) this.markUnreadable(moved.id);
    this.changed([copy]);
    return copy;
  }

  private slotChanged(id: string): never {
    if (!this.options.db.get('SELECT 1 FROM secrets WHERE id = ?', [id])) throw new WorkforceError('not_found', 'Secret not found.');
    throw new WorkforceError('conflict', 'Secret changed during use.');
  }

  /** Decrypts for one use – a secret works on every site, in every command and header. `domain` (where it goes) is only
   *  logged. `input`: to be entered as touches or clicks – only an input recording goes there, and it goes nowhere else. */
  async use(id: string, agentId: string, domain?: string, input = false): Promise<string> {
    const found = this.find(id);
    if (!found) throw new WorkforceError('not_found', 'Secret not found.');
    refuseAppKey(found.row.kind, id); // owner 24.12.2026: only ownKey reads a key the app holds for an agent (app-key.ts)
    return this.open(found, agentId, domain, input);
  }

  /**
   * Owner 24.12.2026 (app-key.ts): the key the app holds for `agentId` at `service`, made with `fresh` and stored before its
   * first use. Its id comes from the agent, so no caller can name another's; two calls at the same moment make one key.
   */
  ownKey(service: string, agentId: string, fresh: () => AppKeyDraft): Promise<{ id: string; value: string }> {
    const id = appKeyId(service, agentId);
    const running = this.ownKeys.get(id);
    if (running) return running;
    const key = this.readOwnKey(id, service, agentId, fresh).finally(() => this.ownKeys.delete(id));
    this.ownKeys.set(id, key);
    return key;
  }

  private async readOwnKey(id: string, service: string, agentId: string, fresh: () => AppKeyDraft): Promise<{ id: string; value: string }> {
    const row = this.find(id)?.row;
    if (row && row.kind !== APP_KEY) throw new WorkforceError('conflict', `Another secret, '${row.label}', has the id of this agent's own key. Renamed or deleted in Settings › Secrets, it makes room.`);
    if (!row?.cipher) { // none yet, or a copy of the company that came without its values
      const draft = fresh();
      await this.save({ ...draft, id, kind: APP_KEY, ...(row ? { label: row.label, description: row.description ?? '' } : { createOnly: true }) }, { app: true });
    }
    const found = this.find(id)!;
    try { return { id, value: await this.open(found, agentId, service) }; }
    catch (error) {
      if (!this.unreadable.has(id)) throw error;
      // nobody knows its value to enter it again; a new one by itself would drop the agent's name there on every PC
      throw new WorkforceError('unavailable', `This PC cannot read '${found.row.label}'. Deleted in Settings › Secrets, it is made new at the next call, with a new name there.`);
    }
  }

  /** One use of a found entry: decrypted, counted, taught to the redactor, logged without its value. */
  private async open({ row, group }: { row: SecretRow; group?: GroupRow }, agentId: string, domain?: string, input = false): Promise<string> {
    const id = row.id;
    const name = group ? `${row.field ?? 'field'}' of '${group.label}` : row.label;
    if (!row.cipher) throw new WorkforceError('bad_request', `The secret '${name}' has no stored value.`);
    refuseSink(row.kind, input, id); // owner 06.12.2026: input recordings only as touches (input-vault.ts)
    const refused = this.options.refuse?.({ id, kind: row.kind, groupKind: group?.kind, route: group ? group.route : row.route }, agentId);
    if (refused) throw new WorkforceError('forbidden', refused); // Sicher-Runde: card data in Secure mode
    const now = this.options.clock.now();
    let value: string;
    try { value = await this.options.host.decrypt(row.cipher); }
    catch {
      this.markUnreadable(id);
      throw new WorkforceError('unavailable', `The secret '${name}' cannot be read on this PC. Re-enter its value in Settings › Secrets or in the app that uses it.`);
    }
    // Decryption yielded. Only the same stored value may be counted, taught to redaction or returned.
    const used = this.options.db.run('UPDATE secrets SET last_used_at = ?, uses = uses + 1 WHERE id = ? AND cipher = ? AND kind = ? AND group_id IS ?',
      [now, id, row.cipher, row.kind, row.group_id ?? null]);
    if (!used.changes) this.slotChanged(id);
    if (group) this.options.db.run('UPDATE secret_groups SET last_used_at = ?, uses = uses + 1 WHERE id = ?', [now, group.id]);
    const back = this.unreadable.has(id);
    this.teach(id, row.kind, value);
    if (back) this.changed([id]); // it reads again: the sync sends it, the views show its hint
    this.options.log?.info('secret used', { id, agentId, domain }); // never the value (nor a code)
    if (row.kind !== 'totp') return value;
    const code = await this.code(value, now);
    this.redactor.spread(id, code); // a page or a window may show it one digit per field
    return code;
  }

  /** An input recording's log for the person's view. */
  async inputLog(id: string): Promise<SecretInputLog> {
    return inputLogOf(await readInput(this.options.db.get<SecretRow>('SELECT * FROM secrets WHERE id = ?', [id]), this.options.host));
  }

  /**
   * A new random password, saved from `site`'s registrable domain (its source and a usage tag – no binding, it works
   * everywhere); the value never leaves the vault. X05: with `username` a new login (username + password), with `groupId`
   * into a stored login (groups.ts generatedLogin) – the password field is returned. What it creates is recorded as the agent's.
   */
  async generate(input: Parameters<SecretService['generate']>[0]): Promise<SecretInfo> {
    // Review intent #9: a password for a server, database or app needs no web site – `site` is then just its source.
    const site = input.site?.trim().slice(0, 200) || undefined;
    const domain = site ? registrableDomain(site) : undefined;
    const source = domain ?? site;
    const value = generatePassword(input.length, input.symbols);
    if (input.username === undefined && input.groupId === undefined) {
      return this.save({ label: input.label, kind: 'password', value, ...(source ? { source } : {}), tags: domain ? [`for the web at ${domain}`] : [], createdBy: input.agentId });
    }
    const plan = generatedLogin(this.options.db, input, domain, value, source);
    const saved = await this.saveGroup(plan, { createdBy: input.agentId });
    return saved.fields.find((info) => info.field === 'password')!;
  }

  redact(text: string): string {
    this.runtimeValues?.refresh(); // 28.11.2026: the runtime's own owner tokens and wake keys (runtime-values.ts); a stat per file at most once a second
    return this.redactor.redact(text);
  }

  unfinished(text: string): number {
    this.runtimeValues?.refresh();
    return this.redactor.unfinished(text);
  }

  /**
   * 28.11.2026: from now on the owner tokens of this PC's companies (runtime.json), this runtime's launch token and the wake
   * keys (this DB and wake.json) are masked by redact() like a stored value – with their own mark, never a handle. Call once at start.
   */
  maskRuntimeValues(options: Omit<RuntimeValuesOptions, 'now'> & { launchToken?: string }): void {
    const { launchToken, ...rest } = options;
    this.runtimeValues = new RuntimeValues(this.redactor, { ...rest, now: () => this.options.clock.now() });
    this.runtimeValues.learnLaunchToken(launchToken);
    this.runtimeValues.refresh(true);
  }

  /** The secrets that hold exactly `value` (see the contract): decrypted here, compared, dropped. */
  async holding(value: string, _agentId?: string): Promise<string[]> {
    const ids: string[] = [];
    for (const row of this.options.db.all<SecretRow>("SELECT * FROM secrets WHERE cipher IS NOT NULL AND kind <> 'totp'")) {
      try { if (await this.options.host.decrypt(row.cipher!) === value) ids.push(row.id); } catch { /* unreadable: not a match */ }
    }
    return ids;
  }

  /**
   * 29.10.2026 (password import): the stored logins as keyed prints – the group, its source and an HMAC (a random key
   * that lives only in this process) of its username and password – plus `print` to compare a value against them.
   * 04.11.2026: `values` holds the print of every stored value that is not a 2FA key (what holding() compares), so a .env
   * import checks each pair without decrypting the vault again. Every secret is decrypted once here and the values are
   * dropped; nothing leaves the vault but the prints.
   */
  async loginPrints(): Promise<{ print: (value: string) => string; logins: Array<{ id: string; source?: string; username?: string; password?: string }>; values: Set<string> }> {
    const print = (value: string) => createHmac('sha256', this.printKey).update(value).digest('base64url');
    const logins = new Map<string, { id: string; source?: string; username?: string; password?: string }>();
    for (const group of groupList(this.options.db)) if (group.kind === 'login') logins.set(group.id, { id: group.id, ...(group.source ? { source: group.source } : {}) });
    const values = new Set<string>();
    for (const row of this.options.db.all<SecretRow>("SELECT * FROM secrets WHERE cipher IS NOT NULL AND kind <> 'totp' ORDER BY created_at, rowid")) {
      let printed: string;
      try { printed = print(await this.options.host.decrypt(row.cipher!)); } catch { continue; /* unreadable: not compared */ }
      values.add(printed);
      const login = row.group_id ? logins.get(row.group_id) : undefined;
      if (login && (row.field === 'username' || row.field === 'password')) login[row.field] = printed;
    }
    return { print, logins: [...logins.values()], values };
  }

  entry(id: string): { id: string; kind: string; groupKind?: string; route?: string | null } | undefined { const found = this.find(id); return found && { id, kind: found.row.kind, groupKind: found.group?.kind, route: found.group ? found.group.route : found.row.route }; } // 11.12.2026 (follow-up to #596): an entry as vaultRefusal sees it – no value read, no use counted

  private find(id: string): { row: SecretRow; group?: GroupRow } | undefined {
    const row = this.options.db.get<SecretRow>('SELECT * FROM secrets WHERE id = ?', [id]);
    return row ? { row, group: row.group_id ? groupRow(this.options.db, row.group_id) : undefined } : undefined;
  }

  private info(row: SecretRow, group?: GroupRow): SecretInfo {
    const info = toInfo(row, group);
    return this.unreadable.has(row.id) ? { ...info, hint: undefined, unreadable: true } : info;
  }

  private markUnreadable(id: string): void {
    if (!this.unreadable.has(id)) {
      this.unreadable.add(id);
      this.options.log?.warn('secret unreadable on this PC', { id });
    }
  }

  private forget(id: string): void {
    this.unreadable.delete(id);
    this.redactor.remove(id);
  }

  /** The redactor learns a stored value by its kind (groups.ts redactionOf: never a 'text' field, a 2FA key in every spelling). */
  private teach(id: string, kind: string, stored: string): void {
    this.unreadable.delete(id);
    const forms = redactionOf(kind, stored);
    if (forms) this.redactor.set(id, forms.value, forms.pattern, forms.seed); else this.redactor.remove(id);
  }

  /** The current code of a stored 2FA key; under 3 s left: one wait, then the next window's code. Never logged. */
  private async code(stored: string, now: number): Promise<string> {
    const params = readTotp(stored);
    const current = totpCode(params, now);
    if (current.remainingMs >= MIN_CODE_MS) return current.code;
    await (this.options.sleep ?? defaultSleep)(current.remainingMs);
    return totpCode(params, now + current.remainingMs).code;
  }
}
