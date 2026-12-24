// git for the shell inside the iPhone app (shell-worker.mjs), on isomorphic-git: the words an agent's day begins with.
// Owns: the words below, their short output, and the way from a path of the shell to the folder it is mounted from.
// Its files come through open-files.mjs: a link in a repository leads nowhere the shell itself may not go.
// Never: answers a word or an option it does not know as if it had done it: that ends with git's own code for a wrong use (129).
// Prototype (2.1.120): no diff, no merge with conflicts, no login for a private repository yet.

import { existsSync } from 'node:fs';
import path from 'node:path';
import git from 'isomorphic-git';
import http from 'isomorphic-git/http/node';
import { defineCommand } from 'just-bash';
import { openFiles } from './open-files.mjs';

const ok = (stdout = '') => ({ stdout, stderr: '', exitCode: 0 });
const no = (stderr, exitCode = 128) => ({ stdout: '', stderr: `${stderr}\n`, exitCode });
const FLAGS = {
  clone: ['--quiet', '-q'], init: ['--quiet', '-q'], add: ['-A', '--all', '.'], commit: ['-m', '-a', '-am', '--quiet', '-q'], status: ['--short', '-s', '--porcelain'],
  log: ['--oneline'], branch: ['--show-current'], checkout: ['-b', '--quiet', '-q'], switch: ['-c', '--quiet', '-q'], 'rev-parse': ['--show-toplevel', '--abbrev-ref'],
  push: ['--quiet', '-q', '-u', '--set-upstream'], pull: ['--quiet', '-q', '--ff-only'], remote: ['-v'],
};

/** The mounted folder a path of the shell lies in. */
function mountOf(mounts, at) {
  const from = mounts.filter((one) => at === one.at || at.startsWith(`${one.at}/`)).sort((a, b) => b.at.length - a.at.length)[0];
  if (!from) throw new Error(`${at} is not open to the shell`);
  return from;
}
/** The folder on the device behind a path of the shell. */
const realOf = (mounts, at) => { const from = mountOf(mounts, at); return path.join(from.dir, at.slice(from.at.length)); };

/** The repository around a path, looked for up to the mounted folder and no further. */
function repositoryOf(mounts, at) {
  const top = path.resolve(mountOf(mounts, at).dir);
  for (let dir = path.resolve(realOf(mounts, at)); ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, '.git'))) return dir;
    if (dir === top) throw new Error('not a git repository (or any of the folders above it that are open to the shell)');
  }
}

async function stage(fs, dir, cache) {
  const rows = await git.statusMatrix({ fs, dir, cache });
  const there = rows.filter(([, , disk, index]) => disk !== index && disk !== 0).map(([file]) => file);
  if (there.length) await git.add({ fs, dir, cache, filepath: there, parallel: false }); // one after another: the thread's memory is small
  for (const [file, , disk, index] of rows) if (disk === 0 && index !== 0) await git.remove({ fs, dir, cache, filepath: file });
}

export const gitCommand = (mounts, fs = openFiles(mounts)) => defineCommand('git', async (args, ctx) => {
  const rest = [...args];
  let at = ctx.cwd;
  while (rest[0] === '-C' || rest[0] === '-c') { if (rest[0] === '-C') at = ctx.fs.resolvePath(at, rest[1] ?? ''); rest.splice(0, 2); }
  if (rest[0] === '--version') return ok(`git version 2.0 (isomorphic-git ${git.version()}, inside Autark)\n`);
  const [word, ...more] = rest;
  if (!FLAGS[word]) return no(`git: '${word ?? ''}' is not in this app's git. It has: ${Object.keys(FLAGS).join(', ')}`, 129);
  const message = /^commit$/.test(word) && more.some((one) => one === '-m' || one === '-am') ? more.splice(more.findIndex((one) => one === '-m' || one === '-am') + 1, 1)[0] : undefined;
  const unknown = more.find((one) => one.startsWith('-') && !FLAGS[word].includes(one));
  if (unknown) return no(`git ${word}: ${unknown} is not in this app's git`, 129);
  const plain = more.filter((one) => !one.startsWith('-')), has = (...names) => names.some((one) => more.includes(one));
  const read = (name) => ctx.env.get?.(name) ?? ctx.env[name];
  try {
    const here = realOf(mounts, at);
    if (word === 'clone') {
      const name = plain[1] ?? plain[0]?.split('/').pop().replace(/\.git$/, '');
      if (!name) return no('git clone: which repository?', 129);
      await git.clone({ fs, http, dir: realOf(mounts, ctx.fs.resolvePath(at, name)), url: plain[0] });
      return ok();
    }
    if (word === 'init') { await git.init({ fs, dir: here, defaultBranch: 'main' }); return ok(); }
    const dir = repositoryOf(mounts, at), cache = {};
    const author = { name: read('GIT_AUTHOR_NAME') ?? await git.getConfig({ fs, dir, path: 'user.name' }) ?? 'Agent', email: read('GIT_AUTHOR_EMAIL') ?? await git.getConfig({ fs, dir, path: 'user.email' }) ?? 'agent@localhost' };
    const branch = async () => await git.currentBranch({ fs, dir }) ?? 'HEAD';
    if (word === 'add') {
      if (has('-A', '--all', '.')) await stage(fs, dir, cache);
      else for (const one of plain) await git.add({ fs, dir, cache, filepath: path.relative(dir, realOf(mounts, ctx.fs.resolvePath(at, one))) });
      return ok();
    }
    if (word === 'commit') {
      if (!message) return no('git commit: this git needs -m "message"', 129);
      if (has('-a', '-am')) await stage(fs, dir, cache);
      const staged = (await git.statusMatrix({ fs, dir, cache })).filter(([, head, , index]) => index !== head && !(head === 1 && index === 1));
      if (!staged.length) return { ...ok('nothing to commit\n'), exitCode: 1 };
      const oid = await git.commit({ fs, dir, cache, message, author });
      return ok(`[${await branch()} ${oid.slice(0, 7)}] ${message.split('\n')[0]}\n`);
    }
    if (word === 'status') {
      const letters = ([, head, disk, index]) => (head === 0 && index === 0 ? '??' : `${index === head ? ' ' : head === 0 ? 'A' : index === 0 ? 'D' : 'M'}${disk === index ? ' ' : disk === 0 ? 'D' : 'M'}`);
      return ok((await git.statusMatrix({ fs, dir, cache })).filter(([, a, b, c]) => a !== b || b !== c).map((row) => `${letters(row)} ${row[0]}\n`).join(''));
    }
    if (word === 'log') return ok((await git.log({ fs, dir, depth: 20 })).map(({ oid, commit }) => `${oid.slice(0, 7)} ${commit.message.split('\n')[0]}\n`).join(''));
    if (word === 'rev-parse') return ok(`${has('--show-toplevel') ? dir : has('--abbrev-ref') ? await branch() : await git.resolveRef({ fs, dir, ref: plain[0] ?? 'HEAD' })}\n`);
    if (word === 'branch') {
      if (plain[0]) { await git.branch({ fs, dir, ref: plain[0] }); return ok(); }
      const now = await branch();
      return ok(has('--show-current') ? `${now}\n` : (await git.listBranches({ fs, dir })).map((one) => `${one === now ? '*' : ' '} ${one}\n`).join(''));
    }
    if (word === 'checkout' || word === 'switch') {
      if (has('-b', '-c')) await git.branch({ fs, dir, ref: plain[0] });
      await git.checkout({ fs, dir, cache, ref: plain[0] });
      return { ...ok(), stderr: `Switched to branch '${plain[0]}'\n` };
    }
    if (word === 'remote') return ok((await git.listRemotes({ fs, dir })).map(({ remote, url }) => `${remote}${has('-v') ? `\t${url}` : ''}\n`).join(''));
    if (word === 'pull') { await git.pull({ fs, http, dir, author, singleBranch: true, fastForwardOnly: true }); return ok(); }
    const sent = await git.push({ fs, http, dir, remote: plain[0] ?? 'origin', ref: plain[1] ?? await branch() });
    return sent.ok ? ok() : no(sent.error ?? 'the push was refused', 1);
  } catch (error) { return no(`fatal: ${error.message}`); }
}, { trusted: true });
