// The repo is public and so are its run logs and artifacts (Konrad 03.12.2026: no tokens, pairing codes or keys in them). This run's
// throw-away PC has a My ID, a Company ID and its company's key (in the pair link the phone opens); all are written in pc.json for the test to read.
//   node e2e-mask.mjs <pc.json> --github-mask   prints ::add-mask:: for each, so GitHub hides them in every later line of the job log
//   node e2e-mask.mjs <pc.json> <file>…         replaces each with "…" in place in each text file (before upload)
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const [pcJson, ...rest] = process.argv.slice(2);
let values = [];
try { const pc = JSON.parse(readFileSync(pcJson, 'utf8')); values = [pc.code, pc.companyId, String(pc.link ?? '').split('#')[1]].filter((value) => typeof value === 'string' && value.length >= 6); } catch { /* no PC came up */ }
if (rest[0] === '--github-mask') { for (const value of values) console.log(`::add-mask::${value}`); process.exit(0); }
// Only structured short codes match; four-digit timestamps, ports and error codes are left alone.
const mask = (text) => values.reduce((acc, value) => acc.split(value).join('…'), text)
  .replace(/("code"\s*:\s*")[0-9]{4}(")/g, '$1…$2');
if (rest[0] === '--print') {
  for (const file of rest.slice(1)) if (existsSync(file)) process.stdout.write(mask(readFileSync(file, 'utf8')));
  process.exit(0);
}
for (const file of rest) {
  if (!existsSync(file)) continue;
  const text = readFileSync(file, 'utf8');
  const masked = mask(text);
  if (masked !== text) { writeFileSync(file, masked); console.log(`masked: ${file.split(/[\\/]/).pop()}`); }
}
