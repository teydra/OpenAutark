// Minimal, dependency-free reader of an Electron app.asar (format: Pickle header with a JSON file tree, then the file bytes).
//   node asar-tool.mjs entry   <app.asar> <path/inside>   -> {"sha":"…","bytes":N} of that file (or {"unpacked":true}); exit 3 when absent or a folder
//   node asar-tool.mjs has     <app.asar> <path/inside>   -> {"kind":"file"|"dir"|"missing","unpacked":bool}; always exit 0
//   node asar-tool.mjs extract <app.asar> <out-dir>        -> writes the whole tree; files flagged "unpacked" are copied from <app.asar>.unpacked
// Reads only; never executes anything from the archive. Prints only the fixed JSON shapes above, never file content.
import { createHash } from 'node:crypto';
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const [command, asarFile, target] = process.argv.slice(2);
if (!['entry', 'has', 'extract'].includes(command) || !asarFile || !target) { console.error('usage: asar-tool.mjs entry|has|extract <app.asar> <path|out-dir>'); process.exit(2); }

const fd = openSync(asarFile, 'r');
const read = (length, position) => { const buffer = Buffer.alloc(length); const n = readSync(fd, buffer, 0, length, position); if (n !== length) throw new Error('short read'); return buffer; };
const lead = read(16, 0);
const headerSize = lead.readUInt32LE(4);
const jsonLength = lead.readUInt32LE(12);
const header = JSON.parse(read(jsonLength, 16).toString('utf8'));
const base = 8 + headerSize;

const find = (parts) => parts.reduce((node, part) => node?.files?.[part], header);
const bytesOf = (node) => read(node.size, base + Number(node.offset));

try {
  if (command === 'has') {
    const node = find(target.split('/').filter(Boolean));
    process.stdout.write(`${JSON.stringify(!node ? { kind: 'missing', unpacked: false } : { kind: node.files ? 'dir' : 'file', unpacked: Boolean(node.unpacked) })}\n`);
  } else if (command === 'entry') {
    const node = find(target.split('/'));
    if (!node || node.files) { process.stdout.write('{"missing":true}\n'); process.exit(3); }
    if (node.unpacked) { process.stdout.write('{"unpacked":true}\n'); process.exit(0); }
    const data = bytesOf(node);
    process.stdout.write(`${JSON.stringify({ sha: createHash('sha256').update(data).digest('hex'), bytes: data.length })}\n`);
  } else {
    const walk = (node, rel) => {
      if (node.files) { mkdirSync(path.join(target, ...rel), { recursive: true }); for (const [name, child] of Object.entries(node.files)) walk(child, [...rel, name]); return; }
      const out = path.join(target, ...rel);
      mkdirSync(path.dirname(out), { recursive: true });
      if (node.link) return; // links are not needed by the runtime entry
      if (node.unpacked) { const source = path.join(`${asarFile}.unpacked`, ...rel); if (existsSync(source)) copyFileSync(source, out); return; }
      writeFileSync(out, bytesOf(node));
    };
    walk(header, []);
    process.stdout.write('{"extracted":true}\n');
  }
} finally { closeSync(fd); }
