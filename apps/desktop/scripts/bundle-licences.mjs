// Puts the licence of every npm package inside a bundle into the .LEGAL.txt beside it. esbuild collects only the comments marked for
// that ("@license"), and most packages carry their licence in a file of its own: until 22.12.2026 the headless runtime passed on seven
// MIT packages without their text, which is the one thing that licence asks for.
// Owns: which packages are really in the output (esbuild's metafile), and their texts. A package without a licence file stops the
// build, so whoever adds one looks up its text then (scripts/licences/<package>.txt, with where it is from).
// Never: changes the bundle.

import { appendFile, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const own = path.join(path.dirname(fileURLToPath(import.meta.url)), 'licences');

/** The folders of the packages with at least one byte in the output, by esbuild's metafile (its paths are relative to `root`). */
export function packagesIn(metafile, outfile, root) {
  const folders = new Set();
  for (const [file, { bytesInOutput }] of Object.entries(metafile.outputs[outfile].inputs)) {
    const found = bytesInOutput > 0 && file.replaceAll('\\', '/').match(/^(?:.*\/)?node_modules\/(?:@[^/]+\/)?[^/]+(?=\/)/);
    if (found) folders.add(path.resolve(root, found[0]));
  }
  return [...folders];
}

export async function licenceText(folder) {
  const pkg = JSON.parse(await readFile(path.join(folder, 'package.json'), 'utf8'));
  const texts = [];
  const names = (await readdir(folder)).filter((name) => /^(licen[cs]e|copying|notice|third[-_]party)/i.test(name)).sort();
  for (const name of names) texts.push(await readFile(path.join(folder, name), 'utf8'));
  if (!names.some((name) => /^(licen[cs]e|copying)/i.test(name))) {
    const kept = path.join(own, `${pkg.name.replaceAll('/', '__')}.txt`);
    texts.unshift(await readFile(kept, 'utf8').catch(() => { throw new Error(`${pkg.name} ${pkg.version} comes without a licence file: put its text into ${kept}`); }));
  }
  return { name: pkg.name, text: `${'='.repeat(80)}\n${pkg.name} ${pkg.version} (${pkg.license ?? 'see below'})\n\n${texts.map((text) => text.replaceAll('\r', '').trim()).join('\n\n')}\n` };
}

export async function addLicences(metafile, outfile, root) {
  const parts = await Promise.all(packagesIn(metafile, outfile, root).map(licenceText));
  parts.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  await appendFile(path.join(root, `${outfile}.LEGAL.txt`), `\nThis file contains the following packages, each under its own licence.\n\n${parts.map((part) => part.text).join('\n')}`);
  return parts.map((part) => part.name);
}
