// Owns: host checks of whose the bubble's unsent draft is (DraftHome): it belongs to one company with its first letter, a restart
// brings it back whole, a file picked for one chat shows only there, and a Forget leaves nothing. Also the wiring in TodoButton.
// Never: a phone or a PC (what is left of the shared line: DraftHandoverTest).
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.phoneuse.DraftHandoverTest.Phone;
import com.teydralab.autark.android.relay.Json;
import java.io.File;
import java.nio.file.Files;
import java.util.List;
import java.util.Map;

public final class DraftHomeTest {
    private static final String A = "http://127.0.0.1:47920", B = "http://127.0.0.1:47921";
    private static int assertions;
    private static File root;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static void equal(Object want, Object is, String what) { check(want.equals(is), what + ": " + is + " instead of " + want); }

    public static void main(String[] args) throws Exception {
        root = Files.createTempDirectory("draft-home-test").toFile();
        try {
            owner();
            picks();
            forget();
            caret();
            wiring();
        } finally { delete(root); }
        System.out.println("DraftHomeTest: " + assertions + " assertions passed");
    }

    private static void delete(File one) {
        File[] in = one.listFiles();
        if (in != null) for (File each : in) delete(each);
        one.delete();
    }

    private static void owner() throws Exception {
        Phone a = Phone.start(null);
        check(a.home.maySubmit(B) && a.home.state() == null, "an empty draft is nobody's, and nothing of it is on the disk");
        a.text = "A's unsaved words";
        a.home.edited(A);
        a.home.edited(B);
        check(a.home.isFor(A) && !a.home.maySubmit(B), "the first letter decides, not the company that is open later");
        File capture = new File(root, "photo.jpg");
        Files.write(capture.toPath(), new byte[500]);
        Outbox outbox = new Outbox(new File(root, "owner-outbox"));
        File copy = outbox.pick(capture);
        a.files.add(new TodoPost.Item(TodoPost.Item.PHOTO, copy.getPath(), "photo.jpg", "image/jpeg", 500, 0, "", false, null, null));
        a.keep();
        Phone reopened = a.again();
        check(reopened.text.equals(a.text) && reopened.home.parked() && copy.isFile(), "a restart keeps A's words and photo");
        check(!reopened.home.maySubmit(B) && !reopened.home.maySubmit(null) && reopened.home.maySubmit(A), "Send, the spoken send and Moonwalk only with A");
        check(reopened.home.picks(outbox, B, null, false).isEmpty() && reopened.home.picks(outbox, A, null, false).size() == 1, "only A reopens the photo");
        reopened.text = "";
        reopened.home.edited(A); // sent: draftSent clears the editor
        reopened.keep();
        check(reopened.again().text.isEmpty() && reopened.home.maySubmit(B), "a sent draft leaves nothing behind after a restart");
        reopened.text = "for B";
        reopened.home.edited(B);
        check(reopened.home.isFor(B), "the next one is B's");

        Phone offline = Phone.start(null);
        offline.text = "no company known";
        offline.home.edited(null);
        offline.keep();
        offline = offline.again();
        check(!offline.home.maySubmit(A) && !offline.home.maySubmit(B) && offline.text.equals("no company known"), "written without a company: never guessed");
        Phone legacy = Phone.start(Json.write(Json.map("text", "before companies")));
        check(!legacy.home.maySubmit(A) && legacy.text.equals("before companies"), "nor for a draft that does not say");
    }

    private static void picks() throws Exception {
        File folder = new File(root, "outbox");
        Outbox box = new Outbox(folder);
        File cached = new File(root, "copy");
        Files.write(cached.toPath(), new byte[] { 1, 2, 3 });
        File file = box.pick(cached);
        Phone phone = Phone.start(null);
        check(phone.home.bindPick(A), "a pick pins the company before a connection");
        phone.files.add(new TodoPost.Item(TodoPost.Item.FILE, file.getPath(), "image.png", "image/png", 3, 0, "private", true, "Review", null, "original"));
        check(!phone.home.bindPick(B), "a pick cannot switch companies");
        Phone published = Phone.start(null);
        check(published.home.bindPick(A), "shared meeting belongs to A");
        published.files.add(new TodoPost.Item(TodoPost.Item.FILE, file.getPath(), "image.png", "image/png", 3, 0, "review", false, "Review", null, "same", "shown"));
        box.keepDraft(new Outbox.Draft("", 0, null, null, published.home.state()));
        Outbox reopened = new Outbox(folder);
        Phone restored = Phone.start(null);
        restored.home.restore(reopened.draft().sync);
        BubbleNow.Row target = restored.home.destination(A, false);
        List<TodoPost.Item> picks = restored.home.picks(reopened, A, target, false);
        check("shown".equals(target.roomPublished) && picks.size() == 1 && picks.get(0).fits(target, false, null),
                "returning to a company draft restores the selected audience on both the file and row");
        box.keepDraft(new Outbox.Draft("", 0, null, null, phone.home.state()));
        check(!cached.exists() && file.isFile() && box.isEmpty(), "a pick leaves the cache, not a Send");
        check(box.picked("../copy", 3) == null && box.picked(file.getName(), 2) == null, "paths and incomplete files cannot return");
        Outbox restarted = new Outbox(folder);
        Phone next = Phone.start(null);
        next.home.restore(restarted.draft().sync);
        check(next.home.destination(B, false) == null && next.home.destination(A, true) == null, "no target on lock or in B");
        check(next.home.offers(A, false) && !next.home.offers(A, true) && !next.home.offers(B, false),
                "files behind Return to draft hold back only the words typed beside that button");
        BubbleNow.Row row = next.home.destination(A, false);
        BubbleNow.Row widened = new BubbleNow.Row(true, row.id, row.title, "", 0, false, 0, false, false, true, false, row.chatRef, 0, "shared");
        check(next.home.picks(restarted, A, widened, false).isEmpty(), "same address but wider audience cannot claim a parked file");
        BubbleNow.Row replacement = row.room(Json.map("id", "private", "chatRef", "replacement"));
        check("original".equals(row.chatRef) && next.home.picks(restarted, A, replacement, false).isEmpty(), "the same number in another room never claims the file");
        check(row.task && row.id.equals("private") && row.title.equals("Review") && row.people, "safe offline recipient");
        check(next.home.picks(restarted, B, row, false).isEmpty()
                && next.home.picks(restarted, A, row, true).isEmpty()
                && next.home.picks(restarted, A, null, false).isEmpty()
                && next.home.picks(restarted, A, BubbleNow.Row.chat("private", "other", "", 0), false).isEmpty(),
                "another company, a lock, a new task and a chat with the same id cannot show it");
        check(!next.home.bindPick(B) && next.home.parked(), "a hidden pick keeps its company");
        restarted.keepDraft(new Outbox.Draft("", 0, null, null, next.home.state()));
        check(restarted.draft().sync.containsKey("picks") && file.isFile(), "other destinations preserve the copy");
        next.files.addAll(next.home.picks(restarted, A, row, false));
        TodoPost.Item back = next.files.get(0);
        check(!back.fits(widened, false, null), "an active file also stays with its original audience");
        check(!back.fits(replacement, false, null) && back.fits(row, false, null), "the file stays scoped after restore");
        check(back.name.equals("image.png") && back.pickChat.equals("private") && back.path.equals(file.getPath()), "a pick alone survives a restart");
        // the app before put a pick up ahead of its Send: its id is still good
        back.pc = DraftHandoverTest.file("fi_9");
        restarted.keepDraft(new Outbox.Draft("", 0, null, null, next.home.state()));
        Phone again = Phone.start(null);
        again.home.restore(restarted.draft().sync);
        TodoPost.Item uploaded = again.home.picks(restarted, A, row, false).get(0);
        check(uploaded.fits("private", true, false, null) && !uploaded.fits("private", true, true, null) && !uploaded.fits("other", true, false, null), "the same scope applies at Send");
        equal("fi_9", uploaded.onPc(), "no second upload after restart");
        Object session = new Object();
        TodoPost.Item photo = new TodoPost.Item(TodoPost.Item.PHOTO, "path", "new", "image/jpeg", 2, 0, "", false, "", session);
        check(photo.fits("", false, true, session) && !photo.fits("", false, true, new Object())
                && !new TodoPost.Item(TodoPost.Item.PHOTO, "path", "old", "image/jpeg", 2, 0, "").fits("", false, true, session),
                "only this lock session's new camera shot can go from the lock screen");
        restarted.forget(A);
        check(!file.exists() && restarted.draft() == null, "Forget also clears private copies");
    }

    private static void forget() throws Exception {
        Phone phone = Phone.start(null);
        phone.text = "private";
        phone.home.edited(A);
        phone.home.forget();
        phone.text = "";
        check(phone.home.state() == null && phone.home.origin() == null && phone.home.maySubmit(B), "nothing of it stays on the phone");
    }

    private static void caret() {
        equal(4, BubbleCaret.keep("call Anna", 4, "call Anna\nand Ben"), "words that came behind leave the caret where it is");
        equal(17, BubbleCaret.keep("call Anna", 9, "call Anna\nand Ben"), "at the end it stays at the end");
        equal(9, BubbleCaret.keep("call Anna", 4, "visit Ben"), "other words before it: the end");
        equal(0, BubbleCaret.keep("call Anna", 4, ""), "nothing left");
        equal(3, BubbleCaret.keep("abc", -1, "abc"), "no caret is the end");
    }

    private static String between(String source, String from, String to) { return DraftHandoverTest.between(source, from, to); }

    private static void wiring() throws Exception {
        String button = DraftHandoverTest.source("TodoButton");
        check(between(button, "void start()", "void close()").contains("for (TodoPost.Item item : home.restore(before.sync)) post.keep(item);"), "the company and the PC's files come back with the words");
        check(between(button, "private boolean attach(List", "private void dropFile").contains("item.pc = home.known(one.file.getName());"), "a recording that was up stays the same one");
        String drop = between(button, "private void dropFile(", "\n    }");
        check(drop.contains("if (!item.here()) return;"), "a file of the PC has nothing to delete here");
        check(drop.indexOf("sound.drop(file);") > 0 && drop.indexOf("sound.drop(file);") < drop.indexOf("keepDraft();") && drop.indexOf("keepDraft();") < drop.indexOf("afterDraft(() -> sound.forgotten(name));"), "a deleted recording stays marked until the draft without it is written");
        String recover = between(button, "private void recoverTakes()", "private String heldLine()");
        check(recover.indexOf("home.known(name)") > 0 && recover.indexOf("home.known(name)") < recover.indexOf("home.back();"), "the PC's copy of a deleted recording does not bring it back");
        String forget = between(button, "void forgetDraft(String origin)", "private void draftSent()");
        check(forget.contains("home.forget();") && forget.indexOf("home.forget();") < forget.indexOf("draftSent();"), "Forget ends its company before it clears the line");
        check(button.contains("if (!item.here() && !shares) throw new Failed("), "a file of another company's PC is never sent to this one");
        check(between(button, "private void recoverHold(", "\n    }").contains("waitAlone(company(), text, voice, said,") && !between(button, "private void recoverHold(", "\n    }").contains("setText("), "a hold that did not go out is an entry of its own, never a part of the draft");
        check(!between(button, "private void holdCut(", "\n    }").contains("attach(") && between(button, "private void holdCut(", "\n    }").contains("waitAlone(company(), words, voice, said,"), "nor is one that was cut off");
        String round = between(button, "private void roundEnded(", "\n    }");
        check(!round.contains("recoverTakes()") && !round.contains("setText(") && !round.contains("attach("), "nothing of a refused task flows back into the draft");
        String alone = between(button, "private void waitAlone(String company,", "\n    }");
        check(alone.indexOf("put(company, text, said, null, voice,") > 0 && alone.indexOf("put(company, text, said, null, voice,") < alone.indexOf("if (done && taken != null) taken.run();") && alone.indexOf("putWords(text)") > alone.indexOf("if (stands) waitsChanged();"), "its take goes once the entry stands, and the draft has the words only when it does not");
        String moon = between(button, "private void moonwalk()", "\n    }");
        check(moon.indexOf("if (!mayUseDraft(pc)) return;") > 0 && moon.indexOf("if (!mayUseDraft(pc)) return;") < moon.indexOf("openMoon(pc, currentText())"), "Moonwalk guards against the captured link before any RPC");
        String send = between(button, "private void submit(UseLink pc, String text,", "private Outbox.Entry put(");
        check(send.indexOf("!home.maySubmit(pc.origin())") > 0 && send.indexOf("if (pc != UseLink.linked()) throw") > 0
                && send.indexOf("if (pc != UseLink.linked()) throw") < send.indexOf("entry = put("), "normal Send checks the captured link again after waiting for the screenshot");
        check(between(button, "private final class WakeHost", "private String turnLine;").contains("!home.maySubmit(link.origin())") && between(button, "private final class MicDraft", "private void dictate()").contains("!home.maySubmit(link.origin())"), "Hey Autark and dictated send orders cannot borrow a foreign draft");
        check(button.contains("new Outbox.Refused(refused.getMessage(), refused.code)"), "the outbox hears why");
    }
}
