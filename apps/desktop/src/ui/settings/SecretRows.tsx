// Name | Value rows for secrets (owner 04.11.2026: name and value side by side, paste a
// .env, drop a file, "like the cron jobs, not a pop-up"): rows of [Name][Value •••][×] with one empty row always at the
// end; a pasted .env or JSON splits into rows (secret-groups.ts pastedRows). SecretBand is the Secrets page's fixed slot
// above the catalog: Add (secrets.save, the kind from the name), Choose file… (secrets.import), and 'Login, card or
// fields…' or a catalog row's Edit swap its content for SecretForm in the same slot; one reserved line holds results and
// errors; a right-click (long press) on the rows' band lists where each browser exports, whole, and copies its address;
// the slot and the catalog under it take a dropped file (colour only). ChatSecretBar is
// the composer's secret mode (Plus › Secret) above the text: each row goes to secrets.capture and comes back as a chip;
// × or Esc leaves it. Both keep one fixed height, so nothing below or beside them moves. NameValueRows also serves the
// own-server form's env and header rows (apps-add.tsx), which show a plain setting's value unmasked.
// Owns: these rows and their actions. Never: puts a value in a draft, a message, storage or a log – values live only in
// this component's state until they are sent.

import type { ComponentChildren } from 'preact';
import { checkChatTarget, type ChatTarget } from '../lib/chat-target.ts';
import { useEffect, useRef, useState } from 'preact/hooks';
import { newId } from '../../shared/ids.ts';
import type { BrowserSource } from '../../shared/model/browser-export.ts';
import { kindForName } from '../../shared/model/key-values.ts';
import { securityOf } from '../../shared/model/system.ts';
import { useContextMenu } from '../lib/context-menu.tsx';
import { pickFiles } from '../lib/field/pick-files.ts';
import { errorText, rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { settings } from '../lib/store.ts';
import { Button, Icon } from '../lib/ui.tsx';
import { BandFoot, SecretForm, type SecretTarget } from './SecretForm.tsx';
import { BAND_HINT, exportMenu, importLine, pastedRows, readyRows, withEmptyRow, type KvRow } from './secret-groups.ts';

const loginCount = (count: number | undefined): string => (count === undefined ? 'count unknown' : count === 1 ? '1 login' : `${count} logins`);

const MAX_BYTES = 5 * 1024 * 1024;
const fresh = (): KvRow => ({ id: newId('req'), name: '', value: '' });
const textOf = (event: Event) => (event.currentTarget as HTMLInputElement | HTMLTextAreaElement).value;

interface Line { text: string; tone: 'muted' | 'error' | 'ok' }

/** Sends each ready row in turn (both variants); a row that failed stays, with the first error. */
async function sendRows(rows: KvRow[], ready: KvRow[], send: (row: KvRow) => Promise<unknown>) {
  const left: KvRow[] = [];
  let sent = 0;
  let failure = '';
  for (const row of rows) {
    if (!ready.includes(row)) { left.push(row); continue; }
    try { await send(row); sent++; } catch (error) { left.push(row); failure ||= errorText(error); }
  }
  return { left: withEmptyRow(left, fresh), sent, failure };
}

/**
 * The rows of both variants and of the own-server form's env/headers (apps-add.tsx); Enter in a field is `onEnter` (Shift+Enter:
 * a line break in a value). Every value is masked unless `masked` says a row's value is plain (the own-server form's NODE_ENV).
 */
export function NameValueRows(props: { rows: KvRow[]; onChange: (rows: KvRow[]) => void; onEnter: () => void; masked?: (row: KvRow) => boolean }) {
  const { rows, onChange } = props;
  const set = (index: number, patch: Partial<KvRow>) => onChange(withEmptyRow(rows.map((row, at) => (at === index ? { ...row, ...patch } : row)), fresh));
  const paste = (index: number, field: 'name' | 'value') => (event: ClipboardEvent) => {
    const next = pastedRows(rows, index, field, event.clipboardData?.getData('text') ?? '', fresh);
    if (next) { event.preventDefault(); onChange(next); }
  };
  return (
    <div class="secret-kv-rows" onKeyDown={(event) => {
      if (event.key !== 'Enter' || event.shiftKey || event.isComposing || (event.target as HTMLElement).tagName === 'BUTTON') return;
      event.preventDefault();
      props.onEnter();
    }}>
      {rows.map((row, index) => (
        <div key={row.id} class="secret-kv-row">
          <input class="input" aria-label={`Name ${index + 1}`} placeholder="Name" maxLength={120} autocomplete="off" spellcheck={false}
            value={row.name} onInput={(event) => set(index, { name: textOf(event) })} onPaste={paste(index, 'name')} />
          <textarea class="input secret-kv-value" rows={1} aria-label={`Value ${index + 1}`} placeholder="Value" autocomplete="off" spellcheck={false} maxLength={16_384}
            {...(props.masked && !props.masked(row) ? { style: { WebkitTextSecurity: 'none' } } : {})}
            value={row.value} onInput={(event) => set(index, { value: textOf(event) })} onPaste={paste(index, 'value')} />
          {index === rows.length - 1 && !row.name && !row.value
            ? <span class="secret-kv-gap" aria-hidden="true" />
            : <button type="button" class="icon-button small" aria-label={`Remove row ${index + 1}`} title="Remove" onClick={() => onChange(withEmptyRow(rows.filter((_, at) => at !== index), fresh))}><Icon name="x" size={16} /></button>}
        </div>
      ))}
    </div>
  );
}

/** What the slot shows instead of the rows: SecretForm for a new login, card or fields (no target) or a catalog entry. */
export interface BandForm { key: string; target?: SecretTarget }

/** Settings › Secrets: the fixed slot above the catalog (`children`, which the drop zone includes). `onForm(true)`: a new entry's form. */
export function SecretBand(props: { form?: BandForm; onForm: (open: boolean) => void; onSaved: () => void; children: ComponentChildren }) {
  const [rows, setRows] = useState<KvRow[]>(() => [fresh()]);
  const [line, setLine] = useState<Line | undefined>(undefined);
  const [busy, setBusy] = useState<'' | 'add' | 'import' | 'browsers'>('');
  const [over, setOver] = useState(false);
  const [browserOpen, setBrowserOpen] = useState(false);
  const [browserSources, setBrowserSources] = useState<BrowserSource[]>([]);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const bandRef = useRef<HTMLDivElement>(null); // the band, not the drop zone: that holds the whole catalog and is taller than the view
  const canImport = can('secrets.import');
  const trust = securityOf(settings.value ?? undefined).mode === 'trust';
  useEffect(() => { if (props.form) bandRef.current?.scrollIntoView({ block: 'nearest' }); }, [props.form?.key]);
  const { ready, blocked } = readyRows(rows, true);

  const run = async (kind: 'add' | 'import' | 'browsers', work: () => Promise<Line>) => {
    if (busy) return;
    setBusy(kind);
    try { setLine(await work()); } finally { setBusy(''); }
  };
  const add = () => void run('add', async () => {
    if (blocked) return { text: blocked, tone: 'error' };
    const { left, sent: added, failure } = await sendRows(rows, ready, (row) => rpc.call('secrets.save', { label: row.name.trim(), kind: kindForName(row.name), value: row.value, description: '' }));
    setRows(left);
    if (added) props.onSaved();
    if (failure) return { text: `${added} added · ${failure}`, tone: 'error' };
    return { text: `${added} ${added === 1 ? 'secret' : 'secrets'} added – agents use each by its handle`, tone: 'ok' };
  });
  const importFiles = (files: File[]) => void run('import', async () => {
    setLine({ text: 'Importing…', tone: 'muted' });
    const lines: string[] = [];
    let failed = false;
    for (const file of files) {
      try {
        if (file.size > MAX_BYTES) throw new Error('The file is larger than 5 MB.');
        lines.push(importLine(await rpc.call('secrets.import', { text: await file.text(), fileName: file.name })));
      } catch (error) { lines.push(`${file.name}: ${errorText(error)}`); failed = true; }
    }
    props.onSaved();
    return { text: lines.join(' '), tone: failed ? 'error' : 'ok' };
  });
  const pick = () => void pickFiles({ multiple: true }).then((files) => { if (files.length) importFiles(files); });
  const openBrowsers = () => void run('browsers', async () => {
    setBrowserOpen(true);
    try {
      const found = await rpc.call('secrets.browserSources');
      setBrowserSources(found);
      setChecked(new Set(found.map((source) => source.id)));
      return { text: found.length ? 'Nothing read yet – tick the ones to bring in, then Import.' : 'No browser with a saved-password store was found on this PC.', tone: 'muted' };
    } catch (error) { setBrowserOpen(false); return { text: errorText(error), tone: 'error' }; }
  });
  const toggleBrowser = (id: string) => setChecked((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const importBrowsers = () => void run('import', async () => {
    try {
      const { results } = await rpc.call('secrets.browserImport', { ids: [...checked] });
      props.onSaved();
      setBrowserOpen(false);
      return { text: results.length ? results.map((result) => importLine(result, 'browser')).join(' ') : 'Nothing to import.', tone: 'ok' };
    } catch (error) { return { text: errorText(error), tone: 'error' }; }
  });
  const carriesFiles = (event: DragEvent) => canImport && Boolean(event.dataTransfer?.types.includes('Files'));
  const sources = useContextMenu(() => exportMenu((address) => {
    navigator.clipboard.writeText(address).then(() => setLine({ text: `Copied ${address} – open it in that browser`, tone: 'ok' }), (error: unknown) => setLine({ text: errorText(error), tone: 'error' }));
  }));

  return (
    <div class={`secret-drop${over ? ' drop-over' : ''}`}
      onDragOver={(event) => { if (carriesFiles(event)) { event.preventDefault(); setOver(true); } }}
      onDragLeave={(event) => { if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) setOver(false); }}
      onDrop={(event) => { if (!carriesFiles(event)) return; event.preventDefault(); setOver(false); importFiles([...(event.dataTransfer?.files ?? [])]); }}>
      <div ref={bandRef} class="secret-band" role="group" aria-label="Add secrets" {...(canImport && !props.form ? sources : {})}>
        {props.form
          ? <SecretForm key={props.form.key} target={props.form.target} onCancel={() => props.onForm(false)} onDone={() => { props.onForm(false); props.onSaved(); }} />
          : browserOpen
          ? (
            <>
              <div class="secret-band-body secret-browser-list">
                {browserSources.map((source) => (
                  <label key={source.id} class="secret-browser-row">
                    <input type="checkbox" checked={checked.has(source.id)} onChange={() => toggleBrowser(source.id)} />
                    <span>{source.label}</span>
                    <span class="muted">{loginCount(source.logins)}</span>
                  </label>
                ))}
              </div>
              <BandFoot line={line?.text ?? BAND_HINT} tone={line?.tone ?? 'muted'}>
                <Button variant="primary" class="small" busy={busy === 'import'} disabled={!checked.size || busy !== ''} onClick={importBrowsers}>Import</Button>
                <button type="button" class="button ghost small" onClick={() => { setBrowserOpen(false); setLine(undefined); }}>Cancel</button>
              </BandFoot>
            </>
          )
          : (
            <>
              <div class="secret-band-body grow"><NameValueRows rows={rows} onChange={(next) => { setRows(next); setLine(undefined); }} onEnter={add} /></div>
              <BandFoot line={line?.text ?? BAND_HINT} tone={line?.tone ?? 'muted'}>
                <Button variant="primary" class="small" busy={busy === 'add'} disabled={!ready.length || busy !== ''} onClick={add}>Add</Button>
                {canImport && (
                  <button type="button" class="button secondary small" onClick={pick}>Choose file…</button>
                )}
                {trust && (
                  <button type="button" class="button secondary small" disabled={busy !== ''} onClick={openBrowsers}>Browser passwords…</button>
                )}
                <button type="button" class="button ghost small secret-band-more" onClick={() => props.onForm(true)}>Login, card or fields…</button>
              </BandFoot>
            </>
          )}
      </div>
      {props.children}
    </div>
  );
}

/** The composer's secret mode: rows above the text; each row with a value goes to the vault and comes back as a chip (`room`: how many more fit). */
export function ChatSecretBar(props: { target: ChatTarget; current: () => boolean; room: number; onAttach: (id: string) => void; onLeave: () => void }) {
  const [rows, setRows] = useState<KvRow[]>(() => [fresh()]);
  const [line, setLine] = useState<Line | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.querySelector<HTMLElement>('.secret-kv-value')?.focus(); }, []); // a pasted value lands masked
  const { ready, blocked } = readyRows(rows, false);

  const attach = async () => {
    if (busy) return;
    if (blocked || ready.length > props.room) { setLine({ text: blocked || `A message carries at most 20 secrets – ${props.room} more fit.`, tone: 'error' }); return; }
    setBusy(true);
    const sent = await sendRows(rows, ready, async (row) => {
      if (!props.current()) throw new Error('Open the original chat again.');
      checkChatTarget(props.target);
      const saved = await rpc.call('secrets.capture', { ...props.target, value: row.value, description: row.name.trim(), clientId: row.id });
      if (!props.current()) throw new Error('Open the original chat again.');
      props.onAttach(saved.id);
    }).finally(() => setBusy(false));
    if (!sent.failure) { props.onLeave(); return; }
    setRows(sent.left);
    setLine({ text: sent.failure, tone: 'error' });
  };

  return (
    <div ref={ref} class="secret-band chat" role="group" aria-label="Secret"
      onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); props.onLeave(); } }}>
      <div class="secret-band-body"><NameValueRows rows={rows} onChange={(next) => { setRows(next); setLine(undefined); }} onEnter={() => void attach()} /></div>
      <BandFoot line={line?.text ?? 'Stored encrypted; agents use it by its handle'} tone={line?.tone ?? 'muted'}>
        <Button variant="primary" class="small" busy={busy} disabled={!ready.length} onClick={() => void attach()}>Attach</Button>
        <button type="button" class="icon-button small secret-band-close" aria-label="Leave secret mode" title="Back to the message (Esc)" onClick={props.onLeave}><Icon name="x" size={16} /></button>
      </BandFoot>
    </div>
  );
}
