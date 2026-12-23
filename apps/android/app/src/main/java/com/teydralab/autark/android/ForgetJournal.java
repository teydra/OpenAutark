// Owns: what "Forget this phone" still owes on this phone when the screen that started it is gone or the process ended
// (task_7h78g0xj, Konrad 1.12.2026: the phone forgets locally even when no PC answers): the company whose Forget began and
// its origin (a Forget that did not end finishes at the next start), the origins whose page storage – localStorage,
// sessionStorage, Cache Storage, which WebStorage.deleteOrigin leaves – is not proven empty yet (wiped at the next start),
// and what the person still has to hear (the PC did not confirm; the deletion is not proven; "All my devices" went from
// this phone first, because no PC answered: LeaveWishes tells one later).
// Never: depends on Android, deletes anything itself, or hands out an origin a paired company still uses.
package com.teydralab.autark.android;

import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

final class ForgetJournal {
    static final String COMPANY = "forget.company";
    static final String ORIGIN = "forget.origin";
    static final String DEVICE = "forget.device";
    static final String WIPE = "forget.wipe";
    static final String NOTE = "forget.note";
    /** The person still has to hear: the PC did not confirm the sign-out. */
    static final String NOTE_PC = "pc";
    /** The person still has to hear: the company's page storage on this phone is not proven empty. */
    static final String NOTE_WIPE = "wipe";
    /** The company's name while a Forget is "All my devices" that no PC took yet (Stanislaus 21.12.2026), until it is said. */
    static final String ALONE = "forget.alone";
    /** The person still has to hear: the company went from this phone, the other devices follow (the name is ALONE's). */
    static final String NOTE_ALONE = "alone";

    private final Companies.Store store;

    /** The app hands a store that writes at once (SharedPreferences.commit): a process may end right after a step. */
    ForgetJournal(Companies.Store store) { this.store = store; }

    /** The person confirmed: from now on the company is forgotten, also when the screen or the process goes before the end.
     *  `device` is this phone's device id in that company (the key of its bubble target): once its pairing is off the disk the
     *  list no longer names it, and a Forget finished at a later start must still drop that company's target and no other.
     *  N5, fail-closed: true only once the whole entry is on the disk (one commit that carries DiskCommit's change, so it is written
     *  also on a retry after a commit that failed). False – a commit that failed, or another company's Forget still open – leaves
     *  the journal in memory as it was and the caller changes nothing else (no PC sign-out, no deletion) and says so. A false
     *  commit may still have reached the disk (Konrad #371), and the process may end before the rollback or the rollback's own
     *  write may fail: then the disk holds this entry and the next start finishes the Forget the person confirmed (PC not
     *  confirmed, said then) – a false is "not proven", never "not written". */
    boolean begin(String company, String origin, String device) {
        if (company == null || company.isEmpty() || blocks(company)) return false;
        boolean again = company.equals(store.get(COMPANY)); // the same Forget once more (a screen came back): keep what it began with
        String known = again ? store.get(DEVICE) : null;
        String kept = device == null || device.isEmpty() ? known : device;
        String firstOrigin = again && store.get(ORIGIN) != null ? store.get(ORIGIN) : origin;
        Map<String, String> before = new LinkedHashMap<>();
        before.put(WIPE, store.get(WIPE));
        before.put(ORIGIN, store.get(ORIGIN));
        before.put(DEVICE, store.get(DEVICE));
        before.put(COMPANY, store.get(COMPANY));
        before.put(ALONE, store.get(ALONE));
        List<String> origins = wipes();
        if (origin != null && !origin.isEmpty() && !origins.contains(origin)) origins.add(origin);
        Map<String, String> all = new LinkedHashMap<>(); // one commit, the origin listed and the company marked together
        all.put(WIPE, origins.isEmpty() ? null : Json.write(origins));
        all.put(ORIGIN, firstOrigin);
        all.put(DEVICE, kept == null || kept.isEmpty() ? null : kept);
        all.put(ALONE, again ? store.get(ALONE) : null); // a name left over from an earlier Forget never labels this one
        all.put(COMPANY, company);
        if (store.putNow(all)) return true;
        store.putNow(before); // the commit changed memory before it failed: memory goes back, so no Forget that was refused is left to finish at a later write
        return false;
    }

    /** True while a Forget of another company is open: its journal is never overwritten (it still owes that company's device id
     *  and origin to the next start). A journal that was ended in memory but not on the disk is no such Forget – it ended only
     *  after the pairing and the bubble's recipient were on the disk, so overwriting its leftover loses nothing. */
    boolean blocks(String company) {
        String open = store.get(COMPANY);
        return open != null && !open.equals(company);
    }

    /** The device id the running or half-done Forget of `company` began with, or null (another company's, or none known). */
    String deviceOf(String company) { return company != null && company.equals(store.get(COMPANY)) ? store.get(DEVICE) : null; }

    /** The company of a Forget that began and did not end (the process ended between), else null. */
    String leftover() { return store.get(COMPANY); }

    /** That Forget's origin, or null. */
    String leftoverOrigin() { return store.get(ORIGIN); }

    /** The pairing is gone here: `revoked` the PC confirmed, `wiped` the page storage was proven empty (else it stays listed). */
    void ended(String company, String origin, boolean revoked, boolean wiped) {
        if (company != null && company.equals(store.get(COMPANY))) { store.put(COMPANY, null); store.put(ORIGIN, null); store.put(DEVICE, null); }
        if (wiped) wiped(origin);
        if (!revoked) note(NOTE_PC);
        if (!wiped) note(NOTE_WIPE);
        if (store.get(ALONE) != null) note(NOTE_ALONE);
    }

    /** The Forget that began is "All my devices" that no PC of `name` took yet: its end says that the other devices follow
     *  (NOTE_ALONE) – also at a later start, when the process ended in between. */
    void alone(String name) { if (name != null && !name.isEmpty()) store.put(ALONE, name); }

    /** The name NOTE_ALONE is about, once (taken with the note); null when none. */
    String takeAlone() {
        String name = store.get(ALONE);
        if (name != null) store.put(ALONE, null);
        return name;
    }

    /** `ended` only once everything this Forget puts on the disk is there – the pairing's removal (`saved`) and the bubble's
     *  recipient removal (`kept`, ForgetTargets.dropNow). False: nothing changes, the journal stays open with its device id, and the
     *  next start repeats the Forget (every step of it is repeatable). Limit (Felix #434): true proves the pairing and the
     *  recipient on the disk, not the journal's own end – ended() writes with put() and looks at no commit. An end that stays
     *  in memory only leaves the entry on the disk: the next start repeats the already finished Forget (says once more that
     *  the PC did not confirm it), or the next begin overwrites it (ForgetBeginTest GREEN 5). */
    boolean endedWhen(boolean saved, boolean kept, String company, String origin, boolean revoked, boolean wiped) {
        if (!saved || !kept) return false;
        ended(company, origin, revoked, wiped);
        return true;
    }

    /** Every origin whose page storage is still to be wiped. */
    List<String> wipes() {
        List<String> out = new ArrayList<>();
        Object saved = parse(store.get(WIPE));
        if (saved instanceof List) for (Object item : (List<?>) saved) if (item instanceof String && !out.contains(item)) out.add((String) item);
        return out;
    }

    /**
     * The origins to wipe now: not `running` (a Forget of this process still works on it), and never one that `live` (the
     * origins of the companies still paired) holds – that one leaves the list unwiped, its company's data stays (ports are
     * never reused, so only a hand-edited list gets there).
     */
    List<String> due(Collection<String> live, String running) {
        List<String> out = new ArrayList<>();
        for (String origin : wipes()) {
            if (origin.equals(running)) continue;
            if (live.contains(origin)) { wiped(origin); continue; }
            out.add(origin);
        }
        return out;
    }

    /** The page storage of `origin` was proven empty. */
    void wiped(String origin) {
        List<String> left = wipes();
        if (!left.remove(origin)) return;
        store.put(WIPE, left.isEmpty() ? null : Json.write(left));
    }

    /** A wipe at a start proved `origin` empty: once no origin is left to wipe, "not proven" is no longer true and is not said. */
    void proven(String origin) {
        wiped(origin);
        if (!wipes().isEmpty()) return;
        String note = store.get(NOTE);
        if (note == null) return;
        List<String> rest = new ArrayList<>();
        for (String what : note.split(",")) if (!what.isEmpty() && !what.equals(NOTE_WIPE)) rest.add(what);
        store.put(NOTE, rest.isEmpty() ? null : String.join(",", rest));
    }

    /** A wipe at a start did not succeed either: the person hears it again. */
    void unproven() { note(NOTE_WIPE); }

    /** What the person still has to hear (NOTE_PC, NOTE_WIPE, NOTE_ALONE, comma-separated), once; null when nothing. */
    String takeNote() {
        String note = store.get(NOTE);
        if (note != null) store.put(NOTE, null);
        return note;
    }

    private void note(String what) {
        String note = store.get(NOTE);
        if (note == null || note.isEmpty()) store.put(NOTE, what);
        else if (!(',' + note + ',').contains(',' + what + ',')) store.put(NOTE, note + ',' + what);
    }

    private static Object parse(String text) {
        if (text == null) return null;
        try { return Json.parse(text); } catch (IllegalArgumentException error) { return null; }
    }
}
