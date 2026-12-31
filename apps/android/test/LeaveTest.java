// Owns: host checks of leaving a company from the phone (Stanislaus 21.12.2026): the company list's Delete… ('leave' {id, all}
// from the page) is the Forget for "Only this phone"; "All my devices" asks a PC of the company (phone.leave) and only its yes
// – or a pinned PC's {t:'left'} – forgets the company here, without a second phone.forget; without a yes the phone still
// deletes it here (Stanislaus 21.12.2026: leaving on this phone never waits on a PC), and the wish, on the disk before
// anything else, is told to a PC later (2.1.118: LeaveWishesTest, relay/LeaveTellerTest; LeaveJob's wiring here).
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
        check(ForgetJournal.NOTE_ALONE.equals(later.takeNote()), "its end says it went from this phone and the others follow, even with the PC's row removed and the storage wiped");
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
        check(channel.contains("if (heardLeft(message, heardBy != null && (pinned(fp) || LeaveHeard.carried(message.get(\"left\"), paired.pcs, Crypto.ed25519Public(seed)))") && channel.indexOf("heardLeft(") < channel.indexOf("pageLink.fromPc("), "{t:'left'} is taken on the channel before the page's frames: a pinned PC's, or one a pinned PC signed for this phone's key (LeaveTellerTest)");
        check(between(conn, "private boolean pinned(String fp)", "return false;").contains("for (Pc pc : paired.pcs) if (pc.fingerprint.equals(fp)) return true;"), "pinned is this phone's own list, never an unpinned mate (keyOf's fallback)");
        check(count(conn, "heardLeft(") == 2 && count(conn, "heardBy.accept(answer)") == 1 && !conn.contains("left.accept"), "nothing else in the connection starts it (no close code, no refusal)");
        check(between(conn, "@Override public void closed()", ";").contains("channelEnded("), "a closed channel only ends the channel");
        check(link.contains("connection.onLeft(heard -> events.left(app, company, heard));"), "the link names its own company");
        check(main.contains("@Override public void left(android.content.Context app, String company, Runnable heard) { MAIN.post(() -> leftHeard(app, company, heard)); }"), "heard with a screen open and without one");
        String heard = between(main, "private static void leftHeard(", "/** Main thread: a PC of a linked company still carries");
        check(heard.indexOf("owed.begin(") > 0 && heard.indexOf("owed.begin(") < heard.lastIndexOf("heard.run();") && heard.lastIndexOf("heard.run();") < heard.indexOf("MAIN.postDelayed("), "the journal holds the deletion, then the PC hears it, then it runs");
        check(heard.contains("if (name == null || company.equals(forgetting)) { heard.run(); return; }") && heard.contains("if (forgetting != null || owed.blocks(company) || !owed.begin(company, gone, rows.deviceIdOf(company))) return;"), "gone already: the PC hears it too; what the journal cannot hold is not answered");
        check(heard.contains("CompanyLink.wishes(app).told(company);"), "a wish that runs meanwhile is over: a PC has the leave");

        // A company behind the one on screen (2.1.118): looked at quietly, or named by a PC on the link on screen; the one on screen stays as it is.
        String look = source("LeaveLook.java");
        check(heard.contains("else if (forgetting == null) forgetBehind(app, company, gone, said);"), "not the one on screen: it goes behind it");
        String behind = between(main, "private static void forgetBehind(", "/** The person left `company` on all their devices");
        check(behind.contains("PhoneWeb.wipeBehind(shown, gone, (wiped) -> {") && behind.contains("settle(app, company, gone, true, wiped);") && !behind.contains("forgetLocally") && !behind.contains("open("), "in a WebView of its own, so the page on screen stays");
        String carried = between(main, "private static void carriedHeard(", "/** The Forget of a company that is not");
        check(carried.indexOf("if (company == null) return;") > 0 && carried.indexOf("if (company == null) return;") < carried.indexOf("heard.run();") && carried.contains("if (!company.isEmpty()) { leftHeard(app, company, heard); return; }"), "not proven: nothing is said; here and proven: as any other leave");
        check(link.contains("connection.onOthers((left, heard) -> events.carried(app, left, heard));") && between(conn, "if (pinned(fp)) LeaveHeard.others(", ";").contains("others"), "only a pinned PC names other companies");
        String linked = between(link, "connection.onLinked(() -> {", "});"); // each link, whatever else it tells the PC
        check(count(link, "connection.onLinked(") == 1 && count(linked, "events.linked(company);") == 1 && linked.indexOf("LeaveLook.look(app, events);") > linked.indexOf("events.linked(company);") && count(main, "LeaveLook.look(this, EVENTS)") == 1, "looked at when the app comes to the front and when a PC is reached again");
        check(look.contains("CompanyLink.sharing(paired) == null && !LeaveJob.telling(paired) && (shown == null || !LeaveWishes.oneKey(shown, paired))") && !look.contains("Notification") && !look.contains("Toast") && !look.contains(".seed"), "never beside another connection with its key; it shows nothing, and no key reaches a log");
        String kept = between(main, "private static boolean forgetKept(", "return ForgetTargets.dropNow(");
        check(kept.contains("if (front) ShareIn.clear();") && kept.contains("CallNotice.clear(context, company);") && kept.contains("AppNotices.clear(context, company);"), "captures of the company on screen stay, and so do every other company's notices and ringing call");

        // "All my devices": a PC's yes first, on a thread of its own, bounded; anything but {ok:true} is no.
        String here = between(use, "public boolean leaveHere(", "static final String LEAVE_METHOD");
        check(here.contains("request(LEAVE_METHOD, Json.map(), ms)") && here.contains("Boolean.TRUE.equals(((Map<?, ?>) answer).get(\"ok\"))") && here.contains("catch (Refused refused)") && here.contains("return false"), "only {ok: true} counts; refused or late is false");
        check(use.contains("static final String LEAVE_METHOD = \"phone.leave\";"), "the PC's method is phone.leave");
        String asker = between(link, "void leaveOnPc(", "void refused()");
        check(asker.contains("new Thread(") && asker.contains("boolean kept = false;") && asker.contains("kept = use.leaveHere(ms)") && asker.contains("done.accept(kept)"), "the PC is asked off the main thread; any failure answers false once");

        String leave = between(main, "@Override public void leave(String id, boolean all)", "/** The Delete… the page confirmed");
        check(leave.contains("forgetting != null || deleting != null || companies.portOf(id) < 0) return;"), "a second Delete…, a running Forget or an unknown company change nothing");
        check(leave.contains("if (!all && !PhonePc.isOwn(this, id)) { deleteHere(id); return; }") && leave.indexOf("deleteHere(id)") < leave.indexOf("switchTo(id)"), "only this phone: no switch, no wait for a PC");
        check(leave.contains("if (PhonePc.isOwn(this, id)) { confirmForget(); return; }") && leave.indexOf("confirmForget()") > leave.indexOf("switchTo(id)") && leave.indexOf("confirmForget()") < leave.indexOf(".keep(id,"), "a company that lives on this phone: the app asks first, and no wish is kept before its yes");
        String only = between(main, "private void deleteHere(String id)", " is deleted from this phone.\");");
        check(only.contains("if (forgetting != null || deleting != null || companies.portOf(id) < 0) return;"), "it runs beside nothing else");
        check(only.contains("if (!OfferRows.keep(companies, wishes, id, System.currentTimeMillis())) { told(leaveNotKept(name)); return; }") && only.indexOf("OfferRows.keep(") < only.indexOf("forgetConfirmed()") && only.indexOf("OfferRows.keep(") < only.indexOf("owed.begin("), "its signed goodbye is on the disk before anything goes");
        check(only.contains("if (id.equals(companies.currentId())) { forgetConfirmed(); return; }"), "the company on screen goes with the Forget as it was");
        check(only.contains("wishes.drop(id);") && only.indexOf("owed.begin(") < only.indexOf("wishes.drop(id);") && only.indexOf("wishes.drop(id);") < only.indexOf("forgetBehind("), "a delete that could not start keeps no goodbye");
        check(leave.contains("if (!CompanyLink.wishes(this).keep(id, companies.current(), System.currentTimeMillis())) { told(leaveNotKept(companies.nameOf(id))); return; }") && leave.indexOf(".keep(id,") > leave.indexOf("switchTo(id)") && leave.indexOf(".keep(id,") < leave.indexOf("deleting = id;"), "all my devices: the wish is on the disk before a PC is asked or anything goes");
        check(leave.indexOf("switchTo(id)") < leave.indexOf("deleting = id;") && leave.contains("if (!id.equals(companies.currentId())) return;"), "another company comes to the front first; a refused switch changes nothing");
        check(main.contains("static final long LEAVE_PC_MS = 15_000;") && main.contains("static final long LEAVE_LINK_MS = 20_000;"), "bounded waits");
        String now = between(main, "private void deleteNow()", "/** Main thread, after the PC's answer to phone.leave");
        check(!main.contains("deletingAll") && !now.contains("forgetConfirmed("), "only a leave on all devices waits here");
        check(now.contains("if (asked == null) { deleting = null; leaveAlone(id, name); return; }") && now.indexOf("leaveAlone(id, name); return; }") < now.indexOf("leaveOnPc("), "no PC reached: the phone leaves alone");
        check(now.contains("asked.leaveOnPc(LEAVE_PC_MS, (kept) -> MAIN.post(() -> leaveAnswered(id, name, kept)));") && !now.contains("forgetConfirmed(false") && !now.contains("forgetLeft("), "all my devices with a linked PC forgets nothing before its answer");
        String answered = between(main, "private static void leaveAnswered(", "/** Stanislaus 21.12.2026 (\"wenn es keine");
        check(answered.contains("if (yes) wishes.told(id);") && answered.contains("boolean kept = yes || wishes.isTold(id);"), "a PC's yes ends the wish: no PC is told a second time");
        check(answered.contains("if (kept) shown.forgetLeft(id, ") && answered.contains("else if (!id.equals(forgetting)) shown.leaveAlone(id, name);"), "a yes leaves everywhere; a no or no answer leaves this phone alone (unless a PC's {t:'left'} started the Forget)");
        String alone = between(main, "private void leaveAlone(String id, String name)", "/** \"All my devices\" that could not even start here");
        check(alone.indexOf("if (companies.portOf(id) < 0) return;") >= 0 && alone.indexOf("if (companies.portOf(id) < 0) return;") < alone.indexOf("notLeft(id, name);"), "a company already gone (a PC's {t:'left'} meanwhile) is never said to be still here");
        check(alone.contains("if (forgetting != null || !id.equals(companies.currentId())) {") && alone.contains("if (!id.equals(forgetting)) notLeft(id, name);") && main.contains("private void notLeft(String id, String name) { CompanyLink.wishes(this).drop(id); told(leaveNotKept(name)); }"), "leaving alone only for the company in front; else nothing changed, said so, and no wish stays");
        // A confirmed Delete is never dropped: with no screen open it goes without one.
        check(main.contains("if (shown != null) shown.deleteNow(); else deleteUnseen(); };") && main.contains("leaveUnseen(deletingApp, null, id, false, true);"), "the wait ends with no screen: it still goes");
        check(answered.contains("if (shown == null) { leaveUnseen(deletingApp, null, id, kept, !kept); return; }"), "the PC's answer with no screen: a yes as a leave, a no as alone");
        check(leave.contains("deletingApp = getApplicationContext();"), "the app is kept for it");
        String unseen = between(main, "private static void leaveUnseen(", "/** A waiting Delete… goes once");
        check(unseen.indexOf("if (port < 0) return;") < unseen.indexOf("owed.begin(") && unseen.indexOf("owed.begin(") < unseen.indexOf("owed.alone(") && unseen.indexOf("owed.alone(") < unseen.indexOf("forgetNative(app, rows, id, gone, revoked, false);"), "no screen: gone stays gone; the journal first, then alone, then the Forget without a screen");
        check(unseen.contains("if (owed.blocks(id) || !owed.begin(id, gone, rows.deviceIdOf(id)))") && unseen.contains("forgetting = id;"), "it never overwrites another company's Forget, and counts as the running one");
        check(alone.contains("forgetConfirmed(false, name, false);") && alone.indexOf("Toast.makeText(") < alone.indexOf("forgetConfirmed(false, name, false);"), "it goes here without phone.forget (a PC that removed this phone could not hear the wish), with its name for the end");
        check(between(main, "static String leaveNotKept(", "/** The end of leaveAlone").contains("Nothing changed"), "a leave that could not start says nothing changed");
        String end = between(main, "static String leftAlone(", "/** Main thread, also with no screen open");
        check(end.contains(" is deleted from this phone. ") && end.contains("Your other devices delete it as soon as they can be reached."), "the end says it is deleted here and the other devices follow");
        String note = between(main, "private void forgetNote()", "/** At a start:");
        check(note.contains("contains(',' + ForgetJournal.NOTE_ALONE + ',') ? owed.takeAlone() : null;") && note.contains("alone != null ? leftAlone(alone)"), "the end note names it only with NOTE_ALONE (a running Forget's name stays)");
        check(main.contains("boolean linked = link != null && id.equals(link.company) && link.pcName() != null;") && main.contains("if (!linked) Toast.makeText(this, \"Looking for a PC of yours in "), "the wait for a PC is shown");

        // The Forget without phone.forget, only for the current company, only from a yes or a PC's {t:'left'}.
        String left = between(main, "private void forgetLeft(", "private void told(");
        check(left.contains("if (forgetting != null || !company.equals(companies.currentId()) || companies.portOf(company) < 0) return;") && left.contains("forgetConfirmed(false, null, false);"), "a leave forgets the current company once");
        check(count(main, "forgetConfirmed(false, null, false)") == 1 && count(main, "forgetConfirmed(false") == 2 && count(main, "forgetLeft(") == 3, "forgetLeft is reached only from the PC's yes and from {t:'left'}");
        check(count(main, "forgetConfirmed(false, name, false)") == 1, "the alone Forget is reached only from leaveAlone");
        String start = between(main, "private void forgetConfirmed(boolean askPc, String alone, boolean deletes)", "private static void pcAnswered(");
        check(start.indexOf("owed.begin(") < start.indexOf("owed.alone(alone);") && start.indexOf("owed.alone(alone);") < start.indexOf("forgetOnPc("), "the journal keeps \"alone\" once the Forget began, before the PC is asked");
        check(start.indexOf("owed.begin(") < start.indexOf("if (!askPc) { pcAnswered(app, company, gone, true); return; }") && start.indexOf("if (!askPc)") < start.indexOf("forgetOnPc("), "the journal holds it first; no phone.forget after a leave (no \"remove it there too\")");
        // A phone's own company goes only with the person's yes, and that yes counts only for a Forget that began.
        check(count(main, "PhonePc.agreed(") == 1 && start.indexOf("owed.begin(") < start.indexOf("if (deletes) PhonePc.agreed(this, company);") && start.indexOf("PhonePc.agreed(") < start.indexOf("if (!askPc)"), "the yes to Delete is kept after the Forget began and before it runs");
        check(count(main, ", null, true)") == 1 && between(main, "@Override public void confirmForget()", "static final String FORGET_TEXT").contains("null, true)"), "only the question that says what is lost gives that yes");
        check(main.contains("private void forgetConfirmed() { forgetConfirmed(true, null, false); }"), "the Forget menu still asks the PC");
        check(main.contains("if ((atHome() ? companies.belongsTo(id, Start.selected()) : companies.onPage(id)) && deleting == null && (link == null || !id.equals(companies.currentId()))) switchTo(id);"), "switch only within the selected user or page, never while a Delete… waits for its PC");
        check(main.contains("String added = companies.add(paired, false, user);\n                if (added.equals(deleting) && !deletingAsked) { deleting = null; MAIN.removeCallbacks(DELETE_NOW); }"), "a company joined again while its Delete… waits for a PC stays");

        // 2.1.118: when the kept wish is told, and what a process that ended in between still does.
        String unfinished = between(main, "for (LeaveWishes.Wish wish : CompanyLink.wishes(this).unfinished())", "List<String> live = new ArrayList<>();");
        check(unfinished.contains("if (forgetting == null && !wish.id.equals(deleting)) leaveUnseen(getApplicationContext(), companies, wish.id, wish.told || wish.alone, !wish.told && !wish.alone);"), "a start deletes what a process that ended left standing, before its company opens");
        check(count(main, "LeaveJob.tell(") == 3 && between(main, "private void forgetCurrent(", "private void reopen()").contains("LeaveJob.tell(this);") && between(main, "private static void forgetNative(", "private void forgetNote()").contains("LeaveJob.tell(app);"), "told as soon as the company is off this phone");
        check(between(main, "String added = companies.add(paired, false, user);", "if (parked && companies.setCurrent(shown))").contains("LeaveJob.tell(this)"), "a pairing that withdraws a wish leaves no job behind");
        check(count(main, "LeaveJob.front(this, true)") == 1 && count(main, "LeaveJob.front(this, false)") == 1, "and whenever the app comes to the front");
        String job = source("LeaveJob.java"), teller = source("relay/LeaveTeller.java");
        String manifest = new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android", "."), "app/src/main/AndroidManifest.xml")), StandardCharsets.UTF_8);
        check(job.contains("setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)") && job.contains("setPersisted(true)") && job.contains("BACKOFF_POLICY_EXPONENTIAL") && manifest.contains("android.permission.RECEIVE_BOOT_COMPLETED")
                && manifest.contains("<service android:name=\".LeaveJob\" android:exported=\"false\" android:permission=\"android.permission.BIND_JOB_SERVICE\" />"), "with no company left one job of Android's waits for the network, also over a restart, with growing pauses");
        check(!job.contains("Notification") && !job.contains("startForeground") && !job.contains("getMessage()") && !teller.contains(".seed"), "it shows nothing, and no key reaches a log");
        check(job.contains("if (due.isEmpty()) { if (RUNNING.isEmpty()) rest(app, false); return; }") && job.contains("cancel(ID)"), "without a wish no job stays");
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
