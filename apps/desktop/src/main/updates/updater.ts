// What the update state machine (update-service.ts) asks of an updater, and how an updater refuses an install.
// Owns: Updater, AuthorizedInstall, InstallRefused. Never: state, timers, an import of electron-updater.

/** The electron-updater surface we use (AppUpdater). */
export interface Updater {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  allowPrerelease: boolean;
  allowDowngrade: boolean;
  logger: unknown;
  on(event: string, listener: (value: unknown) => void): unknown;
  checkForUpdates(): Promise<unknown>;
  downloadUpdate(): Promise<unknown>;
  /** Ends a running download; what is there stays for the next one (resume-download.ts). */
  cancelDownload?(): void;
  quitAndInstall(isSilent: boolean, isForceRunAfter: boolean): void;
  /** Pinned-library adapter: allow a later explicit attempt after an error or watchdog. */
  resetInstallAttempt?(): void;
  /** Installs on macOS too, where the plain updater cannot (mac-self-update.ts); its 'manual-only' event ends that. */
  installsItself?: boolean;
  /**
   * A Linux .deb install (deb-self-update.ts): asks for the person's password while the app still works and resolves once
   * the installer waits; rejects with InstallRefused. An updater that has it never installs without a click on this PC.
   */
  authorizeInstall?(version?: string): Promise<AuthorizedInstall>;
}

/** An installer that has the person's yes: `run` after the drain (quitAndInstall then restarts), `abort` when it does not come to that. */
export interface AuthorizedInstall {
  run(): Promise<void>;
  abort(): void;
}

/** Why such an install did not happen, in words for the person, and what a click does next. */
export class InstallRefused extends Error {
  /** retry: install again · redownload: the file is gone, download it again · manual: this PC cannot, offer the download. */
  readonly next: 'retry' | 'redownload' | 'manual';
  /** The person's own no: said beside the button, not as an error. */
  readonly quiet: boolean;

  constructor(message: string, next: InstallRefused['next'], quiet = false) {
    super(message);
    this.next = next;
    this.quiet = quiet;
  }
}
