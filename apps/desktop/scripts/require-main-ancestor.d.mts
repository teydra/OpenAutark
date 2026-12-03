// Types of scripts/require-main-ancestor.mjs (the fail-closed gate: a release builds from a tag commit that is on main).

export const RELEASE_TAG: RegExp;
export class ReleaseSourceError extends Error {}
export function requireMainAncestor(options?: {
  cwd?: string;
  tag?: string;
  remote?: string;
  main?: string;
  headMustBeTag?: boolean;
  env?: Record<string, string>;
}): { tag: string; tagSha: string; mainSha: string; headSha: string; annotated: boolean };
