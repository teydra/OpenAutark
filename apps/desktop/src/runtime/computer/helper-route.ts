// Which helper process a computer step runs through (Secure-Gate 20.11.2026, Konrad): in Trust AI mode the normal helper,
// on Windows with the broker route and the helper's Guard (on macOS the AX helper with its Guard, 24.11.2026); in Secure mode on Windows a helper of its own, started with
// -DefaultDesktopOnly, that checks before every request that its desktop is 'Default' and receives input (no lock
// screen, UAC or Ctrl-Alt-Del) and has no broker route. The mode is read per call; a call that started in Trust and
// finds Secure on when it returns is refused.
// Where My ID is, the Guard names Autark's own process in Trust AI mode too, so that an input into Autark's window is noted
// first (own-window.ts); it stays allowed there. The Windows helper then also looks again right before each press, and in
// Secure mode a press counts for the window in front too. Both go with the Guard and not as a start argument, so a helper
// that already runs takes them on, and drops them, with the next call. Without My ID it starts and is told as ever.
// Owns: the two clients, the choice per call, the helper's Guard from the security settings and the word to the app that a Mac's right is missing. Never: decides a
// capability (security/policy.ts), validates coordinates or acts itself (service.ts).

import type { Logger, RuntimeServices } from '../contracts.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { CLOSED_GUARD, withGuardConfig, type HelperClient, type HelperGuard } from './helper.ts';
import { guardConfig, WINDOWS_DESKTOP_REFUSAL } from '../security/policy.ts';
import { createHelper, type HelperDeps } from './drivers.ts';
import { handsMatter } from './outside.ts';
import { noteOwnWindow, type OwnWindow } from './own-window.ts';

export interface HelperRouteDeps {
  platform: NodeJS.Platform;
  supervisor: HelperDeps['supervisor'];
  resourcesDir: string;
  log: Logger;
  unpacked: (file: string) => string;
  /** A given helper (tests): used for both modes. */
  helper?: HelperClient;
  services?: () => RuntimeServices;
  /** Whether this call runs in Secure mode's Windows helper (ComputerService.usesSecureWindowsHelper). */
  secure: () => boolean;
}

export class HelperRoute {
  private trust: HelperClient | undefined;
  private secureClient: HelperClient | undefined;
  private trustGuarded: HelperClient | undefined;
  private secureGuarded: HelperClient | undefined;

  private readonly deps: HelperRouteDeps;

  constructor(deps: HelperRouteDeps) { this.deps = deps; this.trust = deps.helper; }

  /** One client for the service: each call goes to the helper of the mode in force when it starts. */
  client(): HelperClient {
    return {
      call: async <T>(...args: Parameters<HelperClient['call']>) => {
        const secure = this.deps.secure();
        const result = await this.active(secure).call<T>(...args).catch((error: unknown) => { this.missingRight(error); throw error; });
        if (!secure && this.deps.secure()) throw new WorkforceError('forbidden', WINDOWS_DESKTOP_REFUSAL);
        return result;
      },
      running: () => this.active(this.deps.secure()).running(),
      dispose: () => this.dispose(),
    };
  }

  /** macOS refused (22.12.2026): Autark's own window asks the person, never this call – it decides itself whether it shows (main/mac-rights/rights.ts). */
  private missingRight(error: unknown): void {
    if (!(error instanceof WorkforceError) || error.details?.missingRight !== true) return;
    let host: RuntimeServices['host'] | undefined;
    try { host = this.deps.services?.().host; } catch { return; }
    void host?.macRights?.('control').catch((failed: unknown) => this.deps.log.debug('the window for the Mac rights did not open', { error: String(failed) }));
  }

  async dispose(): Promise<void> {
    await Promise.all([this.trust?.dispose(), this.secureClient === this.trust ? undefined : this.secureClient?.dispose()]);
  }

  private active(secure: boolean): HelperClient {
    const { platform, supervisor, resourcesDir, log, unpacked } = this.deps;
    const base = { supervisor, resourcesDir, log, unpacked };
    if (secure) {
      this.secureClient ??= this.deps.helper ?? createHelper(platform, { ...base, secureWindows: true });
      return this.secureGuarded ??= noteOwnWindow(withGuardConfig(this.secureClient, () => this.guard() ?? CLOSED_GUARD), () => this.ownWindow());
    }
    this.trust ??= createHelper(platform, { ...base, allowRequest: () => !this.deps.secure() });
    // The Windows and the macOS helper both keep the Guard (Autark's own windows, the allowed apps); Linux has none yet.
    return this.trustGuarded ??= noteOwnWindow(this.guards() ? withGuardConfig(this.trust, () => this.guard()) : this.trust, () => this.ownWindow());
  }

  private guards(): boolean { return this.deps.platform === 'win32' || this.deps.platform === 'darwin'; }

  private services(): RuntimeServices | undefined {
    try { return this.deps.services?.(); } catch { return undefined; }
  }

  /** What the helper can say about an input into Autark's own window; whatever is not certain is 'unsure'. */
  private ownWindow(): OwnWindow {
    const services = this.services();
    if (!handsMatter(services)) return 'off';
    if (!this.guards() || !services?.security || typeof services.host?.app?.pid !== 'number') return 'unsure';
    try { return services.security.current().mode === 'secure' ? 'closed' : 'told'; } catch { return 'closed'; /* CLOSED_GUARD */ }
  }

  /** Sicher-Runde: the helper's guard from the security settings (undefined before the runtime is wired); settings that cannot be read close input (fail closed). */
  private guard(): HelperGuard | undefined {
    const services = this.services();
    if (!services?.security) return undefined;
    const pids = [services.host?.app?.pid, process.pid, process.ppid].filter((pid): pid is number => typeof pid === 'number');
    try {
      const settings = services.security.current();
      const guard = guardConfig(settings, pids, services.security.openApps?.() ?? []);
      if (!handsMatter(services)) return guard;
      if (settings.mode === 'secure') return { ...guard, front: true, again: true };
      return this.ownWindow() === 'told' ? { ...guard, appPids: [...new Set(pids)], again: true } : guard;
    }
    catch { return { ...CLOSED_GUARD, appPids: pids }; }
  }
}
