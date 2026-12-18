// settings.json as a kind of the version-vector sync (identity-sync P6b): one unit per settings unit – a section with its
// frozen keys, a key of its own, or a free section (settings.ts: which units there are, what stays on each PC, what is
// kept for a newer version) – between the CEO users' PCs. The store's 'settings.updated' names every unit; only one whose
// shared part changed takes a stamp. The merge rule is in the write: a unit that wins becomes a settings.update patch; at
// the first sync (both versions from before the sync: the older device's wins, apply.ts arrivingOrder) the joiner merges –
// what only it had and the texts set there stay – and its merged unit travels back as its own change ('kept'). A unit this
// PC does not know is kept as it came (kv 'sync.settings', bounded) and travels on as it is; a key it learns later (an
// update) moves into settings.json when the kind starts (adopt). Two CEOs of one company are two people: of the profile
// each takes only the company's part from the other; a person's new name from their own PC renames their account here too.
// Owns: the settings units. Never: writes settings.json itself (the store does), or takes a unit that stays on its PC.

import type { RuntimeServices } from '../../../contracts.ts';
import type { SettingsPatch } from '../../../../shared/model/system.ts';
import { unknownKeys } from '../../../settings/validate.ts';
import { KvRepo } from '../../../store/kv.ts';
import { renamedElsewhere } from '../../../root/profiles.ts';
import { addPart, FREE, KEPT, MAX_KEPT, MAX_KEPT_CHARS, othersPart, pick, plain, settingsPatch, syncedSettings, travels, unitOf, type Kept, type Plain } from '../settings.ts';
import type { Changed, Kind } from './kind.ts';

const errorText = (error: unknown) => String((error as Error)?.message ?? error);

export function settingsKind(s: RuntimeServices): Kind {
  const kv = new KvRepo(s.db);
  const kept = () => new Map(kv.list<Kept>(KEPT, '').map(({ key, value }) => [key, value]));
  const keep = (name: string, entry: Kept | undefined) => { if (entry) kv.set(KEPT, name, entry, s.clock.now()); else kv.delete(KEPT, name); };
  const shared = () => syncedSettings(s.settings.get(), kept());

  /** What was kept and this PC knows now (a later version) moves into settings.json; the rest stays kept. */
  const adopt = () => {
    const settings = s.settings.get();
    const patch: Plain = {};
    const done = new Map<string, Kept | undefined>();
    for (const [name, entry] of kept()) {
      if (entry.keys) {
        const known = Object.keys(entry.keys).filter((key) => unitOf(name) && !unknownKeys(name, { [key]: true }).length);
        if (!known.length) continue;
        addPart(patch, name, pick(entry.keys, known));
        const rest = Object.fromEntries(Object.entries(entry.keys).filter(([key]) => !known.includes(key)));
        done.set(name, Object.keys(rest).length ? { keys: rest } : undefined);
      } else if (unitOf(name)) {
        for (const [section, part] of Object.entries(settingsPatch(settings, { [name]: entry.v ?? null }) as Plain)) addPart(patch, section, part as Plain);
        done.set(name, undefined);
      }
    }
    if (!done.size) return;
    try {
      if (Object.keys(patch).length) s.settings.update(patch as SettingsPatch);
      for (const [name, entry] of done) keep(name, entry);
    } catch (error) {
      s.log.warn('kept settings not taken', { units: [...done.keys()], error: errorText(error) }); // they stay kept and travel as they are
    }
  };

  return {
    name: 'settings',
    read: (name) => {
      const all = shared();
      return name in all ? { value: all[name] ?? null } : undefined;
    },
    has: (name) => name in shared(),
    keys: () => Object.keys(shared()),
    write: (name, state, ctx) => {
      if (!travels(name)) return; // this PC's own (an older PC's unit of the security section …): never taken
      const me = s.numbers?.self()?.user;
      const sender = ctx.from.user?.n;
      const before = s.settings.get().profile?.name;
      const taken = me !== undefined && sender !== undefined && me !== sender ? othersPart(name, state.value, s.settings.get()) : state.value;
      if (taken === undefined && state.value !== undefined) return;
      const value = taken ?? null;
      const unit = unitOf(name);
      if (!unit) { // a newer version's unit: kept as it came, while there is room
        const room = kept();
        if (room.has(name) || (room.size < MAX_KEPT && JSON.stringify(value).length <= MAX_KEPT_CHARS)) keep(name, { v: value });
        return;
      }
      if (!unit.key && !FREE.has(name) && plain(value)) {
        const lacked = pick(value, unknownKeys(name, value)); // a section's keys this PC does not know: kept with it
        keep(name, Object.keys(lacked).length ? { keys: lacked } : undefined);
      }
      const first = ctx.at === 0; // both from before the sync: the joiner merges
      const patch = settingsPatch(s.settings.get(), { [name]: value }, first);
      if (Object.keys(patch).length) s.settings.update(patch);
      if (patch.profile?.name && me !== undefined && me === sender) {
        try { renamedElsewhere(s.host.app, before, patch.profile.name); } catch (error) { s.log.warn('account not renamed', { error: errorText(error) }); }
      }
      return first ? 'kept' : undefined;
    },
    drop: () => {}, // a unit is never removed, a cleared key travels as null
    emit: () => {}, // the store announces settings.updated
    listen: (changed: Changed) => {
      adopt();
      return s.bus.on('settings.updated', () => { for (const name of Object.keys(shared())) changed('settings', name); });
    },
  };
}
