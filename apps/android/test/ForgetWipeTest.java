// Owns: host checks of "Forget this phone" (task_7h78g0xj, 30.11./1.12.2026) read from the sources: the confirm says that
// unsent messages and drafts go and what happens on the company's devices; the device the link is on removes this phone's row first (phone.forget over
// the link – identity-sync P8, UseLink on PageLink – off the main thread, at most FORGET_PC_MS – a device that is not reached never holds Forget up); then the
// page empties its own origin's storage (WebStorage.deleteOrigin leaves localStorage) and Forget waits for its end (bounded);
// only for the company that was current when the person confirmed; the bubble's draft, captures and notices go with it.
// Never: claims what a WebView on a phone really deleted or what a PC refused – that is the emulator check in
// workspace/task_7h78g0xj/ERGEBNIS.md.
package com.teydralab.autark.android;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;

public final class ForgetWipeTest {
    private static int checks;

    public static void main(String[] args) throws IOException {
        String main = source("MainActivity.java");
        String web = source("PhoneWeb.java");
        String link = source("CompanyLink.java");
        String capture = source("CaptureFiles.java");
        String use = source("phoneuse/UseLink.java");
        String todo = source("phoneuse/TodoButton.java");
        String service = source("phoneuse/UseService.java");

        // The confirm and what it says.
        String confirm = between(main, "public void confirmForget()", "static final String FORGET_TEXT");
        check(confirm.contains("FORGET_TEXT") && confirm.contains("deleteHere(id)"), "the confirm shows FORGET_TEXT and deletes the company it names");
        String text = between(main, "static final String FORGET_TEXT", ";\n");
        check(text.contains("not sent yet") && text.contains("drafts") && text.contains("bubble"), "the confirm says unsent messages and drafts (the bubble's too) go");
        check(text.contains("Your other devices keep the company"), "the confirm says the company stays on the other devices");
        check(between(main, "static final String FORGET_NOT_ON_PC", ";\n").contains("Settings › Devices"), "an unconfirmed Forget on the PC says where to remove the phone");

        // Step one: the device the link is on removes this phone's row – bounded, off the main thread, only the current company's own link.
        check(main.contains("static final long FORGET_PC_MS = 3_000;"), "the PC gets at most 3 s");
        String start = between(main, "private void forgetConfirmed()", "private static void pcAnswered(");
        check(start.contains("forgetting != null") && start.contains("forgetting = company"), "a second Forget while one runs does nothing");
        check(main.contains("private static String forgetting;"), "the running Forget is the process's, not one screen's (a recreated activity sees it)");
        check(start.contains("Entrance.originOf(companies.portOf(company))"), "the origin comes from the company's record, known with the entrance closed too");
        check(start.indexOf("owed.begin(company, gone, companies.deviceIdOf(company))") > 0 && start.indexOf("owed.begin(") < start.indexOf("forgetOnPc(") && start.indexOf("owed.begin(") < start.indexOf("pcAnswered(app"), "the journal holds the Forget before the PC is asked, with this phone's device id in that company (N5: its bubble target is keyed by it; the list will no longer name it)");
        String refused = between(start, "if (busy || !owed.begin(", "android.content.Context app");
        check(start.contains("ForgetJournal owed = journal(this);") && start.contains("boolean busy = owed.blocks(company)") && refused.contains("forgetting = null;") && refused.contains("forgettingOrigin = null;")
                && refused.contains("busy ? FORGET_BUSY : FORGET_NOT_STARTED") && refused.contains("return;"),
                "N5 fail-closed: a journal that is not on the disk (or another company's open one) stops the Forget before the PC is asked or anything is deleted, and says so; the next Forget may run");
        String notStarted = between(main, "static final String FORGET_NOT_STARTED", ";\n");
        check(notStarted.contains("devices were not asked") && notStarted.contains("nothing was deleted") && notStarted.contains("the next time it opens")
                && !notStarted.contains("Nothing was changed") && notStarted.contains("still paired here for now"),
                "the refusal is honest (Konrad #371): nothing asked or deleted now, but a begin that reached the disk anyway is finished at the next start – it never promises the company stays paired");
        check(between(main, "static final String FORGET_BUSY", ";\n").contains("Nothing was changed"), "the busy refusal writes nothing: nothing changed");
        String journalStore = between(main, "static ForgetJournal journal(", "private void forgetConfirmed()");
        check(journalStore.contains("public boolean putNow(") && journalStore.contains("DiskCommit.next(prefs.getString(DiskCommit.KEY, null))") && journalStore.contains("edit.putString(DiskCommit.KEY, sync)") && journalStore.contains("return edit.commit();") && !journalStore.contains(".apply()"),
                "N5: the journal's begin is one commit that carries DiskCommit's change – its result is the proof the Forget may start");
        check(start.contains("company.equals(link.company)"), "the revoke goes over the forgotten company's own link only");
        check(start.contains("boolean later = CompanyLink.wishes(this).alone(company);") && start.contains("if (leaving == null) { pcAnswered(app, company, gone, later); return; }"), "no link: local Forget at once; a kept goodbye tells the PCs later, so nobody is sent there by hand");
        check(start.contains("forgetOnPc(app, FORGET_PC_MS, (revoked) -> MAIN.post(() -> pcAnswered(app, company, gone, revoked || later)))"), "the local Forget follows the PC's answer on the main thread, whatever screen is open then");
        check(!start.contains("on((shown)"), "the answer is not dropped when no activity is on screen");
        check(main.contains("if (forgetting != null) return; // a running Forget"), "no company switch while Forget runs (its link stays up)");
        check(between(main, "private void open(PhoneConnection.Paired paired)", "PairScreens.stop();").contains("forgetting.equals(companies.currentId())) return;"), "the forgotten company's page never loads again meanwhile");

        String answered = between(main, "private static void pcAnswered(", "private static MainActivity alive()");
        check(answered.contains("shown.forgetLocally(company, gone, revoked)") && answered.contains("else settle(app, company, gone, revoked, false)"), "with its screen: wipe there; without: forget without a screen");
        String alive = between(main, "private static MainActivity alive()", "private void forgetLocally(");
        check(alive.contains("shown.port != null") && alive.contains("!shown.isDestroyed()"), "a destroyed screen or the crash report's never takes the Forget");

        String asker = between(link, "void forgetOnPc(", "void refused()");
        check(asker.contains("new Thread(") && asker.contains("use.forgetHere(ms, wishes.gone(company))") && asker.contains("if (revoked) wishes.told(company);"), "the PC is asked on a thread of its own, with the kept goodbye, which its yes ends");
        check(asker.contains("boolean revoked = false;") && asker.contains("done.accept(revoked)"), "any failure answers false, and done always hears once");

        String here = between(use, "public boolean forgetHere(", "static final String FORGET_METHOD");
        check(here.contains("request(FORGET_METHOD, gone == null ? Json.map() : Json.map(\"gone\", gone), ms)"), "phone.forget with this phone's own goodbye or without params, bounded by ms");
        check(here.contains("Boolean.TRUE.equals(((Map<?, ?>) answer).get(\"ok\"))") && here.contains("catch (Refused refused)") && here.contains("return gone != null && !refused.late && !\"unavailable\".equals(refused.code) && forgetHere(ms, null);"), "only {ok: true} counts; a PC from before refuses the goodbye and is asked once without it; late is false");
        check(use.contains("static final String FORGET_METHOD = \"phone.forget\";"), "the PC's method is phone.forget");

        // Step two: the WebView goes to the empty page on the forgotten origin (answered by the app, no entrance or PC) and
        // empties its storage there; Forget waits for its end, bounded by the main thread's own clock.
        String local = between(main, "private void forgetLocally(", "private static void settle(");
        check(local.contains("setup = true;") && local.indexOf("setup = true;") < local.indexOf("PhoneWeb.wipeOrigin("), "no company page gets the port while the wipe runs");
        check(local.contains("PhoneWeb.wipeOrigin(web, gone, (wiped) -> settle(getApplicationContext(), company, gone, revoked, wiped))"), "the wipe's result decides what is said and kept");

        String script = between(web, "static String wipeScript(", "static final String WIPE_DONE");
        check(script.contains("location.origin!==O||location.pathname!==P)return 'elsewhere'"), "the script runs only in the forgotten origin's empty page");
        check(script.contains("Json.write(origin)") && script.contains("Json.write(FORGET_PATH)"), "origin and path go in as JSON strings");
        check(script.contains("localStorage.clear()") && script.contains("sessionStorage.clear()"), "the page clears its localStorage and sessionStorage");
        check(script.contains("if(localStorage.length!==0||sessionStorage.length!==0)return 'refused';}catch(e){return 'refused';}"), "storage that did not empty is refused, never claimed");
        check(script.contains("Storage.prototype.setItem=function(){}"), "and writes nothing more there");
        check(script.contains("deleteDatabase") && script.contains("'workforce-pwa'") && script.contains("'autark-hosted'") && script.contains("f.databases()"), "the page deletes its IndexedDB databases, the known ones and every listed one");
        check(script.contains("r.onsuccess=r.onblocked=") && script.contains("r.onerror=function(){no();}"), "a blocked deletion settles, a failed one counts as failed");
        check(script.contains("IDBFactory.prototype.open="), "and opens none again");
        check(script.contains("caches.delete") && script.contains("unregister()"), "Cache Storage and service workers go");
        check(script.contains("w.__autarkWipe=false") && script.contains("w.__autarkWipe=bad?'failed':true;"), "the page marks the end of its asynchronous wipe, or its failure");
        check(script.contains("return 'ok';"), "'ok' only after the storage emptied");

        String wipe = between(web, "static void wipeOrigin(", "static WebResourceResponse forgetPage(");
        check(wipe.contains("web.loadUrl(origin + FORGET_PATH)") && wipe.contains("WIPING.add(origin)"), "the WebView loads the empty page on the origin, whatever it showed");
        check(wipe.contains("MAIN.postDelayed(() -> once.accept(false), WIPE_WAIT_MS)") && !wipe.contains("web.postDelayed("), "the deadline runs on the main thread's clock (a WebView off the screen runs no View posts) and counts as not proven");
        check(wipe.contains("\"true\".equals(state)) once.accept(true)") && wipe.contains("\"\\\"failed\\\"\".equals(state)) once.accept(false)"), "proven only by the end mark; a failed part is not proven");
        check(wipe.contains("\"\\\"refused\\\"\".equals(answer)) once.accept(false)"), "a refused wipe is not proven");
        check(wipe.contains("catch (RuntimeException gone) { once.accept(false); return; }"), "a WebView that went answers false, never hangs");
        check(wipe.contains("ended[0] = true;") && wipe.contains("WIPING.remove(origin)"), "done hears once; the empty page is served only while the wipe runs");
        check(web.contains("static final long WIPE_WAIT_MS = 10_000;"), "the wipe gets at most 10 s: a WebView that only just started is slow (2.1.118)");
        String page = between(web, "static WebResourceResponse forgetPage(", "static void forgetOrigin(");
        check(page.contains("FORGET_PATH.equals(url.getPath())") && page.contains("WIPING.contains("), "the empty page answers only the forget path of an origin being wiped");
        check(!web.contains("<script") && web.contains("FORGET_HTML = \"<!doctype html><meta charset=utf-8><title>Autark</title>\""), "the empty page runs no code of its own");
        check(source("PhoneNavigation.java").contains("PhoneWeb.forgetPage(request.getUrl())"), "the WebView's client answers the forget path itself");

        // Step three: the pairing and what the phone kept for the company – with the screen, or without one.
        String settle = between(main, "private static void settle(", "private void forgetCurrent(");
        check(settle.contains("company.equals(shown.companies.currentId())) { shown.forgetCurrent(company, gone, revoked, wiped)"), "the screen with the company removes it");
        check(settle.contains("forgetNative(app, shown == null ? null : shown.companies, company, gone, revoked, wiped)"), "else the phone forgets it without a screen (on the open screen's list, else the prefs')");
        check(settle.contains("if (linked) { shown.pendingRoute = null; shown.reopen(); }"), "a screen whose link was the forgotten company's opens the current one, at its own start");
        check(settle.contains("shown.forgetNote()"), "what was not confirmed is said on the open screen");

        String forget = between(main, "private void forgetCurrent(", "private void reopen()");
        check(forget.contains("pendingShare = null;") && forget.indexOf("pendingRoute = null;") > 0 && forget.indexOf("pendingRoute = null;") < forget.indexOf("reopen();"), "what waited for its page, a share or a place, is gone before the next company opens");
        check(forget.contains("PhoneWeb.forgetOrigin(web, gone, companies.size() == 0)") && forget.indexOf("leaveWeb()") < forget.indexOf("PhoneWeb.forgetOrigin("), "the origin's IndexedDB still goes natively, after the page left");
        check(forget.contains("boolean kept = forgetKept(this, gone, journal(this), companies, company, true);") && forget.contains("boolean saved = companies.removeNow(company);"), "what it kept and the pairing go");
        check(!forget.contains("companies.remove(company)"), "B2: the pairing goes with removeNow (commit), never remove (apply) – a process ending between would bring the company back");
        check(forget.indexOf("companies.removeNow(") < forget.indexOf("PhoneWeb.forgetOrigin("), "B1: the gate cookie decision is taken on the list without the forgotten company");
        check(forget.contains("journal(this).endedWhen(saved, kept, company, gone, revoked, wiped)") && forget.indexOf("companies.removeNow(") < forget.indexOf("journal(this).endedWhen(") && forget.indexOf("forgetKept(") < forget.indexOf("journal(this).endedWhen(") && !forget.contains(").ended("), "B2: the journal ends only once the removal is on the disk");
        check(forget.contains("forgetting = null;"), "the next Forget may run (also when the list was not written: the journal finishes it at the next start)");

        String kept = between(main, "private static boolean forgetKept(", "private static void forgetNative(");
        check(kept.contains("UseService.forgetDraft(context, gone)"), "the bubble's draft and its outbox entries for that origin go with the company");
        check(kept.contains("CaptureFiles.clear(context)") && between(capture, "static void clear(", "private static File dir(").contains("file.delete()"), "captures not uploaded yet go");
        check(kept.contains("PickedFiles.clear(context)") && kept.indexOf("if (front) {") < kept.indexOf("PickedFiles.clear(context)") && between(source("PickedFiles.java"), "static void clear(", "private static void dropOld(").contains("drop(folder)"), "the copies of picked files go too");
        String clearPicked = between(source("PickedFiles.java"), "static void clear(", "private static void dropOld(");
        check(clearPicked.indexOf("CLEARED.incrementAndGet();") > 0 && clearPicked.indexOf("CLEARED.incrementAndGet();") < clearPicked.indexOf("listFiles()")
                && source("PickedFiles.java").contains("if (told.get() || CLEARED.get() != cleared) drop("), "a copy still running during Forget does not stay either");
        check(kept.contains("AppNotices.clear(context, company);") && kept.contains("if (front) ShareIn.clear();") && kept.indexOf("if (front) {") < kept.indexOf("CaptureFiles.clear(context)"), "its own notices go, wherever it is (30.12.2026: every company has some); a pending share only with the company on screen, else it is another one's (2.1.118)");
        check(kept.contains("ForgetTargets.dropNow(new ForgetTargets.Bubble()") && kept.contains("bubble.getAll().keySet()") && kept.contains("}, journal, rows, company)") && !kept.contains("isTargetKey"), "N5: the bubble's recipients of the forgotten company only – another company's target stays");

        check(kept.contains("private static boolean forgetKept(") && kept.contains("return drop.commit();") && !kept.contains("drop.apply()") && !kept.contains(".apply()"), "N5 commit order: the bubble's recipient removal is a commit, never an apply – the journal ends only after it");
        check(kept.contains("DiskCommit.next(bubble.getString(DiskCommit.KEY, null))") && kept.indexOf("DiskCommit.KEY, sync)") < kept.indexOf("return drop.commit();"),
                "N5 retry: the bubble's commit carries DiskCommit's real change, so memory a failed commit left reaches the disk (ForgetRetryTest)");
        check(kept.contains("boolean login = com.teydralab.autark.android.phoneuse.UseService.forgetLogin(context, gone);") && kept.contains("}, journal, rows, company) && login;")
                && kept.indexOf("UseService.forgetLogin(") < kept.indexOf("return ForgetTargets.dropNow("), "8.1.8: the plan login a PC of the company gave goes with every Forget, and the journal ends only once it is off the disk");
        String login = between(source("phoneuse/KeptLogins.java"), "public synchronized boolean forget(String place) {", "private static boolean gone(");
        check(login.contains("gone(file) & gone(new File(folder, file.getName() + \".new\"))") && source("phoneuse/KeptLogins.java").contains("return file.delete() || !file.exists();"), "8.1.8: its file and one a save left half done both go, each tried, and only a file that is gone counts");
        check(service.contains("public static boolean forgetLogin(Context context, String origin) { return PlanHearing.leave(origin, KeptLogins.of(context)); }"), "8.1.8: also without a running bubble");
        check(source("CompanyLink.java").contains("connection.onRemoved(() -> use.hearing().removed());"), "8.1.8: a company that removed the phone: its PC's word reaches the login");
        check(source("CompanyLink.java").contains("connection.onTurnedAway((pc) -> use.hearing().turnedAway(pc));"), "8.1.8: and so does what turns away a phone that was off then");
        String open = between(source("CompanyLink.java"), "static CompanyLink open(", "return link;"); // 30.12.2026: the link is listed before it starts, as another company with its device key has to find it
        check(open.indexOf("connection.onRemoved(") > 0 && open.indexOf("connection.onRemoved(") < open.indexOf("connection.start(") && open.indexOf("connection.onTurnedAway(") < open.indexOf("connection.start("), "5.1.23: both listen before the first channel, else a word that comes at once leaves the login on the phone");
        check(open.contains("String origin = Entrance.originOf(port);") && open.contains("connection.start(port, gate,"), "5.1.23: the login goes at the origin the entrance opens on");
        String putNow = between(link, "public boolean putNow(", "return edit.commit();");
        check(putNow.contains("DiskCommit.next(prefs.getString(DiskCommit.KEY, null))") && putNow.contains("edit.putString(DiskCommit.KEY, sync)"),
                "N5 retry: the pairing's commit carries DiskCommit's real change as well");
        String detached = between(main, "private static void forgetNative(", "private void forgetNote()");
        check(detached.contains("boolean linked = link != null && company.equals(link.company);") && detached.contains("close(app, company);") && detached.indexOf("close(app, company);") < detached.indexOf("rows.removeNow("), "without a screen: exactly this company's link ends, on screen or not (30.12.2026: every company has one)");
        check(detached.contains("boolean kept = forgetKept(app, gone, journal(app), rows, company, linked || rows.currentId() == null || company.equals(rows.currentId()));") && detached.contains("boolean saved = rows.removeNow(company);") && detached.indexOf("Companies rows =") < detached.indexOf("forgetKept("), "without a screen: what it kept and its pairing go (the list is read first: the other companies' devices decide what stays)");
        check(!detached.contains("rows.remove(company)"), "B2 without a screen: removeNow (commit), never remove (apply)");
        check(detached.contains("PhoneWeb.forgetOriginStorage(gone, rows.size() == 0)") && detached.indexOf("rows.removeNow(") < detached.indexOf("PhoneWeb.forgetOriginStorage("), "B1 without a screen: its IndexedDB goes, the shared gate cookie only when no company is left");
        check(detached.contains("journal(app).endedWhen(saved, kept, company, gone, revoked, wiped)") && detached.indexOf("rows.removeNow(") < detached.indexOf("journal(app).endedWhen(") && detached.indexOf("forgetKept(") < detached.indexOf("journal(app).endedWhen(") && !detached.contains(").ended("), "B2 without a screen: the journal ends only once the removal is on the disk; the unproven page storage stays in it");
        check(detached.indexOf("rows.size() == 0) pairing.edit().remove(\"gate\")") > 0, "the gate itself goes with the last company – the same moment as its cookie");
        String storage = between(web, "static void forgetOriginStorage(", "}\n");
        check(storage.contains("WebStorage.getInstance().deleteOrigin(origin)"), "deleteOrigin needs no WebView");
        check(storage.contains("if (!lastCompany) return;") && storage.indexOf("if (!lastCompany) return;") < storage.indexOf("Entrance.GATE_COOKIE")
                && storage.indexOf("deleteOrigin(") < storage.indexOf("if (!lastCompany) return;"), "B1: cookies are per host, not per port – the gate cookie all 127.0.0.1 origins share goes with the last company only");
        check(between(web, "static void forgetOrigin(", "static void forgetOriginStorage(").contains("forgetOriginStorage(origin, lastCompany)"), "B1: the screen's Forget hands the decision on");
        check(!(main + web).contains("forgetOriginStorage(gone)") && !(main + web).contains("forgetOrigin(web, gone)"), "B1: no caller deletes the shared gate cookie unconditionally");

        String note = between(main, "private void forgetNote()", "private void wipeLeft(");
        check(note.contains("FORGET_NOT_ON_PC") && note.contains("FORGET_NOT_PROVEN") && note.contains("takeNote()"), "an unconfirmed PC and an unproven wipe are said once");
        check(between(main, "static final String FORGET_NOT_PROVEN", ";\n").contains("could not be confirmed as deleted"), "the hint does not claim the deletion");

        // The next start: a half-done Forget ends; unproven origins are wiped before any company opens, never a live one.
        String boot = between(main, "private void start(Bundle state)", "private static void optional(");
        check(boot.contains("String left = forgetting == null ? owed.leftover() : null;") && boot.contains("forgetNative(this, companies, left, owed.leftoverOrigin(), CompanyLink.wishes(this).alone(left), false)"), "a Forget the ended process left half done ends at the start");
        check(boot.contains("for (int used : companies.ports()) live.add(Entrance.originOf(used));") && boot.contains("owed.due(live, forgettingOrigin)"), "origins of paired companies and the running Forget's are never wiped at the start");
        check(boot.contains("if (wipes.isEmpty()) proceed.run(); else wipeLeft(wipes, proceed);") && boot.indexOf("forgetNative(") < boot.indexOf("owed.due("), "the wipes run before any company opens, after the half-done Forget ended");
        String left = between(main, "private void wipeLeft(", "    private void leaveWeb()");
        check(left.contains("if (wiped) {") && left.contains("owed.proven(gone)") && left.contains("else owed.unproven();"), "a proven wipe clears the origin (and, with none left, \"not proven\"), a failed one stays and is said");
        check(left.contains("PhoneWeb.forgetOrigin(web, gone, companies.size() == 0)"), "B1 at the start: a leftover origin's wipe keeps the gate cookie of the companies still paired");

        String all = main + web + todo + service + link + use;
        check(!all.contains("deleteAllData") && !all.contains("deleteBrowsingData"), "no call that empties every company's origin (127.0.0.1 is one site)");

        String drop = between(todo, "void forgetDraft(String origin)", "private void draftSent()");
        check(drop.contains("stopAudio(false)") && drop.contains("dropDictation()") && drop.contains("dropHold()") && drop.contains("draftSent()") && drop.contains("outbox.forget(origin)"), "the bubble's draft, take, recording and that company's outbox entries go unkept");
        check(drop.contains("take.cancel()") && drop.contains("HeldAudio.wipe(takes);") && drop.contains("sound.wipe();") && drop.indexOf("take.cancel()") < drop.indexOf("dropDictation()") && drop.indexOf("dropHold()") < drop.indexOf("HeldAudio.wipe(takes);"), "its takes and recordings go from the disk, none is left for a later start");
        check(service.contains("HeldAudio.wipe(new File(files, HeldAudio.FOLDER));") && service.contains("new BubbleSound(new File(files, BubbleSound.FOLDER)).wipe();"), "also without a running bubble");
        check(between(service, "public static void forgetDraft(Context context, String origin)", "}\n").contains("button.forgetDraft(origin)") && service.contains("new Outbox(new File(files, Outbox.FOLDER)).forget(origin)"), "UseService hands Forget to the bubble, or drops the outbox entries on the disk itself");

        System.out.println("ForgetWipeTest: " + checks + " checks passed");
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
