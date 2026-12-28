// A small server on this PC in place of GitHub, for window tests that install from the plugin store: the list, what is in each
// plugin and its files, made by the contract's rules and not by the app's own code (as test/unit/plugins/store-helpers.ts does
// for the unit tests). A runtime asks it through WORKFORCE_TEST_PLUGIN_STORE. Nothing here reaches the internet.
// Owns: fixtures only. Never imported by src/.

import { createHash } from 'node:crypto';
import { createServer } from 'node:http';

const LIST = '/teydra/autark-plugins/index/plugins.json';
const OUT = '/teydra/autark-plugins/main/out.json';
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** `plugins`: { '<owner>.<name>': { files: { name: text }, about } }. An Autark keeps the list for minutes, so all are in it from the start. */
export async function pluginShop(plugins) {
  const served = new Map([[OUT, JSON.stringify({ v: 1, out: [] })]]);
  const entries = Object.entries(plugins).map(([id, { files, ...more }]) => {
    const [owner, name] = id.split('.');
    const text = Object.keys(files).sort().map((file) => `${sha(files[file])} ${Buffer.byteLength(files[file])} ${file}\n`).join('');
    const has = (pattern) => Object.keys(files).some((file) => pattern.test(file));
    const entry = {
      id, repo: `${owner}/plugins`, path: name, commit: createHash('sha1').update(`${id} ${text}`).digest('hex'), hash: sha(text),
      files: Object.keys(files).length, bytes: Object.values(files).reduce((sum, file) => sum + Buffer.byteLength(file), 0), title: name,
      dashboard: has(/^[^/]+\.html$/), program: has(/^plugin\.(ts|js)$/), internet: false,
      listed: '2026-12-20', since: '2026-12-21', installs: 0, votes: 0, ...more,
    };
    served.set(`/teydra/autark-plugins/index/files/${entry.hash}.txt`, text);
    for (const [file, body] of Object.entries(files)) served.set(`/${entry.repo}/${entry.commit}/${entry.path}/${file}`, body);
    return entry;
  });
  served.set(LIST, JSON.stringify({ v: 1, run: 101, at: '2026-12-25', plugins: entries }));

  const server = createServer((request, response) => {
    const body = served.get(decodeURIComponent(request.url ?? ''));
    if (body === undefined) { response.writeHead(404).end(); return; }
    const etag = `"${sha(body)}"`;
    if (request.headers['if-none-match'] === etag) { response.writeHead(304).end(); return; }
    response.writeHead(200, { etag, 'content-type': 'text/plain; charset=utf-8' }).end(body);
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  return {
    base: `http://127.0.0.1:${server.address().port}/`,
    close: () => { server.closeAllConnections(); server.close(); },
  };
}
