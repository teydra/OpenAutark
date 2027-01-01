// Types of scripts/release-publish.mjs (a release goes public only in publish-release.yml; an official version only after its run was approved).

export const REPOSITORY: string;
export const WORKFLOW: string;
export const ENVIRONMENT: string;
export const RELEASE_APPROVERS: string[];
export function isBeta(tag: string): boolean;
export class ReleasePublishError extends Error {}
export function requireWorkflowRun(env: Record<string, string | undefined>): string;
export function approvalOf(approvals: unknown, approvers?: string[]): { login: string; comment: string };
export function draftOf(releases: unknown, tag: string): { id: number; beta: boolean };
export function publishBody(beta: boolean): { draft: false; prerelease: boolean; make_latest: 'true' | 'false' };
export function neededFiles(tag: string): string[];
export const SUMS: 'SHA256SUMS.txt';
export function sumsText(assets: Array<{ name: string; digest?: string | null }>): string;
export function publishRelease(options?: {
  tag?: string;
  env?: Record<string, string | undefined>;
  dryRun?: boolean;
  call?: (method: string, url: string, body?: unknown) => Promise<unknown>;
  sourceGate?: (options: { tag: string; headMustBeTag: boolean }) => unknown;
}): Promise<{ tag: string; approvedBy: string | null; published: boolean; sums: number; note?: string }>;
