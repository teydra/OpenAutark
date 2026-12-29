// Owns: executable checks of the places a notification, shortcut or share may open (PhoneRoutes) and of which PC
// 'notify' event becomes a phone notification, without a device. Never: claims a notification shows (that needs a phone).
package com.teydralab.autark.android;

public final class PhoneRoutesTest {
    private static int assertions;

    public static void main(String[] args) {
        for (String route : new String[] {"#/chats", "#/tasks", "#/chat/c_1-a.B~2", "#/settings/devices", "#/settings/general"}) check(route.equals(PhoneRoutes.valid(route)));
        for (String route : new String[] {null, "", "#/", "#/settings", "#/settings/", "#/settings/Devices", "#/settings/a/b", "#/settings/a'b",
                "#/settings/" + "x".repeat(41), "#/chat/", "#/chat/a'b", "#/chat/a\"b", "#/chat/a b", "#/chat/a/b",
                "javascript:alert(1)", "#/chats'", "#/chat/" + "x".repeat(201)}) check(PhoneRoutes.valid(route) == null);
        check(PhoneRoutes.valid("#/day") == null); // Einfach-Runde 2 point 30: no redirect for app builds before 0.3.21 – an old #/day opens nothing
        check("#/chat/abc".equals(PhoneRoutes.forNotice("reply", null, null, "abc", null)));
        check("#/chat/abc".equals(PhoneRoutes.forNotice("todo", Boolean.TRUE, null, "abc", null)));
        check("#/tasks".equals(PhoneRoutes.forNotice("todo", null, null, null, null)));
        check("#/tasks".equals(PhoneRoutes.forNotice("blocker", null, null, "has space", null)));
        check(PhoneRoutes.forNotice("info", null, null, "abc", null) == null);
        check(PhoneRoutes.forNotice("reply", Boolean.FALSE, null, "abc", null) == null);
        check(PhoneRoutes.forNotice(null, null, null, "abc", null) == null);
        // what the PC's settings leave out (finished work, quiet hours) is no notice here either, whatever its toast says
        check(PhoneRoutes.forNotice("done", Boolean.TRUE, Boolean.FALSE, "abc", null) == null, "finished work the settings leave out");
        check("#/chat/abc".equals(PhoneRoutes.forNotice("done", Boolean.TRUE, Boolean.TRUE, "abc", null)), "finished work the settings let through");
        check("#/settings/devices".equals(PhoneRoutes.forNotice("important", null, null, null, "#/settings/devices")));
        check("#/settings/devices".equals(PhoneRoutes.forNotice("important", null, null, "abc", "#/settings/devices")));
        check("#/meeting/c_1-a.B~2".equals(PhoneRoutes.forNotice("todo", Boolean.TRUE, null, "c_1-a.B~2", "#/meeting/c_1-a.B~2"))); // a meeting's "Soon" notice opens that meeting
        for (String route : new String[] {"#/meeting/", "#/meeting/a/b", "#/meeting/a'b", "#/meeting/a?call=1"}) check(PhoneRoutes.valid(route) == null);
        check("#/chat/abc".equals(PhoneRoutes.forNotice("important", null, null, "abc", "javascript:alert(1)")));
        check("#/tasks".equals(PhoneRoutes.forNotice("important", null, null, null, "#/settings/a'b")));
        check(PhoneRoutes.forNotice("info", null, null, null, "#/settings/devices") == null);
        check(PhoneRoutes.forNotice("important", Boolean.FALSE, null, null, "#/settings/devices") == null);
        check("task:t1".equals(PhoneRoutes.tag(null, "abc", "t1")));
        check("chat:abc".equals(PhoneRoutes.tag(null, "abc", null)));
        check("task:t1".equals(PhoneRoutes.tag(null, null, "t1")) && "task:t1".equals(PhoneRoutes.tag(null, "", "t1")) && "task:t1".equals(PhoneRoutes.tag("", null, "t1")));
        check("notice".equals(PhoneRoutes.tag(null, null, null)));
        check("history.replaceState(history.state,'','#/chat/abc');dispatchEvent(new HashChangeEvent('hashchange'))".equals(PhoneRoutes.opening("#/chat/abc")));
        check("route".equals(PhoneRoutes.EXTRA));
        check("#/settings/devices".equals(PhoneRoutes.place("http://127.0.0.1:47921/#/settings/devices")));
        check("#/chat/abc".equals(PhoneRoutes.place("#/chat/abc")));
        for (String url : new String[] {null, "", "http://127.0.0.1:47920/", "http://127.0.0.1:47920/#", "http://127.0.0.1:47920/#/",
                "http://127.0.0.1:47920/#token=abc", "#/chat/a'b", "#/a b", "#/x?y=1", "#/" + "x".repeat(301)}) check(PhoneRoutes.place(url) == null);
        String home = "#/chat/abc";
        for (String screen : new String[] {"agent", ""}) {
            check(PhoneRoutes.restore(home, "a", screen, "a") == null, "same company on another display");
            check(PhoneRoutes.restore(home, "a", screen, "b") == null, "another company on another display");
        }
        check(PhoneRoutes.restore(home, "a", null, "b") == null, "the current company changed");
        check(PhoneRoutes.restore(home, null, null, null) == null, "no company to restore");
        check(PhoneRoutes.restore(home, "a", null, null) == null, "the company was removed");
        check(home.equals(PhoneRoutes.restore(home, "a", null, "a")), "back on the person's screen in the original company");
        todoRoutes();
        ownIntents();
        usedOnce();
        openedCall();
        spokenCall();
        arrivals();
        waitedForThePage();
        dueNotices();
        noticeCounts();
        noticeReplies();
        pageEnds();
        System.out.println(assertions + " phone route, notice and badge assertions passed.");
    }

    /** 25.12.2026: a page that ends its own process again and again is left for the start page, never opened in a circle. */
    private static void pageEnds() {
        PageEnds ends = new PageEnds();
        String chat = "#/chat/abc";
        check(chat.equals(ends.next(chat, 1_000)) && ends.pause(chat) == 0, "the first end: the same place, at once");
        check(ends.next(chat, 4_000) == null && ends.pause(chat) == 0, "it ends there again: the start page, at once");
        check(ends.next(chat, 9_000) == null, "opened by hand and ended a third time: the start page again");
        check("#/chat/other".equals(ends.next("#/chat/other", 10_000)), "another place has its own count");
        check(chat.equals(ends.next(chat, 9_000 + PageEnds.AGAIN_MS + 1)), "a minute later it is a first end again");

        PageEnds start = new PageEnds();
        for (int end = 1; end <= PageEnds.AT_ONCE; end++) check(start.next(null, end * 100L) == null && start.pause(null) == 0, "the start page's end " + end + " opens it at once");
        check(start.next(null, 900) == null && start.pause(null) == PageEnds.PAUSE_MS, "it goes on ending: each further try waits");
        check(chat.equals(start.next(chat, 1_000)) && start.pause(chat) == 0, "a chat's first end waits for nothing");
        check(start.next(null, 900 + PageEnds.AGAIN_MS + 1) == null && start.pause(null) == 0, "a minute later the start page opens at once again");

        PageEnds behind = new PageEnds();
        check(behind.openBehind(1_000), "behind another app: open again at once");
        check(!behind.openBehind(9_000) && !behind.openBehind(9_000 + PageEnds.AGAIN_MS), "ended there again within a minute: it rests until the person is back");
        check(chat.equals(behind.next(chat, 9_500)), "ends behind count for no place: in front it is a first end");
        check(behind.openBehind(9_001 + 2 * PageEnds.AGAIN_MS), "a minute later it opens behind at once again");
    }

    /** 18.11.2026: the to-do button opens exactly two more forms – a chat that starts a call, and one task – and a notice never does. */
    private static void todoRoutes() {
        check("#/chat/c_1-a.B~2?call=1".equals(PhoneRoutes.valid("#/chat/c_1-a.B~2?call=1")));
        check("#/tasks?task=t_9".equals(PhoneRoutes.valid("#/tasks?task=t_9")));
        check("#/chat/abc?call=1".equals(PhoneRoutes.call("abc")) && "#/tasks?task=t1".equals(PhoneRoutes.task("t1")));
        for (String route : new String[] {"#/chat/abc?call=0", "#/chat/abc?call=1&x=2", "#/chat/abc?call=1'", "#/chat/?call=1", "#/chat/a b?call=1",
                "#/tasks?task=", "#/tasks?task=a'b", "#/tasks?task=a/b", "#/tasks?task=a&b", "#/tasks?id=1", "#/tasks?task=" + "x".repeat(201),
                "#/chats?call=1", "#/settings/devices?call=1"}) check(PhoneRoutes.valid(route) == null);
        check(PhoneRoutes.call(null) == null && PhoneRoutes.call("a'b") == null && PhoneRoutes.call("a\\b") == null);
        check(PhoneRoutes.task(null) == null && PhoneRoutes.task("x');alert(1)//") == null);
        check("#/chat/abc".equals(PhoneRoutes.forNotice("important", null, null, "abc", "#/chat/abc?call=1"))); // a notice's tap never calls
        check("#/tasks".equals(PhoneRoutes.forNotice("important", null, null, null, "#/tasks?task=t1")));
        check(PhoneRoutes.place("http://127.0.0.1:47920/#/chat/abc?call=1") == null); // a recreated activity never calls again
    }

    /** 23.12.2026: only an intent with this app's own mark carries a call or an Accept; without it an intent opens the place it names. */
    private static void ownIntents() {
        for (String route : new String[] {"#/chat/c_1-a.B~2?call=1", "#/chat/c_1-a.B~2?answer=call_9&autoAudio=1"}) {
            check(route.equals(PhoneRoutes.opened(route, true)), "the app's own intent keeps " + route);
            check("#/chat/c_1-a.B~2".equals(PhoneRoutes.opened(route, false)), "without the mark the chat opens: " + route);
        }
        for (String route : new String[] {"#/chats", "#/tasks", "#/tasks?task=t_9", "#/chat/abc", "#/settings/devices"}) {
            check(route.equals(PhoneRoutes.opened(route, false)) && route.equals(PhoneRoutes.opened(route, true)), "a place stays the place: " + route);
        }
        check(PhoneRoutes.opened(null, false) == null && PhoneRoutes.opened(null, true) == null, "no route");
        check("abc".equals(PhoneRoutes.called(PhoneRoutes.call("abc"))), "the chat a call route calls");
        for (String route : new String[] {null, "#/chat/abc", "#/tasks?task=t1", "#/chat/abc?answer=call_9&autoAudio=1", "#/chat/a'b?call=1"}) check(PhoneRoutes.called(route) == null, "no call in " + route);
    }

    /** 23.12.2026: a task Android starts again after an app update brings the intent it began with: its mark was used, so no call opens. */
    private static void usedOnce() {
        String used = "";
        check(!UsedOnce.has(used, "a1"), "a new one");
        used = UsedOnce.with(used, "a1");
        check(UsedOnce.has(used, "a1") && !UsedOnce.has(used, "a") && !UsedOnce.has(used, "b2"), "used now, and only that one");
        used = UsedOnce.with(used, "b2");
        check("a1 b2".equals(used) && "b2 a1".equals(UsedOnce.with(used, "a1")), "one that comes back is the newest again, not a second time in there");
        for (int i = 0; i < UsedOnce.KEPT - 1; i++) used = UsedOnce.with(used, "n" + i);
        check(used.split(" ").length == UsedOnce.KEPT && !UsedOnce.has(used, "a1") && UsedOnce.has(used, "b2"), "the oldest goes first");
        for (int i = 0; i < 3 * UsedOnce.KEPT; i++) used = UsedOnce.with(UsedOnce.with(used, "b2"), "m" + i);
        check(UsedOnce.has(used, "b2") && used.split(" ").length == UsedOnce.KEPT, "one that keeps coming back stays known");
    }
    /** 23.12.2026: the page starts the call of a call route only when the app says that it opened it: once, and not long after. */
    private static void openedCall() {
        OpenedCall opened = new OpenedCall(20_000);
        check(opened.take(0) == null, "nothing opened");
        opened.put(PhoneRoutes.call("abc"), 1_000);
        check("abc".equals(opened.take(1_500).chat), "the chat whose call was opened");
        check(opened.take(1_600) == null, "once");
        opened.put(PhoneRoutes.call("abc"), 1_000);
        check(opened.take(21_001) == null, "too late: the bubble has given that call up");
        check(opened.take(2_000) == null, "and it is gone");
        opened.put(PhoneRoutes.call("abc"), 1_000);
        opened.put(PhoneRoutes.call("def"), 2_000);
        check("def".equals(opened.take(2_100).chat), "the newest counts");
        opened.put(PhoneRoutes.call("abc"), 1_000);
        opened.put(null, 1_100);
        check(opened.take(1_200) == null, "a place without a call came after it");
    }

    private static void spokenCall() {
        String route = PhoneRoutes.spoken("1.2.3", "c_a.B~0-:z");
        check("#/chat/1.2.3?spoken=c_a.B~0-:z".equals(route), "no call=1 fallback on an older page");
        check("1.2.3".equals(PhoneRoutes.called(route)) && route.equals(PhoneRoutes.opened(route, true)), "own spoken intent");
        check("#/chat/1.2.3".equals(PhoneRoutes.opened(route, false)), "unmarked opens only its chat");
        check("#/chat/1.2.3".equals(PhoneRoutes.inTime(route, 20_001, 20_000)), "expired intent cannot dial");
        check(PhoneRoutes.spoken("1.2.3", null) == null && PhoneRoutes.call("1.2.3") != null, "only speech needs the reference");
        check(PhoneRoutes.call("legacy").equals(PhoneRoutes.spoken("legacy", null)), "opaque legacy id");
        check(PhoneRoutes.spoken("legacy", "a".repeat(200)) != null, "longest reference");
        for (String bad : new String[] {"", "a'b", "a\\b", "a\nb", "a&call=1", "a?spoken=x", "%22", "a".repeat(201)}) {
            check(PhoneRoutes.spoken("legacy", bad) == null && PhoneRoutes.spoken(bad, "ref") == null, "unsafe route part: " + bad);
            check(PhoneRoutes.called("#/chat/legacy?spoken=" + bad) == null, "reject malformed spoken intent");
        }
        check(PhoneRoutes.chat("legacy?spoken=ref") == null, "a chat id cannot smuggle a spoken route");

        OpenedCall opened = new OpenedCall(20_000);
        opened.put(route, 1_000);
        OpenedCall.Target target = opened.take(21_000);
        check("1.2.3".equals(target.chat) && "c_a.B~0-:z".equals(target.chatRef) && opened.take(21_000) == null, "one opening carries both");
        opened.put(route, 1_000);
        check(opened.take(21_001) == null, "both expire");
        opened.put(route, 1_000);
        opened.put(PhoneRoutes.spoken("1.2.3", "new"), 1_001);
        check("new".equals(opened.take(1_002).chatRef), "same number, newer reference");
        opened.put(route, 1_000);
        opened.put(PhoneRoutes.call("1.2.3"), 1_001);
        check(opened.take(1_002).chatRef == null, "a tap never inherits a reference");
        opened.put(route, 1_000);
        opened.put("#/chat/1.2.3?answer=call_9&autoAudio=1", 1_001);
        check(opened.take(1_002) == null, "Accept invalidates an earlier spoken call");
    }

    /** 23.12.2026: what came while the app was still starting, or while a WebView too old kept the page away, is handled once, when it can be; it keeps the time it came. */
    private static void arrivals() {
        java.util.List<String> taken = new java.util.ArrayList<>();
        boolean[] ready = {false};
        Arrivals<String> arrivals = new Arrivals<>(() -> ready[0], (one, came) -> { taken.add(one + "@" + came); return !one.startsWith("icon"); });
        check(arrivals.last() == null && arrivals.since() == 0 && !arrivals.pass(), "nothing came yet");
        arrivals.came(null, 1);
        arrivals.came("host B", 1);
        String initial = arrivals.only();
        check("host B".equals(initial), "select the sole host tap before reopening the previous company");
        arrivals.drop(one -> one == initial);
        check(arrivals.only() == null && taken.isEmpty(), "a consumed cold tap never switches twice");
        arrivals.came("launch", 2);
        arrivals.came("call", 3);
        check(arrivals.only() == null, "never preselect a later tap ahead of an earlier arrival");
        check(taken.isEmpty() && !arrivals.pass() && taken.isEmpty(), "nothing before the screen is ready");
        check("call".equals(arrivals.last()) && arrivals.since() == 3, "the last one that waits, for the saved state");
        ready[0] = true;
        check(arrivals.pass() && arrivals.last() == null, "a call brought something, and nothing waits any more");
        check(taken.equals(java.util.Arrays.asList("launch@2", "call@3")), "each once, in order, with its time: " + taken);
        arrivals.came("later", 9);
        check(!arrivals.pass() && taken.equals(java.util.Arrays.asList("launch@2", "call@3", "later@9")), "then at once, and never again: " + taken);
        ready[0] = false;
        arrivals.came("icon", 10);
        check(taken.size() == 3 && "icon".equals(arrivals.last()), "a screen that cannot take one any more: it waits");
        ready[0] = true;
        check(!arrivals.pass() && taken.size() == 4, "the app's icon is taken too, and brought nothing");

        // some of them are not for this screen: the others keep their order
        ready[0] = false;
        taken.clear();
        for (String one : new String[] {"link 1", "notice", "link 2"}) arrivals.came(one, 20);
        arrivals.drop(one -> one.startsWith("link"));
        check("notice".equals(arrivals.last()) && taken.isEmpty(), "dropped, not taken");
        ready[0] = true;
        check(arrivals.pass() && taken.equals(java.util.Arrays.asList("notice@20")), "the rest goes on: " + taken);

        // the first one leads to a screen that takes no more: the second waits
        taken.clear();
        Arrivals<String> closing = new Arrivals<>(() -> ready[0], (one, came) -> { taken.add(one); ready[0] = false; return true; });
        ready[0] = false;
        closing.came("link", 1);
        closing.came("notice", 2);
        ready[0] = true;
        check(closing.pass() && taken.equals(java.util.Arrays.asList("link")) && "notice".equals(closing.last()), "asked before each one: " + taken);
    }

    /** 23.12.2026: the bubble waits 20 s for its call; one that waited longer for the page opens the chat. */
    private static void waitedForThePage() {
        String call = PhoneRoutes.call("abc");
        check(call.equals(PhoneRoutes.inTime(call, 20_000, 20_000)), "in time: the call");
        check("#/chat/abc".equals(PhoneRoutes.inTime(call, 20_001, 20_000)), "too late: its chat");
        for (String route : new String[] {null, "#/chat/abc", "#/tasks?task=t1", "#/chat/abc?answer=call_9&autoAudio=1"}) {
            check(java.util.Objects.equals(route, PhoneRoutes.inTime(route, 90_000, 20_000)), "no call, no limit here: " + route);
        }
    }

    /**
     * 17.11.2026, Einfach-Runde 2 point 17: the PC builds the one due notice ("Due: Call" / "3 to-dos due", runtime/notify/due.ts) under its own
     * tag "due"; the phone only replaces by that tag (before its task's) and opens the Tasks page – it never reads the title.
     */
    private static void dueNotices() {
        check("due".equals(PhoneRoutes.tag("due", null, "t1")), "its own tag before its task's: a newer due notice replaces the older");
        check("due".equals(PhoneRoutes.tag("due", null, null)), "several to-dos: no task, the same tag");
        check("#/tasks".equals(PhoneRoutes.forNotice("todo", Boolean.TRUE, null, null, "#/tasks")), "a tap opens the Tasks page");
    }

    private static void check(boolean value, String what) { assertions++; if (!value) throw new AssertionError(what); }

    /** Several chats plus task notices: the launcher's sum represents messages, not just the number of chat cards. */
    private static void noticeCounts() {
        java.util.Map<String, Integer> active = new java.util.HashMap<>();
        for (String tag : new String[] { "chat:a", "chat:b", "chat:a", "task:t1", "task:t1", "notice" }) {
            active.put(tag, PhoneRoutes.noticeCount(tag, active.get(tag)));
        }
        check(active.get("chat:a") == 2 && active.get("chat:b") == 1);
        check(active.get("task:t1") == 1 && active.get("notice") == 1);
        check(active.values().stream().mapToInt(Integer::intValue).sum() == 5);
        active.remove("chat:a"); // dismissed: all its messages leave the icon together
        check(active.values().stream().mapToInt(Integer::intValue).sum() == 3);
        active.put("chat:a", PhoneRoutes.noticeCount("chat:a", active.get("chat:a")));
        check(active.get("chat:a") == 1);
        active.clear(); // opening the app clears AppNotices' own active notifications
        check(active.values().stream().mapToInt(Integer::intValue).sum() == 0);
        check(PhoneRoutes.noticeCount("chat:old", 0) == 2); // a notice from a build before counting represented one message
        check(PhoneRoutes.noticeCount("chat:many", Integer.MAX_VALUE) == Integer.MAX_VALUE);
        check(PhoneRoutes.noticeCount("task:t1", Integer.MAX_VALUE) == 1);
    }

    /** Round 19c: a chat's notice has a Reply field for its own chat; a to-do's, the due notice and an id a route cannot carry have none. */
    private static void noticeReplies() {
        check("abc".equals(PhoneRoutes.replyChat(PhoneRoutes.tag(null, "abc", null))), "a chat's notice answers its chat");
        check(PhoneRoutes.replyChat(PhoneRoutes.tag(null, "abc", "t1")) == null, "a to-do's notice has its buttons, no Reply");
        check(PhoneRoutes.replyChat("due") == null && PhoneRoutes.replyChat("notice") == null && PhoneRoutes.replyChat(null) == null, "no chat, no Reply");
        check(PhoneRoutes.replyChat("chat:a'b") == null && PhoneRoutes.replyChat("chat:") == null, "an id a route cannot carry: no Reply");
    }

    private static void check(boolean value) { assertions++; if (!value) throw new AssertionError("Unexpected result " + assertions); }
}
