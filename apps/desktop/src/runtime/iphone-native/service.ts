// The iPhones this PC may control. The person matches a phone's UDID to one device row; it is never guessed by model.
// Owns: setup state, consent and the device-off/revoked gate. Never: Apple credentials, or the same setup on another PC.
import { readFileSync, mkdirSync, writeFileSync, renameSync } from 'node:fs';
import path from 'node:path';
import type { Device } from '../../shared/model/devices.ts';
import type { IphoneNativeView, IphoneSetupAction } from '../../shared/api/methods-iphone-native.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { validUdid, type NativeCommands, type IphoneCandidate } from './cli.ts';
import { NativePhone } from './backend.ts';

interface Binding { phone: IphoneCandidate; enabled: boolean }
interface Draft { phone?: IphoneCandidate; candidates: IphoneCandidate[]; message?: string }
/** The program behind the entrance: whether it is in this build, and its private folder. */
export interface Helper { installed(): boolean; remove(): Promise<void> }

export class IphoneNativeService {
  readonly driver: NativePhone;
  private bindings: Record<string, Binding> = {};
  private drafts = new Map<string, Draft>();
  private busy = new Set<string>();
  private stops = new Map<string, AbortController>();
  private file: string;
  private list: () => Device[];
  private helper: Helper;
  private cli: NativeCommands;
  constructor(data: string, list: () => Device[], helper: Helper, cli: NativeCommands) {
    this.list = list; this.helper = helper; this.cli = cli;
    this.file = path.join(data, 'iphone-native.json');
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf8')) as Record<string, Binding>;
      for (const [id, b] of Object.entries(raw)) if (b?.phone && validUdid(b.phone.udid) && typeof b.enabled === 'boolean') this.bindings[id] = b;
    } catch { /* Not set up, or malformed: nothing is allowed. */ }
    this.driver = new NativePhone(cli, (id) => this.target(id), () => this.ids());
  }
  private device(id: string): Device {
    const d = this.list().find((d) => d.id === id && d.kind === 'phone' && d.status !== 'revoked' && !d.held);
    if (!d) throw new WorkforceError('not_found', 'This phone is no longer allowed in this company.');
    return d;
  }
  ids(): string[] { return Object.keys(this.bindings).filter((id) => this.enabled(id)); }
  enabled(id: string): boolean { try { if (this.device(id).commOnly) return false; return this.bindings[id]?.enabled === true && this.helper.installed(); } catch { return false; } }
  target(id?: string) {
    if (!id) throw new WorkforceError('bad_request', 'Name the iPhone by its device id.');
    if (this.device(id).commOnly) throw new WorkforceError('forbidden', 'Agents are off for this phone. No command was sent.');
    const b = this.bindings[id];
    if (!b?.enabled || !this.helper.installed()) throw new WorkforceError('forbidden', 'iPhone control from this PC is off. Turn it on in Settings → Devices on this PC.');
    return { id, udid: b.phone.udid };
  }
  signal(id: string, signal?: AbortSignal): AbortSignal {
    let controller = this.stops.get(id);
    if (!controller || controller.signal.aborted) { controller = new AbortController(); this.stops.set(id, controller); }
    return signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  }
  cancel(id: string) { this.stops.get(id)?.abort(); }
  private save() {
    mkdirSync(path.dirname(this.file), { recursive: true });
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.bindings), { mode: 0o600 }); renameSync(`${this.file}.tmp`, this.file);
  }
  view(id: string): IphoneNativeView {
    this.device(id);
    const draft = this.drafts.get(id);
    const phone = draft?.phone ?? this.bindings[id]?.phone;
    const enabled = this.enabled(id);
    return { step: !this.helper.installed() ? 'missing' : enabled ? 'ready' : phone ? 'prepare' : 'connect',
      enabled, phone, busy: this.busy.has(id), candidates: draft?.candidates ?? [], message: draft?.message };
  }
  async setup(id: string, action: IphoneSetupAction, udid?: string, signal?: AbortSignal): Promise<IphoneNativeView> {
    this.device(id);
    // Off is immediate, also while another step still runs: saved first, then the program behind it ends.
    if (action === 'disable' || action === 'remove') {
      this.cancel(id);
      const bound = this.bindings[id]?.phone;
      if (action === 'remove') { delete this.bindings[id]; this.drafts.delete(id); } else if (bound) this.bindings[id].enabled = false;
      this.save();
      if (bound) await this.cli.stop(bound.udid);
      if (action === 'remove' && !Object.keys(this.bindings).length && !this.busy.size) await this.helper.remove();
      return this.view(id);
    }
    if (this.busy.has(id)) throw new WorkforceError('conflict', 'This iPhone setup step is still running.');
    this.busy.add(id);
    const draft: Draft = this.drafts.get(id) ?? { candidates: [], phone: this.bindings[id]?.phone };
    this.drafts.set(id, draft); draft.message = undefined;
    const active = this.signal(id, signal);
    try { await this.step(id, action, draft, active, udid); }
    catch (error) { if (!active.aborted) draft.message = error instanceof Error ? error.message : 'The iPhone setup step failed.'; }
    finally { this.busy.delete(id); }
    return this.view(id);
  }
  private async step(id: string, action: IphoneSetupAction, draft: Draft, signal: AbortSignal, udid?: string): Promise<void> {
    if (action === 'check') {
      draft.candidates = await this.cli.list(signal);
      if (!draft.candidates.length) draft.message = 'No iPhone found. Connect it by USB, unlock it and tap Trust, then look again.';
      return;
    }
    if (action === 'select') {
      const found = draft.candidates.find((c) => c.udid === udid);
      if (!found) throw new WorkforceError('bad_request', 'Choose the iPhone from the list.');
      if (!found.version) throw new WorkforceError('bad_request', 'This iPhone does not trust this PC yet. Unlock it, tap Trust and look again.');
      if (!(Number.parseInt(found.version, 10) >= 27)) throw new WorkforceError('bad_request', `This iPhone runs iOS ${found.version}. Control from the PC needs iOS 27 or newer.`);
      if (Object.entries(this.bindings).some(([other, b]) => other !== id && b.phone.udid === found.udid)) throw new WorkforceError('conflict', 'This iPhone already belongs to another device in this list.');
      draft.phone = found; draft.candidates = [];
      return;
    }
    const { phone } = draft;
    if (!phone) throw new WorkforceError('bad_request', 'Connect and choose this iPhone first.');
    if (action === 'wifi') { this.target(id); draft.message = await this.cli.wifi(phone.udid, signal); return; }
    if (this.device(id).commOnly) throw new WorkforceError('forbidden', 'Agents are off for this phone.');
    draft.message = await this.cli.doctor(phone.udid, signal);
    signal.throwIfAborted();
    if (!draft.message) { this.bindings[id] = { phone, enabled: true }; this.save(); }
  }
}
