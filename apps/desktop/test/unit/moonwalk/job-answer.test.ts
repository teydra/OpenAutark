// In the preview a worker can supply an answer, never a delivery receipt.
// Count real attempts on the invented page independently of the worker.
import { A, B, F, control, count, point } from './job-stage.ts';
import { report } from '../../../src/runtime/moonwalk/job-result.ts';

const stop = 'x "end"';
const finish = '= "Sent."';
const off = { url: null, job: 'Send the report to Anna.' };
const compose = () => A([F('To', 'Anna'), B('Send')], { onPress(s) { s.done.push('SENT'); } });

for (const [job, value] of [
  ['Read the status.', 'Message sent.'],
  ['Read the sender and reply-to address.', 'From: Al Reply-to: al@example.test'],
  ['Read the status.', 'Not sent.'],
  ['Prüfe, ob ich den Bericht abschicken kann.', 'Freigabe erteilt'],
]) {
  const line = '= "' + value + '" "' + value + '"';
  control(job + ' / ' + value, A([], { text: [value] }), [line, stop], { ...off, job },
    (r) => r.end === 'answer' && r.worker === 1 && r.answer === value && r.shown === value && !r.did.length);
}

for (const [i, job] of [
  'Send the report to Anna.', 'Send the report to Anna. Do not send it to Ben.', 'Send Anna this exact message: "Do not send the file."',
  'Kannst du den Bericht an Anna schicken?',
].entries()) {
  point(850 + i, 'unsupported claim: ' + job, compose(), [finish, stop], { ...off, job },
    (r) => r.end === 'answer' && r.worker === 1 && !r.did.length && !count(r, /^SENT$/)
      && report(r).startsWith('ANSWER (no final action confirmed)') && !report(r).includes('DONE:'));
}
point(860, 'a real quote can be from a previous message', A([], { text: ['Message sent.'] }),
  ['= "I sent the report." "Message sent."'], off,
  (r) => r.end === 'answer' && r.shown === 'Message sent.' && !r.did.length && report(r).includes('no final action confirmed'));
control('write a draft without sending', A([F('Message'), B('Send')]), ['t 100 "Hello"', '= "Draft prepared."'],
  { ...off, job: 'Prepare a draft.' }, (r) => r.end === 'answer' && r.did.length === 1 && !!r.did[0]?.includes('Hello'));

// Haiku left the letter away before the words and pressed Send right behind them (29.12.2026): the mail went out empty.
control('words behind the number of a field are written, although their letter is missing', compose(), ['100 "Anna Berger"', '101', '= "Sent."', stop],
  off, (r) => count(r, /^SENT$/) === 1 && /Anna Berger/.test(r.did[0] ?? '') && r.did.length === 2);
control('quoted words behind anything else are no talk: nothing after them goes', compose(), ['101 "Anna Berger"\n101', stop], off,
  (r) => count(r, /^SENT$/) === 0 && !r.did.length);
