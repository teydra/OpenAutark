// scripts/speech-models-watch.mjs: every pinned download against a release list in memory (no network, no model): a
// replaced or missing file is red, a GitHub that cannot be read is red on the schedule and a warning on a pull request.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compare, pinnedModels, watch } from '../../../scripts/speech-models-watch.mjs';
import { AUDIO_TAGGER, LOCAL_SPEECH_MODELS, SILERO_VAD, SMART_TURN, localSpeechModel, type LocalSpeechModel } from '../../../src/shared/model/local-speech-models.ts';

const PARAKEET = localSpeechModel('parakeet-tdt-0.6b-v3-int8', 'stt')!;
const name = (model: LocalSpeechModel) => model.download.url.split('/').at(-1)!;

type Asset = { name: string; size: number; digest: string | null; updated_at: string };

/** GitHub's two release routes, serving every pinned file as pinned; `patch` changes or drops one, `fail` an answer. */
function github(patch: (model: LocalSpeechModel, asset: Asset) => Asset | undefined = (_model, asset) => asset, fail?: () => Response | Error) {
  const asked: string[] = [];
  const lines: string[] = [];
  const assets = (tag: string) => pinnedModels()
    .filter((model) => model.download.url.includes(`/releases/download/${tag}/`))
    .flatMap((model) => patch(model, { name: name(model), size: model.download.bytes, digest: `sha256:${model.download.sha256}`, updated_at: '2026-12-14T03:57:53Z' }) ?? []);
  const tags = ['asr-models', 'audio-tagging-models'];
  const fetcher = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    asked.push(url.href);
    const failed = fail?.();
    if (failed instanceof Error) throw failed;
    if (failed) return failed;
    const byTag = /\/releases\/tags\/([\w-]+)$/.exec(url.pathname);
    if (byTag) return new Response(JSON.stringify({ id: tags.indexOf(byTag[1]) + 1 }));
    const tag = tags[Number(/\/releases\/(\d+)\/assets$/.exec(url.pathname)![1]) - 1];
    // GitHub pages the list: the files stand behind a full first page of others.
    const others = Array.from({ length: 100 }, (_, i) => ({ name: `other-${i}`, size: 1, digest: null, updated_at: '' }));
    return new Response(JSON.stringify(url.searchParams.get('page') === '1' ? others : assets(tag)));
  }) as typeof fetch;
  const options = { fetcher, log: (line: string) => lines.push(line), pause: async () => undefined };
  return { options, asked, lines };
}

test('every download of the catalog is checked: the listed models, the VAD, the turn detector and the tagger', () => {
  assert.deepEqual(new Set(pinnedModels()), new Set([...LOCAL_SPEECH_MODELS, SILERO_VAD, SMART_TURN, AUDIO_TAGGER]));
});

test('pins that match are green; only GitHub’s API is asked, never a model file', async () => {
  const hub = github();
  assert.equal(await watch(hub.options), 0);
  assert.ok(hub.asked.every((url) => url.startsWith('https://api.github.com/repos/k2-fsa/sherpa-onnx/releases/')), hub.asked.join('\n'));
  assert.equal(hub.lines.filter((line) => line.includes(': matches')).length, pinnedModels().length - 1);
});

test('the pin from before Parakeet’s file was replaced is red, also on a pull request', async () => {
  const old: LocalSpeechModel = { ...PARAKEET, download: { ...PARAKEET.download, sha256: '5793d0fd397c5778d2cf2126994d58e9d56b1be7c04d13c7a15bb1b4eafb16bf', bytes: 487_170_055 } };
  const hub = github();
  const { wrong, unread } = await compare({ ...hub.options, models: [old] });
  assert.equal(unread.length, 0);
  assert.match(wrong.join('\n'), /^parakeet-tdt-0\.6b-v3-int8: .* was replaced\. Pinned: 487170055 bytes.*Served: 488251891 bytes/);
  assert.equal(await watch({ ...hub.options, models: [old], lenient: true }), 1);
});

test('another digest at the same size, a file that left the release and an address without a check are red', async () => {
  const swapped = github((model, asset) => (model === PARAKEET ? { ...asset, digest: `sha256:${'0'.repeat(64)}` } : asset));
  assert.equal(await watch(swapped.options), 1);
  const gone = github((model, asset) => (model === SILERO_VAD ? undefined : asset));
  assert.match((await compare(gone.options)).wrong.join('\n'), /^silero-vad: silero_vad\.onnx is no longer in the release/);
  const elsewhere: LocalSpeechModel = { ...SILERO_VAD, download: { ...SILERO_VAD.download, url: 'https://example.com/silero_vad.onnx' } };
  assert.equal(await watch({ ...github().options, models: [elsewhere] }), 1);
});

test('a file GitHub lists no SHA-256 for is held to its size', async () => {
  const none = github((model, asset) => ({ ...asset, digest: model === AUDIO_TAGGER ? null : asset.digest }));
  assert.equal(await watch(none.options), 0);
  const grown = github((model, asset) => (model === AUDIO_TAGGER ? { ...asset, digest: null, size: asset.size + 1 } : asset));
  assert.equal(await watch(grown.options), 1);
});

test('a GitHub that limits, errs or does not answer: red on the schedule, a warning on a pull request', async () => {
  for (const [fail, tries] of [[() => new Response('limit', { status: 403 }), 1], [() => new Response('down', { status: 502 }), 3], [() => new Error('timeout'), 3]] as const) {
    const scheduled = github(undefined, fail);
    assert.equal(await watch(scheduled.options), 1);
    assert.equal(scheduled.asked.length, tries * 2, 'each of the two releases, once per try');
    const pull = github(undefined, fail);
    assert.equal(await watch({ ...pull.options, lenient: true }), 0);
    assert.ok(pull.lines.some((line) => line.startsWith('::warning::not checked – parakeet')), pull.lines.join('\n'));
    assert.ok(!pull.lines.some((line) => line.startsWith('::error::')));
  }
});
