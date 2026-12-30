// D13 – the composers' dictation controls, read from their source (no DOM here): owner's feedback FCMWNSOZ (20.11.2026)
// turned the old rule around – while a take records or is transcribed the + turns 45° into the × that cancels it (one
// element, one transition; the chat's composer and the Tasks page's input line) and the mic cell only shows state –, the mic keeps the field's focus and hands its caret
// to startDictation, shows the starting state in its own slot, the waveform sits in the spacer, and
// the worklet that feeds it is bundled next to index.html. B-082: the take goes in with hidden marks, and an unheard
// recording stays retrievable (chip, message button or toast with "Transcribe again").
// Owns: these assertions only. Never: renders components.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (file: string) => readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8');

test('FCMWNSOZ: the + turns into the × that cancels a take, in the composer and the Tasks page\'s input line; the mic cell only shows state', () => {
  for (const file of ['src/ui/chat/Composer.tsx']) {
    const source = read(file);
    assert.match(source, /<MicCell draftKey=\{chat\.id\} onToggle=/, `${file}: the shared mic cell (lib/field/MicCell.tsx)`);
    assert.match(source, /startDictation\(chat\.id, targetOf\(fieldRef\.current\)\)/, `${file}: the take goes to the field's caret`);
    assert.match(source, /<div class="composer-spacer"><Wave state=\{waveState\(chat\.id\)\} look=\{WAVE_FIELD\} class="dictation-wave" \/><\/div>/, `${file}: the waveform in the spacer`);
    assert.doesNotMatch(source, /discardDictation|discard=\{/, `${file}: no "Discard dictation" menu entry any more`);
  }
  assert.match(read('src/ui/chat/composer/PlusMenu.tsx'), /const cancel = takeCancel\(props\.chat\.id\);[^]*<PlusCancel buttonRef=\{ref\} class="composer-plus"/);
  const plus = read('src/ui/chat/composer/PlusCancel.tsx');
  assert.equal((plus.match(/<button /g) ?? []).length, 1, 'one element in both states: the turn is a transition, nothing is swapped');
  assert.match(plus, /<Icon name="plus" size=/);
  assert.doesNotMatch(plus, /name="x"/, 'the × is the plus turned, not a second icon');
  const css = read('src/ui/styles/composer.css');
  assert.match(css, /\.plus-cancel \.icon \{ transition: transform \.2s/);
  assert.match(css, /\.plus-cancel\.is-cancel \.icon \{ transform: rotate\(45deg\);/);
  assert.match(css, /prefers-reduced-motion: reduce\) \{ \.plus-cancel \.icon \{ transition: none; \}/);
  const cell = read('src/ui/lib/field/MicCell.tsx'); // the one mic cell: the composer's and the Tasks line's
  assert.doesNotMatch(cell, /cancelTranscribing|name="x"|Cancel transcription/, 'the old spinner with × is gone');
  assert.match(cell, /class=\{`icon-button\$\{small \? ' small' : ''\} dictation-busy\$\{place\}`\}[^>]*disabled/, 'starting and transcribing show a spinner, nothing to click');
  for (const file of ['src/ui/tasks/TaskInput.tsx']) assert.match(read(file), /<MicCell draftKey=\{[^}]+\} size="small" hideWithoutText/, `${file}: the same cell, small`);
  const line = read('src/ui/tasks/LineExtras.tsx'); // the field's + (its file pick) – the × of a take (04.12.2026: the quest mode's mark went)
  assert.doesNotMatch(line, /<PlusCancel mark/);
  assert.match(line, /<PlusCancel class="task-input-plus"[^>]*cancel=\{props\.mic\.cancel\}/);
  assert.match(read('src/ui/tasks/TaskInput.tsx'), /<LinePlus line=\{line\} mic=\{mic\}/);
  assert.match(read('src/ui/tasks/use-dictation.ts'), /cancel: takeCancel\(key\),/);
});

test('the mic keeps the field focused and passes its caret; starting and transcribing take the same slot; every mic says the speech model loads', () => {
  const mic = read('src/ui/lib/field/MicCell.tsx');
  assert.match(mic, /onMouseDown=\{\(event\) => event\.preventDefault\(\)\}/);
  assert.match(mic, /dictationStarting\.value === key/);
  assert.match(mic, /const loading = waitsForSpeechModel\(note\);\n  if \(props\.hideWithoutText && note && !loading\) return null;/, 'a small cell too stays while the speech model downloads');
  assert.match(mic, /title=\{note \?\? label\} disabled=\{props\.disabled \|\| loading\}/, 'while the speech model downloads every mic waits (its title says so)');
  assert.doesNotMatch(read('src/ui/chat/Composer.tsx'), /SpeechMarks|SpeechChips/, 'dictation inserts plain text: no unsure-word marks or chips');
});

test('the AudioWorklet tap is its own bundle next to index.html (the CSP allows it as self)', () => {
  const build = read('scripts/build.mjs');
  // output() is app/ui in the regular build (the iPhone Store build alone writes its own folder).
  assert.match(build, /const uiOutput = iosStore \? 'app\/ios-store-ui' : 'app\/ui';/);
  assert.match(build, /entryPoints: \['src\/ui\/lib\/pcm-worklet\.ts'\], outfile: output\('pcm-worklet\.js'\)/);
  assert.match(read('src/ui/lib/pcm-worklet.ts'), /export const PCM_TAP_MODULE = 'pcm-worklet\.js';/);
  assert.match(read('src/ui/lib/dictation.ts'), /\{ sampleRate: PCM_RATE, blockMs: BLOCK_MS, plain: true, watched: true \}/, 'dictation asks for 16 kHz, plain (no call processing), and watches that it hears');
});

test('B-082: a take goes in with its marks hidden; unheard recordings stay as chips or toasts with "Transcribe again"', () => {
  const voice = read('src/ui/chat/composer/voice.ts');
  assert.match(voice, /insertMarked\(draft\.text, draft\.marks, at, said, file\)/, 'the text plain, its marks beside it');
  assert.doesNotMatch(voice, /wrapDictation/, 'no inline ⟦Diktat⟧ tags in the draft');
  assert.match(voice, /export async function retryTake\(/);
  assert.match(read('src/ui/chat/Attachments.tsx'), /label="Transcribe again"/);
  assert.match(read('src/ui/chat/Attachments.tsx'), /rpc\.call\('voice\.retranscribe', \{ messageId \}\)/);
  assert.match(read('src/ui/chat/MessageItem.tsx'), /<AttachmentList [^>]*message=\{human \? message : undefined\}/);
  assert.match(read('src/ui/tasks/use-dictation.ts'), /offerRetry\(kept, append, outcome\.error, key\)/);
  assert.doesNotMatch(read('src/ui/lib/dictation.ts'), /MAX_BYTES/, 'no silent cut at 10 min');
});

test('B-082 review: a held piece uploaded while its take still runs lands once, as the uploaded file; a field keeps its words', () => {
  const voice = read('src/ui/chat/composer/voice.ts');
  const held = read('src/ui/chat/composer/held-takes.ts');
  assert.match(held, /if \(busy\(owner\)\) \{ uploadedHeld\.set\(held\.key, attachment\); return false; \}/, 'remembered for the take that is still finishing: no second chip while it runs, and its bytes stay until then');
  assert.match(voice, /\(result\.kept \?\? \[\]\)\.map\(uploadedChip\)\.filter\(/, 'dictateIntoDraft swaps in the upload and skips a chip already there');
  assert.match(held, /heldFields\.set\(heldKey\(attachment\.fileId\) as string, \{ onText, \.\.\.\(key \? \{ key \} : \{\}\) \}\)/, "the Tasks page's held piece still gives its words to the field");
  const chips = read('src/ui/chat/Attachments.tsx');
  assert.equal((chips.match(/<span class="icon-button small"><Spinner size=\{14\} label="Transcribing" \/><\/span>/g) ?? []).length, 1, 'the spinner takes the button\'s size: nothing moves on click');
  assert.equal((chips.match(/<HearAgain hear=/g) ?? []).length, 2, 'a sent recording and a draft chip share that button');
  assert.match(chips, /useEffect\(\(\) => \(\) => \{ if \(playing\.peek\(\) === attachment\.fileId\) togglePlay/, 'a chip that goes stops its recording');
});

test('feedback 08604667: a take being transcribed can be cancelled (since FCMWNSOZ by the + turned ×); its late text is dropped', () => {
  const voice = read('src/ui/chat/composer/voice.ts');
  assert.match(voice, /if \(transcribing\.value\.has\(key\)\) return \{ label: 'Cancel transcription', run: \(\) => \{ if \(ticket && awaited\.get\(key\) === ticket\) cancelTranscribing\(key\); \} \};/, 'only the take the × was drawn for');
  assert.match(voice, /export function cancelTranscribing\(conversationId: string\): void \{/);
  assert.match(voice, /const how = ended\(\);\n    if \(how\) return await endedEarly\(how, heard, author, recording, chatRef\);/, 'the text that comes after a cancel goes nowhere; Send leaves the draft (take-outcome.ts endedEarly: failed)');
});
