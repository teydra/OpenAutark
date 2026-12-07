// Owns: host checks of N5's commit order (4.12.2026, Konrad #366): "Forget this phone" ends its journal only after the
// forgotten company's bubble recipient AND its pairing are confirmed on the disk (commit, never apply). Deterministic fault
// injection on the real decision (ForgetTargets.dropNow, Companies.removeNow, ForgetJournal.endedWhen): a commit that fails, a
// process that ends before any step, and the next start that repeats the Forget. Synthetic companies and chats only; no device.
// Never: claims what SharedPreferences did on a phone – the stores here are maps with a log; ForgetWipeTest pins that
// MainActivity uses the same calls (commit, not apply).
package com.teydralab.autark.android;

import com.teydralab.autark.android.relay.PhoneConnection;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

public final class ForgetEndTest {
    private static int checks;
    private static final String ORIGIN = "http://127.0.0.1:47920";

    /** The process ends before a step: thrown by the fault injection, caught by the test; the disks stay as they are. */
    private static final class Crash extends RuntimeException {
        private static final long serialVersionUID = 1L;
        Crash() { super("process ended", null, false, false); }
    }

    /** Everything on the disk (maps survive a "crash"), and the order in which things reached it. */
    private static final class Phone {
        final Map<String, String> pairing = new HashMap<>();
        final Map<String, String> journal = new HashMap<>();
        final Map<String, String> bubble = new TreeMap<>();
        final List<String> log = new ArrayList<>();
        boolean failTargets, failPairing;
        int crashBefore = -1; // the step number (0, 1, 2) before which the process ends
        int step;
        final String a;

        Phone() {
            Companies rows = new Companies(store(pairing, null, false), store(new HashMap<>(), null, false));
            a = rows.add(paired("seedA", "devA", '1'));
            rows.add(paired("seedB", "devB", '2'));
            bubble.put("target.devA", "chatA");
            bubble.put("target_name.devA", "Chat A");
            bubble.put("target.devB", "chatB");
            bubble.put("target_name.devB", "Chat B");
            bubble.put("other", "keep");
        }

        void mayCrash() { if (step++ == crashBefore) throw new Crash(); }

        /** The journal on the disk, logging what it writes. */
        ForgetJournal journalStore() { return new ForgetJournal(store(journal, log, false)); }

        Companies rows() { return new Companies(store(pairing, log, failPairing), store(new HashMap<>(), null, false)); }

        ForgetTargets.Bubble prefs() {
            return new ForgetTargets.Bubble() {
                @Override public Collection<String> keys() { return new ArrayList<>(bubble.keySet()); }
                @Override public boolean removeNow(List<String> keys) {
                    log.add("targets.commit " + (failTargets ? "failed" : "ok") + " journal-open=" + (journal.get(ForgetJournal.COMPANY) != null));
                    if (failTargets) return false;
                    for (String key : keys) bubble.remove(key);
                    return true;
                }
            };
        }

        /** MainActivity's order (forgetNative: kept, pairing, journal; forgetCurrent: pairing, kept, journal). */
        boolean forget(String company, boolean pairingFirst, boolean revoked, boolean wiped) {
            step = 0;
            ForgetJournal owed = journalStore();
            Companies rows = rows();
            boolean kept;
            boolean saved;
            if (pairingFirst) {
                mayCrash(); saved = rows.removeNow(company);
                mayCrash(); kept = ForgetTargets.dropNow(prefs(), owed, rows, company);
            } else {
                mayCrash(); kept = ForgetTargets.dropNow(prefs(), owed, rows, company);
                mayCrash(); saved = rows.removeNow(company);
            }
            mayCrash();
            return owed.endedWhen(saved, kept, company, ORIGIN, revoked, wiped);
        }

        /** The next start: the journal names the half-done Forget, the same decision runs again (MainActivity.forgetNative). */
        boolean restart() {
            crashBefore = -1;
            failTargets = false;
            failPairing = false;
            String left = journalStore().leftover();
            return left != null && forget(left, false, false, false);
        }

        boolean closed() { return journalStore().leftover() == null && journalStore().leftoverOrigin() == null && journalStore().deviceOf(a) == null; }

        boolean aGone() {
            Companies rows = new Companies(store(pairing, null, false), store(new HashMap<>(), null, false));
            return !bubble.containsKey("target.devA") && !bubble.containsKey("target_name.devA") && rows.portOf(a) < 0;
        }

        boolean bUntouched() {
            Companies rows = new Companies(store(pairing, null, false), store(new HashMap<>(), null, false));
            return "chatB".equals(bubble.get("target.devB")) && "Chat B".equals(bubble.get("target_name.devB")) && "keep".equals(bubble.get("other"))
                    && rows.size() == 1 && "devB".equals(rows.deviceIdOf(rows.currentId()));
        }
    }

    public static void main(String[] args) {
        // RED – what the old code did, as a model: the targets removal was apply() (in memory until a later flush) and the journal
        // ended at once. A process that ends before the flush leaves A's recipient on the disk with nothing left that would drop it.
        Phone old = new Phone();
        old.journalStore().begin(old.a, ORIGIN, "devA");
        old.rows().removeNow(old.a);
        old.journalStore().ended(old.a, ORIGIN, true, true); // the old code ended the journal without waiting for the targets
        // the process ends here: apply()'s pending removal never reaches the disk
        check(old.bubble.containsKey("target.devA") && old.closed(),
                "(old rule) apply + journal ended: A's recipient stays on the disk and the next start has no Forget left to finish – the loss N5 closes");

        // GREEN 1 – the order, proven: both commits reach the disk while the journal is still open, then it ends.
        for (boolean pairingFirst : new boolean[] {false, true}) {
            Phone phone = new Phone();
            phone.journalStore().begin(phone.a, ORIGIN, "devA");
            phone.log.clear();
            check(phone.forget(phone.a, pairingFirst, true, true), "the Forget ends when both are confirmed (" + (pairingFirst ? "pairing first" : "targets first") + ")");
            int targets = indexOf(phone.log, "targets.commit");
            int pairingWrite = indexOf(phone.log, "put companies");
            int ended = indexOf(phone.log, "put forget.company=null");
            check(targets >= 0 && pairingWrite >= 0 && ended > targets && ended > pairingWrite, "the journal is cleared after both commits – log " + phone.log);
            check(phone.log.get(targets).endsWith("journal-open=true"), "the targets are committed while the journal is still open");
            check(phone.aGone() && phone.bUntouched() && phone.closed(), "A is gone, B is unchanged, the journal is closed");
        }

        // GREEN 2 – a targets commit that fails keeps the journal open (with its device id); the next start finishes it.
        for (boolean pairingFirst : new boolean[] {false, true}) {
            Phone phone = new Phone();
            phone.journalStore().begin(phone.a, ORIGIN, "devA");
            phone.failTargets = true;
            check(!phone.forget(phone.a, pairingFirst, true, true), "a failed targets commit does not end the Forget");
            check(phone.a.equals(phone.journalStore().leftover()) && "devA".equals(phone.journalStore().deviceOf(phone.a)), "the journal still names A and its device");
            check(phone.bubble.containsKey("target.devA"), "(nothing was written by the failed commit)");
            check(phone.restart() && phone.aGone() && phone.bUntouched() && phone.closed(),
                    "after a restart A's target is removed (even with A's row already off the list), B is unchanged, the journal ends");
        }

        // GREEN 3 – a pairing commit that fails: the targets are done, the journal stays open, the restart finishes the rest.
        {
            Phone phone = new Phone();
            phone.journalStore().begin(phone.a, ORIGIN, "devA");
            phone.failPairing = true;
            check(!phone.forget(phone.a, false, true, true), "a failed pairing commit does not end the Forget");
            check(phone.a.equals(phone.journalStore().leftover()), "the journal stays open");
            check(phone.restart() && phone.aGone() && phone.bUntouched() && phone.closed(), "the restart finishes it");
        }

        // GREEN 4 – the process ends before each step, in each order; the restart always finishes the same way.
        for (boolean pairingFirst : new boolean[] {false, true}) {
            for (int before = 0; before <= 3; before++) {
                Phone phone = new Phone();
                phone.journalStore().begin(phone.a, ORIGIN, "devA");
                phone.crashBefore = before;
                boolean crashed = false;
                try { phone.forget(phone.a, pairingFirst, true, true); } catch (Crash crash) { crashed = true; }
                String where = "crash before step " + before + (pairingFirst ? " (pairing first)" : " (targets first)");
                check(crashed == (before < 3), where + ": the process ends exactly when injected");
                if (crashed) check(phone.a.equals(phone.journalStore().leftover()), where + ": journal open – the Forget is still owed");
                phone.restart();
                check(phone.aGone() && phone.bUntouched() && phone.closed(), where + ": A removed, B unchanged, journal closed after the restart");
            }
        }

        // GREEN 5 – both commits fail, twice in a row: still open, still repeatable, finally done.
        {
            Phone phone = new Phone();
            phone.journalStore().begin(phone.a, ORIGIN, "devA");
            phone.failTargets = true;
            phone.failPairing = true;
            phone.forget(phone.a, false, true, true);
            phone.forget(phone.a, false, true, true);
            check(phone.a.equals(phone.journalStore().leftover()) && phone.bubble.containsKey("target.devA") && phone.rows().portOf(phone.a) > 0,
                    "nothing changed on the disk, the Forget is still owed");
            check(phone.restart() && phone.aGone() && phone.bUntouched(), "and ends at a start that can write");
        }

        // Nothing to drop (no target of A in memory) is still a commit: memory may hold a removal a failed commit never wrote
        // (ForgetRetryTest), so only a commit that reached the disk ends the Forget.
        {
            Phone phone = new Phone();
            phone.bubble.remove("target.devA");
            phone.bubble.remove("target_name.devA");
            phone.journalStore().begin(phone.a, ORIGIN, "devA");
            phone.failTargets = true;
            check(!phone.forget(phone.a, false, true, true) && indexOf(phone.log, "targets.commit failed") >= 0 && phone.a.equals(phone.journalStore().leftover()),
                    "no target of A in memory and the commit fails: the Forget stays owed");
            phone.failTargets = false;
            check(phone.forget(phone.a, false, true, true) && phone.closed() && phone.bUntouched(), "no target of A, the commit is written: the Forget ends");
        }

        System.out.println("ForgetEndTest: " + checks + " checks passed");
    }

    private static int indexOf(List<String> log, String prefix) {
        for (int i = 0; i < log.size(); i++) if (log.get(i).startsWith(prefix)) return i;
        return -1;
    }

    private static PhoneConnection.Paired paired(String seed, String device, char fingerprint) {
        char[] hex = new char[64];
        Arrays.fill(hex, fingerprint);
        return new PhoneConnection.Paired("wss://relay", seed, device,
                Collections.singletonList(new PhoneConnection.Pc(new String(hex), "pk" + fingerprint, "PC " + fingerprint, "d" + fingerprint)));
    }

    /** A map as a store; `log` records each write ("put companies" for a pairing commit), `failNow` makes putNow write nothing and say false. */
    private static Companies.Store store(Map<String, String> map, List<String> log, boolean failNow) {
        return new Companies.Store() {
            @Override public String get(String key) { return map.get(key); }
            @Override public void put(String key, String value) {
                if (log != null) log.add("put " + key + (key.startsWith("forget.") ? "=" + (value == null ? "null" : "set") : ""));
                if (value == null) map.remove(key); else map.put(key, value);
            }
            @Override public boolean putNow(Map<String, String> values) {
                if (log != null) log.add("put companies" + (failNow ? " failed" : ""));
                if (failNow) return false;
                for (Map.Entry<String, String> entry : values.entrySet()) { if (entry.getValue() == null) map.remove(entry.getKey()); else map.put(entry.getKey(), entry.getValue()); }
                return true;
            }
        };
    }

    private static void check(boolean ok, String what) {
        checks++;
        if (!ok) throw new AssertionError("check " + checks + " failed: " + what);
    }
}
