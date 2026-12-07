// Owns: host checks of N5's failure path (4.12.2026): a Forget commit that returns false, a retry of the Forget in the same
// process (the journal stayed open, e.g. the screen came back), then a process end. SharedPreferences.commit() changes the
// in-memory map before it writes, so after the failed write memory says "A gone" while the disk still holds A; the retry must
// not take that memory for the disk. The prefs here keep memory and disk apart, in two ways of writing: `generations` (Android
// 8+: a sync commit writes while the disk is behind) and without (a commit without a change writes nothing – what the API
// promises no more than). The stores mirror MainActivity.forgetKept and CompanyLink.store (DiskCommit's toggle);
// ForgetWipeTest pins that the app uses the same calls. Synthetic companies and chats only; no device.
// Never: claims what a phone did – it models SharedPreferencesImpl's order (memory, then disk) and nothing more.
package com.teydralab.autark.android;

import com.teydralab.autark.android.relay.PhoneConnection;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

public final class ForgetRetryTest {
    private static int checks;
    private static final String ORIGIN = "http://127.0.0.1:47920";

    /** One SharedPreferences file: memory (`ram`) changes first, the disk only on a write that succeeds. */
    private static final class Prefs {
        final boolean generations;
        Map<String, String> ram = new TreeMap<>();
        Map<String, String> disk = new TreeMap<>();
        long memory, written;
        int fail; // how many writes from now on fail (commit false, the disk unchanged)

        Prefs(boolean generations) { this.generations = generations; }

        /** Editor.commit(): `changes` (null removes) go into memory, then – when this way of writing writes – onto the disk. */
        boolean commit(Map<String, String> changes) {
            boolean changed = false;
            for (Map.Entry<String, String> change : changes.entrySet()) {
                String before = change.getValue() == null ? ram.remove(change.getKey()) : ram.put(change.getKey(), change.getValue());
                if (before == null ? change.getValue() != null : !before.equals(change.getValue())) changed = true;
            }
            if (changed) memory++;
            if (!(generations ? written < memory : changed)) return true; // nothing to write: reported as written
            if (fail > 0) { fail--; return false; }
            disk = new TreeMap<>(ram);
            written = memory;
            return true;
        }

        /** The process ends: the next one reads the disk. */
        void crash() { ram = new TreeMap<>(disk); memory = written; }
    }

    private static Map<String, String> one(String key, String value) {
        Map<String, String> change = new LinkedHashMap<>();
        change.put(key, value);
        return change;
    }

    /** CompanyLink.store on `prefs` (journal: MainActivity.journal, commit per put); `fixed` false: 46dba321's putNow without DiskCommit. */
    private static Companies.Store store(Prefs prefs, boolean fixed) {
        return new Companies.Store() {
            @Override public String get(String key) { return prefs.ram.get(key); }
            @Override public void put(String key, String value) { prefs.commit(one(key, value)); }
            @Override public boolean putNow(Map<String, String> values) {
                Map<String, String> edit = new LinkedHashMap<>(values);
                if (fixed) edit.put(DiskCommit.KEY, DiskCommit.next(prefs.ram.get(DiskCommit.KEY)));
                return prefs.commit(edit);
            }
        };
    }

    /** MainActivity.forgetKept's bubble on `prefs`. */
    private static ForgetTargets.Bubble bubble(Prefs prefs) {
        return new ForgetTargets.Bubble() {
            @Override public Collection<String> keys() { return new ArrayList<>(prefs.ram.keySet()); }
            @Override public boolean removeNow(List<String> keys) {
                Map<String, String> edit = new LinkedHashMap<>();
                for (String key : keys) edit.put(key, null);
                edit.put(DiskCommit.KEY, DiskCommit.next(prefs.ram.get(DiskCommit.KEY)));
                return prefs.commit(edit);
            }
        };
    }

    private static final class Phone {
        final Prefs companies, targets, journal;
        final String a;

        Phone(boolean generations) {
            companies = new Prefs(generations);
            targets = new Prefs(generations);
            journal = new Prefs(generations);
            Map<String, String> list = new HashMap<>();
            Companies rows = new Companies(plain(list), plain(new HashMap<>()));
            a = rows.add(paired("seedA", "devA", '1'));
            rows.add(paired("seedB", "devB", '2'));
            companies.ram.putAll(list);
            companies.disk.putAll(list);
            for (String[] entry : new String[][] {{"target.devA", "chatA"}, {"target_name.devA", "Chat A"}, {"target.devB", "chatB"}, {"target_name.devB", "Chat B"}, {"other", "keep"}}) {
                targets.ram.put(entry[0], entry[1]);
                targets.disk.put(entry[0], entry[1]);
            }
            owed().begin(a, ORIGIN, "devA");
        }

        ForgetJournal owed() { return new ForgetJournal(store(journal, true)); }

        /** MainActivity's order (forgetNative: kept, pairing; forgetCurrent: pairing, kept), then the journal; the list is read
         *  again from the prefs as a screen recreated in this process does. `fixed` false: 46dba321 (no DiskCommit, nothing
         *  to drop counted as saved). */
        boolean forget(boolean pairingFirst, boolean fixed) {
            ForgetJournal owed = owed();
            Companies rows = new Companies(store(companies, fixed), plain(new HashMap<>()));
            boolean kept = false, saved;
            if (!pairingFirst) kept = drop(owed, rows, fixed);
            saved = rows.removeNow(a);
            if (pairingFirst) kept = drop(owed, rows, fixed);
            return owed.endedWhen(saved, kept, a, ORIGIN, true, true);
        }

        private boolean drop(ForgetJournal owed, Companies rows, boolean fixed) {
            if (fixed) return ForgetTargets.dropNow(bubble(targets), owed, rows, a);
            List<String> keys = ForgetTargets.drop(targets.ram.keySet(), owed, rows, a);
            Map<String, String> edit = new LinkedHashMap<>();
            for (String key : keys) edit.put(key, null);
            return keys.isEmpty() || targets.commit(edit);
        }

        void crash() { companies.crash(); targets.crash(); journal.crash(); }

        /** The next start: a journal left open repeats the Forget. */
        boolean restart() { return owed().leftover() != null && forget(false, true); }

        boolean open() { return a.equals(owed().leftover()) && "devA".equals(owed().deviceOf(a)); }

        boolean aOnDisk(boolean pairing) {
            if (!pairing) return targets.disk.containsKey("target.devA") || targets.disk.containsKey("target_name.devA");
            return new Companies(plain(companies.disk), plain(new HashMap<>())).portOf(a) >= 0;
        }

        boolean aGoneBKept() {
            Companies rows = new Companies(plain(companies.disk), plain(new HashMap<>()));
            return !aOnDisk(false) && !aOnDisk(true) && "chatB".equals(targets.disk.get("target.devB"))
                    && "Chat B".equals(targets.disk.get("target_name.devB")) && "keep".equals(targets.disk.get("other"))
                    && rows.size() == 1 && "devB".equals(rows.deviceIdOf(rows.currentId()));
        }
    }

    public static void main(String[] args) {
        for (boolean generations : new boolean[] {false, true}) {
            for (boolean pairingFirst : new boolean[] {false, true}) {
                for (boolean pairingFails : new boolean[] {false, true}) {
                    String what = (pairingFails ? "pairing" : "targets") + " commit false, " + (pairingFirst ? "pairing first" : "targets first")
                            + (generations ? ", Android 8+ writes" : ", writes only on a change");

                    // The trap itself: after the failed commit memory says "A gone", the disk does not.
                    Phone phone = new Phone(generations);
                    (pairingFails ? phone.companies : phone.targets).fail = 1;
                    check(!phone.forget(pairingFirst, true) && phone.open(), what + ": the Forget does not end");
                    check(phone.aOnDisk(pairingFails), what + ": A is still on the disk");
                    boolean memoryGone = pairingFails ? new Companies(store(phone.companies, true), plain(new HashMap<>())).portOf(phone.a) < 0
                            : !phone.targets.ram.containsKey("target.devA");
                    check(memoryGone, what + ": while memory already has A gone");

                    // GREEN: the retry in the same process writes memory onto the disk before the journal ends; then the process ends.
                    check(phone.forget(pairingFirst, true), what + ": the retry in the same process ends the Forget");
                    phone.crash();
                    check(phone.aGoneBKept() && phone.owed().leftover() == null && !phone.restart(), what + ": after the crash A stays gone, B is unchanged, no Forget left");

                    // GREEN: the retry fails too – the journal stays open, the crash and the next start finish it.
                    Phone twice = new Phone(generations);
                    (pairingFails ? twice.companies : twice.targets).fail = 2;
                    check(!twice.forget(pairingFirst, true) && !twice.forget(pairingFirst, true) && twice.open(), what + ": a retry that fails as well leaves the journal open");
                    twice.crash();
                    check(twice.open() && twice.aOnDisk(pairingFails), what + ": after the crash the disk still owes it, and the journal says so");
                    check(twice.restart() && twice.aGoneBKept() && twice.owed().leftover() == null, what + ": the next start removes A, keeps B, ends the journal");

                    // RED: 46dba321 – the retry finds nothing to change in memory. Without a write, the journal ends over a disk that still
                    // holds A, and the crash brings A back with no Forget left. Android 8+ writes the pairing's unchanged commit anyway (its
                    // disk is behind), the empty targets path never commits at all.
                    Phone old = new Phone(generations);
                    (pairingFails ? old.companies : old.targets).fail = 1;
                    old.forget(pairingFirst, false);
                    check(old.forget(pairingFirst, false), what + " (46dba321): the retry ends the Forget");
                    old.crash();
                    boolean lost = !(generations && pairingFails);
                    check(old.aOnDisk(pairingFails) == lost && (old.owed().leftover() == null), what + " (46dba321): A " + (lost ? "is back on the disk, no Forget left – the loss this closes" : "is gone (Android 8+ wrote it)"));
                }
            }
        }

        // DiskCommit toggles: always a change, never a value growing without end.
        check("1".equals(DiskCommit.next(null)) && DiskCommit.next("1") == null, "DiskCommit: absent → 1 → absent");
        check(!com.teydralab.autark.android.phoneuse.BubbleTarget.isTargetKey(DiskCommit.KEY), "DiskCommit's key is no bubble target");
        check(com.teydralab.autark.android.phoneuse.BubbleTarget.forgetKeys(Arrays.asList(DiskCommit.KEY, "target.devA"), "devA", Collections.singletonList("devB")).equals(Collections.singletonList("target.devA")),
                "a Forget never names DiskCommit's key as A's");

        System.out.println("ForgetRetryTest: " + checks + " checks passed");
    }

    private static Companies.Store plain(Map<String, String> map) {
        return new Companies.Store() {
            @Override public String get(String key) { return map.get(key); }
            @Override public void put(String key, String value) { if (value == null) map.remove(key); else map.put(key, value); }
        };
    }

    private static PhoneConnection.Paired paired(String seed, String device, char fingerprint) {
        char[] hex = new char[64];
        Arrays.fill(hex, fingerprint);
        return new PhoneConnection.Paired("wss://relay", seed, device,
                Collections.singletonList(new PhoneConnection.Pc(new String(hex), "pk" + fingerprint, "PC " + fingerprint, "d" + fingerprint)));
    }

    private static void check(boolean ok, String what) {
        checks++;
        if (!ok) throw new AssertionError("check " + checks + " failed: " + what);
    }
}
