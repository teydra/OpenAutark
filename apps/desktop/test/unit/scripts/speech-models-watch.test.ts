// scripts/speech-models-watch.mjs against Hugging Face metadata in memory (no network, no model files).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compare, pinnedModels, watch } from '../../../scripts/speech-models-watch.mjs';
import { AUDIO_TAGGER, LOCAL_SPEECH_MODELS, SILERO_VAD, SMART_TURN, localSpeechModel, type LocalSpeechModel } from '../../../src/shared/model/local-speech-models.ts';

const PARAKEET = localSpeechModel('parakeet-tdt-0.6b-v3-int8', 'stt')!;

function metadata(model: LocalSpeechModel) {
  const [, owner, repo, , sha] = new URL(model.download.parts[0].url).pathname.split('/');
  const url = `https://huggingface.co/api/models/${owner}/${repo}/revision/${sha}?blobs=true`;
  const siblings = model.download.parts.map(({ file, bytes, sha256 }) => ({
    rfilename: file, size: bytes, lfs: file.endsWith('.onnx') ? { sha256 } : undefined,
  }));
  return { url, sha, siblings };
}

function hub(answer: (url: string) => Response) {
  const asked: Request[] = [];
  const lines: string[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    asked.push(request);
    return answer(request.url);
  };
  const options = { fetcher, log: (line: string) => lines.push(line), pause: async () => undefined };
  return { options, asked, lines };
}

test('every file of every model, including VAD, turn detector and tagger: one anonymous metadata request per revision', async () => {
  const models = [...LOCAL_SPEECH_MODELS, SILERO_VAD, SMART_TURN, AUDIO_TAGGER];
  assert.deepEqual(new Set(pinnedModels()), new Set(models));
  const sources = new Map(models.map(metadata).map(({ url, ...info }) => [url, info] as const));
  const { options, asked, lines } = hub((url) => Response.json(sources.get(url)));
  assert.equal(await watch(options), 0, lines.join('\n'));
  assert.deepEqual(asked.map((request) => request.url).sort(), [...sources.keys()].sort());
  assert.ok(asked.every((request) => !request.headers.has('authorization')));
  for (const { id, files } of models) {
    for (const file of files) assert.ok(lines.some((line) => line.startsWith(`${id}: ${file} matches`)));
  }
});

test('movable, abbreviated, mismatched and unsupported URLs are red without any request, also on a pull request', async () => {
  const part = SILERO_VAD.download.parts[0];
  const { sha } = metadata(SILERO_VAD);
  const { options, asked } = hub(() => new Response());
  for (const url of [
    part.url.replace(sha, 'main'), part.url.replace(sha, sha.slice(0, 7)), part.url.replace(sha, sha.toUpperCase()),
    part.url.replace(part.file, 'other.onnx'), part.url.replace(part.file, `subdir/${part.file}`),
    part.url.replace('huggingface.co', 'example.com'), 'https://github.com/a/b/releases/download/latest/vad.onnx',
  ]) {
    const model = { ...SILERO_VAD, download: { ...SILERO_VAD.download, parts: [{ ...part, url }] } };
    assert.equal(await watch({ ...options, models: [model], lenient: true }), 1, url);
  }
  assert.equal(asked.length, 0);
});

test('a missing file, changed LFS digest at the same size, or wrong size even without LFS fails both runs', async () => {
  const { sha, siblings } = metadata(PARAKEET);
  for (const changed of [
    siblings.filter((item) => item.rfilename !== 'joiner.int8.onnx'),
    siblings.map((item) => item.rfilename === 'decoder.int8.onnx' ? { ...item, lfs: { sha256: '0'.repeat(64) } } : item),
    siblings.map((item) => item.rfilename === 'tokens.txt' ? { ...item, size: item.size + 1 } : item),
  ]) {
    const { options } = hub(() => Response.json({ sha, siblings: changed }));
    const pins = { ...options, models: [PARAKEET] };
    const { wrong, unread } = await compare(pins);
    assert.equal(unread.length, 0);
    assert.equal(wrong.length, 1);
    assert.match(wrong[0], /^parakeet-tdt-0\.6b-v3-int8: (joiner\.int8\.onnx|decoder\.int8\.onnx|tokens\.txt) /);
    assert.equal(await watch(pins), 1);
    assert.equal(await watch({ ...pins, lenient: true }), 1);
  }
});

test('a revision that is missing, gated or not the one requested fails even on a pull request', async () => {
  const info = metadata(PARAKEET);
  for (const reply of [
    new Response(null, { status: 404 }), new Response(null, { status: 401 }),
    Response.json({ ...info, gated: 'auto' }), Response.json({ ...info, sha: '0'.repeat(40) }),
  ]) {
    const { options, asked } = hub(() => reply);
    assert.equal(await watch({ ...options, models: [PARAKEET], lenient: true }), 1);
    assert.equal(asked.length, 1);
  }
});

test('limits and unavailable metadata: red on the schedule, a warning on a pull request; retries shared by all files', async () => {
  for (const [fail, tries] of [
    [() => new Response(null, { status: 429 }), 1], [() => new Response(null, { status: 403 }), 1],
    [() => Response.json({}), 1], [() => new Response(null, { status: 502 }), 3],
    [() => { throw new Error('timeout'); }, 3],
  ] as const) {
    for (const lenient of [false, true]) {
      const { options, asked, lines } = hub(fail);
      assert.equal(await watch({ ...options, models: [PARAKEET], lenient }), lenient ? 0 : 1);
      assert.equal(asked.length, tries);
      const annotation = lenient ? 'warning' : 'error';
      assert.equal(lines.filter((line) => line.startsWith(`::${annotation}::not checked – parakeet`)).length, PARAKEET.files.length);
    }
  }
});
