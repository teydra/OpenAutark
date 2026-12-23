// Owns: the rig's fake engine never runs a step of a run the proof has stopped. 23.12., Android 12: the run after
// 'stop-during' got the stopped run's message again and ran its steps first, without their pauses and gates, so its own
// PIN was typed on an open phone with Settings in front. Each step ends with (<run>.<n>), and <run>-stop exists once it is
// stopped. What was dropped is kept in 'dropped', so that the proof says it. Never: part of the app.
import { readFileSync, writeFileSync } from 'node:fs';
const file = process.argv[2], text = readFileSync(file, 'utf8'), call = 'await tools(fresh);';
if (text.split(call).length !== 2) throw new Error(`${file}: the place is not there once`);
writeFileSync(file, `${text.replace(call, 'await tools(notStopped(fresh));')}
import { appendFileSync, existsSync } from 'node:fs';
function notStopped(source: string): string {
  return source.split('\\n').filter((line) => {
    const id = /\\((\\d+)\\.\\d+\\)\\s*$/.exec(line)?.[1];
    if (!id || !existsSync(\`/tmp/lockgates/\${id}-stop\`)) return true;
    appendFileSync('/tmp/lockgates/dropped', \`\${id}\\n\`); return false;
  }).join('\\n');
}
`);