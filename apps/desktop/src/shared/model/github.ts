// One GitHub sign-in for the whole app (task 3.1.152, owner 09.12.2026: "einmal in GitHub anmelden … dann kann das ganze
// Tool das nutzen"): the names every layer shares – the OAuth App's public client id (device flow, no secret), the one
// secrets-catalog entry the token lives in, the star question's block id and the repository it is about.
// Owns: these constants and the view shape. Never: behaviour (runtime/github/*).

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
/** The repository the star question is about. */
export const STAR_REPO = 'teydra/OpenAutark';
export const STAR_REPO_URL = `https://github.com/${STAR_REPO}`;
/** The ```ui choice block id of the star question (the greeting's and the update to-do's). */
export const STAR_BLOCK_ID = 'autark-star';
export const STAR_YES = 'yes';
export const STAR_NO = 'no';

/** The sign-in as Settings › Apps shows it. */
export type GitHubSignIn =
  | { state: 'signed-out'; error?: string }
  /** Waiting for the person to enter `userCode` at `verificationUri` (until `expiresAt`). */
  | { state: 'waiting'; userCode: string; verificationUri: string; expiresAt: number }
  | { state: 'signed-in'; login: string; at: number };
