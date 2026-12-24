// A git server on this machine for the proofs of the iPhone's own shell (shell.test.mjs, drive.mjs): one repository `app.git`, served by the
// machine's own git, and what that git says about it afterwards.
// Never: listens outside 127.0.0.1.

import { execFileSync, spawn } from 'node:child_process';
import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';

export async function gitServer(folder) {
  const repos = path.join(folder, 'server'), seed = path.join(folder, 'seed'), bare = path.join(repos, 'app.git');
  mkdirSync(repos, { recursive: true }); mkdirSync(seed, { recursive: true });
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Server', '-c', 'user.email=server@example.invalid', '-c', 'init.defaultBranch=main', '-c', 'core.autocrlf=false', '-c', 'safe.directory=*', ...args], { cwd, encoding: 'utf8' }).trim();
  git(seed, 'init', '-q');
  writeFileSync(path.join(seed, 'README.md'), 'the first line\n');
  for (let i = 0; i < 300; i += 1) writeFileSync(path.join(seed, `f${i}.txt`), `${`file ${i} `.repeat(200)}\n`);
  git(seed, 'add', '.'); git(seed, 'commit', '-q', '-m', 'The first commit');
  cpSync(path.join(seed, '.git'), bare, { recursive: true });
  git(bare, 'config', 'http.receivepack', 'true'); git(bare, 'config', 'core.bare', 'true');
  const backend = path.join(git(seed, '--exec-path'), 'git-http-backend');
  const server = http.createServer((req, res) => {
    const at = new URL(req.url, 'http://x');
    const cgi = spawn(backend, [], { env: { PATH: process.env.PATH, HOME: folder, GIT_PROJECT_ROOT: repos, GIT_HTTP_EXPORT_ALL: '1', PATH_INFO: at.pathname, QUERY_STRING: at.search.slice(1), REQUEST_METHOD: req.method, CONTENT_TYPE: req.headers['content-type'] ?? '', CONTENT_LENGTH: req.headers['content-length'] ?? '', HTTP_CONTENT_ENCODING: req.headers['content-encoding'] ?? '', GIT_PROTOCOL: req.headers['git-protocol'] ?? '' } });
    req.pipe(cgi.stdin);
    const parts = [];
    cgi.stdout.on('data', (one) => parts.push(one));
    cgi.on('close', () => {
      const all = Buffer.concat(parts), cut = all.indexOf('\r\n\r\n');
      const head = Object.fromEntries(all.subarray(0, cut).toString().split('\r\n').map((line) => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1).trim()]));
      const { Status: status = '200', ...headers } = head;
      res.writeHead(Number(status.slice(0, 3)), headers);
      res.end(all.subarray(cut + 4));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}/app.git`,
    log: (ref = 'main') => git(bare, 'log', '--format=%an: %s', ref).split('\n'),
    show: (file, ref = 'main') => git(bare, 'show', `${ref}:${file}`),
    check: (dir) => git(dir, 'fsck', '--full'),
    close: () => { server.close(); server.closeAllConnections(); },
  };
}
