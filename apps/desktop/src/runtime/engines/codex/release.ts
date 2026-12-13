// Owns: exact Codex release validation for the version watch and the updater, and the decision to offer a release.
// Never: looks up versions or starts an update.

export const REGISTRY = 'https://registry.npmjs.org';
export const TAGS_URL = `${REGISTRY}/-/package/@openai/codex/dist-tags`;
const VERSION = /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
/** npm also publishes one version per platform ("0.171.0-win32-x64"): a package of a release, never a release itself. */
const PLATFORM = /-(?:win32|linux|darwin)-(?:x64|arm64)$/;

/** Whether `value` is an exact Codex release version, a pre-release included. */
export function isRelease(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 64 && VERSION.test(value) && !PLATFORM.test(value);
}

/** The watch accepts numeric prerelease parts with leading zeros. SemVer ordering requires canonical numbers. */
function parseRelease(value: string) {
  const dash = value.indexOf('-');
  const core = dash < 0 ? value : value.slice(0, dash);
  const pre = dash < 0 ? [] : value.slice(dash + 1).split('.');
  if (pre.some((part) => /^0\d+$/.test(part))) return undefined;
  return { core: core.split('.').map(BigInt), pre };
}

/** SemVer precedence for exact Codex versions from the CLI and the published latest tag. */
export function codexUpdateOffer(installed: unknown, published: unknown): string | undefined {
  if (!isRelease(installed) || !isRelease(published)) return undefined;
  const current = parseRelease(installed);
  const next = parseRelease(published);
  if (!current || !next) return undefined;
  for (let i = 0; i < 3; i++) {
    if (current.core[i] !== next.core[i]) return current.core[i] < next.core[i] ? published : undefined;
  }
  if (!current.pre.length) return undefined;
  if (!next.pre.length) return published;
  for (let i = 0; i < Math.min(current.pre.length, next.pre.length); i++) {
    const a = current.pre[i];
    const b = next.pre[i];
    if (a === b) continue;
    // Numeric identifiers precede all others, which compare in ASCII order.
    const numericA = /^\d+$/.test(a);
    const numericB = /^\d+$/.test(b);
    if (numericA !== numericB) return numericA ? published : undefined;
    const newer = numericA ? BigInt(a) < BigInt(b) : a < b;
    return newer ? published : undefined;
  }
  return current.pre.length < next.pre.length ? published : undefined;
}
