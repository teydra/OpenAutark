// Puts the brake for the open place (guard/worker.mjs) into Cloudflare, or takes it away.
//   node guard/deploy.mjs up|down --name gotcha      `up` needs GUARD_TOKEN in the environment (see README.md)
//   node guard/deploy.mjs try --name gotcha-test --pretend-calls 30000    one look from here with a made-up number, test names only
// The token goes straight into the program's secret store. It is never printed and never on a command line.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { client, names, option, r2 } from '../jobs/cloud.mjs';
import { putProgram } from '../jobs/upload.mjs';
import { look } from './worker.mjs';

export function guardSettings(n, { zone, account }) {
  const file = JSON.parse(readFileSync(join(import.meta.dirname, 'wrangler.jsonc'), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
  return { ...file, name: n.guard, main: join(import.meta.dirname, file.main), vars: { SCRIPT: n.worker, HOST: n.host, ZONE: zone, ACCOUNT: account }, r2_buckets: [{ binding: 'PAGES', bucket_name: n.bucket }] };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mode = process.argv[2], n = names(option('name')), cf = client();
  const { zone, account } = await cf.zone(n.zone);
  const script = `/accounts/${account}/workers/scripts/${n.guard}`;
  if (mode === 'down') {
    await cf.json('DELETE', script, undefined, { ok: [404] });
    console.log(`${n.guard} is gone. The rule stays as it was: node guard/rules.mjs check --name ${n.name}`);
  } else if (mode === 'up') {
    const text = process.env.GUARD_TOKEN;
    if (!text) { console.error('GUARD_TOKEN is missing (see guard/README.md)'); process.exit(2); }
    await putProgram(cf, account, guardSettings(n, { zone, account }));
    await cf.json('PUT', `${script}/secrets`, { name: 'TOKEN', text, type: 'secret_text' });
    console.log(`${n.guard} looks every minute from now on.`);
  } else if (mode === 'try') {
    const calls = Number(option('pretend-calls'));
    if (!n.test || !process.env.GUARD_TOKEN || !Number.isFinite(calls)) { console.error('try needs a test name, GUARD_TOKEN and --pretend-calls <number>'); process.exit(2); }
    const env = { TOKEN: process.env.GUARD_TOKEN, SCRIPT: n.worker, HOST: n.host, ZONE: zone, ACCOUNT: account, PAGES: r2(cf, account, n.bucket) };
    const done = await look(env, { numbers: { calls, total: calls } });
    console.log(`${done.open ? 'open' : 'RESTS'}${done.changed ? ' (changed now)' : ''}: ${done.why}`);
  } else { console.error('Usage: node guard/deploy.mjs up|down|try --name <name>'); process.exitCode = 2; }
}
