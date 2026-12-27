// A node:test reporter that prints the seconds each test file took, one `test-file-time <s> <file>` line per file, for
// the log of a CI round: `node test/shards/test-shards.mjs renew` reads these lines into test-times.json.
// Owns: those lines. Never: reports results; the spec reporter runs beside it for that.

import path from 'node:path';

export default async function* testFileTimes(events) {
  for await (const { type, data } of events) {
    // With one process per file, node:test reports each file as a test of its own, named like the argument. Its time
    // holds starting the process and loading the file, which the summary of the file's tests leaves out.
    if (type !== 'test:complete' || data.nesting !== 0 || !data.file || path.resolve(data.name) !== data.file) continue;
    const file = path.relative(process.cwd(), data.file).replaceAll('\\', '/');
    yield `test-file-time ${(data.details.duration_ms / 1000).toFixed(1)} ${file}\n`;
  }
}
