// The Tasks page's one field ("What should be done?"): type or dictate; every time phrase (shared/text/when.ts findTimes,
// in the person's zone) is marked in place. Under it the files its + added and the used time (a single phrase with a clock
// time is used at once, its × drops it; a day alone or two phrases wait for a click). Nothing to choose about who gets it:
// the runtime places each line (tasks/quick.ts); a line that went to someone else says so under the field. Enter gives the
// line (Shift+Enter: a new line, each its own task). A picture pasted into the field (Ctrl+V, the phone keyboard's clipboard row:
// pwa/keyboard-paste.ts) or files dropped on it go with the line like the +'s files (22.12.2026; until then only the + took files).
// Owns: the field's markup and its submit. Never: decides who does what or makes the tasks itself.

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { LINE_TEXT_MAX } from '../../shared/model/task-center.ts';
import { choiceAfter, choiceAfterEdit, drop, NO_CHOICE, pick, timesOf, usedPhrase, type KeyedPhrase } from '../../shared/model/task-line.ts';
import { dayZone } from '../lib/day-store.ts';
import { fitHeight } from '../lib/field/auto-height.ts';
import { holdField } from '../chat/composer/take-targets.ts';
import { MicCell } from '../lib/field/MicCell.tsx';
import { agentName, isMobile, todoClock } from '../lib/store.ts';
import { Icon, IconButton, Spinner } from '../lib/ui.tsx';
import { addLineFiles, FileChips, LinePlus } from './LineExtras.tsx';
import { dropLineTakes, lineSounds } from './line-takes.ts';
import { activeLineSync, queueLine } from './line-sync.ts';
import { sendLine } from './page-actions.ts';
import { isMine } from '../../shared/model/person-lists.ts';
import { clearLine, lineOf, micKey, type PageScope } from './page-state.ts';
import { useFieldDictation } from './use-dictation.ts';
import { joinSaid, phraseText } from './when-text.ts';

/** The typed text in pieces, the found phrases marked (`used` the one that counts). */
function Marks(props: { text: string; phrases: readonly KeyedPhrase[]; used: KeyedPhrase | undefined; mirror: { current: HTMLDivElement | null } }) {
  const parts = [];
  let at = 0;
  for (const phrase of props.phrases) {
    if (phrase.start > at) parts.push(props.text.slice(at, phrase.start));
    parts.push(<mark key={phrase.start} class={phrase === props.used ? 'used' : ''}>{props.text.slice(phrase.start, phrase.end)}</mark>);
    at = phrase.end;
  }
  parts.push(`${props.text.slice(at)}​`); // a trailing newline still takes its line in the mirror
  return <div ref={props.mirror} class="task-input-mirror" aria-hidden="true">{parts}</div>;
}

export function TaskInput(props: { scope: PageScope }) {
  const line = lineOf(props.scope);
  const text = line.text.value;
  const [busy, setBusy] = useState(false);
  const [uploads, setUploads] = useState(0);
  const [given, setGiven] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const mirror = useRef<HTMLDivElement>(null);
  const key = micKey(props.scope);
  const mic = useFieldDictation(key, (said) => { line.text.value = joinSaid(line.text.peek(), said); });
  const now = todoClock.value;
  const zone = dayZone.value;
  const phrases = timesOf(text, Date.now(), zone);
  const used = usedPhrase(phrases, line.choice.value);
  useEffect(() => (field.current ? holdField(key, field.current) : undefined), [key]); // a take's better words leave its caret alone
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    line.field.current = el;
    fitHeight(el, 160);
  }, [text]);

  const submit = async () => {
    if (busy || uploads > 0 || line.giving.peek()) return;
    const owner = activeLineSync();
    line.giving.value = true; // claimed before the dictated words are awaited: a second Give meanwhile would send the line twice
    try {
      if (!await give(owner)) return;
    } finally { if (owner === activeLineSync()) line.giving.value = false; setBusy(false); }
    field.current?.focus();
  };
  /** False: there was nothing to give. */
  const give = async (owner: ReturnType<typeof activeLineSync>): Promise<boolean> => {
    const said = await mic.settle();
    if (owner !== activeLineSync()) return false;
    if (said) line.text.value = joinSaid(line.text.peek(), said);
    if (!line.text.peek().trim() && !line.files.peek().length) return false;
    setBusy(true);
    const [given0, files0, choice0] = [line.text.peek(), line.files.peek(), line.choice.peek()];
    const sound = await lineSounds(given0);
    if (owner !== activeLineSync()) return false;
    if (await queueLine(given0, files0, sound, choice0)) { setGiven(''); return true; }
    if (owner !== activeLineSync()) return false;
    const sent = await sendLine(given0, choice0, [...files0, ...sound.files], sound.marks,
      async (id) => owner === activeLineSync() && queueLine(given0, files0, sound, choice0, id));
    if (owner !== activeLineSync()) return false;
    if (sent === 'waits') { setGiven(''); return true; }
    if (owner && (!sent || sent.failed.length) && (line.text.peek() !== given0 || line.files.peek() !== files0)) {
      // The pane already holds another task. Even a failed text row would steal its files as the first row.
      await owner.park(given0, choice0, sent?.failed ?? [given0]);
      if (owner === activeLineSync() && line.text.peek() === given0) {
        line.text.value = '';
        line.choice.value = NO_CHOICE;
      }
      return true;
    }
    if (sent) {
      if (!sent.keepFiles) dropLineTakes(given0);
      const others = sent.tasks.filter((task) => !isMine(task));
      setGiven(others.map((task) => `${task.title} → ${task.assigneeId ? agentName(task.assigneeId) : 'the team'}`).join(' · '));
      const [typed, files, choice] = [line.text.peek(), line.files.peek(), line.choice.peek()]; // a view switch may have let a new draft start meanwhile
      clearLine(line);
      line.text.value = [...sent.failed, ...(typed === given0 ? [] : [typed])].join('\n'); // what did not stand stays to try again, before the new words
      if (typed !== given0) line.choice.value = choice;
      else if (sent.failed.length) line.choice.value = choiceAfter(given0, sent.failed, choice, Date.now(), zone); // the retry keeps its time choice
      if (sent.keepFiles || files !== files0) line.files.value = files; // the first line failed: its files reached no task
    }
    return true;
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (mic.cancel) mic.cancel.run();
      else clearLine(line);
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && !isMobile.value) { event.preventDefault(); void submit(); }
  };
  const onBusy = (delta: number) => setUploads((count) => count + delta);
  // Files in the clipboard (a screenshot, a copied picture) go with the line; plain text pastes as text.
  const onPaste = (event: ClipboardEvent) => {
    const files = [...(event.clipboardData?.files ?? [])];
    if (files.length) { event.preventDefault(); addLineFiles(line, files); }
  };
  const onDrop = (event: DragEvent) => {
    setDragOver(false);
    const files = [...(event.dataTransfer?.files ?? [])];
    if (!files.length) return; // dragged text lands in the field as usual
    event.preventDefault();
    if (!busy) addLineFiles(line, files);
  };
  const has = text.trim().length > 0 || line.files.value.length > 0;
  return (
    <form class={`task-input${dragOver ? ' drag-over' : ''}`} onSubmit={(event) => { event.preventDefault(); void submit(); }}
      onDragOver={(event) => { if (event.dataTransfer?.types.includes('Files')) { event.preventDefault(); setDragOver(true); } }}
      onDragLeave={() => setDragOver(false)} onDrop={onDrop}>
      <div class="task-input-row">
        {busy ? <span class="task-input-plus" aria-hidden="true"><Spinner size={14} /></span>
          : <LinePlus line={line} mic={mic} onBusy={onBusy} />}
        <div class="task-input-box">
          <Marks text={text} phrases={phrases} used={used} mirror={mirror} />
          <textarea ref={field} class="task-input-field" rows={1} value={text} maxLength={LINE_TEXT_MAX} disabled={busy}
            placeholder={mic.active ? 'Listening…' : 'What should be done?'} aria-label="New task"
            onInput={(event) => {
              const value = (event.currentTarget as HTMLTextAreaElement).value;
              setGiven('');
              line.choice.value = choiceAfterEdit(line.text.peek(), value, line.choice.peek(), Date.now(), zone); // a pick follows its line
              line.text.value = value;
            }}
            onScroll={(event) => { if (mirror.current) mirror.current.scrollTop = (event.currentTarget as HTMLTextAreaElement).scrollTop; }}
            onKeyDown={onKeyDown} onPaste={onPaste} />
        </div>
        <MicCell draftKey={key} size="small" hideWithoutText disabled={busy} onToggle={() => void mic.toggle()} />
        <IconButton icon="arrow-up" size="small" label="Give" type="submit" class="task-input-go"
          disabled={busy || uploads > 0 || (!has && !mic.active && !mic.transcribing)} />
      </div>
      <div class="task-input-chips">
        <FileChips line={line} busy={uploads} again={mic.again} />
        {used && (
          <span class="task-chip when">
            <Icon name="bell" size={13} />{phraseText(used, now, zone)}
            <button type="button" class="task-chip-x" aria-label="Remove the time" title="Remove the time" onClick={() => { line.choice.value = drop(line.choice.peek(), used); }}>×</button>
          </span>
        )}
        {phrases.filter((phrase) => phrase !== used).map((phrase) => (
          <button key={phrase.key} type="button" class="task-chip open" title="Use this time"
            onClick={() => { line.choice.value = pick(line.choice.peek(), phrase); }}>
            {phraseText(phrase, now, zone)}
          </button>
        ))}
        {given && <span class="task-input-hint" role="status">{given}</span>}
      </div>
    </form>
  );
}
