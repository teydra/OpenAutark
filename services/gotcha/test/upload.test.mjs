// The upload of a program, without network: which files go along, what Cloudflare is told, and in which order.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix, resolve } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { guardSettings } from '../guard/deploy.mjs';
import { client, names } from '../jobs/cloud.mjs';
import { workerSettings } from '../jobs/deploy.mjs';
import { programFiles, programForm, putProgram } from '../jobs/upload.mjs';

const root = resolve(import.meta.dirname, '..'), n = names('gotcha-test');
const settings = workerSettings(n, { publicDb: 'id-p', secretDb: 'id-s' }), brake = guardSettings(n, { zone: 'z', account: 'a' });

/** What Node itself loads when it starts a file. The search for imports in the text is measured against this. */
function loaded(main) {
  const code = `import { registerHooks } from 'node:module';
    const seen = new Set();
    registerHooks({ load(url, context, next) { seen.add(url); return next(url, context); } });
    await import(${JSON.stringify(pathToFileURL(join(root, main)).href)});
    console.log(JSON.stringify([...seen])); process.exit(0);`;
  const urls = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' }).trim().split('\n').at(-1));
  const base = pathToFileURL(`${root}/`).href;
  return urls.map((url) => { assert.ok(url.startsWith(base), url); return url.slice(base.length); }).sort();
}
/** A folder with these files, gone after the test. */
function folder(t, files) {
  const dir = mkdtempSync(join(tmpdir(), 'gotcha-upload-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, name)), { recursive: true }); writeFileSync(join(dir, name), text); }
  return dir;
}

test('the files of each program are exactly those Node loads for it, each as it lies in the folder', () => {
  for (const main of ['src/worker.mjs', 'guard/worker.mjs', 'jobs/bare.mjs']) {
    const files = programFiles(join(root, main));
    assert.deepEqual([...files.keys()].sort(), loaded(main), main);
    for (const [name, text] of files) assert.equal(text, readFileSync(join(root, name), 'utf8'), name);
  }
});

test('an import is found however it is written, and words that only look like one are not', (t) => {
  const dir = folder(t, {
    'src/main.mjs': "import { a,\n  b } from './a.mjs';import './b.mjs';\nexport * from \"../c.mjs\"\nexport { d } from './deep/d.mjs';\nconst x = 'import y from \"yaml\"'; // import z from 'zod'\nexport default { a, b, x };\n",
    'src/a.mjs': "import './main.mjs';\nexport const a = 1, b = 2;\n", 'src/b.mjs': '', 'c.mjs': '', 'src/deep/d.mjs': "import '../b.mjs';\nexport const d = 1;\n",
  });
  assert.deepEqual([...programFiles(join(dir, 'src/main.mjs'), dir).keys()].sort(), ['c.mjs', 'src/a.mjs', 'src/b.mjs', 'src/deep/d.mjs', 'src/main.mjs']);
});

test('a package, a file outside the folder, a missing file and a program too large are refused before anything goes out', (t) => {
  const make = (files, main = 'in/main.mjs') => { const dir = folder(t, files); return () => programForm({ main: join(dir, main) }, join(dir, 'in')); };
  assert.throws(make({ 'in/main.mjs': "import x from 'left-pad';" }), /main\.mjs imports "left-pad"/);
  assert.throws(make({ 'in/main.mjs': "import fs from 'node:fs';" }), /imports "node:fs"/);
  assert.throws(make({ 'in/main.mjs': "import '../out.mjs';", 'out.mjs': '' }), /outside its folder/);
  assert.throws(make({ 'in/main.mjs': "import './gone.mjs';" }), /ENOENT/);
  assert.throws(make({ 'in/main.mjs': `// ${randomBytes(3_300_000).toString('base64')}` }), /after gzip, the free plan takes 3145728/);
});

test('what Cloudflare is told: every import leads to a part, only the settings we made, and the secrets stay', async () => {
  for (const [s, count] of [[settings, 49], [brake, 5]]) {
    const form = programForm(s), about = JSON.parse(form.get('metadata')), parts = new Map([...form].filter(([name]) => name !== 'metadata'));
    assert.equal(parts.size, count);
    assert.ok(!about.main_module.includes('/') && parts.has(about.main_module));
    for (const [name, file] of parts) {
      assert.deepEqual([file.name, file.type], [name, 'application/javascript+module']);
      for (const [, , from] of (await file.text()).matchAll(/^(?:import|export)\b([^'";]*?\bfrom )?'(\.[^']+)'/gm)) assert.ok(parts.has(posix.join(posix.dirname(name), from)), `${name} -> ${from}`);
    }
    assert.deepEqual(about.keep_bindings, ['secret_text', 'secret_key']);
    assert.equal(about.compatibility_date, '2026-12-01');
  }
  const about = (s) => JSON.parse(programForm(s).get('metadata'));
  assert.deepEqual(about(settings).bindings, [
    { type: 'plain_text', name: 'HOST', text: n.host }, { type: 'd1', name: 'PUBLIC', id: 'id-p' }, { type: 'd1', name: 'SECRET', id: 'id-s' },
    { type: 'r2_bucket', name: 'PAGES', bucket_name: n.bucket }, { type: 'ai', name: 'AI' },
  ]);
  assert.deepEqual(about(settings).observability, { enabled: false });
  assert.deepEqual(about(brake).bindings.map((b) => `${b.type} ${b.name}`), ['plain_text SCRIPT', 'plain_text HOST', 'plain_text ZONE', 'plain_text ACCOUNT', 'r2_bucket PAGES']);
});

/** Cloudflare's side: takes the form apart the way a server does, from the bytes and the header. */
function side({ subdomain = { enabled: false, previews_enabled: false }, status = 200 } = {}) {
  const calls = [];
  const cf = client({ token: () => 'very-secret', gap: 0, fetch: async (url, init) => {
    const request = new Request(url, init), path = new URL(url).pathname.split('/scripts/')[1];
    const form = /^multipart\/form-data; boundary=/.test(request.headers.get('content-type'));
    calls.push([request.method, path, form ? [...(await request.formData()).keys()] : await request.json()]);
    if (status !== 200) return Response.json({ success: false, errors: [{ code: 10021, message: 'No such module "src/x.mjs"' }] }, { status });
    return Response.json({ success: true, result: path.endsWith('/subdomain') ? subdomain : {} });
  } });
  return { calls, cf };
}

test('the program goes up in one form, then its other addresses are closed, then its timer is set', async () => {
  const { calls, cf } = side();
  await putProgram(cf, 'acc', settings);
  assert.deepEqual(calls.map(([method, path]) => `${method} ${path}`), ['PUT gotcha-test', 'POST gotcha-test/subdomain', 'PUT gotcha-test/schedules']);
  assert.deepEqual(calls[0][2].slice(0, 2), ['metadata', 'src/worker.mjs']);
  assert.equal(calls[0][2].length, 50);
  assert.deepEqual(calls.slice(1).map((c) => c[2]), [{ enabled: false, previews_enabled: false }, [{ cron: '*/10 * * * *' }]]);
});

test('an upload that Cloudflare refuses says why and stops; one with an open second address is no success', async () => {
  const refused = side({ status: 400 });
  await assert.rejects(putProgram(refused.cf, 'acc', settings), (e) => e.message.endsWith('answered 400: [{"code":10021,"message":"No such module \\"src/x.mjs\\""}]') && !e.message.includes('very-secret'));
  assert.equal(refused.calls.length, 1);
  for (const subdomain of [{ enabled: true, previews_enabled: false }, { enabled: false, previews_enabled: true }, {}]) {
    const open = side({ subdomain });
    await assert.rejects(putProgram(open.cf, 'acc', settings), /did not close the second address/);
    assert.equal(open.calls.length, 2);
  }
  for (const more of [{ workers_dev: true }, { preview_urls: undefined }]) {
    const { calls, cf } = side();
    await assert.rejects(putProgram(cf, 'acc', { ...settings, ...more }), /no second address/);
    assert.equal(calls.length, 0);
  }
});
