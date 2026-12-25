// Owns: the door between the Tasks page and what the to-do bubble has not sent yet (2.1.263: an unsent task stands on the page
// too, to send, change or delete there). The page hears the list through the one listener (NativePort: 'bubble.tasks') – at once
// and after every change, the same list only once –: the tasks and messages the person wrote in the bubble (Outbox.Entry.written)
// for the company on the screen, oldest first; `held` waits for him, `waiting` goes out by itself, `sending` is on its way. While
// the phone is locked, no company is linked or the bubble is not running the list is empty and says `away`: nothing left, it is
// only not shown. Its steps come back through act and took; the next list is the answer, also when there was nothing to do (a
// task on its way or gone). `gone` beside the list, and gone() from the page: what he deleted of the agreed line on that side, for
// the time the PC is away (DraftSync).
// Pure Java, main thread only, so a host test pins it (test/phoneuse/BubbleTasksTest.java).
// Never: Android classes, sends or renders anything itself, logs the words, or names another company's tasks.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.io.IOException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public final class BubbleTasks {
    /** The page's end: one message for it, as JSON. */
    public interface Page { void tell(String message); }

    /** The running bubble (TodoButton). */
    interface Bubble {
        Outbox outbox();
        /** The company on the screen, or "". */
        String company();
        boolean locked();
        /** One of its tasks was sent, changed or deleted from the page. */
        void changed();
        /** The page made a task of the line's agreed state. */
        void took(String store, long rev);
        /** He deleted this of the line's agreed state on the page: all its words, and `files` by their ids. */
        void gone(String store, long rev, boolean words, List<String> files);
        /** What he deleted here of the line's agreed state {store, rev, text?, files?}, or null. */
        Map<String, Object> gone();
    }

    private static Page page;
    private static Bubble bubble;
    private static String told;

    private BubbleTasks() {}

    /** `next` hears the list now and after every change from now on. */
    public static void listen(Page next) { page = next; told = null; changed(); }

    /** Stops `old` – only while it is still the one. */
    public static void unlisten(Page old) { if (page == old) page = null; }

    /** The bubble runs. */
    static void open(Bubble now) { bubble = now; changed(); }

    /** The bubble `old` ended – only while it is still the one. */
    static void close(Bubble old) { if (bubble == old) { bubble = null; changed(); } }

    /** Something of it may be another now: a task, the lock, the company. */
    static void changed() {
        if (page == null) return;
        String now = message();
        if (now.equals(told)) return;
        told = now;
        page.tell(now);
    }

    /** The person's step on a task of the list: 'send', 'delete', or 'text' with its new words. */
    public static void act(String id, String act, String text) {
        Bubble at = bubble;
        if (at != null && id != null && act != null) {
            Outbox outbox = at.outbox();
            for (Outbox.Entry entry : outbox.entries()) {
                if (!entry.id.equals(id) || !entry.written() || !entry.place.equals(at.company())) continue;
                try {
                    if ("send".equals(act)) outbox.release(entry);
                    else if ("delete".equals(act)) outbox.drop(id);
                    else if ("text".equals(act) && text != null) outbox.edit(id, text);
                } catch (IOException noRoom) { /* it stands as it was; the list says so */ }
                at.changed();
            }
        }
        told = null;
        changed();
    }

    /** The page made a task of the line's agreed state {store, rev}. */
    public static void took(String store, long rev) { if (bubble != null && store != null && !store.isEmpty()) bubble.took(store, rev); }

    /** He deleted this of the line's agreed state {store, rev} on the page. */
    public static void gone(String store, long rev, boolean words, List<String> files) { if (bubble != null && store != null && !store.isEmpty()) bubble.gone(store, rev, words, files); }

    private static String message() {
        String company = bubble == null || bubble.locked() ? "" : bubble.company();
        if (company.isEmpty()) return Json.write(Json.map("t", "bubble.tasks", "list", new ArrayList<>(), "away", true));
        Map<String, Object> message = Json.map("t", "bubble.tasks", "list", list(bubble.outbox(), company)), gone = bubble.gone();
        if (gone != null) message.put("gone", gone);
        return Json.write(message);
    }

    static List<Object> list(Outbox outbox, String company) {
        List<Object> out = new ArrayList<>();
        synchronized (outbox) {
            for (Outbox.Entry entry : outbox.entries()) {
                if (!entry.written() || !entry.place.equals(company)) continue;
                List<Object> files = new ArrayList<>();
                for (Outbox.Item file : entry.files) files.add(Json.map("name", file.name, "kind", kind(file.mime)));
                Map<String, Object> one = new LinkedHashMap<>();
                one.put("id", entry.id);
                one.put("text", entry.text);
                one.put("files", files);
                String to = entry.fields == null ? null : Json.str(entry.fields, "name"), note = entry.why();
                if (to != null) one.put("to", to);
                one.put("state", entry.id.equals(outbox.sending()) ? "sending" : entry.waits() ? "held" : "waiting");
                if (note != null) one.put("note", note);
                one.put("at", entry.at);
                if (entry.line != null) one.put("line", Json.map("store", Json.str(entry.line, "store"), "rev", ((Number) entry.line.get("rev")).longValue()));
                if (entry.more()) one.put("more", true);
                out.add(one);
            }
        }
        return out;
    }

    private static String kind(String mime) {
        return mime != null && mime.startsWith("audio/") ? "audio" : mime != null && mime.startsWith("image/") ? "image" : "file";
    }
}
