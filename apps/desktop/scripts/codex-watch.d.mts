// Types of scripts/codex-watch.mjs (the daily watch for a Codex release that is not on CODEX_VERIFIED).

export const LABEL: 'codex-watch';
export function isRelease(value: unknown): boolean;
export function verifiedList(source: string): string[];
export function issueTitle(version: string): string;
export function issueBody(version: string, verified: readonly string[]): string;
export function watch(options: {
  source: string;
  repository: string | undefined;
  token?: string;
  dryRun?: boolean;
  api?: string;
  fetcher?: typeof fetch;
  log?: (line: string) => void;
}): Promise<{ version: string; listed: boolean; action: 'none' | 'exists' | 'would-open' | 'opened'; number?: number }>;
