// Last gate before an E2E artifact upload (the repo, its logs and artifacts are public; Konrad 03.12.2026, Felix's review of #150).
// Runs after e2e-mask.mjs on every text file the upload takes. A file that still holds this run's My ID or Company ID, a secret-named
// JSON field or a private-key block is deleted and the check fails, so the step fails and the upload (if: …outcome == 'success')
// takes nothing. Only line numbers are printed, never the line.
//   node e2e-upload-check.mjs <pc.json> <file>…
// Images (.png) are not read here: they come from the app's own screens with synthetic content only.
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs';

const [pcJson, ...files] = process.argv.slice(2);
let values = [];
if (existsSync(pcJson)) {
  // A pc.json we cannot read means we cannot know what to look for: fail closed.
  const pc = JSON.parse(readFileSync(pcJson, 'utf8'));
  values = [pc.code, pc.companyId].filter((value) => typeof value === 'string' && value.length >= 6);
}
const shapes = [/"(token|secret|password|privateKey|apiKey|accessToken)"\s*:/i, /BEGIN [A-Z ]*PRIVATE KEY/];
let failed = false;
let checked = 0;
for (const file of files) {
  if (!existsSync(file) || !statSync(file).isFile() || file.endsWith('.png')) continue;
  const lines = readFileSync(file, 'utf8').split('\n');
  const hits = [];
  lines.forEach((line, i) => {
    if (values.some((value) => line.includes(value)) || shapes.some((shape) => shape.test(line))) hits.push(i + 1);
  });
  checked++;
  const name = file.split(/[\\/]/).pop();
  if (hits.length) {
    rmSync(file);
    failed = true;
    console.log(`::error::upload check hit in ${name} – file removed, nothing of it uploaded (lines ${hits.slice(0, 20).join(' ')})`);
  }
}
console.log(`upload check: ${checked} text file(s), ${failed ? 'HIT' : 'clean'}`);
process.exit(failed ? 1 : 0);
