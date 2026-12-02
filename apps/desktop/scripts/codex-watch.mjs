// Watches for a Codex CLI release that is not on CODEX_VERIFIED (src/runtime/engines/managed-path.ts) – the daily run
// of .github/workflows/codex-watch.yml. npm's `latest` is what Autark's CLI update installs; while it is not on the
// list, its sessions start cold after a restart.
// Owns: reading the list from that source file, reading npm's `latest` tag of @openai/codex, and one GitHub issue
// labelled `codex-watch` per unlisted version (open or closed, it is never opened again; found by title or marker even
// without the label) that says what the live check has to show. Every failure ends the run red.
// Never: edits CODEX_VERIFIED or any other file, installs or starts Codex, prints the token, or writes anything with
// --dry-run.
//
//   node scripts/codex-watch.mjs             GITHUB_REPOSITORY and GITHUB_TOKEN set: report, open the issue if needed
//   node scripts/codex-watch.mjs --dry-run   read only (a token is optional on a public repository)

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SOURCE = 'apps/desktop/src/runtime/engines/managed-path.ts';
const TAGS_URL = 'https://registry.npmjs.org/-/package/@openai/codex/dist-tags';
export const LABEL = 'codex-watch';
const VERSION = /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
/** npm also publishes one version per platform ("0.171.0-win32-x64"): a package of a release, never a release itself. */
const PLATFORM = /-(?:win32|linux|darwin)-(?:x64|arm64)$/;
const MAX_PAGES = 100; // issues and pull requests share the list
const TRUSTED = ['OWNER', 'MEMBER', 'COLLABORATOR'];

/** Whether `value` is an exact Codex release version, a pre-release included. */
export function isRelease(value) {
  return typeof value === 'string' && value.length <= 64 && VERSION.test(value) && !PLATFORM.test(value);
}

/**
 * The entries of CODEX_VERIFIED as managed-path.ts has to write it, or this watch goes red:
 * one declaration starting its line, `const CODEX_VERIFIED` (or `export const`), any type annotation on that same line,
 * then `= [`, entries as '…' or "…" release versions separated by commas (trailing comma and comments allowed), `];`.
 * No spread, variable, template literal or call; a type annotation with `=` or over several lines is not read either.
 */
export function verifiedList(source) {
  const starts = [...String(source).matchAll(/^(?:export )?const CODEX_VERIFIED\b[^=\n]*=\s*\[/gm)];
  if (starts.length !== 1) throw new Error(`CODEX_VERIFIED is declared ${starts.length} times in ${SOURCE}, expected once`);
  const token = /\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/|'([^'\\\n]*)'|"([^"\\\n]*)"|(,)|(\]\s*;)/y;
  token.lastIndex = starts[0].index + starts[0][0].length;
  const list = [];
  let separated = true;
  for (let match = token.exec(source); match; match = token.exec(source)) {
    const entry = match[1] ?? match[2];
    if (match[4]) {
      if (!list.length) throw new Error('CODEX_VERIFIED is empty');
      return list;
    }
    if (match[3]) {
      if (separated) break;
      separated = true;
    } else if (entry !== undefined) {
      if (!separated || !isRelease(entry)) break;
      list.push(entry);
      separated = false;
    }
  }
  throw new Error(`CODEX_VERIFIED in ${SOURCE} is not a plain list of version strings`);
}

const marker = (version) => `<!-- ${LABEL}: ${version} -->`;
export const issueTitle = (version) => `Codex ${version}: live check before CODEX_VERIFIED`;

export function issueBody(version, verified) {
  return `${marker(version)}
npm \`latest\` of \`@openai/codex\` is \`${version}\`, and it is not on \`CODEX_VERIFIED\` (\`${SOURCE}\`).
Verified today: ${verified.map((entry) => `\`${entry}\``).join(', ')}.

Until it is listed, sessions run with this version are not resumed natively after a restart: they start cold from Autark's history.

**The version enters the list only after a green live check of exactly this version.** The check runs

- on a disposable GitHub-hosted Windows runner with outbound network blocked after the downloads,
- with the official \`@openai/codex@${version}-win32-x64\` package, verified against npm's sha512 integrity before it starts,
- against a local Responses fixture, with synthetic credentials and values only,
- with the product source of a named commit; the candidate entry is added in that test checkout only.

It has to show

- [ ] no native shell offered at start, resume, fork and after a restart, with the shell features of \`engines/codex/helper-thread.ts\` off;
- [ ] on every model the CLI lists, direct tools or code mode as it ships: no native shell offered or named in an offer (but for the \`exec\` description's one generic example sentence), none reachable from a code-mode script, and a call of one leaves nothing behind;
- [ ] the managed tool's output reaches the model and the reply masked;
- [ ] a native session reference without a mark is refused (resume and fork) before any provider request;
- [ ] every own write is sealed with the CLI version the app-server names, and the seal still matches after the app-server exited;
- [ ] resume appends to the same rollout, and after a restart the sealed reference resumes natively with the same guarantees.

The check is the workflow **Codex live check** (\`.github/workflows/codex-live-check.yml\`, \`apps/desktop/scripts/codex-live/\`):
run it on \`main\` from the Actions tab with \`codex_version\` = \`${version}\`. It takes the head of \`main\` (or the commit
given as \`product_ref\`) and, after the check, runs its counter-proofs, which must all turn it red.

Then a pull request adds \`'${version}'\` to \`CODEX_VERIFIED\` with the run ID and commit in its comment. A red or missing
check leaves the list as it is.

Opened by the \`codex-watch\` workflow, which looks for this issue by its label and never opens a second one for this version.
`;
}

async function request(fetcher, what, url, init = {}) {
  let response;
  try {
    response = await fetcher(url, { ...init, signal: AbortSignal.timeout(30_000) });
  } catch (error) {
    throw new Error(`${what} failed: ${error?.cause?.code ?? error?.name ?? 'no answer'}`);
  }
  return response;
}

async function body(what, response) {
  if (!response.ok) throw new Error(`${what} answered ${response.status}`);
  try { return await response.json(); } catch { throw new Error(`${what} answered with no JSON`); }
}

async function npmLatest(fetcher) {
  const tags = await body('npm', await request(fetcher, 'npm', TAGS_URL));
  const latest = tags?.latest;
  if (!isRelease(latest)) throw new Error(`npm \`latest\` is not a Codex release version: ${String(JSON.stringify(latest)).slice(0, 80)}`);
  return latest;
}

function github({ fetcher, repository, token, api }) {
  const headers = {
    accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': LABEL,
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  };
  const call = (what, path, init = {}) => request(fetcher, what, `${api}/repos/${repository}${path}`, { ...init, headers, redirect: 'error' });
  const post = (what, path, data) => call(what, path, { method: 'POST', body: JSON.stringify(data) });
  const labelled = (issue) => Boolean(issue.labels?.some((one) => one?.name === LABEL));
  // The repository is public: without the label (only collaborators set it) an issue counts only when this workflow or
  // someone of the repository wrote it, so that nobody else can silence the watch with a look-alike.
  const ours = (issue) => labelled(issue) || issue.user?.login === 'github-actions[bot]' || TRUSTED.includes(issue.author_association);
  /** The label is there afterwards, or this throws. A 422 alone proves nothing: GitHub uses it for other refusals too. */
  async function ensureLabel() {
    const what = 'GitHub label';
    const read = () => call(what, `/labels/${LABEL}`);
    const there = await read();
    if (there.ok) return;
    if (there.status !== 404) throw new Error(`${what} answered ${there.status}`);
    const made = await post(what, '/labels', { name: LABEL, color: '0e8a16', description: 'A Codex release waiting for its live check' });
    if (made.ok || (made.status === 422 && (await read()).ok)) return;
    throw new Error(`${what} answered ${made.status}`);
  }
  return {
    /** The issue of this version, found by its title or marker among all issues, open and closed, labelled or not. */
    async find(version) {
      for (let page = 1; page <= MAX_PAGES; page++) {
        const what = 'GitHub issue list';
        const issues = await body(what, await call(what, `/issues?state=all&per_page=100&page=${page}`));
        if (!Array.isArray(issues)) throw new Error(`${what} is not a list`);
        const found = issues.find((issue) => !issue.pull_request && (issue.title === issueTitle(version) || String(issue.body ?? '').includes(marker(version))) && ours(issue));
        if (found) return found;
        if (issues.length < 100) return undefined;
      }
      throw new Error(`more than ${MAX_PAGES * 100} issues and pull requests: the list was not read to its end`);
    },
    /** Puts the label back on a found issue that lacks it. */
    async relabel(issue) {
      if (labelled(issue)) return;
      await ensureLabel();
      const what = 'GitHub issue label';
      await body(what, await post(what, `/issues/${issue.number}/labels`, { labels: [LABEL] }));
    },
    async open(version, verified) {
      await ensureLabel();
      const what = 'GitHub issue creation';
      const issue = await body(what, await post(what, '/issues', { title: issueTitle(version), body: issueBody(version, verified), labels: [LABEL] }));
      if (!Number.isInteger(issue?.number)) throw new Error(`${what} returned no issue number`);
      // Red, so someone looks; the next run finds the issue by its marker and puts the label back.
      if (!labelled(issue)) throw new Error(`issue #${issue.number} was created without the ${LABEL} label`);
      return issue;
    },
  };
}

export async function watch({ source, repository, token, dryRun = false, api = 'https://api.github.com', fetcher = fetch, log = console.log }) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository ?? '')) throw new Error('GITHUB_REPOSITORY (owner/name) is missing');
  if (!token && !dryRun) throw new Error('GITHUB_TOKEN is missing');
  const verified = verifiedList(source);
  const version = await npmLatest(fetcher);
  const listed = verified.includes(version);
  log(`npm latest of @openai/codex: ${version}. CODEX_VERIFIED: ${verified.join(', ')}.`);
  // Read on every run: a token or API that stopped working shows today, not on the day of the next release.
  const hub = github({ fetcher, repository, token, api });
  const issue = await hub.find(version);
  if (listed) { log(`${version} is verified. Nothing to do.`); return { version, listed, action: 'none' }; }
  if (issue) {
    if (!dryRun) await hub.relabel(issue);
    log(`${version} is not verified; issue #${issue.number} (${issue.state}) covers it.`);
    return { version, listed, action: 'exists', number: issue.number };
  }
  if (dryRun) {
    log(`${version} is not verified. Dry run: would open "${issueTitle(version)}":\n\n${issueBody(version, verified)}`);
    return { version, listed, action: 'would-open' };
  }
  const opened = await hub.open(version, verified);
  log(`${version} is not verified. Opened issue #${opened.number}.`);
  return { version, listed, action: 'opened', number: opened.number };
}

async function main() {
  try {
    await watch({
      source: readFileSync(new URL('../src/runtime/engines/managed-path.ts', import.meta.url), 'utf8'),
      repository: process.env.GITHUB_REPOSITORY,
      token: process.env.GITHUB_TOKEN,
      api: process.env.GITHUB_API_URL || undefined,
      dryRun: process.argv.includes('--dry-run'),
    });
  } catch (error) {
    console.error(`codex-watch: ${error.message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
