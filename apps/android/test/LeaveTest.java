// Owns: host checks of leaving a company from the phone (Stanislaus 21.12.2026): the company list's Delete… ('leave' {id, all}
// from the page) is the Forget for "Only this phone"; "All my devices" asks a PC of the company (phone.leave) and only its yes
// – or a pinned PC's {t:'left'} – forgets the company here, without a second phone.forget; without a yes the phone still
// deletes it here (Stanislaus 21.12.2026: leaving on this phone never waits on a PC) and says its PCs keep it.
// The negative cases: another frame, a close of the channel or a refusal is never heard as a PC's leave. PhoneConnection.heardLeft
// and Companies.nameOf run for real; the activity's wiring is read from the sources, as ForgetWipeTest does.
// Never: claims what a phone did – a real device shows the dialogs, the wipe and the PC's answer.
package com.teydralab.autark.android;

import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.PhoneConnection;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;

public final class LeaveTest {
    private static int checks;

    public static void main(String[] args) throws IOException {
        heard();
        names();
        alone();
        wiring();
        System.out.println("LeaveTest: " + checks + " checks passed");
    }

    /** {t:'left'} is taken (and only it); without a listener it is still taken, so it never reaches the page. */
    private static void heard() {
        int[] runs = { 0 };
        Runnable listener = () -> runs[0]++;
        check(PhoneConnection.heardLeft(Json.map("t", "left"), listener) && runs[0] == 1, "{t:'left'} is heard once");
        check(!PhoneConnection.heardLeft(Json.map("t", "floor", "app", "0.3.29"), listener) && runs[0] == 1, "another frame is not a leave");
        check(!PhoneConnection.heardLeft(Json.map("t", "lefts"), listener) && !PhoneConnection.heardLeft(Json.map("left", true), listener) && runs[0] == 1, "only t exactly 'left'");
        check(!PhoneConnection.heardLeft(null, listener) && runs[0] == 1, "no message is no leave");
        check(PhoneConnection.heardLeft(Json.map("t", "left"), null), "with no listener it is still taken (never handed to the page)");
    }

    /** What the dialogs name: the list's own name (the card's, else the company's, else its first PC's); unknown is null. */
    private static void names() {
        Companies rows = new Companies(memory(), memory());
        String a = rows.add(paired("seedA", "devA", '1'));
        check("PC 1".equals(rows.nameOf(a)), "a company without a card is named after its PC, as the list shows it");
        rows.setCurrent(a);
        rows.setCard("Teydra Lab", null, null, null);
        check("Teydra Lab".equals(rows.nameOf(a)), "the card's name once the page sent it");
        check(rows.nameOf("nope") == null, "an unknown company has no name");
        check(rows.listJson(null).contains("\"name\":\"Teydra Lab\""), "the list still shows the same name");
    }

    /** ForgetJournal for real: "All my devices" that no PC carried ends with NOTE_ALONE and its name, said once – also when the
     *  process ended between (a new journal on the same store) – and a plain Forget has no such note. */
    private static void alone() {
        Companies.Store disk = memory();
        ForgetJournal owed = new ForgetJournal(disk);
        check(owed.begin("c1", "http://127.0.0.1:41001", "dev1"), "the Forget begins");
        owed.alone("Teydra Lab");
        ForgetJournal later = new ForgetJournal(disk); // the process ended; the next start finishes the Forget
        check("c1".equals(later.leftover()), "the Forget is still owed at the next start");
        check(later.takeNote() == null && "Teydra Lab".equals(disk.get(ForgetJournal.ALONE)), "before its end nothing is said and the name stays");
        check(later.endedWhen(true, true, "c1", "http://127.0.0.1:41001", true, true), "it ends");
        check(ForgetJournal.NOTE_ALONE.equals(later.takeNote()), "its end says it went from this phone only, even with the PC's row removed and the storage wiped");
        check("Teydra Lab".equals(later.takeAlone()) && later.takeAlone() == null && later.takeNote() == null, "the name is said once");

        ForgetJournal plain = new ForgetJournal(memory());
        check(plain.begin("c2", "http://127.0.0.1:41002", "dev2") && plain.endedWhen(true, true, "c2", "http://127.0.0.1:41002", true, true), "a plain Forget ends");
        check(plain.takeNote() == null && plain.takeAlone() == null, "a plain Forget with everything confirmed says nothing");
        ForgetJournal unconfirmed = new ForgetJournal(memory());
        unconfirmed.alone(null);
        check(unconfirmed.begin("c3", "http://127.0.0.1:41003", "dev3") && unconfirmed.endedWhen(true, true, "c3", "http://127.0.0.1:41003", false, false), "a Forget without the PC ends");
        check("pc,wipe".equals(unconfirmed.takeNote()), "it says the PC and the storage, not alone");

        // A name left over (the process ended after the note was taken, before its name was) never labels a later Forget.
        Companies.Store stale = memory();
        ForgetJournal first = new ForgetJournal(stale);
        check(first.begin("c4", "http://127.0.0.1:41004", "dev4"), "an alone Forget begins");
        first.alone("Old Lab");
        check(first.endedWhen(true, true, "c4", "http://127.0.0.1:41004", true, true) && ForgetJournal.NOTE_ALONE.equals(first.takeNote()), "it ends and its note is taken, its name not");
        ForgetJournal next = new ForgetJournal(stale);
        check(next.begin("c5", "http://127.0.0.1:41005", "dev5") && next.endedWhen(true, true, "c5", "http://127.0.0.1:41005", true, true), "a plain Forget of another company ends");
        check(next.takeNote() == null && next.takeAlone() == null, "it is not said as alone, and the old name is gone");
        ForgetJournal same = new ForgetJournal(memory());
        check(same.begin("c6", "http://127.0.0.1:41006", "dev6"), "an alone Forget begins");
        same.alone("Lab 6");
        check(same.begin("c6", "http://127.0.0.1:41006", "dev6") && "Lab 6".equals(same.takeAlone()), "the same Forget once more (a screen came back) keeps its name");

        // The next start's wipe proves the storage empty: "not proven" is taken back, the rest is still said.
        ForgetJournal unseen = new ForgetJournal(memory());
        check(unseen.begin("c7", "http://127.0.0.1:41007", "dev7"), "a Forget with no screen begins");
        unseen.alone("Lab 7");
        check(unseen.endedWhen(true, true, "c7", "http://127.0.0.1:41007", false, false), "it ends without the PC and without the wipe");
        unseen.proven("http://127.0.0.1:41007");
        check("pc,alone".equals(unseen.takeNote()) && "Lab 7".equals(unseen.takeAlone()), "after the start's wipe it says alone (and the PC), not \"not proven\"");
        ForgetJournal two = new ForgetJournal(memory());
        check(two.begin("c8", "http://127.0.0.1:41008", null) && two.endedWhen(true, true, "c8", "http://127.0.0.1:41008", true, false), "one Forget leaves its storage");
        check(two.begin("c9", "http://127.0.0.1:41009", null) && two.endedWhen(true, true, "c9", "http://127.0.0.1:41009", true, false), "a second one too");
        two.proven("http://127.0.0.1:41008");
        check(ForgetJournal.NOTE_WIPE.equals(two.takeNote()), "with an origin still to wipe, \"not proven\" stays");
    }

    private static void wiring() throws IOException {
        String main = source("MainActivity.java");
        String port = source("NativePort.java");
        String link = source("CompanyLink.java");
        String use = source("phoneuse/UseLink.java");
        String conn = source("relay/PhoneConnection.java");

        // The page's question is answered over the port, and the page offers it only to an app that says so.
        check(port.contains(".put(\"leave\", true)"), "'status' says leave:true");
        check(port.contains("case \"leave\": { String id = text(in, \"id\"); if (id != null) listener.leave(id, in.optBoolean(\"all\", false)); break; }"), "'leave' {id, all} goes to the activity; a missing all is only this phone");

        // Only a pinned PC's authenticated channel says {t:'left'}; a close or an error never does.
        String channel = between(conn, "public void message(Map<String, Object> message)", "@Override public void closed()");
        check(channel.contains("if (heardLeft(message, pinned(fp) ? left : null)) return;") && channel.indexOf("heardLeft(") < channel.indexOf("pageLink.fromPc("), "{t:'left'} is taken on the channel before the page's frames");
        check(between(conn, "private boolean pinned(String fp)", "return false;").contains("for (Pc pc : paired.pcs) if (pc.fingerprint.equals(fp)) return true;"), "only a pinned PC's {t:'left'} starts it, never an unpinned mate's (keyOf's fallback)");
        check(count(conn, "heardLeft(") == 2 && count(conn, "? left : null)") == 1 && !conn.contains("left.run"), "nothing else in the connection starts it (no close code, no refusal)");
        check(between(conn, "@Override public void closed()", ";").contains("channelEnded("), "a closed channel only ends the channel");
        check(link.contains("connection.onLeft(() -> events.left(company));"), "the link names its own company");
        check(main.contains("@Override public void left(String company) { on(shown -> shown.leftHeard(company)); }"), "the activity on screen hears it");

        // "All my devices": a PC's yes first, on a thread of its own, bounded; anything but {ok:true} is no.
        String here = between(use, "public boolean leaveHere(", "static final String LEAVE_METHOD");
        check(here.contains("request(LEAVE_METHOD, Json.map(), ms)") && here.contains("Boolean.TRUE.equals(((Map<?, ?>) answer).get(\"ok\"))") && here.contains("catch (Refused refused)") && here.contains("return false"), "only {ok: true} counts; refused or late is false");
        check(use.contains("static final String LEAVE_METHOD = \"phone.leave\";"), "the PC's method is phone.leave");
        String asker = between(link, "void leaveOnPc(", "void refused()");
        check(asker.contains("new Thread(") && asker.contains("boolean kept = false;") && asker.contains("kept = use.leaveHere(ms)") && asker.contains("done.accept(kept)"), "the PC is asked off the main thread; any failure answers false once");

        String leave = between(main, "@Override public void leave(String id, boolean all)", "/** The Delete… the page confirmed");
        check(leave.contains("forgetting != null || deleting != null || companies.portOf(id) < 0) return;"), "a second Delete…, a running Forget or an unknown company change nothing");
        check(leave.indexOf("switchTo(id)") < leave.indexOf("deleting = id;") && leave.contains("if (!id.equals(companies.currentId())) return;"), "another company comes to the front first; a refused switch changes nothing");
        check(main.contains("static final long LEAVE_PC_MS = 15_000;") && main.contains("static final long LEAVE_LINK_MS = 20_000;"), "bounded waits");
        String now = between(main, "private void deleteNow()", "/** Main thread, after the PC's answer to phone.leave");
        check(now.contains("if (!deletingAll) { deleting = null; forgetConfirmed(); return; }"), "only this phone: the Forget as it was");
        check(now.contains("if (asked == null) { deleting = null; leaveAlone(id, name); return; }") && now.indexOf("leaveAlone(id, name); return; }") < now.indexOf("leaveOnPc("), "no PC reached: the phone leaves alone");
        check(now.contains("asked.leaveOnPc(LEAVE_PC_MS, (kept) -> MAIN.post(() -> leaveAnswered(id, name, kept)));") && !now.contains("forgetConfirmed(false") && !now.contains("forgetLeft("), "all my devices with a linked PC forgets nothing before its answer");
        String answered = between(main, "private static void leaveAnswered(", "/** Stanislaus 21.12.2026 (\"wenn es keine");
        check(answered.contains("if (kept) shown.forgetLeft(id, ") && answered.contains("else if (!id.equals(forgetting)) shown.leaveAlone(id, name);"), "a yes leaves everywhere; a no or no answer leaves this phone alone (unless a PC's {t:'left'} started the Forget)");
        String alone = between(main, "private void leaveAlone(String id, String name)", "/** \"All my devices\" that could not even start here");
        check(alone.indexOf("if (companies.portOf(id) < 0) return;") >= 0 && alone.indexOf("if (companies.portOf(id) < 0) return;") < alone.indexOf("told(leaveNotKept(name))"), "a company already gone (a PC's {t:'left'} meanwhile) is never said to be still here");
        check(alone.contains("if (forgetting != null || !id.equals(companies.currentId())) {") && alone.contains("if (!id.equals(forgetting)) told(leaveNotKept(name));"), "leaving alone only for the company in front; else nothing changed and said so");
        // A confirmed Delete is never dropped: with no screen open it goes without one.
        check(main.contains("if (shown != null) shown.deleteNow(); else deleteUnseen(); };") && main.contains("leaveUnseen(deletingApp, id, false, deletingAll);"), "the wait ends with no screen: it still goes");
        check(answered.contains("if (shown == null) { if (deletingApp != null) leaveUnseen(deletingApp, id, kept, !kept); return; }"), "the PC's answer with no screen: a yes as a leave, a no as alone");
        check(leave.contains("deletingApp = getApplicationContext();"), "the app is kept for it");
        String unseen = between(main, "private static void leaveUnseen(", "/** A waiting Delete… goes once");
        check(unseen.indexOf("if (port < 0) return;") < unseen.indexOf("owed.begin(") && unseen.indexOf("owed.begin(") < unseen.indexOf("owed.alone(") && unseen.indexOf("owed.alone(") < unseen.indexOf("forgetNative(app, rows, id, gone, revoked, false);"), "no screen: gone stays gone; the journal first, then alone, then the Forget without a screen");
        check(unseen.contains("if (owed.blocks(id) || !owed.begin(id, gone, rows.deviceIdOf(id)))") && unseen.contains("forgetting = id;"), "it never overwrites another company's Forget, and counts as the running one");
        check(alone.contains("forgetConfirmed(true, name);") && alone.indexOf("Toast.makeText(") < alone.indexOf("forgetConfirmed(true, name);"), "it is the Forget of only this phone (phone.forget while linked), with its name for the end");
        check(between(main, "static String leaveNotKept(", "/** The end of leaveAlone").contains("Nothing changed"), "a leave that could not start says nothing changed");
        String end = between(main, "static String leftAlone(", "/** A pinned PC");
        check(end.contains(" is deleted from this phone. ") && end.contains("delete it there too"), "the end says it is deleted here and the PCs keep it");
        String note = between(main, "private void forgetNote()", "/** At a start:");
        check(note.contains("contains(',' + ForgetJournal.NOTE_ALONE + ',') ? owed.takeAlone() : null;") && note.contains("alone != null ? leftAlone(alone)"), "the end note names it only with NOTE_ALONE (a running Forget's name stays)");
        check(main.contains("boolean linked = link != null && id.equals(link.company) && link.pcName() != null;") && main.contains("if (!linked) Toast.makeText(this, \"Looking for a PC of yours in "), "the wait for a PC is shown");

        // The Forget without phone.forget, only for the current company, only from a yes or a PC's {t:'left'}.
        String left = between(main, "private void forgetLeft(", "private void told(");
        check(left.contains("if (forgetting != null || !company.equals(companies.currentId()) || companies.portOf(company) < 0) return;") && left.contains("forgetConfirmed(false, null);"), "a leave forgets the current company once");
        check(count(main, "forgetConfirmed(false, null)") == 1 && count(main, "forgetConfirmed(false") == 1 && count(main, "forgetLeft(") == 3, "forgetLeft is reached only from the PC's yes and from {t:'left'}");
        check(count(main, "forgetConfirmed(true, name)") == 1, "the alone Forget is reached only from leaveAlone");
        String start = between(main, "private void forgetConfirmed(boolean askPc, String alone)", "private static void pcAnswered(");
        check(start.indexOf("owed.begin(") < start.indexOf("owed.alone(alone);") && start.indexOf("owed.alone(alone);") < start.indexOf("forgetOnPc("), "the journal keeps \"alone\" once the Forget began, before the PC is asked");
        check(start.indexOf("owed.begin(") < start.indexOf("if (!askPc) { pcAnswered(app, company, gone, true); return; }") && start.indexOf("if (!askPc)") < start.indexOf("forgetOnPc("), "the journal holds it first; no phone.forget after a leave (no \"remove it there too\")");
        check(main.contains("private void forgetConfirmed() { forgetConfirmed(true, null); }"), "the Forget menu still asks the PC");
        check(main.contains("if (deleting == null && !id.equals(companies.currentId())) switchTo(id);"), "no switch while a Delete… waits for its PC");
    }

    private static Companies.Store memory() {
        Map<String, String> values = new HashMap<>();
        return new Companies.Store() {
            @Override public String get(String key) { return values.get(key); }
            @Override public void put(String key, String value) { if (value == null) values.remove(key); else values.put(key, value); }
            @Override public boolean putNow(Map<String, String> changes) {
                for (Map.Entry<String, String> change : changes.entrySet()) put(change.getKey(), change.getValue());
                return true;
            }
        };
    }

    private static PhoneConnection.Paired paired(String seed, String device, char fingerprint) {
        char[] hex = new char[64];
        Arrays.fill(hex, fingerprint);
        return new PhoneConnection.Paired("wss://relay", seed, device,
                Collections.singletonList(new PhoneConnection.Pc(new String(hex), "pk" + fingerprint, "PC " + fingerprint, "d" + fingerprint)));
    }

    private static int count(String text, String part) {
        int n = 0;
        for (int at = text.indexOf(part); at >= 0; at = text.indexOf(part, at + part.length())) n++;
        return n;
    }

    private static String source(String name) throws IOException {
        Path root = Paths.get(System.getProperty("autark.android", "."), "app/src/main/java/com/teydralab/autark/android");
        return new String(Files.readAllBytes(root.resolve(name)), StandardCharsets.UTF_8).replace("\r\n", "\n");
    }

    private static String between(String text, String from, String to) {
        int start = text.indexOf(from);
        if (start < 0) throw new AssertionError("missing: " + from);
        int end = text.indexOf(to, start + from.length());
        if (end < 0) throw new AssertionError("missing after " + from + ": " + to);
        return text.substring(start, end);
    }

    private static void check(boolean ok, String what) {
        checks++;
        if (!ok) throw new AssertionError("check " + checks + " failed: " + what);
    }
}
