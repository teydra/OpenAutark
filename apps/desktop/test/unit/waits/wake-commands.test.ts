// Real commands as what an agent waits for: one that is run again and again, one that stays open and is listened to, and what
// both do when they end, talk too much, carry a secret or are stopped. Real processes, the clock of the test.
// Owns: these assertions only.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { bindWorkStop, WorkStop } from '../../../src/runtime/agents/work-stop.ts';
import { waitKey } from '../../../src/runtime/waits/deliver.ts';
import { NODE, until, wakeRig } from './wake-rig.ts';

const LIMIT = { timeout: 60_000 };
const WINDOWS = process.platform === 'win32';

/** A script of its own, and the command that runs it. */
function script(dir: string, name: string, code: string): string {
  const file = path.join(dir, name);
  writeFileSync(file, code);
  return `${NODE} '${file}'`;
}

/** A command that prints each line added to a file, and notes its own process id. */
function tail(dir: string): { command: string; say(...lines: string[]): void; pid(): number | undefined } {
  const [log, pid] = [path.join(dir, 'log.txt'), path.join(dir, 'pid.txt')];
  writeFileSync(log, '');
  const command = script(dir, 'tail.mjs', `
    import { readFileSync, writeFileSync } from 'node:fs';
    writeFileSync(${JSON.stringify(pid)}, String(process.pid));
    let at = readFileSync(${JSON.stringify(log)}, 'utf8').length;
    setInterval(() => {
      const all = readFileSync(${JSON.stringify(log)}, 'utf8');
      if (all.length > at) { process.stdout.write(all.slice(at)); at = all.length; if (all.includes('bye')) process.exit(3); }
    }, 20);`);
  return { command, say: (...lines) => appendFileSync(log, lines.map((line) => `${line}\n`).join('')), pid: () => (existsSync(pid) ? Number(readFileSync(pid, 'utf8')) || undefined : undefined) };
}

const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** Time passes until what the processes do has arrived. */
async function passUntil(r: ReturnType<typeof wakeRig>, came: () => boolean, step = 30_000): Promise<void> {
  const end = Date.now() + 30_000;
  while (!came()) {
    if (Date.now() > end) throw new Error(`it did not come in time; set: ${JSON.stringify(r.list())}; notes: ${JSON.stringify(r.notes())}`);
    await r.pass(step);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

test('a command is run again until its JSON says so', LIMIT, async (t: TestContext) => {
  const r = wakeRig(t);
  const file = path.join(r.dir, 'run.json');
  writeFileSync(file, '{"status":"running"}');
  const command = script(r.dir, 'status.mjs', `import { readFileSync } from 'node:fs'; console.log(readFileSync(${JSON.stringify(file)}, 'utf8'));`);
  const set = await r.call({ source: { command }, when: "json.status === 'completed'", note: 'merge it' });
  assert.match(set.text, /^Set: /);
  assert.match(set.text, /running/, 'what it gives now is seen at once');
  await r.pass(30_000);
  assert.deepEqual(r.notes(), []);
  writeFileSync(file, '{"status":"completed"}');
  await passUntil(r, () => r.notes().length > 0);
  assert.match(r.notes()[0], /merge it[\s\S]*completed/);
  assert.equal(r.list().length, 0);
});

test('what a command answers with its exit code is a value, and a new one is a failure it hears of', LIMIT, async (t) => {
  const r = wakeRig(t);
  const file = path.join(r.dir, 'code.txt');
  writeFileSync(file, '1');
  const command = script(r.dir, 'code.mjs', `import { readFileSync } from 'node:fs'; process.exitCode = Number(readFileSync(${JSON.stringify(file)}, 'utf8'));`);
  assert.match((await r.call({ source: { command }, when: 'code === 0', note: 'the port is free' })).text, /exit 1/);
  await r.pass(30_000);
  assert.deepEqual(r.notes(), []);
  writeFileSync(file, '0');
  await passUntil(r, () => r.notes().length > 0);
  assert.match(r.notes()[0], /the port is free/);
});

test('a command that stays open: only the line that counts comes, at once, and the command ends with the wait', LIMIT, async (t) => {
  const r = wakeRig(t);
  const log = tail(r.dir);
  assert.match((await r.call({ source: { command: log.command, listen: true }, when: '/error/.test(value)', note: 'look at the app' })).text, /^Set: /);
  await until(() => log.pid() !== undefined);
  log.say('all is well', 'still well');
  await until(() => r.list()[0]?.value === 'still well');
  assert.deepEqual(r.notes(), []);
  log.say('error 7: disk full');
  await until(() => r.notes().length > 0);
  assert.match(r.notes()[0], /look at the app[\s\S]*error 7: disk full/);
  assert.doesNotMatch(r.notes()[0], /still well/);
  assert.equal(r.list().length, 0);
  await until(() => !alive(log.pid()!));
});

test('one that talks without end is a few messages, not hundreds', LIMIT, async (t) => {
  const r = wakeRig(t);
  const log = tail(r.dir);
  await r.call({ source: { command: log.command, listen: true }, again: true, note: 'sound' });
  await until(() => log.pid() !== undefined);
  let [rang, said] = [0, 0];
  const read = () => { if (r.notes().length) { rang++; assert.ok(r.s.wakes.cancelKey?.('ag_ava', waitKey(r.list()[0].id))); } };
  for (let minute = 0; minute < 30; minute++) {
    log.say(...Array.from({ length: 20 }, () => `loud ${++said}`));
    await until(() => r.list()[0]?.value === `loud ${said}`);
    await r.pass(60_000);
    read();
  }
  assert.equal(said, 600);
  assert.ok(rang >= 3 && rang <= 8, `${rang} messages for 600 lines in 30 minutes`);
  assert.equal(r.list().length, 1, 'it stays set');
});

test('one that ends says so, with the last it printed; one that ends at once is not set at all', LIMIT, async (t) => {
  const r = wakeRig(t);
  const log = tail(r.dir);
  await r.call({ source: { command: log.command, listen: true }, when: '/never/.test(value)', note: 'the door' });
  await until(() => log.pid() !== undefined);
  log.say('bye');
  await until(() => r.notes().length > 0);
  assert.match(r.notes()[0], /the door/);
  assert.match(r.notes()[0], /ended/);
  // PowerShell makes a 1 of every exit code that is not 0
  assert.match(r.notes()[0], /exit [13]\)[\s\S]*bye/);
  const wrong = await r.call({ source: { command: script(r.dir, 'typo.mjs', "console.error('no such device'); process.exitCode = 2;"), listen: true } });
  if (!wrong.error) await until(() => r.notes().length > 1); // on a slow PC it ends after the call has answered, and is told like every end
  assert.match(wrong.error ? wrong.text : r.notes()[1], /(?:^Nothing is set|ended)[\s\S]*exit [12]\)[\s\S]*no such device/);
  assert.doesNotMatch(r.notes().join('\n'), /came/, 'its error is no value');
  assert.equal(r.list().length, 0);
});

test('the app closes: the command ends with it, and after the start it is listened to again', LIMIT, async (t) => {
  const r = wakeRig(t);
  const log = tail(r.dir);
  await r.call({ source: { command: log.command, listen: true }, when: '/error/.test(value)' });
  await until(() => log.pid() !== undefined);
  const first = log.pid()!;
  r.waits.stop();
  await until(() => !alive(first));
  assert.equal(r.list().length, 1);
  assert.deepEqual(r.notes(), [], 'closing the app is no news');
  r.waits.start();
  await until(() => log.pid() !== first);
  await new Promise((resolve) => setTimeout(resolve, 300));
  log.say('error after the start');
  await until(() => r.notes().length > 0);
  assert.match(r.notes()[0], /error after the start/);
});

test("the person's Stop all ends what listens and reads; what was set goes on after the Resume", LIMIT, async (t) => {
  const r = wakeRig(t);
  Object.assign(r.s.dispatcher, { setHalted() {}, haltAll: () => ({ runIds: [] }) });
  const stop = new WorkStop({ services: () => r.s });
  bindWorkStop(r.s, stop);
  const log = tail(r.dir);
  await r.call({ source: { command: log.command, listen: true }, when: '/error/.test(value)' });
  r.source.gives = () => 'same';
  await r.call({ source: { tool: 'probe.read' } });
  await until(() => log.pid() !== undefined);
  const first = log.pid()!;
  stop.stop();
  await until(() => !alive(first));
  const looks = r.source.looks;
  await r.pass(10 * 60_000, 60_000);
  assert.equal(r.source.looks, looks, 'nothing is read while all is stopped');
  assert.equal(r.list().length, 2);
  assert.deepEqual(r.notes(), []);
  r.source.gives = () => 'other';
  stop.resume();
  await until(() => log.pid() !== first);
  await passUntil(r, () => r.notes().length > 0);
  assert.match(r.notes()[0], /other/);
});

test('a secret stays a handle in what is kept, and is masked in what comes', LIMIT, async (t) => {
  const r = wakeRig(t);
  const word = 'synthetic-fixture-5A7C2E';
  r.masks.set('fixture', word);
  Object.assign(r.s.secrets, { list: () => [{ id: 'fixture', label: 'Fixture', kind: 'api_key' }], use: async () => word });
  const file = path.join(r.dir, 'on.txt');
  writeFileSync(file, 'no');
  const command = script(r.dir, 'key.mjs', `import { readFileSync } from 'node:fs'; console.log(readFileSync(${JSON.stringify(file)}, 'utf8'), process.env.KEY);`);
  const set = await r.call({ source: { command, args: { env: { KEY: 'secret://fixture' } } }, when: '/^yes/.test(value)' });
  assert.match(set.text, /^Set: /);
  const kept = () => JSON.stringify(r.db.all("SELECT * FROM kv WHERE ns = 'waits'"));
  assert.match(kept(), /secret:\/\/fixture/);
  writeFileSync(file, 'yes');
  await passUntil(r, () => r.notes().length > 0);
  for (const said of [set.text, kept(), ...r.notes()]) assert.ok(!said.includes(word), said.slice(0, 400));
});

test('very different things, and nothing was built for any of them', LIMIT, async (t) => {
  const r = wakeRig(t);
  let page = 'sold out';
  const server = createServer((_request, response) => response.end(page)).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise((resolve) => server.once('listening', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  const upload = path.join(r.dir, 'upload.part');
  writeFileSync(upload, '');
  const helper = tail(r.dir);
  // a page, by a command
  await r.call({ source: { command: script(r.dir, 'page.mjs', `console.log(await (await fetch(${JSON.stringify(url)})).text());`) }, when: '!/sold out/.test(value)', note: 'tickets' });
  // a file that is gone
  await r.call({ source: { command: WINDOWS ? `Test-Path '${upload}.done'` : `test -e '${upload}.done' && echo True || echo False` }, when: "value.trim() === 'True'", note: 'upload' });
  // a program that ends
  await r.call({ source: { command: helper.command, listen: true }, when: 'false', note: 'program' });
  // a picture, by a tool of a plugin: no words in it, only that it is another one
  let pixels = 'AAAA';
  r.source.gives = () => ({ content: [{ type: 'image', dataBase64: pixels, mime: 'image/png' }] });
  await r.call({ source: { tool: 'probe.read', args: { what: 'screen' } }, note: 'picture' });
  // a number that must stay above a limit for two looks
  const level = path.join(r.dir, 'level.txt');
  writeFileSync(level, '0.05');
  await r.call({ source: { command: script(r.dir, 'level.mjs', `import { readFileSync } from 'node:fs'; console.log(readFileSync(${JSON.stringify(level)}, 'utf8'));`) }, when: 'Number(value) > 0.2 && Number(before) > 0.2', note: 'loud' });
  assert.equal(r.list().length, 5);
  await r.pass(60_000, 30_000);
  assert.deepEqual(r.notes(), []);
  await until(() => helper.pid() !== undefined);
  page = 'two left';
  writeFileSync(`${upload}.done`, '');
  helper.say('bye');
  pixels = 'BBBB';
  writeFileSync(level, '0.4');
  await passUntil(r, () => r.list().length === 0);
  const all = r.notes().join('\n');
  for (const word of ['tickets', 'upload', 'program', 'picture', 'loud']) assert.match(all, new RegExp(word));
  assert.equal(r.notes().length, 5, 'each with its own message');
});
