// A legacy HUMAN.md is visible in the agent's prompt only. Starting, restarting and building prompts leave the folder alone.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { MAX_SYSTEM_MD, SYSTEM_MAX_BYTES } from '../../../src/shared/model/agent-core.ts';
import { PromptTemplates } from '../../../src/runtime/context/templates.ts';
import { GENERAL_MODE } from '../../../src/runtime/modes/service.ts';
import { agentPrompt, setAgentText } from '../../../src/runtime/texts/blocks.ts';
import { fixture, route } from '../context/fixture.ts';
import { coreFixture } from './fixture.ts';

const heading = '## From the person (was HUMAN.md)';
const body = 'No calls before 10:00.\nPrices in NOK.';
const section = `${heading}\n\n${body}`;
const job = 'I keep the books.';

function setup(t: TestContext) {
  const f = coreFixture();
  const c = fixture();
  f.org.setCoreFiles(f.core);
  const wes = f.org.create({ name: 'Wes', instructions: job, createdBy: 'human' });
  const dir = f.core.folder(wes.id);
  const human = path.join(dir, 'HUMAN.md');
  Object.assign(c.services, { org: f.org, agentCore: f.core });
  Object.assign(c.services.paths, { data: f.data });
  const prompt = (agent = wes) => c.context.prompt({ agent, mode: GENERAL_MODE, route: route() }).stable;
  const restart = () => {
    f.core.stop();
    const next = f.restart();
    f.org.setCoreFiles(next);
    c.services.agentCore = next;
    t.after(() => next.stop());
    next.start();
  };
  t.after(() => f.cleanup());
  return { ...f, services: c.services, wes, dir, system: f.file(wes.id), human, archive: `${human}.migrated`, prompt, restart };
}

// Include names, identity and modification times so replacing a file with identical bytes also fails.
function snapshot(dir: string) {
  return readdirSync(dir).sort().map((name) => {
    const file = path.join(dir, name);
    const { ino, mtimeNs } = lstatSync(file, { bigint: true });
    return { name, ino, mtimeNs, bytes: readFileSync(file) };
  });
}

const legacy = `\uFEFF${body.replaceAll('\n', '\r\n')}\r\n`;
const earlier = 'Earlier archive.\r\n';
for (const [name, system, human, archive, copies] of [
  ['SYSTEM.md alone', job, undefined, undefined, 0],
  ['readable HUMAN.md', job, legacy, undefined, 1],
  ['archive without HUMAN.md', job, undefined, legacy, 0],
  ['matching archive', job, legacy, legacy, 1],
  ['conflicting archive', job, legacy, earlier, 1],
  ['partial overlap', `${job}\n\n${heading}\n\nPrices in NOK.`, legacy, earlier, 1],
  ['exact overlap and matching archive', `${job}\n\n${section}`, legacy, legacy, 2],
] as const) {
  test(`start and restart preserve files and include HUMAN.md once when present (${name})`, (t) => {
    const f = setup(t);
    writeFileSync(f.system, `\uFEFF${system.replaceAll('\n', '\r\n')}  \r\n`);
    if (human) writeFileSync(f.human, human);
    if (archive) writeFileSync(f.archive, archive);
    const before = snapshot(f.dir);
    f.core.start();
    for (let run = 0; run < 2; run++) {
      if (run) f.restart();
      assert.deepEqual(snapshot(f.dir), before);
      const stable = f.prompt();
      assert.equal(stable.split(body).length - 1, copies, 'SYSTEM.md keeps its text and HUMAN.md contributes once when present');
      const expected = human ? `${system}\n\n${section}` : system;
      assert.ok(stable.includes(`${expected}\n\n# How I work\n`));
      if (!human) assert.ok(!stable.includes(heading));
      assert.ok(!stable.includes('Earlier archive.'));
      assert.equal(f.org.instructions(f.wes.id), system);
      assert.deepEqual(snapshot(f.dir), before);
    }
  });
}

test('an exact section in the agent’s own How I work still leaves one legacy section under Me', (t) => {
  const f = setup(t);
  const how = `# How I work\n\n${section}`;
  writeFileSync(f.system, `${how}\n\n<!-- hidden -->\n\n# Me\n${job}`);
  writeFileSync(f.human, `${body}\n<!-- hidden -->`);
  const before = snapshot(f.dir);
  f.core.start();
  const stable = f.prompt();
  assert.equal(stable.split(body).length - 1, 2);
  assert.ok(stable.includes(`# Me\n${job}\n\n${section}\n\n${how}`));
  assert.ok(!stable.includes('hidden -->'));
  assert.deepEqual(snapshot(f.dir), before);
});

test('legacy instructions are current, agent-specific and redacted, and never enter an editor save', (t) => {
  const f = setup(t);
  const other = f.org.create({ name: 'Sam', instructions: 'Another job.', createdBy: 'human' });
  f.core.start();
  writeFileSync(f.human, 'Use hunter2.\n<!-- hidden note -->');
  const stable = f.prompt();
  assert.ok(stable.includes(`${heading}\n\nUse secret://sec_pw.`));
  assert.doesNotMatch(stable, /hunter2|hidden note/);
  assert.ok(!f.prompt(other).includes(heading));
  f.services.prompts = new PromptTemplates(() => path.join(f.services.paths.resources, 'prompts'));
  const block = agentPrompt(f.services, f.wes.id).blocks.find((item) => item.id === 'system');
  assert.equal(block?.text, job);
  setAgentText(f.services, f.wes.id, 'system', 'Revised job.');
  assert.equal(readFileSync(f.system, 'utf8'), 'Revised job.\n');
  assert.equal(readFileSync(f.human, 'utf8'), 'Use hunter2.\n<!-- hidden note -->');
  writeFileSync(f.human, body);
  assert.ok(f.prompt().includes(`Revised job.\n\n${section}`));
  renameSync(f.human, f.archive);
  assert.ok(!f.prompt().includes(heading), 'an archive is never a prompt source');
});

test('a missing or invalid SYSTEM.md on restart does not lose readable legacy instructions or create a file', (t) => {
  const f = setup(t);
  writeFileSync(f.human, body);
  rmSync(f.system);
  const before = snapshot(f.dir);
  f.restart();
  assert.ok(f.prompt().includes(section));
  assert.deepEqual(snapshot(f.dir), before);
  writeFileSync(f.system, Buffer.from([0xff]));
  assert.ok(f.prompt().includes(section));
  assert.deepEqual(readFileSync(f.system), Buffer.from([0xff]));
});

test('legacy reads enforce the SYSTEM.md byte, character and strict text limits without touching rejected files', (t) => {
  const f = setup(t);
  const plain = f.prompt();
  const invalid = [
    Buffer.from(' \r\n'), Buffer.from('A\0B'), Buffer.from([0xff, 0x41]),
    Buffer.alloc(MAX_SYSTEM_MD + 1, 65), Buffer.alloc(SYSTEM_MAX_BYTES + 1, 32).fill('X', 0, 1),
  ];
  for (const bytes of invalid) {
    writeFileSync(f.human, bytes);
    f.core.start();
    assert.equal(f.prompt(), plain);
    assert.deepEqual(readFileSync(f.human), bytes);
    f.core.stop();
  }
  rmSync(f.human);
  mkdirSync(f.human);
  assert.equal(f.prompt(), plain);
  assert.ok(lstatSync(f.human).isDirectory());
});

test('legacy reads stay inside the agent folder and skip linked files and directories', (t) => {
  const f = setup(t);
  const outside = path.join(f.temp.dir, 'elsewhere');
  mkdirSync(outside);
  const file = path.join(outside, 'HUMAN.md');
  writeFileSync(file, body);
  symlinkSync(file, f.human, 'file');
  f.core.start();
  assert.ok(!f.prompt().includes(body));
  assert.ok(lstatSync(f.human).isSymbolicLink());
  rmSync(f.human);
  linkSync(file, f.human);
  assert.ok(!f.prompt().includes(body));
  rmSync(f.human);
  renameSync(f.dir, path.join(f.temp.dir, 'original'));
  symlinkSync(outside, f.dir, 'dir');
  assert.ok(!f.prompt().includes(body));
  assert.equal(readFileSync(file, 'utf8'), body);
});
