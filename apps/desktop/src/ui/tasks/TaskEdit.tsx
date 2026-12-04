// The task's time chip in its details (Quests round 20.11.2026; review R2.6), which opens a small field under it (on the
// phone too): typed words go through the input line's rule (shared/text/when.ts findTimes, input-model.ts) – a single
// phrase with a clock time is used at once (blue, ×) and Enter sets it, a day alone or two phrases are offered outlined and
// one click sets that one; "No time" clears it.
// 04.12.2026: the title is renamed in a dialog (task-menu.ts renameTask) – no title edited in place any more.
// Owns: the time chip and its field. Never: the details' frame (TaskFacts.tsx) or the calls (page-actions.ts).

import { useRef, useState } from 'preact/hooks';
import type { Task } from '../../shared/model/tasks.ts';
import { findTimes, type TimePhrase } from '../../shared/text/when.ts';
import { dayZone } from '../lib/day-store.ts';
import { Button, Popover } from '../lib/ui.tsx';
import { NO_CHOICE, drop, usedPhrase } from '../../shared/model/task-line.ts';
import { timePatch } from './input-model.ts';
import { setTime } from './page-actions.ts';
import { phraseText, whenOf } from './when-text.ts';

function hintOf(text: string, phrases: readonly TimePhrase[], used: TimePhrase | undefined): string {
  if (!text.trim()) return 'Type a day or a time';
  if (used) return 'Enter sets it';
  if (phrases.length > 1) return 'Pick the time you mean';
  if (phrases.length === 1) return 'Click the day to use it';
  return 'No time found in it';
}

/** The small field under the time chip. */
function TimeField(props: { task: Task; onDone: () => void }) {
  const { task } = props;
  const [text, setText] = useState('');
  const [choice, setChoice] = useState(NO_CHOICE);
  const [busy, setBusy] = useState(false);
  const zone = dayZone.value;
  const now = Date.now();
  const phrases = findTimes(text, now, zone);
  const used = usedPhrase(phrases, choice);
  const save = async (phrase: TimePhrase | null) => {
    setBusy(true);
    const ok = await setTime(task, timePatch(task, phrase, zone));
    setBusy(false);
    if (ok) props.onDone();
  };
  return (
    <form class="time-field" onSubmit={(event) => { event.preventDefault(); if (used && !busy) void save(used); }}>
      <input class="input" type="text" value={text} maxLength={200} autoFocus disabled={busy} aria-label="New time"
        placeholder="Tomorrow 15:00 · Fri · /9:30"
        onInput={(event) => { setText((event.currentTarget as HTMLInputElement).value); }}
        onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); props.onDone(); } }} />
      <div class="time-field-chips">
        {used && (
          <span class="task-chip when">{phraseText(used, now, zone)}
            <button type="button" class="task-chip-x" aria-label="Not this time" title="Not this time" onClick={() => setChoice(drop(choice, used))}>×</button>
          </span>
        )}
        {phrases.filter((phrase) => phrase !== used).map((phrase) => (
          <button key={`${phrase.start}:${phrase.text}`} type="button" class="task-chip open" title="Set this time" disabled={busy} onClick={() => void save(phrase)}>
            {phraseText(phrase, now, zone)}
          </button>
        ))}
        <span class="task-input-hint">{hintOf(text, phrases, used)}</span>
      </div>
      <div class="w-actions">
        <Button type="submit" variant="primary" busy={busy} disabled={!used}>Set</Button>
        {task.at !== undefined && <Button type="button" variant="ghost" disabled={busy} onClick={() => void save(null)}>No time</Button>}
      </div>
    </form>
  );
}

/** The to-do's time as a chip; for a person's open to-do a click opens the time field under it. */
export function TimeChip(props: { task: Task; now: number; editable: boolean }) {
  const { task } = props;
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const when = whenOf(task, props.now, dayZone.value);
  const tone = `task-chip${when ? ` when${when.late ? ' late' : ''}` : ''}`;
  const text = when ? when.text : 'no time';
  if (!props.editable) return when ? <span class={tone}>{text}</span> : null;
  return (
    <>
      <button ref={ref} type="button" class={`${tone} time`} aria-haspopup="dialog" aria-expanded={open} title="Set the time" onClick={() => setOpen(!open)}>{text}</button>
      <Popover anchor={ref.current} open={open} onClose={() => setOpen(false)} placement="bottom-start" class="time-pop" label="Time" width={300}>
        <TimeField task={task} onDone={() => setOpen(false)} />
      </Popover>
    </>
  );
}
