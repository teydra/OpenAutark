// A stand-in for github.com, for git.mjs: one private repository over real https, which only the sign-in it was told opens, and beside
// it hosts that must never get that sign-in. git reaches them all through a proxy here, by their own names; nothing leaves the machine.
// Its certificate is made for the run by openssl, and only the git configuration of the run trusts it.
// Owns: the hosts, git's smart protocol over `git upload-pack` and `git receive-pack`, the book of every request (never a header's
// value, only whether it was the sign-in), and the search for the sign-in in running processes and in files.
// Never: reaches the real github.com, or stands in the way of a wrong answer: a host that must get nothing asks for a sign-in too.

import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import { createGunzip } from 'node:zlib';

export const REPO = 'https://github.com/acme/private.git';
/** A host that only looks like it, another one, and the one github.com sends git on to for /moved/. */
export const LOOKALIKE = 'github.com.evil.example', OTHER = 'gitlab.example', MOVED = 'moved.example';

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));

/** `authorization` is the whole header github.com takes; `dir` an empty folder for the repository and the certificate. */
export async function githubStandIn({ dir, authorization }) {
  const repository = path.join(dir, 'private.git'), key = path.join(dir, 'key.pem'), cert = path.join(dir, 'cert.pem');
  mkdirSync(dir, { recursive: true });
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=Stand-in', '-keyout', key, '-out', cert,
    '-addext', `subjectAltName=${['github.com', LOOKALIKE, OTHER, MOVED].map((name) => `DNS:${name}`).join(',')}`], { stdio: 'pipe' });
  const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, '-c', 'user.name=Colleague', '-c', 'user.email=colleague@example.invalid', ...args], { encoding: 'utf8' }).trim();
  git(dir, 'init', '-q', '--bare', '-b', 'main', repository);
  /** A commit by someone else, straight into the repository. */
  const commit = (text, message) => {
    const blob = execFileSync('git', ['-C', repository, 'hash-object', '-w', '--stdin'], { input: `${text}\n`, encoding: 'utf8' }).trim();
    let parent = [], rest = '';
    try { parent = ['-p', git(repository, 'rev-parse', '--verify', '-q', 'main')]; rest = git(repository, 'ls-tree', 'main').split('\n').filter((line) => !line.endsWith('\tREADME.md')).map((line) => `${line}\n`).join(''); } catch { /* the first one */ }
    const tree = execFileSync('git', ['-C', repository, 'mktree'], { input: `${rest}100644 blob ${blob}\tREADME.md\n`, encoding: 'utf8' }).trim();
    git(repository, 'update-ref', 'refs/heads/main', git(repository, 'commit-tree', tree, ...parent, '-m', message));
  };

  const seen = [];
  const refuse = (res) => { res.writeHead(401, { 'www-authenticate': 'Basic realm="stand-in"' }); res.end(); };
  const answer = (scheme) => (req, res) => {
    const host = String(req.headers.host).replace(/:\d+$/, ''), url = new URL(req.url, `${scheme}://${host}`), given = req.headers.authorization;
    const right = given === authorization;
    seen.push({ scheme, host, path: url.pathname, signIn: given === undefined ? 'none' : right ? 'right' : 'other' });
    if (scheme !== 'https' || host !== 'github.com' || !right) { refuse(res); return; }
    if (url.pathname.startsWith('/moved/')) { res.writeHead(302, { location: `https://${MOVED}${req.url}` }); res.end(); return; }
    const asked = /^\/acme\/private\.git\/(info\/refs|git-upload-pack|git-receive-pack)$/.exec(url.pathname)?.[1];
    const first = asked === 'info/refs', service = first ? url.searchParams.get('service') : asked;
    if (service !== 'git-upload-pack' && service !== 'git-receive-pack') { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': `application/x-${service}-${first ? 'advertisement' : 'result'}`, 'cache-control': 'no-cache' });
    if (first) { const line = `# service=${service}\n`; res.write(`${(line.length + 4).toString(16).padStart(4, '0')}${line}0000`); }
    const child = spawn('git', [service.slice(4), '--stateless-rpc', ...(first ? ['--advertise-refs'] : []), repository], { stdio: ['pipe', 'pipe', 'inherit'] });
    child.stdin.on('error', () => undefined); // it had all it wanted
    (req.headers['content-encoding'] === 'gzip' ? req.pipe(createGunzip()) : req).pipe(child.stdin);
    child.stdout.pipe(res);
  };
  const secure = https.createServer({ key: readFileSync(key), cert: readFileSync(cert) }, answer('https'));
  const inside = await listen(secure);
  const proxy = http.createServer(answer('http'));
  proxy.on('connect', (_req, socket, head) => {
    const on = net.connect(inside, '127.0.0.1', () => { socket.write('HTTP/1.1 200 OK\r\n\r\n'); on.write(head); on.pipe(socket).pipe(on); });
    for (const end of [on, socket]) end.on('error', () => { on.destroy(); socket.destroy(); });
  });
  const port = await listen(proxy);
  return {
    seen, commit, log: () => git(repository, 'log', '--format=%an <%ae>: %s', 'main'),
    config: `[http]\n\tproxy = http://127.0.0.1:${port}\n\tsslCAInfo = ${cert}\n`,
    close: () => { for (const server of [proxy, secure]) { server.close(); server.closeAllConnections(); } },
  };
}

/** The running processes whose arguments or environment hold one of `words`: what anyone on the machine could read there (Linux). */
export function processesWith(words) {
  const found = [];
  for (const pid of readdirSync('/proc').filter((name) => /^\d+$/.test(name))) {
    for (const part of ['cmdline', 'environ']) {
      try { const text = readFileSync(`/proc/${pid}/${part}`); if (words.some((word) => text.includes(word))) found.push(`${part} of ${pid}`); } catch { /* it ended, or belongs to someone else */ }
    }
  }
  return found;
}

/** The files below `dir` that hold one of `words`. */
export function filesWith(dir, words) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const at = path.join(dir, entry.name);
    if (entry.isDirectory()) return filesWith(at, words);
    if (!entry.isFile()) return [];
    const text = readFileSync(at);
    return words.some((word) => text.includes(word)) ? [at] : [];
  });
}
