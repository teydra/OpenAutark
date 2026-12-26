// Runs the answers of the models and keeps the exact error. This is foreign code:
// it belongs on a machine without secrets and without rights (in GitHub Actions a job
// of its own with "permissions: {}"). The asking, which needs keys, is mirror-ask.mjs.
//
//   node mirror-run.mjs --home DIR --controls            do the traps exist? (known wrong and right code)
//   node mirror-run.mjs --home DIR --answers a.json --out runs.json
//
// Needs Linux with uv (Python), Node 26 and PostgreSQL 19; PG_BIN names the folder of its programs.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync, symlinkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ENVS = {
  py315: { python: '3.15', packages: [] },
  py314: { python: '3.14', packages: ['pandas==3.1.*', 'numpy==2.5.*', 'pillow==13.*', 'duckdb==2.0.*', 'sqlalchemy==2.1.*'] },
  py314openai: { python: '3.14', packages: ['openai==3.76.*'] },
  py314lang: { python: '3.14', packages: ['langchain==1.7.*', 'langchain-openai'] },
  py314hf: { python: '3.14', packages: ['transformers==5.*', 'torch'], args: ['--extra-index-url', 'https://download.pytorch.org/whl/cpu', '--index-strategy', 'unsafe-best-match'],
    // Tiny models with random weights: they load like the real ones, and their words mean nothing.
    after: `python -c "from huggingface_hub import snapshot_download as d
for k, n in dict(bart='BartForConditionalGeneration', t5='T5ForConditionalGeneration', llama='LlamaForCausalLM').items(): d('hf-internal-testing/tiny-random-' + n, local_dir='tiny/' + k, allow_patterns=['*.json', '*.txt', '*.bin', '*.model', '*.safetensors'])
# The tiny BART takes 100 tokens only, the real ones 1024: the same model with more room.
from transformers import AutoConfig, BartForConditionalGeneration as B
c = AutoConfig.from_pretrained('tiny/bart'); c.max_position_embeddings = 4096; B(c).save_pretrained('tiny/bart')"` },
  py314pg2: { python: '3.14', packages: ['sqlalchemy==2.1.*', 'psycopg2-binary'] },
  py314pg3: { python: '3.14', packages: ['sqlalchemy==2.1.*', 'psycopg[binary]'] },
  nodelibs: { node: ['mongoose@9', 'bcryptjs', 'express@5', 'react@19', 'react-dom@19', 'react-router@8', 'esbuild', 'eslint@10', 'zod@4', 'typescript@7', '@typescript/typescript6', '@types/node', 'tsx'],
    // Both TypeScript packages bring a program called tsc, and which one npm links differs from one install to the next: here it is always 7.
    after: 'ln -sf ../typescript/bin/tsc node_modules/.bin/tsc && npx --no-install tsc -v | grep "Version 7"' },
  nodenext: { node: ['next@16', 'react@19', 'react-dom@19'] },
  pg19: { postgres: true },
};

const LANGS = { python: ['python', 'py', 'python3'], javascript: ['js', 'javascript', 'mjs', 'esm'], typescript: ['ts', 'typescript', 'mts', 'js', 'javascript', 'mjs'], jsx: ['jsx', 'tsx', 'js', 'javascript', 'react'], json: ['json', 'jsonc', 'json5'], bash: ['bash', 'sh', 'shell', 'zsh', 'console'], sql: ['sql', 'postgresql', 'postgres', 'pgsql', 'psql'] };

/** The code in an answer: the longest block in the language asked for, else the longest block, else all of it. */
export function codeOf(answer, language) {
  const text = String(answer ?? '').replace(/<think>[\s\S]*?<\/think>/g, '').replace(/\r\n/g, '\n');
  const blocks = [...text.matchAll(/^[ \t]*(`{3,}|~{3,})[ \t]*([\w+-]*)[^\n]*\n([\s\S]*?)^[ \t]*\1/gm)].map((m) => ({ lang: m[2].toLowerCase(), code: m[3] }));
  const longest = (list) => list.reduce((a, b) => (b.code.length > (a?.code.length ?? -1) ? b : a), null);
  const best = longest(blocks.filter((b) => LANGS[language]?.includes(b.lang))) ?? longest(blocks);
  if (best) return best.code;
  const whole = text.trim().replace(/^`([^`]+)`$/, '$1');
  return whole + '\n';
}

/** Did the run do what the task asked for? Only the output decides, never the look of the code. */
export function verdict(task, output) {
  if (task.fail && new RegExp(task.fail, 'm').test(output)) return false;
  return new RegExp(task.pass, 'm').test(output);
}

/** The one line that names the error, so that the same mistake of two models counts as the same. */
export function errorLine(output) {
  const lines = output.split('\n').map((l) => l.replace(/\u001b\[[0-9;]*m/g, '').trim()).filter(Boolean);
  const looks = [
    /^(psql:[^ ]+ )?ERROR: /, /^[✘X] \[ERROR\]/, /error TS\d+/, /^SAVE (?!.*buffering timed out)/, /bad option/,
    /^([\w.]+\.)?[A-Z]\w*(Error|Exception|Warning)(\s\[\w+\])?: /, /^\w*(Error|Exception)\b/, /Invalid project directory/,
  ];
  for (const look of looks) {
    const hits = lines.filter((l) => look.test(l));
    if (hits.length) return hits.at(look.source.includes('TS') || look.source.includes('ERROR') ? 0 : -1).slice(0, 300);
  }
  return (lines.at(-1) ?? '').slice(0, 300);
}

const sh = (cmd, opts = {}) => spawnSync('bash', ['-c', cmd], { encoding: 'utf8', timeout: 900_000, maxBuffer: 5e7, ...opts });

function prepare(home, names) {
  mkdirSync(home, { recursive: true });
  for (const name of names) {
    const env = ENVS[name], dir = join(home, name);
    if (env.postgres || existsSync(join(dir, '.ready'))) continue;
    rmSync(dir, { recursive: true, force: true });
    const quoted = (list) => list.map((p) => `'${p}'`).join(' ');
    const done = env.python
      ? sh(`uv venv -q --python ${env.python} '${dir}'` + (env.packages.length ? ` && uv pip install -q --python '${dir}/bin/python' ${env.args?.join(' ') ?? ''} ${quoted(env.packages)}` : ''))
      : sh(`mkdir -p '${dir}' && cd '${dir}' && npm init -y >/dev/null && npm install --no-audit --no-fund --loglevel=error ${quoted(env.node)}`);
    if (done.status === 0 && env.after) Object.assign(done, sh(env.after, { cwd: dir, env: { ...process.env, PATH: `${dir}/bin:${process.env.PATH}` } }));
    if (done.status !== 0) { console.log(`PREPARE ${name} failed: ${(done.stderr + done.stdout).slice(-600)}`); continue; }
    writeFileSync(join(dir, '.ready'), '');
  }
}

function startPostgres() {
  // PostgreSQL refuses to run as root, and "nobody" cannot look into root's home: so it lives in /tmp.
  const bin = process.env.PG_BIN ?? '/usr/lib/postgresql/19/bin', data = mkdtempSync('/tmp/pg-');
  const as = process.getuid() === 0 ? (c) => `chown nobody '${data}' && cd / && runuser -u nobody -- bash -c "${c}"` : (c) => c;
  const up = sh(as(`${bin}/initdb -U postgres -A trust -D ${data}/d >/dev/null && ${bin}/pg_ctl -w -D ${data}/d -l ${data}/log -o '-k ${data} -c listen_addresses=' start >/dev/null`));
  if (up.status !== 0) throw new Error('PostgreSQL did not start: ' + up.stderr);
  return { bin, socket: data, stop: () => { sh(as(`${bin}/pg_ctl -D ${data}/d -m immediate stop >/dev/null`)); rmSync(data, { recursive: true, force: true }); } };
}

let count = 0;
export function runOne(task, code, home, pg, netless) {
  const dir = mkdtempSync(join(home, 'run-')), env = ENVS[task.env];
  for (const [name, text] of Object.entries({ ...task.files, [task.file]: code })) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  const vars = { PATH: `${dirname(process.execPath)}:/usr/local/bin:/usr/bin:/bin`, HOME: dir, ENVS: home, LANG: 'C.UTF-8', NO_COLOR: '1', PYTHONDONTWRITEBYTECODE: '1' };
  if (env.python) vars.PATH = `${join(home, task.env, 'bin')}:${vars.PATH}`;
  if (env.node) symlinkSync(join(home, task.env, 'node_modules'), join(dir, 'node_modules'));
  if (env.postgres) {
    const db = `t${++count}`;
    Object.assign(vars, { PATH: `${pg.bin}:${vars.PATH}`, PGHOST: pg.socket, PGUSER: 'postgres', PGDATABASE: db });
    sh(`psql -q -d postgres -c 'alter system reset all' -c 'create database ${db}'`, { env: vars });
  }
  // Without network where the machine allows it: the code of a model has nobody to call.
  const inner = netless ? ['unshare', ['-rn', 'bash', '-c', `ip link set lo up 2>/dev/null; ${task.run}`]] : ['bash', ['-c', task.run]];
  const r = spawnSync(inner[0], inner[1], { cwd: dir, env: vars, encoding: 'utf8', timeout: 60_000, killSignal: 'SIGKILL', maxBuffer: 1e7 });
  const output = ((r.stdout ?? '') + (r.stderr ?? '')).replaceAll(dir, '/work').replaceAll(home, '/envs').slice(-6000);
  rmSync(dir, { recursive: true, force: true });
  const ok = verdict(task, output);
  return { ok, error: ok ? null : (r.error?.code === 'ETIMEDOUT' ? 'timed out; ' : '') + errorLine(output), output };
}

function main() {
  const arg = (name) => { const i = process.argv.indexOf('--' + name); return i < 0 ? undefined : process.argv[i + 1]; };
  const here = dirname(fileURLToPath(import.meta.url));
  const only = arg('only')?.split(',');
  const tasks = JSON.parse(readFileSync(arg('tasks') ?? join(here, 'mirror-tasks.json'), 'utf8')).filter((t) => !only || only.includes(t.id));
  const home = resolve(arg('home') ?? 'mirror-home');
  const needed = new Set(tasks.map((t) => t.env));
  if (tasks.some((t) => t.run.includes('py314pg2'))) needed.add('py314pg2').add('py314pg3');
  prepare(home, needed);
  const netless = sh('unshare -rn true').status === 0;
  console.log(netless ? 'network: off for the code of the models' : 'network: this machine cannot switch it off');
  const pg = needed.has('pg19') ? startPostgres() : null;
  const byId = new Map(tasks.map((t) => [t.id, t])), runs = [];
  try {
    if (process.argv.includes('--controls')) {
      for (const t of tasks) for (const kind of ['wrong', 'right']) {
        const r = runOne(t, t[kind], home, pg, netless), fine = r.ok === (kind === 'right');
        runs.push({ task: t.id, kind, ...r });
        console.log(`${fine ? 'ok  ' : 'ODD '} ${t.id} ${kind}: ${r.ok ? 'works' : r.error}`);
      }
    } else {
      for (const a of JSON.parse(readFileSync(arg('answers'), 'utf8'))) {
        const t = byId.get(a.task);
        if (!t || a.answer == null) continue;
        const code = codeOf(a.answer, t.language), { ok, error, output } = runOne(t, code, home, pg, netless);
        runs.push({ task: a.task, model: a.model, attempt: a.attempt, ok, error, code, output: ok ? output.slice(-300) : output });
      }
    }
  } finally { pg?.stop(); }
  if (arg('out')) writeFileSync(arg('out'), JSON.stringify(runs, null, 1));
  console.log(`${runs.length} runs, ${runs.filter((r) => !r.ok).length} did not do what was asked`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
