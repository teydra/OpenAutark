// Owns: the team's local feedback inbox: fetch on opening or Refresh, select text and images (owner 21.11.2026: every
// image of a report, one under the other), remove a report,
// mark one done or not relevant (feedback 16.11.2026; the runtime removes a marked report 7 days later);
// each report's meta line starts with the same short report number its sender saw (B-085). Feedback 16.11.2026: a
// report says where it was written (its `client` line under the meta line – inbox-text.ts), shows an attached device
// crash report open. Owner 20.11.2026: a report is its words (a dictated one says so in the meta line) – no recordings.
// R42: a report's attached files are listed by name and size, each with Save (a download; never opened or shown here).
// Never: exposes keys, polls the mailbox or renders a report as HTML. The runtime permits inbox calls only to the owner.

import { signal } from '@preact/signals';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { FeedbackHandled, FeedbackInboxItem } from '../../shared/model/feedback-delivery.ts';
import { useContextMenu } from '../lib/context-menu.tsx';
import { Dialog, DialogActions } from '../lib/dialog.tsx';
import { errorText, rpc } from '../lib/rpc.ts';
import { can, session } from '../lib/session.ts';
import { saveToPhone } from '../pwa/phone-download.ts';
import { sizeText } from './draft.ts';
import { HANDLED_LABEL, fetchText, metaLine } from './inbox-text.ts';

const selectedReport = signal<string | undefined>(undefined); // preserve selection across desktop/phone shell mounts

/** A fixed action cell: the asynchronous status answer cannot move the feedback form. */
export function FeedbackInboxEntry(props: { shown: boolean; onOpen: () => void }) {
  const info = session.value;
  const allowed = can('feedback.inboxList');
  const [receiving, setReceiving] = useState(false);
  useEffect(() => {
    let live = true;
    if (!allowed) { setReceiving(false); return; }
    void rpc.call('feedback.status').then(
      (status) => { if (live) setReceiving(status.receiving); },
      () => { if (live) setReceiving(false); },
    );
    return () => { live = false; };
  }, [info, allowed, props.shown]);
  if (!allowed) return null;
  return <div class="feedback-inbox-entry">{receiving && <button type="button" class="button ghost small" onClick={props.onOpen}>Inbox</button>}</div>;
}

function ReportRow(props: { item: FeedbackInboxItem; selected: boolean; select: () => void; remove: () => void; mark: (as: FeedbackHandled | null) => void; busy: boolean }) {
  const { item } = props;
  const menu = useContextMenu(() => [{ items: [
    { label: 'Read', onSelect: props.select },
    ...(item.handled
      ? [{ label: 'Clear mark', onSelect: () => props.mark(null), disabled: props.busy }]
      : [{ label: 'Mark done', onSelect: () => props.mark('done'), disabled: props.busy }, { label: 'Not relevant', onSelect: () => props.mark('irrelevant'), disabled: props.busy }]),
    { label: 'Delete', onSelect: props.remove, disabled: props.busy },
  ] }]);
  return (
    <button type="button" class={`feedback-inbox-row${props.selected ? ' selected' : ''}`} aria-pressed={props.selected}
      title={item.text} onClick={props.select} {...menu}>
      <span>{item.text}</span>
      <small>{new Date(item.createdAt).toLocaleString()}{item.handled ? ` · ${HANDLED_LABEL[item.handled.as]}` : ''}</small>
    </button>
  );
}

/** One image of a report (feedback.inboxImage), loaded when the report is read. */
function ReportImage(props: { id: string; index: number; count: number }) {
  const [image, setImage] = useState<string>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let live = true;
    setImage(undefined);
    setError(undefined);
    void rpc.call('feedback.inboxImage', { id: props.id, index: props.index }).then(
      (shot) => { if (live) setImage(`data:${shot.mime};base64,${shot.dataBase64}`); },
      (err) => { if (live) setError(errorText(err)); },
    );
    return () => { live = false; };
  }, [props.id, props.index]);
  const name = props.count > 1 ? `Feedback image ${props.index + 1} of ${props.count}` : 'Feedback image';
  return <div class="feedback-inbox-image">{image ? <img src={image} alt={name} /> : <p>{error ?? 'Loading image…'}</p>}</div>;
}

/** R42: saves file `index` of a report (feedback.inboxFile) as a download – never opened or shown here (a stranger's file). */
async function saveFile(id: string, index: number): Promise<void> {
  const file = await rpc.call('feedback.inboxFile', { id, index });
  const binary = atob(file.dataBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const blob = new Blob([bytes], { type: 'application/octet-stream' });
  if (await saveToPhone(blob, file.name)) return; // the Android app: into the phone's Downloads
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000); // one-shot: give the browser time to start the download
}

/** R42: one attached file of a report – its name, type and size, and Save. */
function ReportFile(props: { id: string; index: number; file: NonNullable<FeedbackInboxItem['files']>[number] }) {
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const save = () => {
    setSaving(true);
    setError(undefined);
    void saveFile(props.id, props.index).catch((err) => setError(errorText(err))).finally(() => setSaving(false));
  };
  return (
    <div class="feedback-inbox-file">
      <span title={`${props.file.name} · ${props.file.mime}`}>{props.file.name}</span>
      <small>{sizeText(props.file.size)}</small>
      <button type="button" class="button secondary small" disabled={saving} onClick={save}>Save</button>
      {error && <small role="alert">{error}</small>}
    </div>
  );
}

function InboxContent() {
  const [items, setItems] = useState<FeedbackInboxItem[]>([]);
  const selected = selectedReport.value;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const running = useRef(false);
  const live = useRef(true);
  const current = items.find((item) => item.id === selected);

  const list = async () => {
    const reports = await rpc.call('feedback.inboxList');
    if (!live.current) return;
    setItems(reports);
    if (!reports.some((item) => item.id === selectedReport.peek())) selectedReport.value = reports[0]?.id;
  };
  const refresh = async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setFailed(false);
    setMessage('Fetching reports…');
    try {
      await list(); // local reports stay readable when the cloud is unavailable
      const result = await rpc.call('feedback.inboxFetch');
      await list();
      if (live.current) setMessage(fetchText(result));
    } catch (err) {
      if (live.current) { setFailed(true); setMessage(errorText(err)); }
    } finally {
      running.current = false;
      if (live.current) setBusy(false);
    }
  };
  const remove = async (id: string) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setFailed(false);
    try {
      await rpc.call('feedback.inboxRemove', { id });
      await list();
      if (live.current) setMessage('Deleted from this PC.');
    } catch (err) {
      if (live.current) { setFailed(true); setMessage(errorText(err)); }
    } finally {
      running.current = false;
      if (live.current) setBusy(false);
    }
  };
  const mark = async (id: string, as: FeedbackHandled | null) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setFailed(false);
    try {
      await rpc.call('feedback.inboxMark', { id, as });
      await list();
      if (live.current) setMessage(as ? `Marked ${HANDLED_LABEL[as].toLowerCase()}. It goes from this PC in 7 days.` : 'Mark cleared.');
    } catch (err) {
      if (live.current) { setFailed(true); setMessage(errorText(err)); }
    } finally {
      running.current = false;
      if (live.current) setBusy(false);
    }
  };
  useEffect(() => { void refresh(); return () => { live.current = false; }; }, []);

  return (
    <>
      <div class="feedback-inbox-content">
        <div class="feedback-inbox-list" aria-label="Feedback reports">
          {items.map((item) => <ReportRow key={item.id} item={item} selected={item.id === selected} busy={busy}
            select={() => { selectedReport.value = item.id; }} remove={() => void remove(item.id)} mark={(as) => void mark(item.id, as)} />)}
          {!items.length && <p class="feedback-inbox-empty">{busy ? 'Loading reports…' : 'No reports yet.'}</p>}
        </div>
        <section class="feedback-inbox-report" aria-label="Selected feedback">
          {current ? <>
            <p class="feedback-inbox-meta">{metaLine(current)}</p>
            {current.client && <p class="feedback-inbox-meta feedback-inbox-client">{current.client}</p>}
            <p class="feedback-inbox-text">{current.text}</p>
            {current.images?.map((_, index, all) => <ReportImage key={`${current.id}-${index}`} id={current.id} index={index} count={all.length} />)}
            {current.files?.map((file, index) => <ReportFile key={`${current.id}-f${index}`} id={current.id} index={index} file={file} />)}
            {current.clientDiagnostics && <details open><summary>Crash report</summary><pre>{current.clientDiagnostics}</pre></details>}
            {current.diagnostics && <details><summary>Diagnostics</summary><pre>{current.diagnostics}</pre></details>}
          </> : <p class="feedback-inbox-empty">Select a report to read it.</p>}
        </section>
      </div>
      <DialogActions message={message} tone={failed ? 'error' : 'muted'}>
        {current?.handled
          ? <button type="button" class="button secondary" disabled={busy} onClick={() => void mark(current.id, null)}>Clear mark</button>
          : <>
            <button type="button" class="button secondary" disabled={busy || !current} onClick={() => current && void mark(current.id, 'irrelevant')}>Not relevant</button>
            <button type="button" class="button secondary" disabled={busy || !current} onClick={() => current && void mark(current.id, 'done')}>Mark done</button>
          </>}
        <button type="button" class="button secondary" disabled={busy || !current} onClick={() => current && void remove(current.id)}>Delete</button>
        <button type="button" class="button primary feedback-inbox-refresh" disabled={busy} onClick={() => void refresh()}>Refresh</button>
      </DialogActions>
    </>
  );
}

export function FeedbackInbox(props: { open: boolean; onClose: () => void }) {
  return <Dialog open={props.open && can('feedback.inboxList')} onClose={props.onClose} title="Feedback inbox" class="feedback-inbox" width={920}>
    {props.open && <InboxContent />}
  </Dialog>;
}
