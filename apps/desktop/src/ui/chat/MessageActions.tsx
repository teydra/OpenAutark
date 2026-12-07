// Message actions: the message's right-click (long-press) menu – B-080: first, for each attachment, "Open <name>" and
// (desktop) "Show <name> in folder"; then Reply, New task from this message (rebuild tasks P6: in place of the threads' Start
// thread – message-task.ts), Copy selection, Edit, Remember why…, Delete,
// each only where it applies – and the inline editor. Reply sets the composer's reply (draft.ts setReply) for a finished
// text message; Edit and Delete are offered for the caller's own text messages only, where this connection
// may call them. Edit opens the inline editor in place (Esc cancels, Ctrl+Enter or Save saves; the message
// then shows "edited"); Remember why… (own text messages) opens its one-field dialog (RememberWhy.tsx); Delete asks
// first, the runtime leaves a "Message deleted" tombstone.
// F30 (owner 16.11.2026: "man soll unten drunter ein Copy-Symbol haben", "antworten können … auf dem PC unten drunter
// Buttons"): the Copy button takes the whole message. The menu offers Copy selection only when text is selected
// inside the message. A finger's long press is the phone's own selection with its own copy bar (FCMWSYY3, owner 23.11.2026: no sheet of ours).
// MessageTools puts Copy and Reply into the message's meta row; message-tools.ts owns their eligibility.
// 16.11.2026: with a piece of the message marked, "Save as secret" stores it and puts its handle there (message-keys.ts).
// Owns: the menu entries, the meta row's two tools and the inline editor. Never: decides who may edit (the runtime
// refuses others' messages) or renders the message itself (MessageItem).

import { t } from '../lib/i18n.ts';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Message } from '../../shared/model/chat.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { personalText } from '../../shared/model/message-changes.ts';
import { confirm, IconButton, type MenuItem, type MenuSection } from '../lib/ui.tsx';
import { openContextMenu, type MenuOpen } from '../lib/context-menu.tsx';
import { useAutoHeight } from '../lib/field/auto-height.ts';
import { modKey } from '../lib/platform.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { pushToast, toastError } from '../lib/toasts.ts';
import { offersRemember } from './remember.ts';
import { rememberTarget } from './RememberWhy.tsx';
import { newTaskFrom } from './message-task.ts';
import { conversationMap } from '../lib/store.ts';
import { platform } from '../lib/platform.ts';
import { openAttachment, showAttachment } from './Attachments.tsx';
import { canReply, copyable, menuSelection, reply } from './message-tools.ts';
import { markedSecret, saveAsSecret } from './message-keys.ts';

/** The caller's own finished text message ('human' is the caller on every device) – the runtime's rule (chat/message-edits.ts). */
const own = (message: Message) => personalText(message) && message.authorId === HUMAN_ID && message.state === 'final';
const canEdit = (message: Message) => own(message) && message.body.trim().length > 0 && can('messages.edit');
const canDelete = (message: Message) => own(message) && can('messages.delete');

async function remove(message: Message): Promise<void> {
  const ok = await confirm({
    title: t('chat.deleteQuestion'), confirmLabel: t('chat.delete'), danger: true,
    body: t('chat.deleteHint'),
  });
  if (!ok) return;
  try { await rpc.call('messages.delete', { id: message.id }); } catch (error) { toastError(error, t('chat.notDeleted')); }
}

async function copy(text: string): Promise<void> {
  try { await navigator.clipboard.writeText(text); pushToast({ title: t('chat.copied'), tone: 'info' }, 1500); } catch (error) { toastError(error, t('chat.copyFailed')); }
}

/** B-080: a message's files as menu entries – Open <name>, and on the desktop Show <name> in folder. */
function fileItems(message: Message): MenuItem[] {
  const reveal = platform === 'desktop' && can('files.open');
  return (message.attachments ?? []).flatMap((attachment) => [
    { label: `Open ${attachment.name}`, onSelect: () => openAttachment(attachment, message.conversationId) },
    ...(reveal ? [{ label: `Show ${attachment.name} in folder`, onSelect: () => showAttachment(attachment) }] : []),
  ]);
}

/**
 * The message's menu: files first, then Reply, New task from this message, Copy selection,
 * Edit, Remember why…, Delete – each only where it applies. Whole-message Copy lives in MessageTools.
 */
export function messageMenu(message: Message, open: MenuOpen, actions: { edit: () => void }): MenuSection[] {
  const files = fileItems(message);
  const items: MenuItem[] = [];
  if (canReply(message)) items.push({ label: t('chat.reply'), onSelect: () => { reply(message); } });
  // Rebuild tasks P6: a side topic that needs work is a task – the message through the one task door (message-task.ts)
  const chat = conversationMap.peek().get(message.conversationId);
  if (canReply(message) && chat && !chat.settings.system && can('tasks.addLine')) {
    items.push({ label: t('chat.taskFromMessage'), onSelect: () => void newTaskFrom(message) });
  }
  const selected = menuSelection(open); // read now: the menu's own clicks may move the selection
  if (selected && message.body && message.state !== 'streaming') items.push({ label: t('chat.copySelection'), onSelect: () => void copy(selected) });
  const secret = markedSecret(message, selected);
  if (secret) items.push({ label: t('chat.saveSecret'), onSelect: () => void saveAsSecret(message, secret) });
  if (canEdit(message)) items.push({ label: t('chat.edit'), onSelect: actions.edit });
  if (can('references.remember') && offersRemember(message, HUMAN_ID)) items.push({ label: t('chat.remember'), onSelect: () => { rememberTarget.value = message; } });
  if (canDelete(message)) items.push({ label: t('chat.delete'), danger: true, onSelect: () => void remove(message) });
  return files.length ? [{ items: files }, { items }] : [{ items }];
}

/**
 * F30: Copy (the whole message) and Reply as two small icons in the message's meta row – on finished text messages
 * (Copy also on failed/stopped text; Reply where this connection may send), always rendered, so nothing moves: seen on hover or
 * focus with a mouse, always on touch (chat.css .message-tool). Status lines, task cards and streaming rows have none.
 */
export function MessageTools(props: { message: Message; menu?: (open: MenuOpen) => MenuSection[] }) {
  const { message } = props;
  if (message.kind !== 'text' || message.state === 'streaming') return null;
  const final = message.state === 'final';
  return (
    <>
      {copyable(message) && <IconButton icon="copy" label={t('chat.copy')} size="small" iconSize={14} class="message-tool" onClick={() => void copy(message.body)} />}
      {final && canReply(message) && <IconButton icon="arrow-bend-up-left" label={t('chat.reply')} size="small" iconSize={14} class="message-tool" onClick={() => { reply(message); }} />}
      {final && props.menu && (
        <IconButton icon="dots-three" label={t('chat.more')} size="small" iconSize={14} class="message-tool" aria-haspopup="menu" onClick={(event) => {
          const box = (event.currentTarget as HTMLElement).getBoundingClientRect(); // the phone's menu: the button's, not a long press's
          openContextMenu(box.left, box.bottom, props.menu!({ touch: false, at: (event.currentTarget as HTMLElement).closest<HTMLElement>('.message') }));
        }} />
      )}
    </>
  );
}

/** The person's own message edited in place: Esc cancels, Ctrl+Enter (⌘+Enter) or Save saves. */
export function InlineEdit(props: { message: Message; onDone: () => void }) {
  const { message, onDone } = props;
  const [text, setText] = useState(message.body);
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);

  useAutoHeight(field, [text], 'window'); // the text field island's (lib/field/auto-height.ts), as the composer's
  useEffect(() => { const el = field.current; el?.focus(); el?.setSelectionRange(el.value.length, el.value.length); }, []);

  const save = async () => {
    if (busy || !text.trim()) return;
    if (text === message.body) { onDone(); return; }
    setBusy(true);
    let saved = false;
    try { await rpc.call('messages.edit', { id: message.id, body: text }); saved = true; } catch (error) { toastError(error, t('chat.notChanged')); }
    setBusy(false);
    if (saved) onDone();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.isComposing) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onDone(); }
    else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void save(); }
  };

  return (
    <div class="message-edit">
      <textarea ref={field} class="message-edit-input" rows={1} value={text} aria-label={t('chat.editMessage')} readOnly={busy}
        onInput={(event) => setText((event.target as HTMLTextAreaElement).value)} onKeyDown={onKeyDown} />
      <div class="message-edit-actions">
        <span class="message-edit-hint">{t('chat.escCancel')} {modKey}{t('chat.enterSave')}</span>
        <button type="button" class="button secondary" onClick={onDone}>{t('chat.cancel')}</button>
        <button type="button" class="button primary" disabled={busy || !text.trim()} onClick={() => void save()}>{t('chat.save')}</button>
      </div>
    </div>
  );
}
