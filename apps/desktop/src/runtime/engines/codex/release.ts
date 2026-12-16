// Owns: exact Codex release validation for the version watch and the updater.
// Never: looks up versions or starts an update.

const VERSION = /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
/** npm also publishes one version per platform ("0.171.0-win32-x64"): a package of a release, never a release itself. */
const PLATFORM = /-(?:win32|linux|darwin)-(?:x64|arm64)$/;

/** Whether `value` is an exact Codex release version, a pre-release included. */
export function isRelease(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 64 && VERSION.test(value) && !PLATFORM.test(value);
}
