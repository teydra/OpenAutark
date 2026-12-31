// The licence texts that ship beside iph.exe: its own and those of every crate built into it, each text once.
// Usage: node scripts/iphone-licences.mjs <iph source folder> <output file>   (needs cargo; .github/workflows/iphone-helper.yml)
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const [source, out] = process.argv.slice(2);
if (!source || !out) throw new Error('Usage: iphone-licences.mjs <iph source folder> <output file>');
const TEXT = /^(licen[cs]e|copying|notice|copyright|unlicense)/i;

const { packages, resolve } = JSON.parse(execFileSync('cargo', ['metadata', '--format-version', '1', '--locked',
  '--filter-platform', 'x86_64-pc-windows-msvc', '--manifest-path', path.join(source, 'Cargo.toml')], { encoding: 'utf8', maxBuffer: 1 << 28 }));
const used = new Set(resolve.nodes.map((node) => node.id));
const texts = new Map(); const bare = [];
for (const crate of packages.filter((p) => used.has(p.id)).sort((a, b) => a.name.localeCompare(b.name))) {
  const folder = path.dirname(crate.manifest_path); const name = `${crate.name} ${crate.version}`;
  if (!crate.license && !crate.license_file) throw new Error(`${name} names no licence`);
  const files = readdirSync(folder, { withFileTypes: true }).filter((f) => f.isFile() && TEXT.test(f.name));
  if (!files.length) bare.push(`${name}: ${crate.license ?? crate.license_file}, ${crate.repository ?? 'https://crates.io/crates/' + crate.name}${crate.authors?.length ? `, ${crate.authors.join(', ').replace(/ <[^>]*>/g, '')}` : ''}`);
  for (const file of files) {
    const text = readFileSync(path.join(folder, file.name), 'utf8').replace(/\r\n/g, '\n').trim();
    texts.set(text, [...(texts.get(text) ?? []), `${name} (${crate.license ?? 'see text'})`]);
  }
}
const line = '-'.repeat(80);
writeFileSync(out, [
  'iph.exe (https://github.com/HyunSeob/iphone-cli) and the Rust crates it is built from, with their licences.',
  ...[...texts].map(([text, names]) => `${line}\n${[...new Set(names)].join('\n')}\n${line}\n\n${text}`),
  ...(bare.length ? [`${line}\nThese crates bring no licence file; each names its licence in its package:\n${bare.join('\n')}`] : []),
].join('\n\n') + '\n');
console.log(`${used.size} crates, ${texts.size} licence texts, ${bare.length} without a file${bare.length ? `:\n${bare.join('\n')}` : ''}`);
