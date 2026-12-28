// The one composer: auto-growing field (to ~40 % of the window), Enter sends (setting), per-chat drafts,
// attachments (Plus menu, drag/drop, paste), @mentions and /commands, dictation into the caret (the
// waveform sits in the action row's spacer) and one primary button: Send, disabled without content – a take that records or
// is transcribed counts (feedback FCMWNZ0H 20.11.2026: Send stops it, waits for its words and sends them, an empty field too);
// while it runs the + is an × that cancels it (composer/PlusCancel.tsx), the mic cell only shows its state.
// Action row: [+] [spacer] [Mic] [Send] (B-083: no Ultra cell – the agent splits itself when it pays, owner 08.11.). Wish
// 18.12.2026, like WhatsApp: with nothing to send the mic stands in Send's place; words, a file or a running take bring Send back
// and the mic slides aside – a take then shows Stop (the words come into the field) beside Send (it goes out; with another
// person in the chat as a voice message). A tap on Send right after a tap started the take is a double tap's second
// (lib/field/MicCell.tsx justStarted): ignored.
// 04.12.2026 (A2): one composer, no variant – a task's room gets this whole composer with its frame and "+" menu; "+ › Task" there
// makes a part of the task (composer/slash.ts). Only the first caret differs: a task's room never takes it from its view.
// How a message goes out: /important, or the Plus menu's and the Send button's right-click menu's "Send as important"
// (with nothing to send yet: the draft's level). Plus › Secret opens the secret mode (settings/SecretRows.tsx
// ChatSecretBar above the text: each row becomes a chip).
// A reply shows its quote chip above the field (X or Esc cancels it) and goes out as `replyTo`.
// A one-shot fill ("/task ") goes only into an empty composer – it never overwrites the person's draft.
// B-082: unsure places of dictated text are highlighted behind the field (composer/MarkLayer.tsx); a click or tap with
// the caret in one opens its menu (composer/MarkMenu.tsx). The text itself stays plain. A kept take's chip has
// "Transcribe again" (composer/voice.ts retryTake: the words go in at the caret).
// F23: Plus › Record audio / Record video open composer/RecordBar.tsx in the same slot above the text (the take goes in
// as a chip; Send waits while a take records, attaches or
// waits there); Photos & videos takes both; on a phone Take photo and Record video are the camera app's.
// A delayed Send keeps the meeting audience the person saw at the tap, even across a dictation wait.
// Owner 24.11.2026 (task_ec8e4ztn): a Send while a take is still heard shows the line in the chat at once (pending-sends.ts).
// Einfach-Runde 2 (point 29): the field's height, the file picker, the mic cell and the waveform are the text field island's
// (lib/field/), shared with a message's edit, the Tasks page's line and the feedback form.
// Owns: input handling and when to send (the send itself: composer/send.ts). Never: message rendering or chat settings UI.

import { effect } from '@preact/signals';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import { Icon, IconButton } from '../lib/ui.tsx';
import { useContextMenu } from '../lib/context-menu.tsx';
import { composerPlaceholder } from '../lib/chat-naming.ts';
import { enterSendsHere, isMobile } from '../lib/store.ts';
import { bridge } from '../lib/platform.ts';
import { toAttachment } from '../lib/files.ts';
import { checkChatTarget, resolveChat, type ChatTarget } from '../lib/chat-target.ts';
import { holdChip, stageFile } from '../lib/local-files.ts';
import { pickedScope } from '../lib/local-file-store.ts';
import { session } from '../lib/session.ts';
import { COMPOSER_BUSY, composerFill, composerFillText } from '../lib/shell-state.ts';
import { pushToast, toastError } from '../lib/toasts.ts';
import { ComposerAttachments } from './Attachments.tsx';
import { SecretAttachments } from './SecretAttachments.tsx';
import { ChatSecretBar } from '../settings/SecretRows.tsx';
import { ReplyQuote } from './ReplyQuote.tsx';
import { isTaskRoom } from './threads.ts';
import { draftFor, draftScope, draftTarget, flushDraft, isBlank, setReply, updateDraft, type SendLevel } from './composer/draft.ts';
import { sendDraft } from './composer/send.ts';
import { addPending, isTranscribing, removePending } from './pending-sends.ts';
import { joinPieces } from '../lib/take-pieces.ts';
import { dictation } from '../lib/dictation.ts';
import { newId } from '../../shared/ids.ts';
import { createTaskFromText, parseSlash, runSlash, sendMenuItems } from './composer/slash.ts';
import { findToken, suggestionsFor, SuggestionList, useSuggestions } from './composer/Suggestions.tsx';
import type { Suggestion } from './composer/Suggestions.tsx';
import { PlusMenu } from './composer/PlusMenu.tsx';
import { useRecordSlot } from './composer/RecordBar.tsx';
import { forgetChip, isMedia, recordKey } from './composer/record-take.ts';
import { clearDraftSpeech } from './composer/draft-speech.ts';
import { dictateIntoDraft, dictating, dropRetry, retryTake, settleTake, startDictation, transcribing } from './composer/voice.ts';
import { useAutoHeight } from '../lib/field/auto-height.ts';
import { justStarted, MicCell, targetOf, useDictationField } from '../lib/field/MicCell.tsx';
import { iosStoreTextOnly } from '../lib/store-text-only.ts';
import { pickFiles } from '../lib/field/pick-files.ts';
import { Wave, WAVE_FIELD, waveState } from '../lib/field/Wave.tsx';
import { mentionsIn } from './composer/target.ts';
import type { SpanMark } from '../../shared/voice/marks.ts';
import { markAt } from './composer/draft-marks.ts';
import { MarkLayer } from './composer/MarkLayer.tsx';
import { MarkMenu } from './composer/MarkMenu.tsx';
import { requestClipPicture } from '../pwa/clip-picture.ts';

/** Preview only this take: another chat can start recording before the last piece comes back. */
function dictationPreview(chatId: string): (() => string) | undefined {
  const source = dictation.heardSource;
  if (source?.chatId !== chatId || !source.chatRef || source.chatRef !== draftTarget(chatId)?.chatRef || source.author !== draftScope()) return;
  let words = '';
  const preview = () => {
    const pieces = dictation.heardPieces.value;
    if (source.chatRef !== draftTarget(chatId)?.chatRef || source.author !== draftScope()) return '';
    if (source === dictation.heardSource) words = joinPieces(pieces.flatMap((piece) => piece.text ? [{ text: piece.text }] : [])).text;
    return words;
  };
  preview();
  return preview;
}

export function Composer(props: { chat: ConversationSummary }) {
  // The pending file names, menu state and callbacks are as private as the draft itself.
  const key = recordKey(props.chat.id);
  if (!key || !props.chat.chatRef || draftTarget(props.chat.id)?.chatRef !== props.chat.chatRef) {
    return <div class="composer-area"><div class="composer-not-sent" role="status">Waiting for this chat to reconnect.</div></div>;
  }
  return <AuthorComposer key={JSON.stringify([props.chat.id, pickedScope(), key])} chat={props.chat} />;
}

function AuthorComposer(props: { chat: ConversationSummary }) {
  const { chat } = props;
  const draft = draftFor(chat.id);
  const key = recordKey(chat.id);
  const target = draftTarget(chat.id);
  void session.value; // redraw for a new pairing even when its author is the same
  const owner = pickedScope();
  const sameField = (id: string) => !!key && !!target && target.chatRef === chat.chatRef && owner === pickedScope()
    && recordKey(id) === key && draftFor(id) === draft;
  const sameAuthor = () => sameField(chat.id);
  const { text, attachments, level, replyTo, secrets = [], marks, notSent } = draft.value;
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const [openMark, setOpenMark] = useState<SpanMark | null>(null);
  const [caret, setCaret] = useState(0);
  const [sending, setSending] = useState(false);
  const preparingSend = useRef(false);
  const [dragOver, setDragOver] = useState(false);
  const [secretOpen, setSecretOpen] = useState(false);
  const suggest = useSuggestions();
  const record = useRecordSlot(chat.id, (files) => void addFiles(files)); // F23: the RecordBar, the camera input
  const isDictating = dictating.value === chat.id;
  const transcribingHere = transcribing.value.has(chat.id); // the stopped take's text is still on its way
  const hasContent = text.trim().length > 0 || attachments.length > 0 || secrets.length > 0;

  const setText = (value: string) => { if (sameAuthor()) updateDraft(chat.id, { text: value }); };
  useDictationField(chat.id, fieldRef, setCaret); // D13: the caret after a dictated take

  useAutoHeight(fieldRef, [text], 'window'); // up to ~40 % of the window, then scroll

  useEffect(() => {
    if (!isMobile.value && !isTaskRoom(chat)) fieldRef.current?.focus(); // a task's room never takes the caret from its view
    return () => { if (sameAuthor()) flushDraft(chat.id); };
  }, [chat.id]);
  useEffect(() => { if (replyTo) fieldRef.current?.focus(); }, [replyTo]); // Reply on a message: write it here

  // An emptied draft (sent, turned into a task, cleared) was not dictated any more; reads the draft as it
  // is now, so a failed send that gave the speech back with the text keeps it.
  useEffect(() => { if (sameAuthor() && !draft.peek().text.trim()) clearDraftSpeech(chat.id); }, [chat.id, text]);

  // One-shot fills ("/task " from the palette and the task panel): only into an empty composer; a
  // draft stays as it is – the field takes the focus and a toast says why nothing was inserted.
  useEffect(() => {
    const fill = composerFill.value;
    if (!fill || fill.conversationId !== chat.id || !sameAuthor()) return;
    composerFill.value = null;
    const next = composerFillText(text, fill.text); // never over the person's draft
    if (next === null) pushToast({ title: COMPOSER_BUSY, tone: 'info' }, 4000);
    else setText(next);
    requestAnimationFrame(() => { const field = fieldRef.current; field?.focus({ preventScroll: true }); field?.setSelectionRange(field.value.length, field.value.length); });
  }, [composerFill.value]);

  const token = findToken(text, caret);
  const items = suggestionsFor(chat, token);
  const visibleItems = suggest.dismissed === items.map((item) => item.key).join() ? [] : items;

  const accept = (item: Suggestion) => {
    if (!token) return;
    const next = text.slice(0, token.start) + item.insert + text.slice(caret);
    setText(next);
    const position = token.start + item.insert.length;
    requestAnimationFrame(() => { fieldRef.current?.setSelectionRange(position, position); setCaret(position); });
  };

  // The camera, picker or clipboard may outlive this view. Only the original field may take its answer.
  const attachFiles = (list: File[], current: ChatTarget) => {
    const id = current.conversationId;
    const added = [];
    for (const file of list) {
      try {
        const chip = stageFile(file, { ...current, media: isMedia(file) });
        added.push(chip);
        void holdChip(chip, () => {
          const chatId = resolveChat(current.chatRef)?.conversationId;
          if (!chatId || !sameField(chatId)) return false;
          const { attachments } = draft.peek();
          const left = attachments.filter((file) => file.fileId !== chip.fileId);
          if (left.length === attachments.length) return false; // removed or sent meanwhile
          updateDraft(chatId, { attachments: left });
          return true;
        }); // a late toast too must not link to a chat by its old number
      } catch (error) { toastError(error, 'Upload failed'); }
    }
    if (added.length && sameField(id)) {
      updateDraft(id, { attachments: [...draft.peek().attachments, ...added] });
      flushDraft(id);
    }
  };

  const forThisField = (accept: (current: ChatTarget) => void) => {
    const apply = () => {
      const current = resolveChat(target?.chatRef);
      if (target && pickedScope() === owner && !current) return false; // between two lists, or not unique yet
      if (current && sameField(current.conversationId)) accept(current);
      else pushToast({ title: 'Not added: the connection changed in the meantime. Please add it again.', tone: 'info' }, 5000);
      return true;
    };
    if (apply()) return;
    let done = false;
    const stop = effect(() => {
      void session.value;
      if (resolveChat(target?.chatRef) || pickedScope() !== owner) queueMicrotask(() => {
        if (!done && apply()) { done = true; stop(); }
      });
    });
  };

  const addFiles = (list: File[]) => {
    if (!list.length) return;
    if (list.length > 20) { pushToast({ tone: 'info', title: 'Choose up to 20 files.' }); return; }
    forThisField((current) => attachFiles(list, current));
  };

  const pickAttachments = async (images: boolean) => {
    if (!target || !sameAuthor()) return;
    if (bridge) {
      // Desktop streams even large files by path into the local store. The runtime checks this same target for each path.
      try {
        checkChatTarget(target);
        const refs = await bridge.files.pick(images ? 'images' : 'files', target);
        if (refs.length) forThisField(({ conversationId }) => {
          updateDraft(conversationId, { attachments: [...draft.peek().attachments, ...refs.map(toAttachment)] });
          flushDraft(conversationId);
        });
      } catch (error) {
        // A move can invalidate the native import before this page even sees the new number.
        // No refs came back to retry. Tell the picker, without linking the old number or naming the files.
        if (!session.peek() || pickedScope() !== owner) return;
        const title = 'Files not added. Please select them again in the original chat.';
        if (!sameAuthor() || (error as { code?: string } | null)?.code === 'unavailable') pushToast({ title, tone: 'info' });
        else toastError(error, title);
      }
      return;
    }
    try { addFiles(await pickFiles({ multiple: true, ...(images ? { accept: 'image/*,video/*' } : {}) })); }
    catch (error) { if (sameAuthor()) toastError(error, 'Could not open files'); }
  };

  // task_zz5dc291: Plus › Paste picture from clipboard (the Android app reads its clipboard at the tap) attaches like a photo.
  const pasteClipPicture = async () => {
    if (!sameAuthor()) return;
    const got = await requestClipPicture();
    if (typeof got === 'string') pushToast({ title: got, tone: 'info' }, 5000);
    else void addFiles([got]);
  };

  // The whole draft goes out – files, secrets, reply – also at another level (composer/send.ts).
  const roomPublished = chat.settings?.roomPublished;
  const sendAs = (body: string, sentLevel: SendLevel, id?: string) => sendDraft({ conversationId: chat.id, chatRef: target?.chatRef, recordKey: key, roomPublished, body, level: sentLevel, mentions: (sent) => mentionsIn(sent, chat), ...(id ? { id } : {}) });

  /** `sentLevel`: the Plus menu's "Send as important" (no slash command then). */
  const send = async (sentLevel?: SendLevel) => {
    if (!sameAuthor() || preparingSend.current || record.held) return; // never sends without the take
    preparingSend.current = true;
    setSending(true); // also while a dictation is transcribed first (a second tap sends nothing twice)
    // Owner 24.11.2026 (task_ec8e4ztn): a Send while the take is still heard shows the line at once – the typed text and
    // the words heard so far (MessageItem.tsx draws it as a line on its way) – instead of an empty chat until the last piece is transcribed.
    const early = dictating.peek() === chat.id || transcribing.peek().has(chat.id) ? newId('msg') : undefined;
    if (early) addPending({
      id: early, conversationId: chat.id, chatRef: target?.chatRef, recordKey: key, body: draft.peek().text.trim(), attachments: draft.peek().attachments,
      preview: dictationPreview(chat.id),
    });
    let ownsPreparation = true;
    const releasePreparation = () => {
      if (!ownsPreparation) return;
      ownsPreparation = false;
      preparingSend.current = false;
      setSending(false);
      fieldRef.current?.focus();
    };
    const dispatch = (body: string, level: SendLevel) => {
      // sendDraft shows its line and clears the composer synchronously (the chat outbox holds the line). The next draft
      // can send now; this request's eventual completion must not unlock a newer preparation.
      if (!sameAuthor()) return Promise.resolve(false);
      const pending = sendAs(body, level, early);
      releasePreparation();
      return pending;
    };
    try {
      // A running take stops, a stopped one is waited for: its words go out with the draft. One that came back as a
      // recording, failed or was cancelled leaves the draft: the person sees it (and the toast) first.
      if (!(await settleTake(chat.id)) || !sameAuthor()) return;
      const body = draft.value.text;
      if (isBlank(draft.value)) return;
      const slash = sentLevel ? null : parseSlash(body);
      if (slash) {
        let sent = false;
        const originalText = draft.peek().text;
        const clear = await runSlash(slash, {
          chat,
          setLevel: (next) => { if (sameAuthor()) updateDraft(chat.id, { level: next }); },
          send: (rest, options) => { sent = true; return dispatch(rest, options?.level ?? draft.peek().level); },
        });
        if (clear && !sent && sameAuthor() && draft.peek().text === originalText) updateDraft(chat.id, { text: '' });
        return;
      }
      await dispatch(body, sentLevel ?? draft.value.level);
    } finally {
      if (early && sameAuthor() && isTranscribing(chat.id, early)) removePending(chat.id, early); // nothing went out
      releasePreparation();
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (!sameAuthor()) return;
    if (openMark) { setOpenMark(null); if (event.key === 'Escape') { event.preventDefault(); return; } } // typing closes the mark menu
    if (suggest.onKeyDown(event, visibleItems, accept)) { event.preventDefault(); return; }
    if (event.key === 'Escape' && draft.peek().replyTo) { event.preventDefault(); setReply(chat.id, null); return; }
    if (event.key !== 'Enter' || event.isComposing) return;
    const mod = event.ctrlKey || event.metaKey;
    const enterSends = enterSendsHere();
    if ((enterSends && !event.shiftKey && !mod) || (!enterSends && mod)) { event.preventDefault(); void send(); }
  };

  const onPaste = (event: ClipboardEvent) => {
    const files = [...(event.clipboardData?.files ?? [])];
    if (files.length) { event.preventDefault(); void addFiles(files); }
  };
  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragOver(false);
    const files = [...(event.dataTransfer?.files ?? [])];
    if (files.length) void addFiles(files);
  };

  const makeTask = async () => {
    if (!sameAuthor()) return;
    const body = draft.value.text.trim();
    if (!body) composerFill.value = { conversationId: chat.id, text: '/task ' }; // an empty field: write the task there
    else if (await createTaskFromText(chat, body) && sameAuthor() && draft.peek().text.trim() === body) updateDraft(chat.id, { text: '', replyTo: undefined }); // in a task's room: a part of it
  };

  const placeholder = composerPlaceholder(chat); // a task's thread: "Write about <task>…"

  // A take that records or is being transcribed is content (FCMWNZ0H): Send stops it, waits for its words and sends them (voice.ts settleTake).
  const sendable = hasContent || isDictating || transcribingHere;
  const sendActions = {
    sendAs: sendable ? (sentLevel: SendLevel) => void send(sentLevel) : undefined,
    level, setLevel: (next: SendLevel) => { if (sameAuthor()) updateDraft(chat.id, { level: next }); },
  };
  const sendMenu = useContextMenu(() => [{ items: sendMenuItems(sendActions) }]);
  const micOnly = !sendable && !record.held && !iosStoreTextOnly(); // nothing to send: the mic stands in Send's place
  const primary = <button type="button" class={`send-button${micOnly ? ' away' : ''}`} aria-label="Send" {...sendMenu}
    disabled={!sendable || sending || record.held || !key}
    onClick={() => { if (!justStarted(chat.id)) void send(); }}><Icon name="arrow-up" size={19} /></button>; // a double tap on the mic: Send slid under its second tap

  return (
    <div class="composer-area">
      <div class={`composer${dragOver ? ' drag-over' : ''}${level === 'important' ? ' important' : ''}`}
        onDragOver={(event) => { if (event.dataTransfer?.types.includes('Files')) { event.preventDefault(); setDragOver(true); } }}
        onDragLeave={() => setDragOver(false)} onDrop={onDrop}>
        <SuggestionList items={visibleItems} active={suggest.active} onPick={accept} onHover={suggest.setActive} />
        {secretOpen && target && <ChatSecretBar key={chat.id} target={target} current={sameAuthor} room={20 - secrets.length} onLeave={() => { setSecretOpen(false); fieldRef.current?.focus(); }}
          onAttach={(id) => { if (sameAuthor()) updateDraft(chat.id, { secrets: [...(draft.peek().secrets ?? []), id] }); }} />}
        {record.bar}
        {replyTo && <ReplyQuote conversationId={chat.id} messageId={replyTo} onCancel={() => { if (sameAuthor()) setReply(chat.id, null); fieldRef.current?.focus(); }} />}
        {notSent && (text || attachments.length > 0) && <div class="composer-not-sent" role="alert"><span>{notSent}</span><IconButton icon="x" label="Dismiss" size="small" iconSize={14} onClick={() => { if (sameAuthor()) updateDraft(chat.id, { notSent: undefined }); }} /></div>}
        <SecretAttachments ids={secrets} onRemove={id => { if (sameAuthor()) updateDraft(chat.id, { secrets: secrets.filter(entry => entry !== id) }); }} />
        <ComposerAttachments attachments={attachments} conversationId={chat.id}
          onRetry={(attachment) => sameAuthor() ? retryTake(chat.id, attachment, targetOf(fieldRef.current)) : undefined}
          onRemove={(fileId) => {
            if (!sameAuthor()) return;
            for (const file of draft.value.attachments) if (file.fileId === fileId) forgetChip(chat.id, file);
            dropRetry(chat.id, fileId);
            updateDraft(chat.id, { attachments: draft.value.attachments.filter((entry) => entry.fileId !== fileId) });
          }} />
        <div class="composer-field">
          {marks?.uncertain?.length ? <MarkLayer field={fieldRef} layer={layerRef} text={text} marks={marks.uncertain} /> : null}
          <textarea
            ref={fieldRef}
            class="composer-input"
            rows={1}
            value={text}
            placeholder={placeholder}
            aria-label={placeholder}
            onInput={(event) => { const field = event.target as HTMLTextAreaElement; setText(field.value); setCaret(field.selectionStart); suggest.dismiss(null); setOpenMark(null); }}
            onKeyDown={onKeyDown}
            onKeyUp={(event) => setCaret((event.target as HTMLTextAreaElement).selectionStart)}
            onClick={(event) => {
              const field = event.target as HTMLTextAreaElement;
              setCaret(field.selectionStart);
              const index = field.selectionStart === field.selectionEnd ? markAt(draft.peek().marks, field.selectionStart) : -1;
              setOpenMark(index < 0 ? null : draft.peek().marks?.uncertain?.[index] ?? null);
            }}
            onPaste={onPaste}
          />
          {openMark && <MarkMenu key={`${openMark.start}:${openMark.end}`} conversationId={chat.id} field={fieldRef} layer={layerRef} mark={openMark} onClose={() => setOpenMark(null)} onCaret={setCaret} />}
        </div>
        <div class="composer-actions">
          <PlusMenu chat={chat} actions={{
            pickFiles: () => void pickAttachments(false),
            pickImages: () => void pickAttachments(true),
            pastePicture: () => void pasteClipPicture(),
            secret: secrets.length < 20 ? () => setSecretOpen(true) : undefined,
            makeTask: () => void makeTask(),
            ...record.actions,
            ...sendActions,
          }} />
          <div class="composer-spacer"><Wave state={waveState(chat.id)} look={WAVE_FIELD} class="dictation-wave" /></div>
          <MicCell draftKey={chat.id} onToggle={() => sameAuthor() && (dictating.peek() === chat.id ? dictateIntoDraft() : startDictation(chat.id, targetOf(fieldRef.current)))} inSendPlace={micOnly}
            onHoldEnd={micOnly ? () => void send() : undefined} />
          {primary}
        </div>
      </div>
    </div>
  );
}
