// List a GitHub tree folder at one commit, then read only its allowed files from that same commit.
// Owns: reading a GitHub skill folder at one commit. Never: follows a link outside that commit or fetches by itself (the caller passes the fetch).
import type { PublicFetch } from '../http/public-fetch.ts';
import type { AddFile } from './install-archive.ts';

export const GITHUB_RAW = 'raw.githubusercontent.com';
export const isGitHubSkillFolder = (url: URL): boolean =>
  url.hostname === 'github.com' && /^\/[^/]+\/[^/]+\/tree\//.test(url.pathname);

/**
 * `fetch` with the person's GitHub sign-in on GitHub's API and raw host only: their private skill repos work, and 5,000
 * calls an hour instead of 60. Refused with it – HTTP 401/403 (revoked, or an organisation that did not approve Autark) –
 * it reads once without; any other error (abort, size cap, network) stands as it is.
 */
export const withSignIn = (fetch: PublicFetch, token: string | undefined): PublicFetch => (url, limit, signal) =>
  token && (url.origin === 'https://api.github.com' || url.origin === 'https://' + GITHUB_RAW)
    ? fetch(url, limit, signal, 'Bearer ' + token).catch((error: unknown) => {
      if (error instanceof Error && /HTTP 40[13]\b/.test(error.message)) return fetch(url, limit, signal);
      throw error;
    })
    : fetch(url, limit, signal);

export async function gitHubFiles(url: URL, get: (url: URL, limit: number) => Promise<Buffer>, add: AddFile): Promise<void> {
  const [owner, repo, , ref, ...folder] = url.pathname.slice(1).replace(/\/$/, '').split('/').map(decodeURIComponent);
  if (![owner, repo].every(s => /^[a-z0-9_.-]+$/i.test(s) && s !== '.' && s !== '..') || !ref || ref.includes('\\')
      || folder.some(s => !s || s === '.' || s === '..' || s.includes('/') || s.includes('\\'))) throw new Error('Invalid GitHub skill folder URL.');
  const api = 'https://api.github.com/repos/' + owner + '/' + repo;
  const listing = 128 * 1024;
  // The single-commit endpoint includes diffs; the list endpoint only returns commit metadata.
  const commits = await get(new URL(api + '/commits?sha=' + encodeURIComponent(ref) + '&per_page=1'), listing);
  const commit = JSON.parse(commits.toString())?.[0]?.sha;
  if (typeof commit !== 'string' || !/^[a-f0-9]{40}$/.test(commit)) throw new Error('GitHub did not return a commit for this ref.');
  const encodePath = (parts: string[]) => parts.map(encodeURIComponent).join('/');
  async function list(subdir: string[]): Promise<void> {
    const parts = [...folder, ...subdir];
    const data = JSON.parse((await get(new URL(api + '/contents/' + encodePath(parts) + '?ref=' + commit), listing)).toString());
    if (!Array.isArray(data)) throw new Error('GitHub did not return a skill folder.');
    const dirs: string[] = [];
    for (const row of data) {
      if (!row || typeof row.name !== 'string' || row.name.includes('/')) throw new Error('GitHub returned an invalid file name.');
      const file = [...subdir, row.name].join('/');
      if (row.type === 'dir') {
        add(file, true, 0);
        dirs.push(row.name);
      } else {
        const size = row.type === 'file' ? row.size : 0;
        if (!Number.isSafeInteger(size) || size < 0) throw new Error('GitHub returned an invalid file size.');
        const raw = new URL('https://' + GITHUB_RAW + '/' + owner + '/' + repo + '/' + commit + '/' + encodePath([...parts, row.name]));
        add(file, false, size, row.type === 'file' && !row.submodule_git_url ? limit => get(raw, limit) : undefined);
      }
    }
    for (const dir of dirs) await list([...subdir, dir]);
  }
  await list([]);
}
