// One message. Agent: byline (avatar + name → agent view), body, small time below. The caller's own words:
// right-aligned bubble without a name. Another human's words (a colleague) sit on the left like an agent's,
// with name and round avatar (→ their page); a plugin's with its icon, title and mark (PluginByline.tsx). An older task card is the task's live chip (TaskChip, rebuild tasks P6); quiet
// status lines through StatusGroup (collapsible bursts; B-080: a task's line – "Done: …", "Mara took: …" – opens that task
// (tasks/jump.ts openTask), same text and time). A silent message an agent chose folds behind its first sentence
// (SilentFold.tsx); one marked finished begins with our own sign (FinishedSign.tsx); one of only emojis is drawn bigger.
// Failed/stopped messages show
// their short error and Retry. A person's line kept whole in a task's thread (a status line with details.quote) is a
// quoted block of its own (KeptLine.tsx); the line about a turn the app kept stopping in has its button (HeldLine.tsx).
// The meta row every message reserves holds the markers (important, silent, Ultra, scheduled, voice, from a
// messenger), the time and "edited"/"imported" – nothing moves on hover. The time's
// title names what an agent's answer was written on (B-083: the model and effort the turn ended on, and its temperature).
// 13.11.2026: only real messages are here – who works shows in the work view above the composer (WorkView.tsx); a row an
// older version left (meta.live / meta.lines, a stopped or streaming state) renders as its body.
// Right-click (long press) opens the message's menu (MessageActions.tsx: Copy selection, Edit,
// Delete); Edit swaps the body for the inline editor; a finger's long press selects text natively (FCMWSYY3). F30: the meta row
// also holds Copy and Reply as two small icons (MessageTools) – after the time on the left, before the markers in the own
// bubble, so the time keeps its edge. A reply shows its quote line above the body (ReplyQuote).
// 16.11.2026: a key still in the text shows masked, with one quiet line under it – Show/Hide and Save as secret
// (KeysLine, message-keys.ts).
// Owner 24.11.2026 (task_3x012n3a): the own bubble's meta row ends with its ticks (Receipt.tsx; the list passes them).
// Rebuild tasks P4: a line in a task's room about one of its parts (Message.taskId) shows that part's title by its author.
// Einfach-Runde 29.11.2026: a line on its way (state 'sending', chat/pending-sends.ts) is an ordinary message of the list –
// drawn here as the own bubble as it will stand, with the clock (Receipt.tsx) and no menu, no actions: a key in its
// text shows masked, its files as names, and while a take is still transcribed its typed text and the words heard so far.
// Wish 18.12.2026: a voice message (message-rows.ts spokenFile) is its player with the words folded below (VoiceWords.tsx).
// 2.1.114: the recordings of a line dictated into the field stay out of its files; its microphone mark shows them (takesOf).
// Owns: message chrome. Never: renders untrusted HTML itself (MessageBody sanitizes).

import { memo } from 'preact/compat';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { messageLevel, type Message } from '../../shared/model/chat.ts';
import { isAgentNotice } from '../../shared/model/message-changes.ts';
import { fullQuestion } from '../../shared/model/ask-view.ts';
import { heldOf } from '../../shared/model/held-turn.ts';
import { AgentAvatar, Icon, IconButton } from '../lib/ui.tsx';
import { agentMap, agentName, models, roomOf } from '../lib/store.ts';
import { taskViews } from '../lib/task-map.ts';
import { personLabel, taskTitle } from '../lib/chat-naming.ts';
import { pluginBy } from '../lib/plugin-author.ts';
import { go } from '../lib/router.ts';
import { fullDate, plainPreview, time } from '../lib/format.ts';
import { modelShortName } from '../lib/model-name.ts';
import { rpc } from '../lib/rpc.ts';
import { toastError } from '../lib/toasts.ts';
import { messageSide } from '../team/people-model.ts';
import { MessageBody } from '../blocks/MessageBody.tsx';
import { asks, emojiCount, finishedWords, isFinished, isNote } from '../../shared/text/chat-marks.ts';
import { FinishedSign } from './FinishedSign.tsx';
import { SilentFold } from './SilentFold.tsx';
import { TaskChip } from '../tasks/TaskChip.tsx';
import { Inline } from '../blocks/markdown.tsx';
import { openTask } from '../tasks/jump.ts';
import { menuOfTask } from '../tasks/task-menu.ts';
import { TodoLine } from '../tasks/TodoLine.tsx';
import { AttachmentList } from './Attachments.tsx';
import { SecretAttachments } from './SecretAttachments.tsx';
import { InlineEdit, MessageTools, messageMenu } from './MessageActions.tsx';
import { useContextMenu } from '../lib/context-menu.tsx';
import type { MenuOpen } from '../lib/context-menu.tsx';
import type { MenuSection } from '../lib/popover.tsx';
import { PluginByline } from './PluginByline.tsx';
import { ReplyQuote } from './ReplyQuote.tsx';
import { statusText } from './status-text.ts';
import { burstView, isWaitLine, quoteOf, spokenFile, takesOf } from './message-rows.ts';
import { KeptLine } from './KeptLine.tsx';
import { HeldLine } from './HeldLine.tsx';
import { VoiceWords } from './VoiceWords.tsx';
import { temperatureTitle } from './live-text.ts';
import { canSaveFrom, keysIn, keysLine, maskedBody, saveAsSecret } from './message-keys.ts';
import { ReceiptMark } from './Receipt.tsx';
import type { Receipt } from './receipts.ts';
import { pendingOf, sendingText } from './pending-sends.ts';
import { modelLimitOf, modelLimitTitle, modelMissedOf, sizeLine } from './model-limit.ts';
import { biggerModels } from '../lib/model-fit.ts';
import { AgentModelPicker } from '../team/AgentModelPicker.tsx';
import { can } from '../lib/session.ts';

/** A link that comes right back is not worth a line. */
const LINK_GONE_MS = 3000;

/** A finished sign draws its check only while its message is this new, not each time the chat is opened. */
const SIGN_DRAWN_MS = 4000;

function Failure(props: { message: Message; superseded?: boolean }) {
  const { message } = props;
  const [busy, setBusy] = useState(false);
  const retry = async () => {
    setBusy(true);
    try { await rpc.call('messages.retry', { messageId: message.id }); } catch (error) { toastError(error, 'Retry failed'); } finally { setBusy(false); }
  };
  const required = modelLimitOf(message);
  const agent = required ? agentMap.value.get(message.authorId) : undefined;
  const canChoose = agent && can('models.setPolicy');
  // 3.4.60: why the chosen model did not run, when that is the news; the button names the model once one is picked
  const missed = modelMissedOf(message);
  const pin = agent?.modelPolicy?.pin;
  const chosen = pin && pin !== 'auto' && pin !== message.meta.modelContextRejected ? modelShortName(pin) : undefined;
  // the picker's own list (biggerModels, the catalog's word until it is opened): none big enough → the card sends to Settings instead
  const bigger = required ? biggerModels(models.value, required, message.meta.modelContextRejected).length > 0 : true;
  const size = sizeLine(message, models.value);
  const stale = props.superseded && !bigger; // a newer card failed the same way and nothing bigger exists: Retry would fail again
  if (required) return (
    <div class="message-failure model-limit state-failed">
      <div role="status">
        <strong><Icon name="warning-circle" size={14} />{modelLimitTitle(message)}</strong>
        {size && <div>{size}</div>}
        {missed && <div>{missed}</div>}
        <div>{canChoose ? (bigger ? `Pick ${missed ? 'another' : 'a bigger'} model – Autark retries with it.` : 'No connected model is big enough.') : 'Ask for a bigger model, then press Retry.'}</div>
      </div>
      <div class="model-limit-actions">
        {canChoose && bigger && <AgentModelPicker agent={agent} required={required} rejected={message.meta.modelContextRejected} failed={message.id} label={chosen ?? 'Choose model'} className="button secondary small model-limit-pick" onPicked={() => void retry()} />}
        {canChoose && !bigger && <button type="button" class="button secondary small model-limit-pick" onClick={() => go.settings('models')}>Add a bigger model</button>}
        <button type="button" class="text-button" disabled={busy || stale} title={stale ? 'A newer try failed the same way. Add a bigger model first.' : undefined} onClick={() => void retry()}>Retry</button>
      </div>
      {message.meta.error && <details><summary>Details</summary>{message.meta.error}</details>}
    </div>
  );
  return (
    <div class={`message-failure state-${message.state}`} role="status">
      <Icon name={message.state === 'failed' ? 'warning-circle' : 'stop'} size={14} />
      <span>{message.meta.error ?? (message.state === 'failed' ? 'Failed' : 'Stopped')}</span>
      <button type="button" class="text-button" disabled={busy} onClick={() => void retry()}>Retry</button>
    </div>
  );
}

function Actions(props: { message: Message; own: boolean; menu: (open: MenuOpen) => MenuSection[]; receipt?: Receipt; takes?: { count: number; open: boolean; toggle: () => void } }) {
  const { message, takes } = props;
  const warmth = temperatureTitle(message.meta.temperature); // B-083
  const via = message.meta.model ? ` · ${message.meta.model}${message.meta.effort ? ` ${message.meta.effort}` : ''}${warmth ? ` · ${warmth}` : ''}` : '';
  const level = messageLevel(message);
  return (
    <div class="message-actions">
      {props.own && <MessageTools message={message} menu={props.menu} />}
      {level === 'important' && <span class="important-marker" title="Important"><Icon name="exclamation-mark" size={12} /></span>}
      {level === 'silent' && !message.meta.call && taskViews.value.get(message.taskId ?? '')?.messageId !== message.id /* a to-do's line: its own notice rang */ && <Icon name="bell-slash" size={12} class="silent-marker" title="Silent" />}
      {message.meta.ultra === true && <Icon name="lightning" size={12} class="ultra-marker" title="Ultra suggested" />}
      {message.meta.via === 'schedule' && <Icon name="clock" size={12} title="Scheduled" />}
      {takes?.count ? <IconButton icon="microphone" label={`${takes.open ? 'Hide' : 'Show'} ${takes.count > 1 ? 'recordings' : 'recording'}`} size="small" iconSize={12} class="message-takes" aria-expanded={takes.open} onClick={takes.toggle} />
        : message.meta.via === 'voice' && <Icon name={message.meta.call ? 'phone' : 'microphone'} size={12} title={message.meta.call ? `Said in the call · ${message.meta.call.name}` : 'Voice'} />}
      <time class="tabular" dateTime={new Date(message.createdAt).toISOString()} title={`${fullDate(message.createdAt)}${via}`}>{time(message.createdAt)}</time>
      {message.editedAt !== undefined && <span class="edited-marker" title={`Edited ${fullDate(message.editedAt)}`}>edited</span>}
      {message.meta.imported === true && <span class="edited-marker" title="Imported from a chat folder (another device or an export)">imported</span>}
      {props.own && props.receipt && <ReceiptMark state={props.receipt} />}
      {!props.own && <MessageTools message={message} menu={props.menu} />}
    </div>
  );
}

/** The quiet line under a text with keys: Show/Hide (one fixed cell) and Save as secret. */
function KeysLine(props: { message: Message; count: number; shown: boolean; onShow: (shown: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const save = async () => { setBusy(true); await saveAsSecret(props.message); setBusy(false); };
  return (
    <div class="message-keys">
      <Icon name="key" size={12} />
      <span>{keysLine(props.count)}</span>
      <button type="button" class="text-button message-keys-show" onClick={() => props.onShow(!props.shown)}>{props.shown ? 'Hide' : 'Show'}</button>
      {canSaveFrom(props.message) && <button type="button" class="text-button" disabled={busy} onClick={() => void save()}>Save as secret</button>}
    </div>
  );
}

/** A file or a voice message needs a link: said once the link has been away for a moment, gone as soon as it stands. */
function WaitsForLink() {
  const away = rpc.status.value !== 'open';
  const [said, setSaid] = useState(false);
  useEffect(() => {
    if (!away) { setSaid(false); return; }
    const timer = setTimeout(() => setSaid(true), LINK_GONE_MS);
    return () => clearTimeout(timer);
  }, [away]);
  return away && said ? <span class="pending-note">Will be sent when you two are connected.</span> : null;
}

/** A line on its way: the own bubble with a clock. Sent while dictating it shows the typed text and the words heard so far ("Transcribing…"). */
function SendingLine(props: { message: Message }) {
  const { message } = props;
  const pending = pendingOf(message);
  const body = sendingText(message);
  const text = maskedBody(body, keysIn({ kind: 'text', body }));
  const transcribing = pending === 'transcribing';
  const spoken = spokenFile(message);
  const words = text ? <div class="md pending-text">{text}</div> : null;
  const takes = takesOf(message);
  const files = message.attachments.filter((file) => !takes.includes(file));
  return (
    <article class={`message human pending-line state-${pending ?? 'sending'}`} data-message-id={message.id} data-pending-id={message.id} aria-busy="true">
      <div class="message-content">
        {!spoken && words}
        {files.length > 0 && (
          <div class="pending-files">{files.map((file) => <span key={file.fileId} class="pending-file"><Icon name={file === spoken ? 'microphone' : 'paperclip'} size={12} />{file === spoken ? 'Voice message' : file.name}</span>)}</div>
        )}
        {spoken && <VoiceWords text={text}>{words}</VoiceWords>}
        {!text && !message.attachments.length && <div class="pending-text muted">{transcribing ? 'Transcribing…' : ' '}</div>}
      </div>
      <div class="message-actions">
        {transcribing && (text || message.attachments.length > 0) && <span class="pending-note">Transcribing…</span>}
        {!transcribing && files.length > 0 && <WaitsForLink />}
        <time class="tabular" dateTime={new Date(message.createdAt).toISOString()}>{time(message.createdAt)}</time>
        <ReceiptMark state={pending ?? 'sending'} />
      </div>
    </article>
  );
}

function MessageItemInner(props: { message: Message; receipt?: Receipt; superseded?: boolean }) {
  const { message } = props;
  const [editing, setEditing] = useState(false);
  const build = (open: MenuOpen) => messageMenu(message, open, { edit: () => setEditing(true) });
  const menu = useContextMenu(build, { touchByButton: true }); // 17.11.2026: a finger's long press selects text natively; the menu is the "More" button
  const [shown, setShown] = useState(false); // a key in the text shows only when the person asks
  const [hearing, setHearing] = useState(false); // the takes' recordings show only when the person asks
  const takes = useMemo(() => takesOf(message), [message]);
  const listed = useMemo(() => (hearing || !takes.length ? message.attachments : message.attachments.filter((file) => !takes.includes(file))), [message, takes, hearing]);
  const keys = useMemo(() => keysIn(message), [message.body, message.kind]);
  const visible = useMemo(() => (keys.length && !shown ? { ...message, body: maskedBody(message.body, keys) } : message), [message, keys, shown]);
  if (message.state === 'sending') return <SendingLine message={message} />;
  if (message.kind === 'task') {
    return <div class="message task-message" data-message-id={message.id}>{message.taskId ? <TaskChip id={message.taskId} text={message.body} card /> : plainPreview(message.body, 160)}</div>;
  }
  if (message.kind === 'status') {
    if (heldOf(message)) return <HeldLine message={message} />;
    const quote = quoteOf(message); // a person's line kept whole in a task's thread
    return quote ? <KeptLine message={message} quote={quote} /> : <StatusGroup messages={[message]} />;
  }
  // The Start line Autark wrote in the person's name (meta.via 'start'): a small system line in the look of the status lines, never a bubble.
  if (message.meta.via === 'start' && message.kind === 'text') return <StatusGroup messages={[message]} />;
  const side = messageSide(message);
  const human = side === 'own'; // only the caller's own words are the right-hand bubble
  // Rebuild tasks P4: a part's line in its task's room (one log per task) shows the part's title by its author –
  // not a to-do's own line, which shows that title already: a plain one's heading (tasks/human.ts postAsk), an ask's question.
  const todo = message.taskId ? taskViews.value.get(message.taskId) : undefined;
  const titled = todo?.messageId === message.id && (!todo.widget || fullQuestion(todo) === todo.title);
  const part = message.taskId && message.taskId !== message.conversationId && !titled ? taskTitle(message.taskId) : undefined;
  const recording = spokenFile(message);
  const spoken = !!recording;

  const files = listed.length > 0 && <AttachmentList attachments={listed} conversationId={message.conversationId} message={human ? message : undefined} spoken={recording?.fileId} />;
  const finished = isFinished(message);
  const said = useMemo(() => (finished ? { ...visible, body: finishedWords(visible.body) } : visible), [visible, finished]);
  const emojis = useMemo(() => (finished ? 0 : emojiCount(message.body)), [message.body, finished]);
  const body = said.body ? <MessageBody message={said} /> : null;
  const fresh = finished && Date.now() - message.createdAt < SIGN_DRAWN_MS;
  const words = finished ? (body ? <div class="finished-line"><FinishedSign size={26} fresh={fresh} />{body}</div> : <FinishedSign size={48} fresh={fresh} />)
    : body && isNote(message) && !asks(message.body) ? <SilentFold id={message.id}>{body}</SilentFold> : body;
  // A person's or an outside contact's name opens their page, also when this device does not know them (task 1.1.9).
  const outside = message.authorKind === 'external';
  const plugin = pluginBy(message.authorId); // a program's line has its own byline
  const open = message.authorKind === 'agent' ? () => go.agent(message.authorId) : side === 'person' || outside ? () => go.person(message.authorId) : undefined;
  return (
    <article class={`message ${human ? 'human' : side === 'person' ? 'person' : 'agent'}${messageLevel(message) === 'important' ? ' important' : ''}`} data-message-id={message.id}
      {...(editing ? {} : menu)}>
      {!human && (
        <div class="message-author">
          {plugin ? <PluginByline authorId={message.authorId} plugin={plugin} /> : <>
            {open && <AgentAvatar agentId={message.authorId} size={26} onClick={open} />}
            {open
              ? <button type="button" class="author-name" onClick={open}>{message.authorKind === 'agent' ? agentName(message.authorId) : personLabel(message.authorId)}</button>
              : <span class="author-name">{agentName(message.authorId)}</span>}
          </>}
          {part && <span class="author-tag" title="The part of this task the line is about">{part}</span>}
        </div>
      )}
      <div class={`message-content${editing ? ' editing' : emojis ? ' emoji-only' : ''}`} data-emojis={emojis || undefined}>
        {message.replyTo && <ReplyQuote conversationId={message.conversationId} messageId={message.replyTo} />}
        {spoken && files}
        {editing ? <InlineEdit message={message} onDone={() => setEditing(false)} /> : spoken ? <VoiceWords text={visible.body}>{words}</VoiceWords> : words}
        {keys.length > 0 && !editing && <KeysLine message={message} count={keys.length} shown={shown} onShow={setShown} />}
        {!spoken && files}
        <SecretAttachments ids={message.meta.secrets} />
        <TodoLine message={message} />
      </div>
      {(message.state === 'failed' || message.state === 'stopped') && <Failure message={message} superseded={props.superseded} />}
      <Actions message={message} own={human} menu={build} receipt={props.receipt} takes={{ count: takes.length, open: hearing, toggle: () => setHearing(!hearing) }} />
    </article>
  );
}

export const MessageItem = memo(MessageItemInner);

/** B-080: the task a task_* status line is about (its details' taskId, else the message's own), undefined for any other line. */
function statusTaskId(message: Message): string | undefined {
  const status = message.meta.status;
  if (!status?.type.startsWith('task_')) return undefined;
  const id = status.details?.taskId;
  return typeof id === 'string' && id ? id : message.taskId;
}

/** One status line: a task's line is a button that opens the task (same text and time, nothing moves), any other a quiet row – also
 * one whose task is this chat already (22.12.2026: it led nowhere); a part's has the part's menu on right click or long press. */
function StatusLineRow(props: { message: Message; text: string }) {
  const { message } = props;
  const taskId = statusTaskId(message);
  const details = message.meta.status?.details;
  const whole = message.meta.via === 'start' || details?.standIn === true || details?.noModel !== undefined; // 2.1.112: which model answers and why, or what to do so that one can
  const kind = `status-line nested${isWaitLine(message) ? ' waiting' : ''}${whole ? ' whole' : ''}`; // a row of its burst (StatusGroup); these lines wrap instead of being cut off
  // In a task's own thread – the line is about the task whose id its chat has – an agent's change line names who made it (the line carries no "(by …)" of its own then).
  const who = message.meta.status?.details?.taskId === message.conversationId && message.authorKind === 'agent' ? agentName(message.authorId) : '';
  const parts = <><span>{who ? `${who} · ${props.text}` : props.text}</span><time class="tabular">{time(message.createdAt)}</time></>;
  const task = taskId ? taskViews.value.get(taskId) : undefined;
  const here = task !== undefined && roomOf(task) === message.conversationId;
  const menu = useContextMenu(() => (task ? menuOfTask(task) : []));
  const row = !taskId || here ? <div class={kind} data-message-id={message.id} {...(here && taskId !== message.conversationId ? menu : {})}>{parts}</div>
    : <button type="button" class={`${kind} open`} data-message-id={message.id} title="Open the task" onClick={() => openTask(taskId)}>{parts}</button>;
  const proof = message.meta.status?.details?.proof as { label: string; ref?: string } | undefined; // a finished task's line (runtime/tasks/lifecycle.ts)
  if (!proof?.ref) return row;
  return <div class="status-proof">{row}<Inline text={`[${proof.label.replace(/[[\]]/g, '')}](<${proof.ref}>)`} /></div>;
}

/** Consecutive status lines: earlier lines fold in place. C6: notices for agents are left out. */
export function StatusGroup(props: { messages: Message[] }) {
  const [open, setOpen] = useState(false);
  const list = props.messages.filter((message) => !isAgentNotice(message));
  if (!list.length) return null;
  const last = list[list.length - 1];
  const byId = new Map(list.map((message) => [message.id, message]));
  const row = (message: Message) => <StatusLineRow key={message.id} message={message} text={statusText(message)} />; // a cut-off call in the run line's words (status-text.ts)
  const fold = (key: string, expanded: boolean, label: string) => (
    <button key={key} type="button" class="status-line toggle" aria-expanded={expanded} onClick={() => setOpen(!expanded)}>
      <Icon name={expanded ? 'caret-down' : 'caret-right'} size={11} />
      <span>{label}</span>
    </button>
  );
  const updates = (count: number) => `${count} earlier ${count === 1 ? 'update' : 'updates'}`;
  return (
    <div class="status-group" data-message-id={last.id}>
      {burstView(list, open).map((item) => (item.kind === 'line' ? row(byId.get(item.id)!)
        : item.kind === 'earlier' ? fold('earlier', false, updates(item.count)) : fold('hide', true, `Hide ${updates(item.count)}`)))}
    </div>
  );
}
