// settings.json as a kind of the version-vector sync (identity-sync P6b): one unit per settings unit – a section with its
// frozen keys, a key of its own, or a free section (settings.ts: which units there are, what stays on each PC, what is
// kept for a newer version) – between the CEO users' PCs. The store's 'settings.updated' names every unit; only one whose
// shared part changed takes a stamp. The merge rule is in the write: a unit that wins becomes a settings.update patch; at
// the first sync (both versions from before the sync: the older device's wins, apply.ts arrivingOrder) the joiner merges –
// what only it had and the texts set there stay – and its merged unit travels back as its own change ('kept'). 21.12.2026
// (CEO: a PC that joins never clears what the company already had): so does the PC that was there first with a change the
// joiner made itself around its join, before that sync – the company name it writes at the join outranks the older lines
// here, and its profile lacked the picture –; a later change of the joiner, a clear too, is a change like any. A unit this
// PC does not know is kept as it came (kv 'sync.settings', bounded) and travels on as it is; a key it learns later (an
// update) moves into settings.json when the kind starts (adopt). Two CEOs of one company are two people: each takes only
// the company's keys from the other, and a unit that holds none leaves the line here as it is (skips); a person's new
// name from their own PC renames their account here too. A value this company took over from another company of this PC
// (settings/shared-values.ts) is that company's change: here only the line's hash follows, so no change goes round.
// Owns: the settings units. Never: writes settings.json itself (the store does), or takes a unit that stays on its PC.

import type { RuntimeServices } from '../../../contracts.ts';
import type { SettingsPatch } from '../../../../shared/model/system.ts';
import { KvRepo } from '../../../store/kv.ts';
import { renamedElsewhere } from '../../../root/profiles.ts';
import {
  addPart, FREE, FROZEN_OWN, KEPT, keptKeys, MAX_KEPT, MAX_KEPT_CHARS, othersPart, pick, settingsPatch, syncedSettings, theirsAlone, travels, unitOf,
  unitWith, type Kept, type Plain,
} from '../settings.ts';
import type { Changed, Ctx, Kind } from './kind.ts';
import { errorText, plain } from '../../basics.ts';

/** kv: which of this PC's own keys in a frozen section have their first kept value. */
const SEEDED = 'sync.settings.own';
/** How long after a PC was added its own settings lines still count as written by its join (joinersOwn). */
const JOIN_WINDOW_MS = 10 * 60_000;

export function settingsKind(s: RuntimeServices): Kind {
  const kv = new KvRepo(s.db);
  const kept = () => new Map(kv.list<Kept>(KEPT, '').map(({ key, value }) => [key, value]));
  const keep = (name: string, entry: Kept | undefined) => { if (entry) kv.set(KEPT, name, entry, s.clock.now()); else kv.delete(KEPT, name); };
  const shared = () => syncedSettings(s.settings.get(), kept());
  const otherPerson = (ctx: Ctx): boolean => {
    const me = s.numbers?.self()?.user;
    const sender = ctx.from.user?.n;
    return me !== undefined && sender !== undefined && me !== sender;
  };
  /**
   * A line the sender made itself around its join (devices/connect.ts writes seconds after the accepting PC added it;
   * JOIN_WINDOW_MS allows for the PCs' clocks), in this PC's first catch-up from it, and the sender came into the company
   * after this PC. A later line is the person's – also for a PC that was away at the join or comes back from a backup.
   */
  const joinersOwn = (ctx: Ctx): boolean => {
    const me = s.numbers?.self();
    const mine = me ? s.numbers?.device(me.device) : undefined;
    const theirs = ctx.from.device;
    return ctx.first && ctx.by === ctx.from.id && mine !== undefined && ctx.at <= theirs.addedAt + JOIN_WINDOW_MS
      && (theirs.addedAt > mine.addedAt || (theirs.addedAt === mine.addedAt && theirs.n > mine.n));
  };

  /** What was kept and this PC knows now (a later version) moves into settings.json; the rest stays kept. */
  const adopt = () => {
    const settings = s.settings.get();
    const patch: Plain = {};
    const done = new Map<string, Kept | undefined>();
    for (const [name, entry] of kept()) {
      if (entry.keys) {
        const known = Object.keys(entry.keys).filter((key) => unitOf(name) && !keptKeys(name, { [key]: true }).length);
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

  /** This PC's own keys in a frozen section go on as this company last sent them: kept once, so no unit changes by it. */
  const seed = () => {
    for (const path of FROZEN_OWN) {
      if (kv.get<boolean>(SEEDED, path)) continue;
      const [section, key] = path.split('.');
      const keys = kept().get(section)?.keys;
      const before = s.settings.valueBefore?.(path);
      const value = before === undefined ? ((s.settings.get() as unknown as Plain)[section] as Plain | undefined)?.[key] : before;
      if (value !== undefined && value !== null && !(keys && key in keys)) keep(section, { keys: { ...keys, [key]: value } });
      kv.set(SEEDED, path, true, s.clock.now());
    }
  };

  /** The units that hold a value taken over from another company of this PC since this was last asked. */
  const takenOver = () => new Set((s.settings.drainAdopted?.() ?? []).map(unitWith));

  return {
    name: 'settings',
    read: (name) => {
      const all = shared();
      return name in all ? { value: all[name] ?? null } : undefined;
    },
    has: (name) => name in shared(),
    keys: () => Object.keys(shared()),
    skips: (name, ctx) => otherPerson(ctx) && theirsAlone(name),
    write: (name, state, ctx) => {
      if (!travels(name)) return; // this PC's own (an older PC's unit of the security section …): never taken
      const before = s.settings.get().profile?.name;
      const value = (otherPerson(ctx) ? othersPart(name, state.value, shared()[name]) : state.value) ?? null;
      const unit = unitOf(name);
      if (!unit) { // a newer version's unit: kept as it came, while there is room
        const room = kept();
        if (room.has(name) || (room.size < MAX_KEPT && JSON.stringify(value).length <= MAX_KEPT_CHARS)) keep(name, { v: value });
        return;
      }
      if (!unit.key && !FREE.has(name) && plain(value)) {
        const lacked = pick(value, keptKeys(name, value)); // a section's keys this PC does not apply: kept with it
        keep(name, Object.keys(lacked).length ? { keys: lacked } : undefined);
      }
      const first = ctx.at === 0 || joinersOwn(ctx); // both from before the sync: the joiner merges; the joiner's own from before it: the PC there first does
      const patch = settingsPatch(s.settings.get(), { [name]: value }, first);
      if (Object.keys(patch).length) s.settings.update(patch);
      if (patch.profile?.name && s.numbers?.self()?.user !== undefined && s.numbers.self()?.user === ctx.from.user?.n) {
        try { renamedElsewhere(s.host.app, before, patch.profile.name); } catch (error) { s.log.warn('account not renamed', { error: errorText(error) }); }
      }
      return first ? 'kept' : undefined;
    },
    drop: () => {}, // a unit is never removed, a cleared key travels as null
    emit: () => {}, // the store announces settings.updated
    listen: (changed: Changed) => {
      adopt();
      seed();
      for (const name of takenOver()) changed('settings', name, false, true); // while this company was closed
      return s.bus.on('settings.updated', () => {
        const taken = takenOver();
        for (const name of Object.keys(shared())) changed('settings', name, false, taken.has(name));
      });
    },
  };
}
