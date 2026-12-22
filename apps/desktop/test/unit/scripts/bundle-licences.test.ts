// The licences beside the headless runtime (scripts/bundle-licences.mjs): every package inside, none that was left out of the bundle.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { addLicences, type LicenceMetafile } from '../../../scripts/bundle-licences.mjs';

const outfile = 'app/x.mjs';

async function bundle(run: (root: string, pack: (name: string, files: Record<string, string>) => Promise<string>, metafile: (inputs: Record<string, number>) => LicenceMetafile) => Promise<void>) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'licences-'));
  try {
    await mkdir(path.join(root, 'app'));
    const pack = async (name: string, files: Record<string, string>) => {
      const folder = path.join(root, 'node_modules', name);
      await mkdir(folder, { recursive: true });
      await writeFile(path.join(folder, 'package.json'), JSON.stringify({ name, version: '1.2.3', license: 'MIT' }));
      for (const [file, text] of Object.entries(files)) await writeFile(path.join(folder, file), text);
      return `node_modules/${name}/index.js`;
    };
    const metafile = (inputs: Record<string, number>) => ({ outputs: { [outfile]: { inputs: Object.fromEntries(Object.entries(inputs).map(([file, bytesInOutput]) => [file, { bytesInOutput }])) } } });
    await run(root, pack, metafile);
  } finally { await rm(root, { recursive: true, force: true }); }
}

test('every package with a byte in the bundle brings its texts, after what esbuild wrote', () => bundle(async (root, pack, metafile) => {
  await writeFile(path.join(root, `${outfile}.LEGAL.txt`), 'from comments\n');
  const plain = await pack('plain', { 'LICENSE': 'text of plain', 'NOTICE.md': 'notice of plain' });
  const scoped = await pack('@some/scoped', { 'LICENCE.txt': 'text of scoped' });
  const unused = await pack('unused', { 'LICENSE': 'text of unused' });
  assert.deepEqual(await addLicences(metafile({ [plain]: 5, [scoped]: 1, [unused]: 0, 'src/own.ts': 9 }), outfile, root), ['@some/scoped', 'plain']);
  const text = await readFile(path.join(root, `${outfile}.LEGAL.txt`), 'utf8');
  assert.match(text, /^from comments\n[^]*@some\/scoped 1\.2\.3 \(MIT\)\n\ntext of scoped\n[^]*plain 1\.2\.3 \(MIT\)\n\ntext of plain\n\nnotice of plain\n/);
  assert.doesNotMatch(text, /unused/);
}));

test('a package without a licence file stops the build, unless its text is kept here', () => bundle(async (root, pack, metafile) => {
  const bare = await pack('bare', { 'THIRD_PARTY_LICENSES.txt': 'of others' });
  await assert.rejects(addLicences(metafile({ [bare]: 1 }), outfile, root), /bare 1\.2\.3 comes without a licence file/);
  const werift = await pack('werift', { 'THIRD_PARTY_LICENSES_LIBWEBRTC.txt': 'of libwebrtc' });
  await addLicences(metafile({ [werift]: 1 }), outfile, root);
  assert.match(await readFile(path.join(root, `${outfile}.LEGAL.txt`), 'utf8'), /Copyright \(c\) 2020 shinyoshiaki[^]*of libwebrtc/);
}));
