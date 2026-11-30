// The Tasks page's one field (owner 19.11.2026: "nur diese eine Eingabezeile … dort kann man einfach reinsprechen"; rebuild
// tasks P5, plan §2.4, 30.11.2026: "What should be done?"): type or dictate; as the person types, every time phrase
// (shared/text/when.ts findTimes, in the person's zone) is marked blue in place – a mirror behind the field draws the
// marks, the field's own text stays the person's. Under it one row of chips that is always there (nothing moves): who
// gets it (the receiver chip – RecipientMenu.tsx: the person's assistant by default, "Only me", an agent, a team, a
// colleague), the task the new ones become parts of while a task with parts is open (its × makes them tasks of their
// own), the files its + added (LineExtras.tsx), the used time (a single phrase with a clock time is used at once, its ×
// drops it; a day alone or two phrases wait for a click – owner 20.11.2026: "morgen … dass am Freitag"), and a hint. Enter
// gives the line – each non-empty line its own task (Shift+Enter: a new line; dictation stays one line and the assistant
// splits it); a click into a calendar slot gives it at that time (submitLine with `slotAt`). After "+" in the quest column
// the line names a new task with parts the person leads. Inside a task the same field is its room's line ("Write in this
// task…", chat/TaskThread.tsx).
// Einfach-Runde 29.11.2026: one task door – Enter sends the raw text and the person's choice to tasks.addLine (the runtime
// makes the tasks); the marks shown here come from the same shared rule (shared/model/task-line.ts).
// Owns: the field's markup and its submit. Never: decides who does what (the receiver does) or makes the tasks itself.

import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Task } from '../../shared/model/tasks.ts';
import { findTimes, type TimePhrase } from '../../shared/text/when.ts';
import { dayZone } from '../lib/day-store.ts';
import { isMobile, todoClock } from '../lib/store.ts';
import { pushToast } from '../lib/toasts.ts';
import { Icon, IconButton, Spinner } from '../lib/ui.tsx';
import { fitHeight } from '../lib/field/auto-height.ts';
import { MicCell } from '../lib/field/MicCell.tsx';
import { drop, phraseKey, pick, usedPhrase } from '../../shared/model/task-line.ts';
import { lineHint } from './input-model.ts';
import { FileChips, LinePlus } from './LineExtras.tsx';
import { addQuest, sendLine } from './page-actions.ts';
import { doerOf, isMine, questHue } from './page-model.ts';
import { clearLine, lineOf, openDetail, type PageScope } from './page-state.ts';
import { ReceiverChip, receiverOf } from './RecipientMenu.tsx';
import { useFieldDictation } from './use-dictation.ts';
import { joinSaid, phraseText } from './when-text.ts';
import { doerName } from './WorkRow.tsx';

/** Gives the line's tasks (into `quest`; at `slotAt` for a calendar click). True when every line was given. */
export async function submitLine(scope: PageScope, quest?: string, slotAt?: number): Promise<boolean> {
  const line = lineOf(scope);
  const text = line.text.peek();
  if (line.questMode.peek()) {
    const title = text.trim();
    if (!title) return false;
    const made = await addQuest(title);
    if (!made) return false;
    line.text.value = '';
    line.questMode.value = false;
    openDetail(scope, made.id);
    return true;
  }
  if (!text.trim() && !line.files.peek().length) return false;
  const { target, onlyMe } = receiverOf(line);
  const sent = await sendLine(text, line.choice.peek(), { ...(quest ? { quest } : {}), ...(target ? { target } : {}), private: onlyMe, files: line.files.peek() }, slotAt);
  if (!sent) return false; // the call failed whole: the line stays as it was
  const given = sent.tasks.find((task) => !isMine(task));
  if (given) pushToast({ title: `${sent.tasks.length > 1 ? `${sent.tasks.length} tasks` : 'Task'} → ${doerName(doerOf(given))}` }, 3000);
  clearLine(line);
  if (sent.failed.length) line.text.value = sent.failed.join('\n'); // what did not stand stays to try again
  return !sent.failed.length;
}

/** The typed text in pieces, the found phrases marked (`used` the one that counts). */
function Marks(props: { text: string; phrases: readonly TimePhrase[]; used: TimePhrase | undefined; mirror: { current: HTMLDivElement | null } }) {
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

export function TaskInput(props: { scope: PageScope; quest?: Task; onLeaveQuest?: () => void }) {
  const line = lineOf(props.scope);
  const text = line.text.value;
  const questMode = line.questMode.value;
  const [busy, setBusy] = useState(false);
  const [uploads, setUploads] = useState(0);
  const field = useRef<HTMLTextAreaElement>(null);
  const mirror = useRef<HTMLDivElement>(null);
  const micKey = `tasks:${props.scope}`;
  const mic = useFieldDictation(micKey, (said) => { line.text.value = joinSaid(line.text.peek(), said); });
  const now = todoClock.value;
  const zone = dayZone.value;
  const phrases = questMode ? [] : findTimes(text, Date.now(), zone);
  const used = usedPhrase(phrases, line.choice.value);
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    line.field.current = el;
    fitHeight(el, 160);
  }, [text]);

  const submit = async () => {
    if (busy || uploads > 0) return;
    const said = await mic.settle();
    if (said) line.text.value = joinSaid(line.text.peek(), said);
    setBusy(true);
    await submitLine(props.scope, props.quest?.id);
    setBusy(false);
    field.current?.focus();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (mic.cancel) mic.cancel.run();
      else if (questMode) line.questMode.value = false;
      else clearLine(line);
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && !isMobile.value) { event.preventDefault(); void submit(); }
  };
  const has = text.trim().length > 0 || (!questMode && line.files.value.length > 0);
  const placeholder = mic.active ? 'Listening…' : questMode ? 'Name a goal – e.g. Tax return 2026' : 'What should be done?';
  return (
    <form class={`task-input${questMode ? ' quest-mode' : ''}`} onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <div class="task-input-row">
        {busy ? <span class="task-input-plus" aria-hidden="true"><Spinner size={14} /></span>
          : <LinePlus line={line} mic={mic} field={field} questMode={questMode} onBusy={(delta) => setUploads((count) => count + delta)} />}
        <div class="task-input-box">
          <Marks text={text} phrases={phrases} used={used} mirror={mirror} />
          <textarea ref={field} class="task-input-field" rows={1} value={text} maxLength={4000} disabled={busy} placeholder={placeholder}
            aria-label={questMode ? 'New task with parts' : 'New task'}
            onInput={(event) => { line.text.value = (event.currentTarget as HTMLTextAreaElement).value; }}
            onScroll={(event) => { if (mirror.current) mirror.current.scrollTop = (event.currentTarget as HTMLTextAreaElement).scrollTop; }}
            onKeyDown={onKeyDown} />
        </div>
        <MicCell draftKey={micKey} size="small" hideWithoutText disabled={busy} onToggle={() => void mic.toggle()} />
        <IconButton icon="arrow-up" size="small" label={questMode ? 'Start task' : 'Give'} type="submit" class="task-input-go"
          disabled={busy || uploads > 0 || (!has && !mic.active && !mic.transcribing)} />
      </div>
      <div class="task-input-chips">
        {!questMode && <ReceiverChip line={line} timed={Boolean(used)} />}
        {props.quest && !questMode && (
          <span class="task-chip quest" title={`A part of ${props.quest.title}`} style={{ '--qc': `var(--wf-c${questHue(props.quest.id)})` }}>
            <span class="task-dot" aria-hidden="true" /><span class="task-chip-text" title={`A part of ${props.quest.title}`}>In {props.quest.title}</span>
            <button type="button" class="task-chip-x" aria-label="Not a part of this task" title="Not a part of this task" onClick={props.onLeaveQuest}>×</button>
          </span>
        )}
        {!questMode && <FileChips line={line} busy={uploads} />}
        {used && (
          <span class="task-chip when">
            <Icon name="bell" size={13} />{phraseText(used, now, zone)}
            <button type="button" class="task-chip-x" aria-label="Remove the time" title="Remove the time" onClick={() => { line.choice.value = drop(line.choice.peek(), used); }}>×</button>
          </span>
        )}
        {phrases.filter((phrase) => phrase !== used).map((phrase) => (
          <button key={phraseKey(phrase) + phrase.start} type="button" class="task-chip open" title="Use this time"
            onClick={() => { line.choice.value = pick(line.choice.peek(), phrase); }}>
            {phraseText(phrase, now, zone)}
          </button>
        ))}
        <span class="task-input-hint">{questMode ? 'Enter starts the task · Esc leaves' : lineHint(text, phrases, used)}</span>
      </div>
    </form>
  );
}
