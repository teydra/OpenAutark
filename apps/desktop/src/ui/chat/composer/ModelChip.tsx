// Model chip in the composer: the picked model's short name ("Opus 5.5") + the picked effort; with nothing picked the agent's
// start model (11.12.2026: the one the "too small" card's pick sets), else just
// "Auto" (owner F26, 16.11.2026: Auto is the visible default; 26.11.2026: never "Auto · <model>" – a group chat's agents
// do not all run on one). 26.11.2026 (owner): a pick applies to the NEXT message only – the runtime stamps it on that line
// and takes it off the chat when the line is sent (chat/service.ts, sticky-model.ts withoutChoice), so the chip is
// "Auto" again; the pick reaches the agent as a hint on that line and never changes the agent's own model (its agent page
// does). Menu: first "Auto" (nothing picked, the AI decides) – its word alone, it is no
// one model (23.1.47); then one searchable list of the chat models in catalog order, each model ONCE
// per provider and model id. More models holds catalog-marked older versions, including a saved choice.
// Account details are informational. A suggestion cannot constrain billing or the route.
// Everything here is a suggestion (B-083, owner 08.11.: "nur … ein kleiner Tipp"): a pick writes settings.modelHints –
// 13.11.2026: information for the agent on the person's line (runtime/context/render.ts suggestionTag), never a route;
// the agent or its subconscious set the model with model.set; Auto clears this agent's model, effort and
// temperature (pickPatch). A connection that may not change the chat sees a plain label.
// Owns: the chip and its menu. Never: changes the agent's identity or global defaults, or routes.

import { useEffect, useRef, useState } from 'preact/hooks';
import type { ConversationSettings, ConversationSummary } from '../../../shared/model/chat.ts';
import type { Effort } from '../../../shared/model/providers.ts';
import { Icon, Popover } from '../../lib/ui.tsx';
import { accounts, agentMap, models, settings as appSettings } from '../../lib/store.ts';
import { rpc } from '../../lib/rpc.ts';
import { can } from '../../lib/session.ts';
import { toastError } from '../../lib/toasts.ts';
import { isChatModel } from '../../lib/model-fit.ts';
import { modelShortName as shortName, startModelId } from '../../lib/model-name.ts';
import { pickedModel, pickerRows, rowHint, visibleRows, type PickerRow } from '../../lib/model-picker.ts';
import { AUTO } from '../../lib/route-preview.ts';
import { EFFORT_LABEL } from '../live-text.ts';

type Patch = Pick<ConversationSettings, 'models' | 'modelHints' | 'efforts' | 'temperatures'>;

/** The effort cells when the suggested model lists none of its own (nothing suggested, or an API row's ['none']). */
const EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];
/** Where the slider's thumb rests, dimmed, while the temperature is Auto. */
const AUTO_AT = 0.5;
/** B-083 (live 09.11.2026, owner 09.11.: thinking stays on): where a suggested temperature reaches – the runtime's TEMPERATURE_FACT for the person. */
export const TEMPERATURE_TIP = 'Thinking comes first, so a temperature goes only where it costs none: to the API and local models that take one. Claude and Codex keep their own setting – older Claude models take one only without thinking, the newer ones none, Codex not at all; there the agent varies its drafts.';

async function save(chat: ConversationSummary, patch: Patch, failed = 'Model could not be changed'): Promise<boolean> {
  try {
    await rpc.call('chats.update', { id: chat.id, settings: patch });
    return true;
  } catch (error) { toastError(error, failed); return false; }
}

/** `record` without `key`, as a fresh object (chats.update replaces the whole record). */
function without<T>(record: Record<string, T> | undefined, key: string): Record<string, T> {
  const next = { ...(record ?? {}) };
  delete next[key];
  return next;
}

/** The model the person suggested for the agent in this chat (an older chat may still hold it in `models`). */
export function chosenModel(settings: ConversationSettings, agentId: string): string | undefined {
  const id = settings.modelHints?.[agentId] ?? settings.models?.[agentId];
  return id && id !== 'auto' ? id : undefined;
}

/**
 * What picking `modelId` writes: the suggestion for this agent (modelHints; an older chat's `models` entry goes).
 * 'auto' = nothing suggested: this agent's model, effort and temperature go (`temperatures` only when one is stored).
 */
export function pickPatch(settings: ConversationSettings, agentId: string, modelId: string): Patch {
  const rest = without(settings.models, agentId);
  if (modelId !== 'auto') return { models: rest, modelHints: { ...(settings.modelHints ?? {}), [agentId]: modelId } };
  const patch: Patch = { models: rest, modelHints: without(settings.modelHints, agentId), efforts: without(settings.efforts, agentId) };
  if (settings.temperatures?.[agentId] !== undefined) patch.temperatures = without(settings.temperatures, agentId);
  return patch;
}

function ModelRow(props: { row: PickerRow; selected: boolean; hint?: string; onPick: (id: string) => void }) {
  const { row, hint } = props;
  return (
    <div class="model-entry">
      <button type="button" class={`menu-item model-option${row.wait ? ' unavailable' : ''}`} role="menuitemradio" aria-checked={props.selected}
        disabled={!hint || Boolean(row.wait)} onClick={() => hint && props.onPick(hint)}>
        <span class="menu-label">
          <span>{row.name}</span>
          <small class="model-identity">{row.copies[0].provider} · {row.model}</small>
          {!hint && <small>Source choice unavailable</small>}
        </span>
        {row.wait && <span class="menu-hint">{row.wait}</span>}
        {props.selected && <Icon name="check" size={16} class="menu-check" />}
      </button>
      <details>
        <summary>Sources and billing</summary>
        {row.details.map((detail) => <div>{detail}</div>)}
      </details>
    </div>
  );
}

const tempText = (value: number | undefined) => (value === undefined ? AUTO : value.toFixed(1));
const tenths = (event: Event) => Math.round(Number((event.target as HTMLInputElement).value) * 10) / 10;

/**
 * The suggested temperature: a slider 0.0–1.0 in tenths, saved when it is let go (not while it moves; a tap on Auto's
 * resting point saves 0.5, which fires no change), its value in a fixed cell beside it, and "Auto" (no value).
 * `draft` is what the slider shows until the saved value arrives (null = Auto).
 */
function TemperatureRow(props: { value: number | undefined; onSave: (value: number | undefined) => Promise<boolean> }) {
  const [draft, setDraft] = useState<number | null | undefined>();
  useEffect(() => setDraft(undefined), [props.value]);
  const shown = draft === undefined ? props.value : draft ?? undefined;
  const commit = (value: number | undefined) => {
    setDraft(value ?? null);
    void props.onSave(value).then((saved) => { if (!saved) setDraft(undefined); });
  };
  return (
    <div class={`temp-row${shown === undefined ? ' auto' : ''}`} role="group" aria-label="Temperature" title={TEMPERATURE_TIP}>
      <span class="temp-label">Temperature</span>
      <input class="temp-slider" type="range" min={0} max={1} step={0.1} value={shown ?? AUTO_AT} aria-label="Temperature"
        aria-valuetext={tempText(shown)} onInput={(event) => setDraft(tenths(event))} onChange={(event) => commit(tenths(event))}
        onPointerUp={(event) => { if (shown === undefined) commit(tenths(event)); }} />
      <span class="temp-value">{tempText(shown)}</span>
      <button type="button" class="temp-auto" disabled={shown === undefined} onClick={() => commit(undefined)}>{AUTO}</button>
    </div>
  );
}

export function ModelChip(props: { chat: ConversationSummary; agentId: string | null; openSignal?: number }) {
  const { chat, agentId } = props;
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState(false);
  const [query, setQuery] = useState('');
  useEffect(() => { if (props.openSignal) setOpen(true); }, [props.openSignal]);
  useEffect(() => { if (!open) { setQuery(''); setMore(false); } }, [open]); // the catalog comes with every (re)connect (store.loadAll)
  if (!agentId) return <span class="chip model-chip placeholder" aria-hidden="true" />;

  const { settings } = chat;
  // 11.12.2026 (#620 leftover): with nothing suggested for this line the chip names the agent's start model – what the router starts it on,
  // and what the "too small" card's pick writes (ModelPolicy.pin) – instead of "Auto" beside a card that says "Haiku 5.5"
  // 11.12.2026 (review of #676): two values. `suggested` is the person's pick for this line and drives the menu (Auto is checked
  // while nothing is suggested); `start` only fills the label, and only while an account serves it (servesModel – the router's own rule).
  const suggested = chosenModel(settings, agentId);
  const start = suggested ? undefined : startModelId(agentMap.value.get(agentId)?.modelPolicy?.pin, models.value, accounts.value);
  const chosen = suggested ?? start;
  const picked = suggested ? pickedModel(suggested, models.value) : undefined;
  const effort = settings.efforts?.[agentId] as Effort | undefined;
  const stored = settings.temperatures?.[agentId];
  const temperature = typeof stored === 'number' ? stored : undefined;
  const sub = effort ? EFFORT_LABEL[effort] : undefined;
  // 26.11.2026 (owner): nothing picked reads "Auto" and nothing else – no routed model after it (a group chat's agents do not
  // all run on one); a picked effort stays beside it
  const after = sub;
  const pick = (id: string) => {
    setOpen(false);
    // Re-selecting a saved hint must not rewrite a legacy models entry.
    if (id !== suggested) void save(chat, pickPatch(settings, agentId, id));
  };
  const saveTemperature = (value: number | undefined) => save(chat, {
    temperatures: value === undefined ? without(settings.temperatures, agentId) : { ...(settings.temperatures ?? {}), [agentId]: value },
  }, 'Temperature could not be changed');
  const label = (
    <span class="chip-label">
      {chosen ? shortName(chosen) : AUTO}{after && <span class="sub">{` ${after}`}</span>}
    </span>
  );
  if (!can('chats.update')) return <span class="chip model-chip static">{label}</span>;
  const q = query.trim().toLowerCase();
  const paidUse = appSettings.value?.routing.allowPaidFallback === true;
  const chatModels = open ? models.value.filter((model) => isChatModel(model) || picked?.copies.includes(model)) : [];
  const all = pickerRows(chatModels, accounts.value, Date.now(), paidUse, picked);
  // An exact saved copy keeps its own efforts even when another source offers more.
  const copies = picked?.copies ?? [];
  const listed: readonly Effort[] = EFFORTS.filter((value) => copies.some((model) => model.efforts.includes(value)));
  // a suggested effort the model lacks keeps its cell (lit, so a tap takes it back)
  const efforts = listed.length && (!effort || listed.includes(effort)) ? listed : EFFORTS;
  const list = visibleRows(all, picked?.key, q, more);
  const renderRow = (row: PickerRow) => <ModelRow key={row.key} row={row} selected={picked?.key === row.key}
    hint={rowHint(row, picked, models.value)} onPick={pick} />;
  const older = list.filter((row) => row.newer);
  const hasMore = !q && all.some((row) => row.newer && row.key !== picked?.key);

  return (
    <>
      <button ref={ref} type="button" class="chip model-chip" aria-haspopup="menu" aria-expanded={open} title="Model" onClick={() => setOpen(!open)}>
        {label}
        <Icon name="caret-down" size={12} class="chip-caret" />
      </button>
      <Popover anchor={ref.current} open={open} onClose={() => setOpen(false)} placement="top-end" width={300} class="menu model-menu" role="menu" label="Model">
        <input class="input menu-search" type="text" placeholder="Search models" aria-label="Search models" value={query} autoFocus
          onInput={(event) => setQuery((event.target as HTMLInputElement).value)} />
        <div class="model-list">
          {!q && (
            <button type="button" class="menu-item" role="menuitemradio" aria-checked={!suggested} onClick={() => pick('auto')}>
              <span class="menu-label"><span>{AUTO}</span></span>
              {start && <span class="menu-hint">Start model: {shortName(start)}</span>}
              {!suggested && <Icon name="check" size={16} class="menu-check" />}
            </button>
          )}
          <p class="menu-title">Model suggestion only. Routing chooses the account{appSettings.value && !paidUse ? '.' : ' and may use a paid API.'}</p>
          {suggested && !picked && <p class="menu-title">Saved suggestion · {suggested}</p>}
          {list.filter((row) => !row.newer).map(renderRow)}
          {!hasMore && older.length > 0 && <p class="menu-title">More models</p>}
          {hasMore && (
            <button type="button" class="menu-item" role="menuitem" aria-expanded={more} onClick={() => setMore(!more)}>
              More models <Icon name={more ? 'caret-down' : 'caret-right'} size={14} />
            </button>
          )}
          {older.map(renderRow)}
          {q && !list.length && <p class="empty-state">No models</p>}
        </div>
        <TemperatureRow key={agentId} value={temperature} onSave={saveTemperature} />
        <div class="menu-section effort-row" role="group" aria-label="Effort">
          {efforts.map((value) => (
            <button type="button" key={value} class={`effort${effort === value ? ' on' : ''}`} aria-pressed={effort === value}
              onClick={() => void save(chat, { efforts: effort === value ? without(settings.efforts, agentId) : { ...(settings.efforts ?? {}), [agentId]: value } })}>
              {EFFORT_LABEL[value]}
            </button>
          ))}
        </div>
      </Popover>
    </>
  );
}
