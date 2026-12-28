// A PC's security and the company's devices list (2.1.83, 21.12.2026: "On a member's PC the mode and its switches belong to
// the CEO, the member only sees them read-only, and every device shows the same mode for each PC"). The section stays each
// PC's own (settings.json `security`, ARCHITECTURE §7.6); its row in the devices list (numbers setSecurity, synced like the
// row) says it for every device:
// - a CEO's PC says its own mode there, whenever it changes;
// - a member's PC says its whole section there once, while its row holds none (sync/access.ts takes that once from it);
//   after that the row is a CEO's word (devices.setSecurity on a CEO's device) and this PC takes it into its settings –
//   at start, when the row changes and when its settings changed by another way (a hand edit of settings.json). Its own
//   settings.update of the section is refused (rpc/handlers/system.ts, memberPcText). `pcUse` stays the PC's own.
// The same refusal holds for the note for the whole company, which a member's PC takes over from the company (company-card.ts).
// Owns: the row and the section staying in step. Never: decides who may change a row (sync/access.ts, devices.setSecurity).

import { WorkforceError } from '../../shared/errors.ts';
import { retentionOf } from '../../shared/model/lifecycle.ts';
import { aiOf, securityOf, type Settings, type SettingsPatch } from '../../shared/model/system.ts';
import { deepMerge } from '../settings/validate.ts';
import { pcSecurityOf, sameSecurity, type PcSecurity, type SecuritySettings } from '../../shared/model/security-settings.ts';
import type { Bus } from '../bus.ts';
import { listedDevices } from '../company/rules.ts';
import type { Clock, Logger, SettingsService } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import { underCompany } from '../devices/sync/seat.ts';
import { memberHere } from '../numbers/entries.ts';
import type { Numbers } from '../numbers/types.ts';
import { SECURITY_SECTION, validateSecurity } from '../settings/security-keys.ts';
import type { SecurityActor } from '../../shared/model/security-log.ts';
import { actingAs } from '../settings/security-log.ts';

/** Who the change log names for a section that came from the devices list. */
export const BY_CEO: SecurityActor = { kind: 'other', name: 'A CEO, from their device (Settings › Security there)' };

/** Why a member's PC refuses its own change of the section (2.1.83). */
export const memberPcText = (pc: string): string =>
  `The security mode and its switches on ${pc} are set by a CEO of the company: they change them in Settings › Security on their device.`;

/** Why it refuses a change of the note for the whole company (24.12.2026). */
export const memberNoteText = (pc: string): string =>
  `The note for the whole company on ${pc} is written by a CEO of the company, in Settings › Security on their device. What holds for your own devices goes in your own note (profile.deviceUse).`;

/** Why it refuses a change of the limit per task or of how long agents' steps are kept. */
export const memberRulesText = (pc: string): string =>
  `The limit per task and how long agents' steps are kept on ${pc} are not changed there: they are the company's, set by a CEO.`;

/** Whether a patch changes the limit per task or how long steps are kept; the same value sent back is no change. */
export function companyRulesChanged(current: Settings, patch: SettingsPatch): boolean {
  const next = deepMerge(current, { ai: patch.ai, lifecycle: patch.lifecycle });
  return aiOf(next).taskSpendUsd !== aiOf(current).taskSpendUsd || retentionOf(next).traceDays !== retentionOf(current).traceDays;
}

/** The part of a section that travels: everything but `pcUse`. */
export function travelling(section: SecuritySettings): PcSecurity {
  const { pcUse: _pcUse, ...rest } = section;
  return rest;
}

/** This PC's name when it is a member's PC with a number – its section is a CEO's word –, else undefined. */
export function memberPcName(db: Db | undefined, numbers: Pick<Numbers, 'self' | 'device'> | undefined): string | undefined {
  try {
    const self = numbers?.self();
    const mine = self ? numbers?.device(self.device) : undefined;
    return db && mine?.kind === 'pc' && mine.removedAt === undefined && memberHere(db) ? mine.name || 'this PC' : undefined;
  } catch { return undefined; } // no numbers yet (a first start): nobody else sets it
}

/** Whether a patch of the section changes more than `pcUse` (null: back to the defaults – a change). */
export function securityChanged(current: SecuritySettings, patch: unknown): boolean {
  if (patch === undefined) return false;
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return true;
  return Object.entries(patch).some(([key, value]) => key !== 'pcUse' && !sameSecurity(value, (current as unknown as Record<string, unknown>)[key]));
}

/** Whether a patch changes the note for the whole company (a profile set to null takes it out with everything else). */
export function companyNoteChanged(current: Settings, patch: SettingsPatch): boolean {
  if (patch.profile === undefined || (patch.profile && !Object.hasOwn(patch.profile, 'companyNote'))) return false;
  return (patch.profile?.companyNote ?? '') !== (current.profile?.companyNote ?? '');
}

/**
 * On a member's PC its own people (the member, its agents, its phone) change nothing of the section but `pcUse`: a
 * settings.update, an "Always" answer to a held step, a Full Autark signature (2.1.83). The note for the whole company is a
 * CEO's word too (24.12.2026), where this PC takes it from the company; a member with a company of their own writes their own.
 * Its own sync (sharePcSecurity, devices/company-card.ts) writes through the store and is not asked.
 */
export function refuseOnMemberPc(s: { db?: Db; numbers?: Pick<Numbers, 'self' | 'device'>; settings: Pick<SettingsService, 'get'> }, patch: SettingsPatch | 'full-autark'): void {
  const pc = memberPcName(s.db, s.numbers);
  if (pc === undefined) return;
  if (patch !== 'full-autark' && companyNoteChanged(s.settings.get(), patch) && s.db && underCompany(s.db)) {
    throw new WorkforceError('forbidden', memberNoteText(pc), { details: { section: 'profile', key: 'companyNote', memberPc: true } });
  }
  if (patch !== 'full-autark' && companyRulesChanged(s.settings.get(), patch)) {
    throw new WorkforceError('forbidden', memberRulesText(pc), { details: { section: patch.ai === undefined ? 'lifecycle' : 'ai', memberPc: true } });
  }
  if (patch !== 'full-autark' && !securityChanged(securityOf(s.settings.get()), patch.security)) return;
  throw new WorkforceError('forbidden', memberPcText(pc), { details: { section: 'security', memberPc: true } });
}

/**
 * The section a member's PC works under once it took `row` in: the row's keys over its own (a row that holds only a mode –
 * a CEO's PC said it – changes the mode alone), its own `pcUse` kept.
 */
export function sectionFrom(local: SecuritySettings, row: PcSecurity): SecuritySettings {
  return { ...local, ...row, ...(local.pcUse ? { pcUse: local.pcUse } : {}) };
}

/** Why a member's device does not set a PC's section. */
export const CEO_SETS_TEXT = 'A PC\'s security mode and its switches are set by a CEO of the company, on their device.';
/** Why a member's PC whose row holds no security yet is not set (2.1.83 review). */
export const notSaidText = (pc: string): string =>
  `${pc} has not said its security mode yet: it does once it runs the current Autark and is online. Then you can set it here.`;

/**
 * devices.setSecurity (2.1.83): a CEO sets a member's PC's mode and switches on its row of the devices list, from where
 * that PC takes them (sharePcSecurity). A CEO's PC keeps its own (changed there); `pcUse` stays each PC's own. The row
 * says when, always later than what it replaces: of two CEO's PCs the one set last stays (devices/sync/kinds/numbers.ts).
 */
export function setMemberPcSecurity(s: { db: Db; clock: Pick<Clock, 'now'>; numbers?: Pick<Numbers, 'self' | 'devices' | 'user' | 'setSecurity'> }, ref: string, value: unknown): PcSecurity {
  const numbers = s.numbers;
  if (!numbers?.self()) throw new WorkforceError('unavailable', 'This device has no numbers yet.');
  if (memberHere(s.db)) throw new WorkforceError('forbidden', CEO_SETS_TEXT);
  const device = listedDevices(numbers).find((entry) => entry.ref === ref);
  if (!device) throw new WorkforceError('not_found', 'This device is not in the devices list.');
  if (device.kind !== 'pc') throw new WorkforceError('bad_request', 'Only a PC has a security mode.');
  if (numbers.user(device.user)?.role !== 'member') throw new WorkforceError('conflict', `${device.name} is a CEO's PC: its mode and switches are changed on it, in Settings › Security.`);
  // Until that PC said its section once, a change here would start from its mode's defaults instead of what it runs, and a
  // PC before migration 151 never takes it: refused, as the page shows it (ui/settings/security-model.ts NOT_SAID).
  if (device.security === undefined) throw new WorkforceError('conflict', notSaidText(device.name));
  const section = travelling(sectionOf(value));
  numbers.setSecurity(device.n, section, Math.max(s.clock.now(), (device.securityAt ?? 0) + 1));
  return section;
}

/** A whole section as a CEO's device sends it: every key checked (settings/security-keys.ts), unknown ones dropped. */
function sectionOf(value: unknown): SecuritySettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new WorkforceError('bad_request', 'security: an object');
  const known = new Set(SECURITY_SECTION.keys.map((def) => def.key));
  const copy = Object.fromEntries(Object.entries(JSON.parse(JSON.stringify(value)) as Record<string, unknown>).filter(([key]) => known.has(key)));
  validateSecurity(copy as unknown as SecuritySettings, (at, expected) => { throw new WorkforceError('bad_request', `${at}: ${expected}`); });
  return copy as unknown as SecuritySettings;
}

export interface PcSecurityDeps {
  db: Db;
  numbers: Pick<Numbers, 'self' | 'device' | 'setSecurity'>;
  bus: Pick<Bus, 'on'>;
  settings: Pick<SettingsService, 'get' | 'update'>;
  /** A row of the devices list changed (its security among it): device lists show it again (DeviceMesh emit). */
  told?(ref: string): void;
  /** The mode on this PC changed by the row: Full Autark ends (it was signed for the mode before). */
  modeChanged?(): void;
  log?: Logger;
}

export function sharePcSecurity({ db, numbers, bus, settings, told, modeChanged, log }: PcSecurityDeps): () => void {
  let busy = false;
  const settle = (): void => {
    if (busy) return; // its own write's events come back here
    const self = numbers.self();
    const mine = self ? numbers.device(self.device) : undefined;
    if (!mine || mine.kind !== 'pc' || mine.removedAt !== undefined) return; // no number yet: its announcement comes back here
    busy = true;
    try {
      const local = securityOf(settings.get());
      if (!memberHere(db)) {
        if (!sameSecurity(mine.security, { mode: local.mode })) numbers.setSecurity(mine.n, { mode: local.mode });
        return;
      }
      const row = pcSecurityOf(mine.security);
      if (!row) { numbers.setSecurity(mine.n, travelling(local)); return; } // said once (sync/access.ts)
      const wanted = sectionFrom(local, row);
      if (sameSecurity(wanted, local)) return;
      actingAs(BY_CEO, { security: wanted }, () => settings.update({ security: wanted }));
      if (wanted.mode !== local.mode) modeChanged?.();
    } catch (error) {
      log?.warn('pc security not in step with the devices list', { error: String(error) });
    } finally { busy = false; }
  };
  const offRow = bus.on('numbers.changed', ({ list, n }) => {
    if (list !== 'devices') return;
    if (n === numbers.self()?.device) settle();
    try { const ref = numbers.device(n)?.ref; if (ref) told?.(ref); } catch { /* gone meanwhile */ }
  });
  const offSettings = bus.on('settings.updated', () => settle());
  settle();
  return () => { offRow(); offSettings(); };
}
