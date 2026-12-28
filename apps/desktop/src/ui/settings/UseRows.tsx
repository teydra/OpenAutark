// Settings › Models (15.12.2026, spec A): the use rows – one select per model use, straight from models.uses (what it
// resolves to now, its choices) and written by models.setUse (which answers the whole list again) – and the ability
// lines from abilities.status for what has no choice of its own (hearing sounds, seeing, the web, the PC).
// Owns: how a use and an ability look here. Never: which models serve a use (runtime/models/uses.ts) or a route.

import type { Ability, AbilityId } from '../../shared/model/abilities.ts';
import { HEAR_CLAUDE, USE_ABOUT, USE_LABELS, type ModelUse, type UseNow } from '../../shared/model/models-uses.ts';
import { acceptClaude } from './claude-yes.ts';
import { shownChoice } from './use-shown.ts';
import { rpc } from '../lib/rpc.ts';
import { accounts, models, settings } from '../lib/store.ts';
import { can } from '../lib/session.ts';
import { toastError } from '../lib/toasts.ts';
import { ActionButton, Note, Row, Select, useAsync, type AsyncState, type Option } from './controls.tsx';

/** What a use or an ability can run on changes with these: an account, a model (a download), the settings – or a reconnect, which loads them anew. */
const changes = () => [accounts.value, models.value, settings.value];

/** models.uses, loaded once per page and shared by its groups (where this session may read it). */
export function useUses(): AsyncState<UseNow[]> {
  return useAsync(async () => (can('models.uses') ? rpc.call('models.uses') : []), changes());
}

/** The line under a use: what it is for, then why it does not run as picked (or a limit) – the select itself names the model that runs. */
function useHint(now: UseNow): string {
  const runs = now.gone ? `${now.gone} – not available now${now.name ? `, ${now.name} runs` : ''}` : now.note;
  return [USE_ABOUT[now.use], runs].filter(Boolean).join(' · ');
}

export function UseRows(props: { uses: AsyncState<UseNow[]>; only: readonly ModelUse[] }) {
  const { data, set } = props.uses;
  if (!data) return null; // what failed is said once, by the page (Settings.tsx)
  const write = can('models.setUse');
  const choose = async (use: ModelUse, value: string) => {
    try {
      if (use !== 'stt' || value !== HEAR_CLAUDE) set(await rpc.call('models.setUse', { use, value }));
      else set(await acceptClaude(false) ? await rpc.call('models.uses') : [...data]); // only with a yes to its notice; without one the select shows what stands
    } catch (err) { toastError(err); }
  };
  return (
    <>
      {props.only.map((use) => {
        const now = data.find((item) => item.use === use);
        if (!now) return null;
        const shown = shownChoice(now);
        const options: Array<Option<string>> = shown.choices.map((choice) => ({
          value: choice.value, label: choice.label, hint: choice.note, disabled: choice.fit === 'too-big',
        }));
        if (!options.some((option) => option.value === shown.value)) options.push({ value: shown.value, label: now.gone ?? now.name ?? shown.value });
        const download = now.action?.kind === 'download-model' && now.action.target;
        return (
          <Row key={use} class={`use-row use-${now.state}`} label={USE_LABELS[use]} hint={useHint(now)}>
            {download && write && <ActionButton label={now.action!.label} onClick={() => void choose(use, download)} />}
            <Select label={USE_LABELS[use]} value={shown.value} options={options} disabled={!write} onChange={(value) => void choose(use, value)} />
          </Row>
        );
      })}
    </>
  );
}

const ABILITY_LABELS: Readonly<Partial<Record<AbilityId, string>>> = {
  'hear-sounds': 'Hear sounds', 'see-images': 'See images', 'see-video': 'See video', 'use-web': 'Use websites', 'use-pc': 'Use this PC',
};
const STATE_TEXT = { ready: 'Ready', setup: 'Needs setup', off: 'Off' } as const;

/** abilities.status, loaded once per page and shared by its groups (where this session may read it). */
export function useAbilities(): AsyncState<Ability[]> {
  return useAsync<Ability[]>(async () => (can('abilities.status') ? rpc.call('abilities.status') : []), changes());
}

/** The abilities without a use of their own, one line each: what provides it, or why not. */
export function AbilityRows(props: { abilities: AsyncState<Ability[]>; only: readonly AbilityId[] }) {
  return (
    <>
      {(props.abilities.data ?? []).filter((ability) => props.only.includes(ability.id)).map((ability) => (
        <Row key={ability.id} class={`ability-row use-${ability.state}`} label={ABILITY_LABELS[ability.id]!}
          hint={[ability.source, ability.note].filter(Boolean).join(' · ') || undefined}>
          <Note tone={ability.state === 'ready' ? 'ok' : 'muted'}>{STATE_TEXT[ability.state]}</Note>
        </Row>
      ))}
    </>
  );
}
