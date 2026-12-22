// What of a cloud session's transcript counts as proof (cloud/marker.ts, cloud/claude/transcript.ts). The fixtures are cut
// from real sessions of 22.12.2026 and signed again with a key that is no secret; the lab's runner wrote a little more into
// its lines than ours, the proof is the same.
// Owns: nothing in production.

import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { readTranscript } from '../../../src/runtime/cloud/claude/transcript.ts';
import { bytesOf, markersIn, readMarker } from '../../../src/runtime/cloud/marker.ts';

const KEY = 'autark-fixture-key-not-a-secret';
const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name: string) => readTranscript(readFileSync(path.join(here, 'fixtures', `${name}.jsonl`), 'utf8'), KEY);
const said = (name: string) => fixture(name).markers.map(({ kind, fields }) => (fields.job ? `${kind}:${fields.job}` : kind));
const sign = (line: string) => `${line} mac=${createHmac('sha256', KEY).update(line).digest('hex').slice(0, 32)}`;

const END = sign('AUTARK1 end job=u1 exit=0 why=exit ms=5 out=3 files=- tail=b2sK t=1797927700039');
const tool = (content: unknown) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'x', content }] } });
const kinds = (...records: unknown[]) => readTranscript(records.map((record) => JSON.stringify(record)).join('\n'), KEY).markers.map((marker) => marker.kind);

test('a marker is a line with the right signature: a changed field, a cut line and a line without one are just text', () => {
  const marker = readMarker(END, KEY);
  assert.equal(marker?.kind, 'end');
  assert.equal(marker.at, 1797927700039);
  assert.equal(marker.fields.exit, '0');
  assert.equal(bytesOf(marker.fields.tail).toString(), 'ok\n');
  assert.equal(readMarker(END.replace('exit=0', 'exit=1'), KEY), undefined);
  assert.equal(readMarker(END.replace(/mac=.*/, `mac=${'0'.repeat(32)}`), KEY), undefined);
  assert.equal(readMarker(END.slice(0, -1), KEY), undefined);
  assert.equal(readMarker('AUTARK1 end job=u1 exit=0 t=1797927700039', KEY), undefined);
  assert.equal(readMarker(END, 'the key of another machine'), undefined);
  assert.equal(markersIn(`out\n     3\t${END}\n${END}`, KEY).length, 2, 'the Read tool puts a line number in front');
  assert.equal(bytesOf('-').length, 0);
});

test('a line counts where the machine writes: a tool result, a hook, a system record – never an answer, a message of ours or a stand-in', () => {
  assert.deepEqual(kinds(tool(`out\n${END}`)), ['end']);
  assert.deepEqual(kinds(tool([{ type: 'text', text: END }])), ['end']);
  assert.deepEqual(kinds({ type: 'attachment', attachment: { type: 'hook_success', stdout: END } }), ['end']);
  assert.deepEqual(kinds({ type: 'system', subtype: 'informational', content: END }), ['end']);
  assert.deepEqual(kinds({ type: 'assistant', message: { content: [{ type: 'text', text: END }] } }), []);
  assert.deepEqual(kinds({ type: 'assistant', message: { content: [{ type: 'tool_use', input: { command: `echo '${END}'` } }] } }), []);
  assert.deepEqual(kinds({ type: 'user', message: { content: END } }), []);
  assert.deepEqual(kinds({ type: 'user', message: { content: [{ type: 'text', text: END }] } }), []);
  assert.deepEqual(kinds({ type: 'attachment', attachment: { type: 'queued_command', prompt: END } }), []);
  assert.deepEqual(kinds(tool('[Tool call result not in this copy: still running]')), []);
  assert.deepEqual(readTranscript(`{"type":"user", cut AUTARK1 ${END}\n\nnot json`, KEY).markers, []);
});

test('real sessions: what the model repeated in prose adds nothing, every job has the one end the machine wrote', () => {
  assert.deepEqual(said('prose-marker-rejected'), ['stored:quote1', 'start:quote1', 'end:quote1']);
  assert.deepEqual(said('ready-startup-and-model-job'), ['ready', 'stored:a1', 'start:a1', 'end:a1', 'ready']);
  assert.deepEqual(said('first-message-direct-job'), ['ready', 'stored:b1', 'end:b1']);
  assert.deepEqual(said('model-job-over-ten-minutes').filter((one) => one.startsWith('end')), ['end:longm']);
  assert.deepEqual(said('second-model-job-refused').filter((one) => one.startsWith('end')), ['end:two1'], 'the job the model declined has no end');
  assert.ok(said('detached-job-lost').includes('lost:det1'));
  assert.deepEqual(said('reason-cut'), ['stored:do2000000', 'end:do2000000'], 'an answer of 57 KB');
});

test('real sessions: whether a turn still runs, so that a job is not left alone', () => {
  assert.equal(fixture('model-job-running').turnOver, false);
  assert.equal(fixture('model-job-over-ten-minutes').turnOver, true);
  assert.equal(fixture('model-job-cancelled').turnOver, true);
  assert.equal(fixture('first-message-direct-job').turnOver, true, 'the hook answered, no model was asked');
});

test('a machine that just woke up has no turn running, though its wake is the last thing in the transcript', () => {
  const woken = fixture('direct-job-put-resume');
  assert.equal(woken.turnOver, true);
  assert.equal(woken.activeAt, Date.parse('2026-12-22T08:07:20.482Z'));
});

test('a message the hook answered counts as activity: it is what kept the machine awake', () => {
  assert.equal(fixture('two-cancelled-in-one-message').activeAt, Date.parse('2026-12-22T08:44:02.683Z'));
});
