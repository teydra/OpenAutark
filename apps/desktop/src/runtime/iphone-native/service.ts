// PC-owned native iPhone setup. A UDID is matched by the person to one existing Autark phone row, never by model.
// Owns: setup state, consent and the device-off/revoked gate. Never: Apple credentials or cross-PC configuration sync.
import { readFileSync, mkdirSync, writeFileSync, renameSync } from 'node:fs';
import path from 'node:path';
import type { Device } from '../../shared/model/devices.ts';
import type { IphoneNativeView, IphoneSetupAction } from '../../shared/api/methods-iphone-native.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { NativeHelper } from './install.ts';
import { CORE, validUdid, type NativeCommands, type IphoneCandidate } from './cli.ts';
import { lockState, LOCKED, NativePhone } from './backend.ts';

interface Binding { phone: IphoneCandidate; enabled: boolean }
interface Draft { phone?: IphoneCandidate; developer?: boolean; prepared?: boolean; candidates: IphoneCandidate[]; message?: string }
export interface HelperInstall { busy: boolean; installed(): boolean; install(signal?: AbortSignal): Promise<void>; remove(): Promise<void> }

export class IphoneNativeService {
  readonly driver: NativePhone;
  private bindings: Record<string, Binding> = {};
  private drafts = new Map<string, Draft>();
  private busy = new Set<string>();
  private stops = new Map<string, AbortController>();
  private file: string;
  private list: () => Device[];
  readonly helper: HelperInstall;
  private cli: NativeCommands;
  constructor(data: string, list: () => Device[], helper: HelperInstall, cli: NativeCommands) {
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
    if (!id) throw new WorkforceError('bad_request', 'Name the iPhone device for native control.');
    if (this.device(id).commOnly) throw new WorkforceError('forbidden', 'Agents are off for this phone. No command was sent.');
    const b = this.bindings[id];
    if (!b?.enabled || !this.helper.installed()) throw new WorkforceError('forbidden', 'Native iPhone control is off. Turn it on in Settings → Devices on this PC.');
    return { id, udid: b.phone.udid };
  }
  signal(id: string, signal?: AbortSignal): AbortSignal {
    let controller = this.stops.get(id);
    if (!controller || controller.signal.aborted) { controller = new AbortController(); this.stops.set(id, controller); }
    return signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  }
  cancel(id: string) { this.stops.get(id)?.abort(); }
  private stop(id: string) { this.cancel(id); }
  private save() {
    mkdirSync(path.dirname(this.file), { recursive: true });
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.bindings), { mode: 0o600 }); renameSync(`${this.file}.tmp`, this.file);
  }
  view(id: string): IphoneNativeView {
    this.device(id);
    const draft = this.drafts.get(id) ?? { candidates: [] };
    const phone = draft.phone ?? this.bindings[id]?.phone;
    const enabled = this.enabled(id);
    return { step: !this.helper.installed() ? 'install' : enabled ? 'ready' : !phone ? 'connect' : !draft.developer ? 'developer' : !draft.prepared ? 'prepare' : 'ready',
      enabled, phone, busy: this.helper.busy || this.busy.has(id), candidates: draft.candidates, message: draft.message };
  }
  async setup(id: string, action: IphoneSetupAction, udid?: string, signal?: AbortSignal): Promise<IphoneNativeView> {
    // Stop is immediate, even while another setup call waits. Nothing runs on a revoked device.
    this.device(id);
    if (action === 'disable' || action === 'remove') {
      if ((this.helper.busy || this.busy.size) && action === 'remove') throw new WorkforceError('conflict', 'Wait until the helper setup finishes.');
      for (const key of action === 'remove' ? Object.keys(this.bindings) : [id]) { this.stop(key); if (this.bindings[key]) this.bindings[key].enabled = false; }
      this.save();
      if (action === 'remove') { await this.helper.remove(); this.drafts.clear(); }
      return this.view(id);
    }
    if (this.busy.has(id)) throw new WorkforceError('conflict', 'This iPhone setup step is still running.');
    this.busy.add(id);
    const draft = this.drafts.get(id) ?? { candidates: [], phone: this.bindings[id]?.phone };
    this.drafts.set(id, draft); draft.message = undefined;
    const activeSignal = this.signal(id, signal);
    try {
      if (action === 'install') await this.helper.install(activeSignal);
      else if (action === 'check' && !draft.phone) draft.candidates = await this.cli.list(activeSignal);
      else if (action === 'select') {
        const found = draft.candidates.find((c) => c.udid === udid);
        if (!found || !validUdid(found.udid) || Number.parseInt(found.version, 10) < 27 || !found.version) throw new WorkforceError('bad_request', 'Choose an unlocked, trusted iPhone running iOS 27 or newer from this list.');
        if (Object.entries(this.bindings).some(([other, b]) => other !== id && b.phone.udid === found.udid)) throw new WorkforceError('conflict', 'That iPhone is already matched to another device row.');
        draft.phone = found; draft.developer = false; draft.prepared = false;
        await this.cli.call(found.udid, ['amfi', 'reveal-developer-mode'], activeSignal);
      } else {
        const phone = draft.phone;
        if (!phone) throw new WorkforceError('bad_request', 'Connect and choose this iPhone first.');
        if (action === 'check') {
          draft.developer = await this.cli.call(phone.udid, ['amfi', 'developer-mode-status'], activeSignal) === true;
          if (!draft.developer) draft.message = 'On the iPhone, turn on Settings → Privacy & Security → Developer Mode. Restart and confirm on the phone, then check again.';
        } else if (action === 'prepare') {
          if (!draft.developer) throw new WorkforceError('bad_request', 'Check Developer Mode first.');
          await this.cli.call(phone.udid, ['mounter', 'auto-mount'], activeSignal, 300_000);
          if (lockState(await this.cli.call(phone.udid, [...CORE, 'get-lockstate'], activeSignal))) throw new WorkforceError('unavailable', LOCKED);
          draft.prepared = true;
        } else if (action === 'enable') {
          if (!draft.prepared) throw new WorkforceError('bad_request', 'Prepare the developer connection first.');
          if (this.device(id).commOnly) throw new WorkforceError('forbidden', 'Agents are off for this phone.');
          activeSignal.throwIfAborted();
          this.bindings[id] = { phone, enabled: true }; this.save();
        } else if (action === 'wifi') {
          this.target(id);
          await this.cli.call(phone.udid, ['lockdown', 'wifi-connections', 'on'], activeSignal);
          draft.message = 'Wi-Fi access is allowed. Keep both devices on the same network. Unplug USB and try a screenshot; reconnect USB if it cannot find the phone.';
        }
      }
    } catch (error) { draft.message = error instanceof Error ? error.message : 'The iPhone setup step failed.'; }
    finally { this.busy.delete(id); }
    return this.view(id);
  }
}
