// The licence texts that ship beside iph.exe: its own, those of every crate built into it and of the C sources inside them, each text once.
// A crate under MIT that brings no file gets the MIT text with its authors; any other licence without a text stops the build.
// Usage: node scripts/iphone-licences.mjs <iph source folder> <output file>   (needs cargo; .github/workflows/iphone-helper.yml)
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const [source, out] = process.argv.slice(2);
if (!source || !out) throw new Error('Usage: iphone-licences.mjs <iph source folder> <output file>');
const TEXT = /^(licen[cs]e|copying|notice|copyright|unlicense)/i;
const CODE = /\.(rs|c|h|cc|cpp|go|py|pl|js|ts|json|toml|ya?ml|sh)$/i;
const MIT = readFileSync(path.join(source, 'LICENSE'), 'utf8').replace(/\r\n/g, '\n').trim();
if (!/^MIT License\n\nCopyright .*\n\nPermission is hereby granted/.test(MIT)) throw new Error('iph no longer brings the MIT text');

const { packages, resolve } = JSON.parse(execFileSync('cargo', ['metadata', '--format-version', '1', '--locked',
  '--filter-platform', 'x86_64-pc-windows-msvc', '--manifest-path', path.join(source, 'Cargo.toml')], { encoding: 'utf8', maxBuffer: 1 << 28 }));
const used = new Set(resolve.nodes.map((node) => node.id));
const texts = new Map(); const bare = [];
for (const crate of packages.filter((p) => used.has(p.id)).sort((a, b) => a.name.localeCompare(b.name))) {
  const folder = path.dirname(crate.manifest_path); const name = `${crate.name} ${crate.version}`;
  if (!crate.license && !crate.license_file) throw new Error(`${name} names no licence`);
  const files = readdirSync(folder, { withFileTypes: true, recursive: true })
    .filter((f) => f.isFile() && TEXT.test(f.name) && !CODE.test(f.name)).map((f) => path.join(f.parentPath, f.name))
    .filter((f) => !/(^|[\\/])(target|\.git)[\\/]/.test(path.relative(folder, f)));
  if (!files.some((f) => path.dirname(f) === folder)) {
    if (!/\bMIT\b/.test(crate.license ?? '')) throw new Error(`${name} (${crate.license}) brings no licence text of its own`);
    const by = (crate.authors ?? []).join(', ').replace(/ <[^>]*>/g, '') || `the ${crate.name} authors`;
    texts.set(MIT.replace(/^Copyright .*$/m, `Copyright (c) ${by}`) + `\n\n(${name} brings no licence file; its package names MIT. ${crate.repository ?? ''})`, [`${name} (${crate.license})`]);
    bare.push(name);
  }
  for (const file of files) {
    const text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n').trim();
    texts.set(text, [...(texts.get(text) ?? []), `${name} (${crate.license ?? 'see text'})`]);
  }
}
const line = '-'.repeat(80);
writeFileSync(out, [
  'iph.exe (https://github.com/HyunSeob/iphone-cli) and the Rust crates it is built from, with their licences.',
  ...[...texts].map(([text, names]) => `${line}\n${[...new Set(names)].join('\n')}\n${line}\n\n${text}`),
].join('\n\n') + '\n');
console.log(`${used.size} crates, ${texts.size} licence texts, ${bare.length} without a file${bare.length ? `: ${bare.join(', ')}` : ''}`);
