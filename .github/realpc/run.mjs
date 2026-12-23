// THROWAWAY (8.1.11): a real headless PC with Parakeet as its hearing, its own meeting server, and the phone's own code beside it
// (java/…/RealPcProbe). Nothing of a real company, account or person. node run.mjs --takes <folder> --classes <class path> --out <dir>
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { arg, meetingServer, Pc, proof, until } from '../../apps/android/tools/phonepc/company.mjs';

const MODEL = 'parakeet-tdt-0.6b-v3-int8', COLD = 8;
const root = path.resolve(import.meta.dirname, '..', '..'), out = path.resolve(arg('out')), takes = path.resolve(arg('takes'));
const { log, fact, step, cleanup, run } = proof(out);
const dry = process.argv.includes('--dry'); // the pairing and the way alone: no model, a few takes, and none of them is heard
const at = (list, share) => { const sorted = [...list].sort((a, b) => a - b); return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] : -1; };

await run(async () => {
  const relay = await meetingServer(process.env.REALPC_RELAY ?? path.join(root, 'services', 'remote-relay'));
  cleanup.push(() => relay.child.kill());
  const url = `ws://127.0.0.1:${relay.port}`;
  const pc = new Pc({ relayUrl: url, appRoot: process.env.REALPC_APP ?? path.join(root, 'apps', 'desktop'), out });
  cleanup.push(() => pc.stop());
  await step('the PC starts', async () => { await pc.start(); await pc.call('settings.update', { onboarding: { completed: true, step: 'done' } }); }, true); // set up: only then the company makes its key and IDs
  if (!dry) await step('the PC downloads Parakeet and chooses it', async () => {
    const began = Date.now();
    await pc.call('voice.pullLocal', { id: MODEL }).catch((error) => log(`pullLocal: ${error.message}`)); // a long download may outlast one HTTP answer
    const row = await until(async () => (await pc.call('voice.localModels')).models.find((model) => model.id === MODEL), (model) => model?.installed === true, 'Parakeet on the PC', 900_000, 3000);
    const { engine } = await pc.call('voice.localModels');
    const chosen = await until(async () => (await pc.call('settings.get')).voice?.localStt, (id) => id === MODEL, 'Parakeet as the chosen one', 30_000);
    fact(`Parakeet: installed ${row.installed} after ${Math.round((Date.now() - began) / 1000)} s, engine ready ${engine.ready}${engine.error ? ` (${engine.error})` : ''}, chosen ${chosen}`);
    if (!engine.ready) throw new Error('the PC does not hear with Parakeet');
  }, true);

  const rows = readFileSync(path.join(takes, 'index.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line)).filter((row, i) => i % 3 === 0 || (row.kind === 'yes' && row.how === 'quiet')).filter((row, i) => !dry || i < 4 || (row.how === 'quiet' && row.kind === 'yes' && Number(row.n) % 5 === 0));
  const list = path.join(out, 'takes.tsv'), results = path.join(out, 'results.jsonl');
  writeFileSync(list, rows.map((row) => [Number(row.n), row.kind, row.group, row.how ?? '', Math.round(row.begin)].join('\t')).join('\n'));
  await step('the phone pairs with it and hears the takes over it', async () => {
    const { self } = await until(() => pc.call('remote.state'), (state) => Boolean(state?.self?.myId && state.self.companyId), 'the company to have its key and IDs'); // as in join.mjs
    const code = self.myId;
    const java = spawn(path.join(process.env.JAVA_HOME, 'bin', 'java'), ['-Xmx512m', '-cp', arg('classes'), 'com.teydralab.autark.android.phoneuse.RealPcProbe', url, code, list, takes, results, String(COLD)], { stdio: ['pipe', 'pipe', 'inherit'] });
    cleanup.push(() => java.kill());
    let paired = false, done = false, seen = 0;
    const ended = new Promise((resolve) => java.once('exit', resolve));
    void (async () => {
      while (!paired && java.exitCode === null) {
        for (const asks of (await pc.call('remote.state').catch(() => ({}))).incoming ?? []) await pc.call('remote.decide', { id: asks.id, accept: true }).catch((error) => log(`not accepted yet: ${error.message}`));
        await new Promise((next) => setTimeout(next, 1000));
      }
    })();
    for await (const line of createInterface({ input: java.stdout })) {
      if (line === 'PAIRED') paired = true;
      if (line === 'DONE') done = true;
      if (line.startsWith('TAKE') && ++seen % 25) continue;
      log(`phone: ${line.slice(0, 300)}`);
      if (line === 'COLD') { await pc.stop(); await pc.start(); java.stdin.write('GO\n'); }
    }
    const exit = await ended;
    if (!done || exit !== 0) throw new Error(`the phone's side ended with ${exit}, done ${done}`);
  });

  await step('what came out', () => {
    const all = readFileSync(results, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    const spans = (list) => `median ${at(list, 0.5)} ms, 95 % within ${at(list, 0.95)} ms`;
    for (const mode of ['cold', 'warm']) {
      const of = all.filter((take) => take.mode === mode), said = (what) => of.flatMap((take) => take.heard.filter((one) => one.what === what));
      const cuts = said('cut'), firsts = said('first'), none = (list) => list.filter((one) => 'none' in one).length;
      fact(`${mode}: ${of.length} takes; ${cuts.length} cuts asked, ${none(cuts)} not heard, ${spans(cuts.map((one) => one.ms))}; first 4 s: ${firsts.length} asked, ${none(firsts)} not heard, ${spans(firsts.map((one) => one.ms))}`);
      for (const kind of ['yes', 'near', 'talk']) {
        const these = of.filter((take) => take.kind === kind), kept = these.filter((take) => take.kept);
        if (these.length) fact(`  ${mode} ${kind}: kept ${kept.length} of ${these.length}, by the first 4 s alone ${these.filter((take) => take.heard.some((one) => one.what === 'first' && one.holds)).length}; kept after ${spans(kept.map((take) => take.keptMs))}`);
      }
    }
    for (const take of all.filter((one) => one.mode === 'cold')) fact(`  cold ${take.n}: kept ${take.kept} after ${take.keptMs} ms; ${take.heard.map((one) => `${one.what} ${one.ms} ms ${'none' in one ? `NOT HEARD (${one.none})` : `"${one.text}"`}`).join(' | ')}`);
  });
}, 60);
