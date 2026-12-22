// Owns: host checks of NoticeBuffer (3.1.216 Messages): the newest 50 are kept and the oldest goes, clear() empties it, Autark's own
// notifications and ones with nothing to read are left out, `at` rises strictly (also after clear) so `since` never repeats or skips,
// `find` and `pick` (key gone, unknown label, text on an action without input, text missing) and the label list the AI reads.
// Never: a device test (Notices reads the real Notification).
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayList;
import java.util.List;

public final class NoticeBufferTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static List<NoticeBuffer.Action> actions() {
        List<NoticeBuffer.Action> list = new ArrayList<>();
        list.add(new NoticeBuffer.Action("Reply", true, "reply-handle"));
        list.add(new NoticeBuffer.Action("Mark as read", false, "read-handle"));
        return list;
    }

    private static NoticeBuffer.Entry add(NoticeBuffer buffer, String app, String text, long now) {
        return buffer.add(app, "App", "Anna", text, null, 5, actions(), now);
    }

    private static String refusal(NoticeBuffer.Entry entry, String label, String text) {
        try { NoticeBuffer.pick(entry, label, text); return null; } catch (NoticeBuffer.Refused refused) { return refused.code + ": " + refused.getMessage(); }
    }

    public static void main(String[] args) {
        NoticeBuffer buffer = new NoticeBuffer("com.teydralab.autark");

        // What is left out: Autark's own, no app, and a notification with nothing to read
        check(add(buffer, "com.teydralab.autark", "hi", 1) == null, "own package is dropped");
        check(add(buffer, "", "hi", 1) == null && add(buffer, null, "hi", 1) == null, "no app is dropped");
        check(buffer.add("org.signal", "Signal", " ", "", null, 0, actions(), 1) == null, "nothing to read is dropped");
        check(buffer.size() == 0, "nothing kept so far");
        check(buffer.add("org.signal", "Signal", "", "", "long text", 0, actions(), 1) != null, "only a big text is still something to read");
        buffer.clear();

        // What is kept: key, label fallback, actions
        NoticeBuffer.Entry first = add(buffer, "org.telegram.messenger", "Dinner at 8?", 1000);
        check(first != null && first.key.equals("n1000") && first.at == 1000 && first.app.equals("org.telegram.messenger"), "key is the buffer's own id");
        check(first.actions.size() == 2 && first.actions.get(0).takesText && !first.actions.get(1).takesText, "actions listed with their text flag");
        check(buffer.add("a.b", null, "t", "x", null, 0, null, 1001).label.equals("a.b"), "no label falls back to the package");
        check(buffer.add("a.b", "A", "t", "x", null, -4, null, 1002).when == 0 && buffer.find("n1002").actions.isEmpty(), "negative when is 0, no actions is an empty list");

        // at rises strictly, also when the clock stands still or goes back, and after clear
        buffer.clear();
        check(buffer.size() == 0 && buffer.find("n1000") == null, "clear empties it");
        NoticeBuffer.Entry same = add(buffer, "a.b", "one", 1002);
        NoticeBuffer.Entry back = add(buffer, "a.b", "two", 500);
        check(same.at == 1003 && back.at == 1004, "at is raised past the last one: " + same.at + " " + back.at);

        // since: strictly after, oldest first
        List<NoticeBuffer.Entry> later = buffer.since(1003);
        check(later.size() == 1 && later.get(0).key.equals("n1004"), "since returns only newer ones");
        check(buffer.since(0).size() == 2 && buffer.since(1004).isEmpty(), "since 0 is all, the newest's own time is none");

        // Cap: the newest 50, the oldest goes
        NoticeBuffer capped = new NoticeBuffer("own");
        for (int i = 0; i < NoticeBuffer.CAP + 7; i++) add(capped, "a.b", "m" + i, 100 + i);
        check(NoticeBuffer.CAP == 50 && capped.size() == 50, "cap is 50");
        check(capped.find("n100") == null && capped.find("n106") == null && capped.find("n107") != null, "the oldest seven went");
        check(capped.since(0).get(0).key.equals("n107") && capped.since(0).get(49).key.equals("n156"), "order is oldest first");

        // Came while the phone was locked: kept without a word, the newest per app only, so it pushes nothing out
        NoticeBuffer shut = new NoticeBuffer("com.teydralab.autark");
        add(shut, "a.b", "Dinner at 8?", 100);
        check(shut.add("com.sms", "Messages", "", "", "", 0, null, 101, false) == null, "nothing to read and not locked: still dropped");
        check(shut.add("com.teydralab.autark", "Autark", "", "", "", 0, null, 101, true) == null, "own package is dropped, locked or not");
        NoticeBuffer.Entry silent = shut.add("com.sms", "Messages", "", "", "", 0, null, 101, true);
        check(silent != null && silent.locked && silent.label.equals("Messages") && silent.text.isEmpty() && silent.at == 101, "a locked one is kept without its words");
        shut.add("com.player", "Player", "", "", "", 0, null, 102, true);
        for (int i = 0; i < 80; i++) shut.add("com.sms", "Messages", "", "", "", 0, null, 103 + i, true);
        check(shut.size() == 3 && shut.find("n101") == null && shut.find("n102") != null && shut.find("n182") != null, "only the newest wordless one per app: " + shut.size());
        check(shut.find("n100") != null && !shut.find("n100").locked, "the message before it is still there");
        shut.add("com.sms", "Messages", "", "Anna: Dinner at 8?", "", 0, null, 200, true);
        check(shut.size() == 4 && shut.find("n182") != null && shut.find("n200").locked, "one whose words came is a message of its own");
        check(refusal(silent, "Reply", "hi").contains("offers no actions"), "no action without its content");

        // pick: key gone
        check(refusal(null, "Reply", "hi").startsWith("not_found: That notification is gone"), "key gone");
        // pick: unknown label lists the labels, case and spaces do not matter
        String unknown = refusal(first, "Archive", null);
        check(unknown.startsWith("not_found:") && unknown.contains("Reply (text), Mark as read"), "unknown label lists labels: " + unknown);
        check(refusal(first, "  mark AS read ", null) == null, "label is matched without case and spaces");
        // pick: text rules
        check(refusal(first, "Mark as read", "hi").startsWith("bad_request:") && refusal(first, "Mark as read", "hi").contains("takes no text"), "text on an action without input");
        check(refusal(first, "Reply", null).startsWith("bad_request:") && refusal(first, "Reply", "  ").contains("needs text"), "text missing on a reply");
        check(refusal(first, "Reply", "Yes, 8 works") == null, "a reply with text is fine");
        try { check("reply-handle".equals(NoticeBuffer.pick(first, "Reply", "x").handle), "the handle comes back"); } catch (NoticeBuffer.Refused refused) { throw new AssertionError(refused); }
        // no actions at all
        NoticeBuffer.Entry bare = buffer.add("c.d", "C", "t", "x", null, 0, null, 9999);
        check(refusal(bare, "Reply", null).contains("offers no actions"), "a notification without actions says so");
        // labels: at most 8
        List<NoticeBuffer.Action> many = new ArrayList<>();
        for (int i = 0; i < 10; i++) many.add(new NoticeBuffer.Action("A" + i, false, null));
        NoticeBuffer.Entry long10 = buffer.add("e.f", "E", "t", "x", null, 0, many, 10000);
        check(NoticeBuffer.labels(long10).equals("A0, A1, A2, A3, A4, A5, A6, A7, …"), "labels cut at eight: " + NoticeBuffer.labels(long10));
        check(refusal(first, "x".repeat(200), null).length() < 300, "a refusal stays under 300 characters");

        System.out.println("NoticeBufferTest ok (" + assertions + " checks)");
    }
}
