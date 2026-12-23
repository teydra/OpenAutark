// One GitHub sign-in for the whole app (task 3.1.152, owner 09.12.2026: "einmal in GitHub anmelden … dann kann das ganze
// Tool das nutzen"): the names every layer shares – the OAuth App's public client id (device flow, no secret), the one
// secrets-catalog entry the token lives in.
// Owns: these constants, the view shape and the one address git may take the sign-in to. Never: behaviour (runtime/github/*).

/** The OAuth App "Autark" (owner: teydra) – public: the device flow needs no client secret. */
export const GITHUB_CLIENT_ID = 'Ov23liLQCmmSr9HVGaKu';
/**
 * One constant for every use (Vera 09.12.2026): `repo` – repositories, issues and pull requests, private ones too, and
 * starring; `workflow` – a push that touches .github/workflows/ fails without it; `read:org` – the person's organisations
 * and teams. An organisation that restricts OAuth apps has its owners approve "Autark" once.
 */
export const GITHUB_SCOPE = 'repo workflow read:org';
/** What a GitHub refusal inside an organisation that restricts OAuth apps means for the person. */
export const ORG_APPROVAL_HINT = 'When an organisation\'s repositories answer 403 because it restricts OAuth apps, one of its owners approves "Autark" once at github.com/organizations/<org>/settings/oauth_application_policy – signing in again does not help.';
/** The one home of the token: every part of the app and every agent reads this handle (secret://sec_github-signin). */
export const GITHUB_SECRET_ID = 'sec_github-signin';
export const GITHUB_HANDLE = `secret://${GITHUB_SECRET_ID}`;

/**
 * Where git gets the stored sign-in for: github.com itself over https – no other port, no subdomain, no address that only looks
 * like it. The helper (runtime/wf-cli/git-credential.ts), the need (runtime/security/rpc-needs.ts) and the handler
 * (runtime/rpc/handlers/github-git.ts) all ask here.
 */
export const isGitHubGit = (protocol: unknown, host: unknown): boolean => protocol === 'https' && typeof host === 'string' && host.toLowerCase() === 'github.com';

/** The sign-in as Settings › Apps shows it. */
export type GitHubSignIn =
  | { state: 'signed-out'; error?: string }
  /** Waiting for the person to enter `userCode` at `verificationUri` (until `expiresAt`). */
  | { state: 'waiting'; userCode: string; verificationUri: string; expiresAt: number }
  | { state: 'signed-in'; login: string; at: number };
