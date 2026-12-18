// What the update entry shows for main's UpdateState – in the rail, as the compact item of narrow
// desktop windows (MobileShell: in the top row) and as the action in Settings (where the auto-download preference shows only where the app
// can install – not on macOS without self-update, not on a Linux PC that cannot install a .deb). Pure: no DOM, no bridge.
//   available   → download arrow: "Update", or "Download" where the app cannot install by itself
//                 (the click downloads the new .dmg for the person to open, or the .deb for a terminal)
//   downloading → progress ring · downloaded → check, one click restarts ("Restart to update"; a .deb: "Install update") · after the person
//                 closed the password window again "Update", whose click asks again (cancelled) · installing → spinner with
//                 "Autark is installing 0.x and opens again by itself in about a minute" (installingText; a .deb first
//                 asks for the password and says so)
//   error       → retry arrow only for a failed download/open of a verified available update;
//                 background check failures stay in Settings › About ("Try again")
// F25: an install that did not land (this start's notice) is the About hint beside the button.
// Owns: these rules and texts. Never: performs the action (main's UpdateService.apply does).

import { DEB_BY_HAND } from '../../shared/model/autark-releases.ts';
import type { UpdateState } from '../../shared/model/system.ts';

export type UpdateGlyph = 'download' | 'progress' | 'ready' | 'restarting' | 'retry';

export interface UpdateControlView {
  glyph: UpdateGlyph;
  label: string; // tooltip and accessible name
  action: 'apply' | null; // one click does it all: download, install, restart
  percent: number;
}

export const RETRY_LABEL = 'Update failed. Click to try again.';

/**
 * What the person reads while the window closes for the install (B-078): the app comes back by itself, so nobody waits
 * at a closed window wondering. An AppImage only swaps one file; a .deb is unpacked by apt (needsPassword), Windows
 * runs the installer, a Mac swaps its bundle.
 */
export function installingText(state: Pick<UpdateState, 'availableVersion' | 'message' | 'needsPassword'> | null, platform?: string): string {
  if (state?.message) return state.message; // a .deb: the system's password window is open
  const version = state?.availableVersion ? ` ${state.availableVersion}` : ' the update';
  return `Autark is installing${version} and opens again by itself in ${platform === 'linux' && !state?.needsPassword ? 'a few seconds' : 'about a minute'}.`;
}

/** A downloaded update: the running countdown, why the last try did not restart, or what the click does. */
function readyLabel(state: UpdateState, now: number): string {
  if (state.restartAt) return `Restarting in ${Math.max(0, Math.ceil((state.restartAt - now) / 1000))} s`;
  return state.message ?? (state.needsPassword ? 'Install update' : 'Restart to update');
}

/** The rail/compact control, or null when nothing needs the person. */
export function updateControl(state: UpdateState | null, platform?: string, now = Date.now()): UpdateControlView | null {
  if (!state) return null;
  const percent = Math.max(0, Math.min(100, Math.round(state.percent || 0)));
  switch (state.status) {
    case 'available': return { glyph: 'download', label: state.automaticInstall ? 'Update' : 'Download', action: 'apply', percent };
    case 'downloading': return { glyph: 'progress', label: `Downloading (${percent} %)`, action: null, percent };
    case 'downloaded': return state.cancelled
      ? { glyph: 'download', label: 'Update', action: 'apply', percent } // no check: nothing is done
      : { glyph: 'ready', label: readyLabel(state, now), action: 'apply', percent };
    case 'installing': return { glyph: 'restarting', label: installingText(state, platform), action: null, percent };
    case 'error': return state.availableVersion && (state.failure === 'download' || state.failure === 'open')
      ? { glyph: 'retry', label: state.message ?? RETRY_LABEL, action: 'apply', percent }
      : null;
    default: return null;
  }
}

export interface AboutUpdateAction {
  label: string;
  primary: boolean;
  hint?: string;
  /** The button asks the feed right away (check()); every other one calls apply(). */
  check?: true;
}

/**
 * The button next to the update status in Settings › About. F25 (16.11.2026): when this
 * start's notice says the last install did not land (SystemInfo.notice `failed`), that text is the hint – the reason
 * stays readable after its status line was dismissed.
 */
export function aboutUpdateAction(state: UpdateState | null, notice?: { text: string; failed?: true }): AboutUpdateAction | null {
  if (!state) return null;
  const failed = notice?.failed ? notice.text : undefined;
  const password = state.needsPassword;
  const deb = state.downloadURL?.endsWith('.deb');
  switch (state.status) {
    case 'downloaded': return password
      ? { label: state.cancelled ? 'Update' : 'Install update', primary: true, hint: state.message ?? failed ?? 'Asks for your password, then restarts' }
      : { label: 'Restart to update', primary: true, ...(failed ? { hint: failed } : {}) };
    case 'available': return state.automaticInstall
      ? { label: 'Update', primary: true, hint: failed ?? (password ? 'Downloads the update, asks for your password and restarts' : 'Downloads the update and restarts') }
      : { label: 'Download', primary: true, hint: deb
        ? state.message ?? `Downloads the new package. Then quit Autark and run in a terminal: ${DEB_BY_HAND}`
        : 'Downloads the new version – quit Autark, then open the file to install it.' };
    case 'error': return { label: 'Try again', primary: false, ...(failed ? { hint: failed } : {}) };
    case 'idle':
    case 'checking':
    case 'current': return { label: 'Check for updates', primary: false, check: true };
    default: return null;
  }
}

/** A downloaded update installs by itself only where the app installs updates itself. */
export function autoDownloadApplies(state: UpdateState | null): boolean {
  return state?.automaticInstall !== false;
}
