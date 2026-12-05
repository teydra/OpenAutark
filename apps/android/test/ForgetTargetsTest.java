// Owns: host checks of N5 (4.12.2026): "Forget this phone" for company A drops A's bubble target and no other company's –
// on the visible path (the activity finishes the Forget) and on the journal's path (the process ended, the next start finishes
// it, also after A's pairing is already off the disk). Synthetic companies and chats only; no device.
// Never: claims what SharedPreferences did on a phone – it runs the decision (ForgetTargets, ForgetJournal, Companies) on maps.
package com.teydralab.autark.android;

import com.teydralab.autark.android.phoneuse.BubbleTarget;
import com.teydralab.autark.android.relay.PhoneConnection;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

public final class ForgetTargetsTest {
    private static int checks;

    public static void main(String[] args) {
        String origin = "http://127.0.0.1:47920";

        // What the old Forget did: every target key went, whichever company's. It is what this test must not allow any more.
        Map<String, String> old = bubble();
        for (String key : new ArrayList<>(old.keySet())) if (BubbleTarget.isTargetKey(key)) old.remove(key);
        check(!old.containsKey("target.devB"), "(old rule) dropping every target key takes company B's recipient too – the N5 loss");

        // The visible path: the activity's own Forget of A (the journal is open, A's row goes first, then what it kept).
        Map<String, String> disk = new HashMap<>();
        Companies rows = new Companies(store(disk), store(new HashMap<>()));
        String a = rows.add(paired("seedA", "devA", '1'));
        String b = rows.add(paired("seedB", "devB", '2'));
        Map<String, String> journalDisk = new HashMap<>();
        ForgetJournal journal = new ForgetJournal(store(journalDisk));
        journal.begin(a, origin, rows.deviceIdOf(a));
        check("devA".equals(journal.deviceOf(a)) && journal.deviceOf(b) == null, "the journal names the forgotten company's device and no other");
        check(rows.removeNow(a), "A's pairing is off the disk");
        Map<String, String> prefs = bubble();
        apply(prefs, ForgetTargets.drop(prefs.keySet(), journal, rows, a));
        check(!prefs.containsKey("target.devA") && !prefs.containsKey("target_name.devA"), "A's target and its title are gone");
        check("chatB".equals(prefs.get("target.devB")) && "Chat B".equals(prefs.get("target_name.devB")), "B's target and title are unchanged");
        check("keep".equals(prefs.get("other")) && prefs.size() == 3, "nothing else of the bubble's prefs is touched");
        journal.ended(a, origin, true, true);
        check(journal.leftover() == null && journal.deviceOf(a) == null && journalDisk.isEmpty(), "the journal ends clean, its device with it");

        // Forgetting B afterwards (A is gone): B's own go, nothing is left of either.
        Map<String, String> bPrefs = new HashMap<>(prefs);
        ForgetJournal second = new ForgetJournal(store(new HashMap<>()));
        second.begin(b, "http://127.0.0.1:47921", rows.deviceIdOf(b));
        rows.removeNow(b);
        apply(bPrefs, ForgetTargets.drop(bPrefs.keySet(), second, rows, b));
        check(bPrefs.size() == 1 && bPrefs.containsKey("other"), "the last company's own target goes with it");

        // The journal's path 1: the process ends after begin, A's row is still on the disk. The next start finishes the Forget.
        Map<String, String> disk2 = new HashMap<>(), journal2 = new HashMap<>();
        Companies live = new Companies(store(disk2), store(new HashMap<>()));
        String a2 = live.add(paired("seedA", "devA", '1'));
        live.add(paired("seedB", "devB", '2'));
        new ForgetJournal(store(journal2)).begin(a2, origin, live.deviceIdOf(a2));
        Companies restart = new Companies(store(disk2), store(new HashMap<>())); // the new process reads the same disk
        ForgetJournal owed = new ForgetJournal(store(journal2));
        check(a2.equals(owed.leftover()) && "devA".equals(owed.deviceOf(a2)), "the next start finds A's Forget and its device");
        Map<String, String> after = bubble();
        apply(after, ForgetTargets.drop(after.keySet(), owed, restart, owed.leftover()));
        check(restart.removeNow(owed.leftover()), "its pairing goes");
        owed.ended(a2, origin, false, false);
        check(!after.containsKey("target.devA") && !after.containsKey("target_name.devA") && "chatB".equals(after.get("target.devB")) && "Chat B".equals(after.get("target_name.devB")),
                "journal path: A's target is gone at the next start, B's stays");
        check(restart.size() == 1 && "devB".equals(restart.deviceIdOf(restart.currentId())), "B is still paired with its device");
        check(owed.wipes().equals(Collections.singletonList(origin)), "A's unproven page storage stays listed for the start's wipe, as before");

        // The journal's path 2: the process ends after A's row was removed, before the target was dropped. The row no longer
        // names the device; the journal still does.
        Map<String, String> disk3 = new HashMap<>(), journal3 = new HashMap<>();
        Companies pair = new Companies(store(disk3), store(new HashMap<>()));
        String a3 = pair.add(paired("seedA", "devA", '1'));
        pair.add(paired("seedB", "devB", '2'));
        new ForgetJournal(store(journal3)).begin(a3, origin, pair.deviceIdOf(a3));
        pair.removeNow(a3);
        Companies restart3 = new Companies(store(disk3), store(new HashMap<>()));
        check(restart3.deviceIdOf(a3) == null && restart3.portOf(a3) == -1, "A's row is gone from the list");
        ForgetJournal owed3 = new ForgetJournal(store(journal3));
        Map<String, String> after3 = bubble();
        apply(after3, ForgetTargets.drop(after3.keySet(), owed3, restart3, owed3.leftover()));
        check(!after3.containsKey("target.devA") && !after3.containsKey("target_name.devA") && "chatB".equals(after3.get("target.devB")),
                "journal path after the removal: A's target goes by the journal's device, B's stays");

        // A journal written without a device (before this change): the row names it while it is there; else nothing is guessed.
        Map<String, String> oldJournal = new HashMap<>();
        oldJournal.put(ForgetJournal.COMPANY, a2);
        oldJournal.put(ForgetJournal.ORIGIN, origin);
        Companies stillThere = new Companies(store(new HashMap<>()), store(new HashMap<>()));
        String a4 = stillThere.add(paired("seedA", "devA", '1'));
        stillThere.add(paired("seedB", "devB", '2'));
        Map<String, String> old1 = bubble();
        apply(old1, ForgetTargets.drop(old1.keySet(), new ForgetJournal(store(oldJournal)), stillThere, a4));
        check(!old1.containsKey("target.devA") && old1.containsKey("target.devB"), "no device in the journal, row present: the row's device decides");
        stillThere.removeNow(a4);
        Map<String, String> old2 = bubble();
        apply(old2, ForgetTargets.drop(old2.keySet(), new ForgetJournal(store(oldJournal)), stillThere, a4));
        check(old2.equals(bubble()), "no device anywhere: no target of any company is dropped");

        // A device id two companies share (a hand-edited list): its keys stay, they are the other company's too.
        Companies twin = new Companies(store(new HashMap<>()), store(new HashMap<>()));
        String t1 = twin.add(paired("seedA", "devX", '1'));
        twin.add(paired("seedB", "devX", '2'));
        Map<String, String> shared = bubble();
        shared.put("target.devX", "chatX");
        ForgetJournal twinJournal = new ForgetJournal(store(new HashMap<>()));
        twinJournal.begin(t1, origin, "devX");
        apply(shared, ForgetTargets.drop(shared.keySet(), twinJournal, twin, t1));
        check("chatX".equals(shared.get("target.devX")) && "chatB".equals(shared.get("target.devB")), "a device id another paired company has keeps its keys");

        // A company without a device id has no key to drop.
        Companies none = new Companies(store(new HashMap<>()), store(new HashMap<>()));
        String n1 = none.add(paired("seedA", "", '1'));
        Map<String, String> unnamed = bubble();
        apply(unnamed, ForgetTargets.drop(unnamed.keySet(), new ForgetJournal(store(new HashMap<>())), none, n1));
        check(unnamed.equals(bubble()), "no device id: nothing is dropped");

        System.out.println("ForgetTargetsTest: " + checks + " checks passed");
    }

    /** The bubble's prefs as two companies leave them (devA/devB), plus a key that is no target. */
    private static Map<String, String> bubble() {
        Map<String, String> out = new TreeMap<>();
        out.put("target.devA", "chatA");
        out.put("target_name.devA", "Chat A");
        out.put("target.devB", "chatB");
        out.put("target_name.devB", "Chat B");
        out.put("other", "keep");
        return out;
    }

    private static void apply(Map<String, String> prefs, List<String> drop) { for (String key : drop) prefs.remove(key); }

    private static PhoneConnection.Paired paired(String seed, String device, char fingerprint) {
        char[] hex = new char[64];
        Arrays.fill(hex, fingerprint);
        return new PhoneConnection.Paired("wss://relay", seed, device,
                Collections.singletonList(new PhoneConnection.Pc(new String(hex), "pk" + fingerprint, "PC " + fingerprint, "d" + fingerprint)));
    }

    private static Companies.Store store(Map<String, String> map) {
        return new Companies.Store() {
            @Override public String get(String key) { return map.get(key); }
            @Override public void put(String key, String value) { if (value == null) map.remove(key); else map.put(key, value); }
        };
    }

    private static void check(boolean ok, String what) {
        checks++;
        if (!ok) throw new AssertionError("check " + checks + " failed: " + what);
    }
}
