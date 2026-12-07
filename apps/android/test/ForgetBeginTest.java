// Owns: host checks of N5's first step (4.12.2026): the Forget's journal entry is on the disk before the PC is asked or anything
// is deleted, and a commit that returns false stops the Forget (fail-closed). The prefs keep memory and disk apart as
// SharedPreferencesImpl does (memory changes first, the disk only on a write that succeeds), in both ways of writing:
// `generations` (Android 8+) and without. Covered: a false begin and a crash, the retry in the same process, another company's
// open journal that must not be overwritten, a leftover entry whose end was never written, a false commit whose write reached
// the disk anyway (Konrad #371: rollback written, rollback failed, process ended before it), and – as the red case – the old
// begin that ignored its commits. Stores mirror MainActivity.journal, CompanyLink.store and forgetKept; ForgetWipeTest pins
// that the app uses the same calls. Synthetic companies and chats only; no device.
// Never: claims what a phone did – it models the order of memory and disk and nothing more.
package com.teydralab.autark.android;

import com.teydralab.autark.android.relay.Entrance;
import com.teydralab.autark.android.relay.Json;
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

public final class ForgetBeginTest {
    private static int checks;

    /** One SharedPreferences file: memory (`ram`) changes first, the disk only on a write that succeeds. */
    private static final class Prefs {
        final boolean generations;
        Map<String, String> ram = new TreeMap<>();
        Map<String, String> disk = new TreeMap<>();
        long memory, written;
        int fail; // how many writes from now on fail (commit false, the disk unchanged)
        String script = ""; // Konrad #371: the next writes, one letter each – 'x' fails, 'w' reaches the disk and still says false; then `fail`
        boolean die; // the process ends right after a putNow that said false (before begin's rollback)

        Prefs(boolean generations) { this.generations = generations; }

        boolean commit(Map<String, String> changes) {
            boolean changed = false;
            for (Map.Entry<String, String> change : changes.entrySet()) {
                String before = change.getValue() == null ? ram.remove(change.getKey()) : ram.put(change.getKey(), change.getValue());
                if (before == null ? change.getValue() != null : !before.equals(change.getValue())) changed = true;
            }
            if (changed) memory++;
            if (!(generations ? written < memory : changed)) return true;
            char next = script.isEmpty() ? (fail > 0 ? 'x' : 'k') : script.charAt(0);
            if (!script.isEmpty()) script = script.substring(1); else if (fail > 0) fail--;
            if (next == 'x') return false;
            disk = new TreeMap<>(ram);
            if (next == 'w') return false; // written, but the process could not confirm it: memory's generation stays unwritten
            written = memory;
            return true;
        }

        void crash() { ram = new TreeMap<>(disk); memory = written; }
    }

    private static Map<String, String> one(String key, String value) {
        Map<String, String> change = new LinkedHashMap<>();
        change.put(key, value);
        return change;
    }

    /** MainActivity.journal / CompanyLink.store: put = one commit, putNow = one commit with DiskCommit's change. */
    private static Companies.Store store(Prefs prefs) {
        return new Companies.Store() {
            @Override public String get(String key) { return prefs.ram.get(key); }
            @Override public void put(String key, String value) { prefs.commit(one(key, value)); }
            @Override public boolean putNow(Map<String, String> values) {
                Map<String, String> edit = new LinkedHashMap<>(values);
                edit.put(DiskCommit.KEY, DiskCommit.next(prefs.ram.get(DiskCommit.KEY)));
                boolean ok = prefs.commit(edit);
                if (!ok && prefs.die) throw new Died();
                return ok;
            }
        };
    }

    /** The process ends here: nothing after this line of the app runs. */
    private static final class Died extends RuntimeException {}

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
        final String a, b;
        boolean asked; // the PC (its sign-out) was asked: a side effect that cannot be taken back

        Phone(boolean generations) {
            companies = new Prefs(generations);
            targets = new Prefs(generations);
            journal = new Prefs(generations);
            Map<String, String> list = new HashMap<>();
            Companies rows = new Companies(plain(list), plain(new HashMap<>()));
            a = rows.add(paired("seedA", "devA", '1'));
            b = rows.add(paired("seedB", "devB", '2'));
            companies.ram.putAll(list);
            companies.disk.putAll(list);
            for (String[] entry : new String[][] {{"target.devA", "chatA"}, {"target_name.devA", "Chat A"}, {"target.devB", "chatB"}, {"target_name.devB", "Chat B"}, {"other", "keep"}}) {
                targets.ram.put(entry[0], entry[1]);
                targets.disk.put(entry[0], entry[1]);
            }
        }

        ForgetJournal owed() { return new ForgetJournal(store(journal)); }

        Companies rows() { return new Companies(store(companies), plain(new HashMap<>())); }

        String origin(String company) { return Entrance.originOf(company.equals(a) ? 47920 : 47921); }

        /** MainActivity.forgetConfirmed: the journal first; only when it is on the disk is the PC asked. */
        boolean confirm(String company) {
            ForgetJournal owed = owed();
            boolean busy = owed.blocks(company);
            if (busy || !owed.begin(company, origin(company), rows().deviceIdOf(company))) return false;
            asked = true;
            return true;
        }

        /** The 4.12. code: begin's commits are not looked at, the PC is asked whatever they said. */
        void confirmOld(String company) {
            Companies.Store plainPut = new Companies.Store() {
                @Override public String get(String key) { return journal.ram.get(key); }
                @Override public void put(String key, String value) { journal.commit(one(key, value)); }
            };
            plainPut.put(ForgetJournal.WIPE, Json.write(Collections.singletonList(origin(company))));
            plainPut.put(ForgetJournal.ORIGIN, origin(company));
            plainPut.put(ForgetJournal.DEVICE, rows().deviceIdOf(company));
            plainPut.put(ForgetJournal.COMPANY, company);
            asked = true;
        }

        /** MainActivity.forgetNative / forgetCurrent: what it kept, the pairing, then the journal may end. */
        boolean finish(String company) { return finish(company, true); }

        boolean finish(String company, boolean confirmed) {
            ForgetJournal owed = owed();
            Companies rows = rows();
            boolean kept = ForgetTargets.dropNow(bubble(targets), owed, rows, company);
            boolean saved = rows.removeNow(company);
            return owed.endedWhen(saved, kept, company, origin(company), confirmed, confirmed);
        }

        void crash() { companies.crash(); targets.crash(); journal.crash(); }

        /** The next start: a journal left open repeats the Forget – as MainActivity.onCreate, without the PC's word (revoked, wiped false). */
        boolean restart() { String left = owed().leftover(); return left != null && finish(left, false); }

        /** What the person hears at that start's forgetNote: the PC did not confirm it. */
        boolean toldNotOnPc() { String note = owed().takeNote(); return note != null && note.contains(ForgetJournal.NOTE_PC); }

        boolean open(String company) { return company.equals(owed().leftover()); }

        boolean untouched(String company) { // the company is still paired and its recipient is there, on the disk
            String device = company.equals(a) ? "devA" : "devB";
            return new Companies(plain(companies.disk), plain(new HashMap<>())).portOf(company) >= 0
                    && targets.disk.containsKey("target." + device) && targets.disk.containsKey("target_name." + device);
        }

        boolean gone(String company) {
            String device = company.equals(a) ? "devA" : "devB";
            return new Companies(plain(companies.disk), plain(new HashMap<>())).portOf(company) < 0
                    && !targets.disk.containsKey("target." + device) && !targets.disk.containsKey("target_name." + device);
        }

        boolean otherKept(String company) { // the other company: pairing, recipient and title as they were; the bubble's unrelated key too
            String other = company.equals(a) ? b : a;
            return untouched(other) && "keep".equals(targets.disk.get("other"));
        }
    }

    public static void main(String[] args) {
        for (boolean generations : new boolean[] {false, true}) {
            String way = generations ? " (Android 8+ writes)" : " (writes only on a change)";

            // RED – the 4.12. begin: its four commits fail, nothing looks at them, the PC is asked, the pairing goes, the process ends
            // before the bubble's recipient is dropped. The disk has no journal and no pairing – and A's recipient stays for good.
            Phone old = new Phone(generations);
            old.journal.fail = 4;
            old.confirmOld(old.a);
            check(old.asked && old.open(old.a), "(old begin)" + way + ": in memory the Forget began");
            check(old.rows().removeNow(old.a), "(old begin) the pairing commit reaches the disk");
            old.crash();
            check(old.owed().leftover() == null && old.targets.disk.containsKey("target.devA") && new Companies(plain(old.companies.disk), plain(new HashMap<>())).portOf(old.a) < 0,
                    "(old begin)" + way + ": after the crash A's pairing is gone, A's recipient is on the disk and no journal owes it – the loss this closes");

            // GREEN 1 – the begin commit fails: nothing is asked, nothing changes, memory and disk say the same, a crash leaves A as it was.
            for (int fails = 1; fails <= 2; fails++) {
                Phone phone = new Phone(generations);
                phone.journal.fail = fails; // 2: the rollback's commit fails as well
                check(!phone.confirm(phone.a) && !phone.asked, "begin fails (" + fails + " write" + (fails > 1 ? "s" : "") + ")" + way + ": the Forget stops, the PC is not asked");
                check(phone.owed().leftover() == null && phone.owed().deviceOf(phone.a) == null && phone.owed().wipes().isEmpty(), "begin fails" + way + ": memory holds no half-begun Forget either");
                phone.crash();
                check(phone.owed().leftover() == null && phone.untouched(phone.a) && phone.untouched(phone.b) && !phone.restart(), "begin fails" + way + ": after the crash both companies are as they were, no Forget is owed");
                // GREEN 2 – the retry in the same process (the person confirms again): the entry is written although memory had moved first.
                Phone retry = new Phone(generations);
                retry.journal.fail = fails;
                check(!retry.confirm(retry.a) && retry.confirm(retry.a) && retry.asked, "retry" + way + ": the second confirm in the same process begins the Forget");
                check("devA".equals(retry.journal.disk.get(ForgetJournal.DEVICE)) && retry.a.equals(retry.journal.disk.get(ForgetJournal.COMPANY)) && retry.origin(retry.a).equals(retry.journal.disk.get(ForgetJournal.ORIGIN))
                        && retry.journal.disk.get(ForgetJournal.WIPE).contains(retry.origin(retry.a)), "retry" + way + ": company, origin, device and listed origin are on the disk");
                retry.crash();
                check(retry.open(retry.a) && "devA".equals(retry.owed().deviceOf(retry.a)) && retry.untouched(retry.a), "retry" + way + ": the crash right after finds the Forget owed, A still whole");
                check(retry.restart() && retry.gone(retry.a) && retry.otherKept(retry.a) && retry.owed().leftover() == null, "retry" + way + ": the next start removes A (pairing and recipient), keeps B's, closes the journal");
            }

            // GREEN 3 – the begin is on the disk, the process ends at each point after it: the start finishes the same way, B is never touched.
            for (int step = 0; step < 3; step++) {
                Phone phone = new Phone(generations);
                check(phone.confirm(phone.a), "begin ok" + way);
                if (step == 1) phone.rows().removeNow(phone.a); // the pairing is off the list: only the journal still names A's device
                if (step == 2) { phone.rows().removeNow(phone.a); ForgetTargets.dropNow(bubble(phone.targets), phone.owed(), phone.rows(), phone.a); }
                phone.crash();
                check(phone.open(phone.a) && phone.restart() && phone.gone(phone.a) && phone.otherKept(phone.a) && phone.owed().leftover() == null, "crash after begin, step " + step + way + ": A removed by the journal's device, B kept, journal closed");
            }

            // GREEN 4 – another company's open journal is never overwritten: B's Forget is refused (nothing asked), A's entry stays whole.
            Phone busy = new Phone(generations);
            check(busy.confirm(busy.a), "A's Forget begins" + way);
            busy.companies.fail = 1; // A's pairing commit fails: its journal stays open
            check(!busy.finish(busy.a) && busy.open(busy.a), "A's pairing commit fails" + way + ": its journal stays open");
            busy.asked = false;
            check(!busy.confirm(busy.b) && !busy.asked && busy.owed().blocks(busy.b) && !busy.owed().blocks(busy.a), "B's Forget while A's is open" + way + ": refused, the PC is not asked");
            check("devA".equals(busy.owed().deviceOf(busy.a)) && busy.origin(busy.a).equals(busy.owed().leftoverOrigin()) && busy.journal.disk.get(ForgetJournal.COMPANY).equals(busy.a), "the refused begin changed nothing: A's device, origin and company are still on the disk");
            check(busy.confirm(busy.a) && "devA".equals(busy.owed().deviceOf(busy.a)), "A's own Forget once more (a screen came back) keeps its device" + way);
            busy.crash();
            check(busy.restart() && busy.gone(busy.a) && busy.otherKept(busy.a) && busy.confirm(busy.b), "the start finishes A, then B's Forget may begin" + way);

            // A device id from the list that is gone (A's pairing already off the list) is not replaced by "no device" on a repeated begin.
            Phone again = new Phone(generations);
            check(again.confirm(again.a), "begin" + way);
            again.rows().removeNow(again.a);
            check(new ForgetJournal(store(again.journal)).begin(again.a, again.origin(again.a), null) && "devA".equals(again.owed().deviceOf(again.a)) && again.owed().wipes().size() == 1,
                    "the same Forget begun again without a device keeps the one it had, and lists its origin once" + way);

            // GREEN 5 – a leftover entry whose end was never written (the Forget itself finished on the disk): beginning B over it loses nothing.
            Phone stale = new Phone(generations);
            check(stale.confirm(stale.a), "begin" + way);
            stale.journal.fail = 4; // the four writes of ended() (company, origin, device, listed origin) do not reach the disk
            check(stale.finish(stale.a) && stale.owed().leftover() == null, "A's Forget ended in memory" + way);
            stale.journal.fail = 0;
            check(stale.journal.disk.get(ForgetJournal.COMPANY).equals(stale.a) && stale.gone(stale.a), "…the disk still has A's journal, though A's pairing and recipient are already gone" + way);
            check(stale.confirm(stale.b), "B's Forget begins over it" + way);
            stale.crash();
            check(stale.open(stale.b) && stale.owed().deviceOf(stale.a) == null && "devB".equals(stale.owed().deviceOf(stale.b)) && stale.gone(stale.a), "B's journal replaced A's finished one: nothing of A is owed" + way);
            check(stale.restart() && stale.gone(stale.b) && stale.owed().leftover() == null, "the start finishes B" + way);

            // GREEN 6 – Konrad #371 / Felix #434: a commit can say false after its write reached the disk. begin says false, the PC
            // is not asked and nothing is deleted now – but whether A stays paired depends on what the disk keeps, so
            // FORGET_NOT_STARTED must not promise it (ForgetWipeTest pins the text).
            // a) the begin lands and says false, its rollback is written: nothing is owed, A and B whole.
            Phone landed = new Phone(generations);
            landed.journal.script = "w";
            check(!landed.confirm(landed.a) && !landed.asked && landed.owed().leftover() == null && landed.journal.disk.get(ForgetJournal.COMPANY) == null,
                    "begin lands but says false, rollback written" + way + ": refused, the PC not asked, the disk owes nothing");
            landed.crash();
            check(landed.owed().leftover() == null && landed.untouched(landed.a) && landed.untouched(landed.b) && !landed.restart(), "…after a crash A is still paired, no Forget is owed" + way);
            // b) the begin lands and says false, the rollback's write fails: the refusal shows, yet the disk holds A's journal.
            Phone stuck = new Phone(generations);
            stuck.journal.script = "wx";
            check(!stuck.confirm(stuck.a) && !stuck.asked && stuck.owed().leftover() == null, "begin lands, rollback fails" + way + ": refused in memory, the PC not asked");
            check(stuck.a.equals(stuck.journal.disk.get(ForgetJournal.COMPANY)) && "devA".equals(stuck.journal.disk.get(ForgetJournal.DEVICE)) && stuck.untouched(stuck.a),
                    "…but A's journal is on the disk while A is still whole" + way);
            stuck.crash();
            check(stuck.open(stuck.a) && stuck.restart() && stuck.gone(stuck.a) && stuck.otherKept(stuck.a) && stuck.owed().leftover() == null && stuck.toldNotOnPc(),
                    "…the next start finishes A's Forget (B's pairing and recipient kept) and says the PC did not confirm it – 'still paired' was only true for now" + way);
            // b') the same, the person tries again in the same process as the refusal says: the Forget begins.
            Phone again2 = new Phone(generations);
            again2.journal.script = "wx";
            check(!again2.confirm(again2.a) && again2.confirm(again2.a) && again2.asked && again2.a.equals(again2.journal.disk.get(ForgetJournal.COMPANY)), "…a retry in the same process begins it" + way);
            // c) the begin lands and says false, the process ends before the rollback runs (no dialog, nothing asked).
            Phone died = new Phone(generations);
            died.journal.script = "w";
            died.journal.die = true;
            boolean ended = false;
            try { died.confirm(died.a); } catch (Died process) { ended = true; }
            died.journal.die = false;
            check(ended && !died.asked, "begin lands, the process ends before the rollback" + way + ": the PC was not asked");
            died.crash();
            check(died.open(died.a) && "devA".equals(died.owed().deviceOf(died.a)) && died.untouched(died.a) && died.untouched(died.b), "…the start finds A's Forget owed, A and B still whole" + way);
            check(died.restart() && died.gone(died.a) && died.otherKept(died.a) && died.owed().leftover() == null && died.toldNotOnPc(),
                    "…and finishes it: A gone by the journal's device, B kept, journal closed, the person hears the PC did not confirm it" + way);
        }

        // Without a device id (nothing to name) and without an origin the begin still commits; an empty company never begins.
        Phone bare = new Phone(true);
        check(!bare.owed().begin(null, "o", "d") && !bare.owed().begin("", "o", "d") && bare.owed().leftover() == null, "no company, no Forget");
        check(bare.owed().begin(bare.a, null, null) && bare.owed().wipes().isEmpty() && bare.owed().deviceOf(bare.a) == null, "a Forget without origin or device begins and lists nothing");

        System.out.println("ForgetBeginTest: " + checks + " checks passed");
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
