// Owns: the order of one step of Moonwalk (op `moon`, desktop src/runtime/phone/moon-run.ts): read the screen anew, compare it
// with the reading the PC decided on, touch once, wait until the screen stands, read again – all in one request, so nothing
// slides in between on the way over the network. A refusal has touched nothing and says why in one word: gone (the page only
// slid, so the PC may try once more), changed (anything else is different: it has to decide anew), off, over
// (with what lies there), locked, words, text, enter, end – or person: Android broke the touch off, it may have had an effect.
// Pure Java over Hands, which MoonHands is on the phone (test/phoneuse/MoonStepTest.java).
// An app opens the same way: one request opens it and brings its first screen.
// A saved login: the PC says `secret` for a password, and `bar`, the row of the browser's address, which still has to say the same.
// Never: decides what may be pressed (the PC's guard does), touches a second time by itself, writes into a password field
// without that word, reads what one holds.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

final class MoonStep<E extends Exception> {
    /** What the step does on the phone. A touch answers false when Android broke it off. */
    interface Hands<E extends Exception> {
        /** The screen now; null: no readable window. `fresh`: not from Android's stored answers. */
        MoonScreen.Shot read(boolean fresh) throws E;
        /** The error for a reading without a window. */
        E none();
        /** Fails when the step's time is over or the person paused the AI: right before every touch. */
        void ready() throws E;
        /** Android asks for a fingerprint, face or PIN. */
        boolean guarded();
        /** The number of the window in front now. */
        int window();
        boolean tap(int x, int y) throws E;
        boolean hold(int x, int y) throws E;
        boolean drag(int x1, int y1, int x2, int y2) throws E;
        boolean swipe(int x1, int y1, int x2, int y2) throws E;
        boolean scroll(MoonScreen.Node list, boolean up);
        boolean back();
        boolean enter(MoonScreen.Node field);
        boolean focus(MoonScreen.Node field);
        /** The real words in a field, never its hint. `clear`: it may empty the field to tell the two apart. */
        String held(MoonScreen.Node field, boolean clear);
        boolean write(MoonScreen.Node field, String text);
        /** Brings an app to the front, by the name under its icon; false: it stood there already. Fails when it does not come. */
        boolean open(String app) throws E;
        /** Milliseconds since the step began. */
        long clock();
        void sleep(long ms);
    }

    static final class Answer {
        final Map<String, Object> reply;
        /** What the phone keeps for the next step; null: that one has to read first. */
        final MoonScreen.Shot shot;
        Answer(Map<String, Object> reply, MoonScreen.Shot shot) { this.reply = reply; this.shot = shot; }
    }

    /** Between two looks at a screen that may still move. */
    static final long EVERY = 250;
    /** The second look at a screen that has changed, or that nothing was touched on yet: two alike this far apart stand still. */
    static final long CONFIRM = 120;
    /** Between two looks while a touch has shown nothing yet: most apps answer within a tenth of a second. */
    static final long SOON = 50;
    /** All of these count from the start of one look to the start of the next, so a screen that takes long to read is not waited for on top.
     *  So much is left to the app in between: it draws and answers a look on the same thread. */
    static final long BREATH = 20;
    /** So long a touch may take to show something. */
    static final long REACTS = 1_200;
    /** After this a clock that runs or a picture that turns no longer counts as moving. */
    static final long ENOUGH = 1_000;
    static final long LONGEST = 3_000;
    /** An app that is just starting has no window to read for a while. */
    static final long OPENS = 8_000;
    /** Past this point of a step nothing is waited for: its answer has to be on its way before the PC gives up. */
    static final long LATE = 11_000;

    private final Map<String, Object> args;
    /** The reading the PC decided on, and the one right before the touch. */
    private final MoonScreen.Shot last;
    private MoonScreen.Shot now;
    private final Hands<E> hands;
    private String why, over;

    private MoonStep(Map<String, Object> args, MoonScreen.Shot last, Hands<E> hands) { this.args = args; this.last = last; this.hands = hands; }

    static <E extends Exception> Answer run(Map<String, Object> args, MoonScreen.Shot last, Hands<E> hands) throws E {
        MoonStep<E> step = new MoonStep<>(args, last, hands);
        String act = Json.str(args, "act");
        return act == null ? step.look() : "open".equals(act) ? step.open() : step.touch(act);
    }

    private Answer look() throws E {
        boolean still = Boolean.TRUE.equals(args.get("still"));
        MoonScreen.Shot shot = still ? settled(null, false) : hands.read(false);
        if (shot == null && !still && last != null) shot = settled(null, false); // in the middle of a job the next window is on its way
        if (shot == null) throw hands.none();
        return new Answer(Json.map("changed", last == null || !shot.same(last), "screen", shot.reply()), shot);
    }

    /** The person's pause and a prompt of Android stop it before anything opens. Its window may come up a moment after the app says so:
     *  until then the screen before it is no answer. */
    private Answer open() throws E {
        hands.ready();
        MoonScreen.Shot before = hands.read(false);
        boolean came = hands.open(Json.str(args, "app"));
        MoonScreen.Shot shot = settled(came ? before : null, false);
        if (shot == null) throw hands.none();
        return new Answer(Json.map("done", true, "changed", true, "screen", shot.reply()), shot);
    }

    private Answer touch(String act) throws E {
        boolean done = act(act);
        MoonScreen.Shot after = settled(done ? now : null, true);
        Map<String, Object> reply = new LinkedHashMap<>();
        reply.put("done", done);
        if (!done) reply.put("why", why);
        if (over != null) reply.put("over", over);
        if (after != null) {
            reply.put("changed", now == null || !after.same(now));
            reply.put("screen", after.reply());
        }
        return new Answer(reply, after);
    }

    /** The screen once it stands still: two looks alike. `before`: the one the touch was made on – while nothing is different
     *  from it, or something loads that did not load there (`loads`), it waits longer. */
    private MoonScreen.Shot settled(MoonScreen.Shot before, boolean loads) throws E {
        long start = hands.clock();
        if (start > LATE) return null;
        long from = start;
        MoonScreen.Shot was = hands.read(false);
        while (true) {
            boolean busy = loads && before != null && was != null && was.busier(before);
            boolean waits = before != null && was != null && was.same(before);
            long pause = was == null || busy || hands.clock() - start >= ENOUGH ? EVERY : waits ? SOON : CONFIRM;
            hands.sleep(Math.max(BREATH, pause - (hands.clock() - from)));
            from = hands.clock();
            MoonScreen.Shot is = hands.read(false);
            long waited = hands.clock() - start;
            if (waited >= (is == null ? OPENS : LONGEST) || start + waited > LATE) return is;
            boolean stands = is != null && was != null && (is.same(was) || waited >= ENOUGH && is.nearly(was));
            boolean expected = before != null && is != null && (waited < REACTS && is.same(before) || loads && is.busier(before));
            if (stands && !expected) return is;
            was = is;
        }
    }

    // ---- one touch ----

    private boolean no(String word) { why = word; return false; }

    private boolean act(String act) throws E {
        hands.ready();
        now = hands.read(true);
        if (now == null) return no("changed");
        if (now.locked || hands.guarded()) return no("locked");
        if (last == null || last.id != MoonScreen.whole(args, "seen") || !last.page(now)) return no("changed");
        switch (act) {
            case "tap": case "hold": {
                int x = MoonScreen.whole(args, "x"), y = MoonScreen.whole(args, "y");
                if (place("row", x, y) < 0 || !still()) return false;
                return ("tap".equals(act) ? hands.tap(x, y) : hands.hold(x, y)) || no("person");
            }
            case "drag": {
                int x = MoonScreen.whole(args, "x"), y = MoonScreen.whole(args, "y"), toX = MoonScreen.whole(args, "toX"), toY = MoonScreen.whole(args, "toY");
                if (place("row", x, y) < 0 || place("toRow", toX, toY) < 0 || !still()) return false;
                return hands.drag(x, y, toX, toY) || no("person");
            }
            case "text": return text();
            case "enter": {
                int at = field();
                if (at < 0) return false;
                if (!is(at, "focused")) return no("changed");
                return still() && (hands.enter(now.node(at)) || no("enter"));
            }
            case "scroll": return scroll(Boolean.TRUE.equals(args.get("up")));
            case "back": return still() && (hands.back() || no("changed"));
            default: return no("changed"); // a newer PC's touch: nothing is done
        }
    }

    /** The last moment before a touch: in time, not paused, and still the same window in front. */
    private boolean still() throws E {
        hands.ready();
        return hands.window() == now.window || no("changed");
    }

    private boolean is(int row, String flag) { return Boolean.TRUE.equals(now.rows.get(row).get(flag)); }
    private boolean off(int row) { return Boolean.FALSE.equals(now.rows.get(row).get("enabled")); }

    /** The row now under the finger when it is still the thing of the reading, and nothing lies over it; -1 with the reason. */
    private int place(String key, int x, int y) {
        int row = MoonScreen.whole(args, key), at = MoonScreen.touched(now.rows, x, y);
        MoonScreen.Cover cover = now.coverAt(x, y, at);
        if (cover != null) { over = cover.name; no("over"); return -1; }
        if (row < 0 || row >= last.rows.size()) { no("changed"); return -1; }
        if (at < 0 || !last.thing(row, now, at)) { no(last.slid(row, now) ? "gone" : "changed"); return -1; }
        if (off(at)) { no("off"); return -1; }
        if (!now.fresh(at)) { no("changed"); return -1; }
        return at;
    }

    /** A password from a saved login: it goes into a password field, as a whole, and nowhere else. */
    private boolean secret() { return Boolean.TRUE.equals(args.get("secret")) && "text".equals(args.get("act")) && "set".equals(args.get("mode")); }

    /** The page a browser shows, by its own number: the first WebView, or the one right in it (Android's view around the page). On the PC too (moon-site.ts pageOn). */
    private static Object page(List<Map<String, Object>> rows) {
        for (int i = 0; i < rows.size(); i++) {
            if (!"WebView".equals(rows.get(i).get("cls"))) continue;
            Map<String, Object> next = i + 1 < rows.size() ? rows.get(i + 1) : null;
            boolean around = next != null && "WebView".equals(next.get("cls")) && MoonScreen.whole(next, "parent") == i;
            return (around ? next : rows.get(i)).get("doc");
        }
        return null;
    }

    /** The browser still shows the address the login was chosen for, and the same page under it: the address can be ahead of the page.
     *  Without `bar` there is none to compare. */
    private boolean there() {
        if (!args.containsKey("bar")) return true;
        int row = MoonScreen.whole(args, "bar");
        Object id = row < 0 || row >= last.rows.size() ? null : last.rows.get(row).get("id"), says = id == null ? null : last.rows.get(row).get("text");
        int same = 0;
        for (Map<String, Object> one : now.rows) if (id != null && id.equals(one.get("id"))) same += says != null && says.equals(one.get("text")) ? 1 : 2;
        return same == 1 && page(last.rows) != null && page(last.rows).equals(page(now.rows)) || no("changed");
    }

    /** The field of the reading where it stands now; -1 with the reason. */
    private int field() {
        int row = MoonScreen.whole(args, "row"), at = row < 0 || row >= last.rows.size() ? -1 : last.fieldIn(row, now);
        if (at < 0 || !is(at, "edit")) { no("changed"); return -1; }
        if (is(at, "password") != secret()) { no("text"); return -1; }
        if (off(at)) { no("off"); return -1; }
        if (!now.fresh(at)) { no("changed"); return -1; }
        return at;
    }

    private static boolean breaks(String text) {
        return text != null && text.chars().anyMatch(c -> c >= '\n' && c <= '\r' || c == 0x85 || c == 0x2028 || c == 0x2029);
    }

    private boolean text() throws E {
        int at = field();
        if (at < 0 || !there() || !still()) return false;
        if (!is(at, "lines") && breaks(Json.str(args, "text"))) return no("text"); // in one line a break is Enter, and nobody asked for that
        MoonScreen.Node field = now.node(at);
        if (!is(at, "focused") && !hands.focus(field)) {
            // some fields only take the cursor from a finger
            int[] b = MoonScreen.box(now.rows.get(at));
            int x = b == null ? -1 : (b[0] + b[2]) / 2, y = b == null ? -1 : (b[1] + b[3]) / 2;
            MoonScreen.Cover cover = now.coverAt(x, y, at);
            if (cover != null) { over = cover.name; return no("over"); }
            if (MoonScreen.touched(now.rows, x, y) != at) return no("changed");
            if (!hands.tap(x, y)) return no("person");
            hands.sleep(EVERY);
            if (!field.refresh()) return no("changed");
        }
        String text = Json.str(args, "text") == null ? "" : Json.str(args, "text"), old = Json.str(args, "old"), mode = Json.str(args, "mode");
        boolean add = "add".equals(mode);
        if (!still()) return false;
        if (secret()) return hands.write(field, text) || no("text"); // what stands in it is never read, not even to compare
        String was = hands.held(field, add), want = add ? was + text : text; // nothing between this and the writing: the field may be empty now
        if ("change".equals(mode)) {
            int from = old == null || old.isEmpty() ? -1 : was.indexOf(old);
            if (from < 0 || was.indexOf(old, from + 1) >= 0) return no("words");
            want = was.substring(0, from) + text + was.substring(from + old.length());
        }
        if (!hands.write(field, want)) {
            if (add && !was.isEmpty()) hands.write(field, was);
            return no("text");
        }
        if (want.equals(was) || !hands.held(field, false).equals(was)) return true;
        // Some apps show it later than they took it, Chrome on a page that has just loaded a good while later.
        for (long until = Math.min(hands.clock() + LONGEST, LATE); hands.clock() < until; ) {
            hands.sleep(EVERY);
            if (!field.refresh()) break;
            if (!hands.held(field, false).equals(was)) return true;
        }
        return no("text");
    }

    private boolean scroll(boolean up) throws E {
        int row = MoonScreen.whole(args, "row"), at = row < 0 || row >= last.rows.size() ? -1 : last.listIn(row, now);
        if (at < 0) return no("gone");
        if (!is(at, up ? "up" : "down")) return no("end");
        if (!still()) return false;
        if (hands.scroll(now.node(at), up)) return true;
        int[] b = MoonScreen.box(now.rows.get(at));
        if (b == null) return no("gone");
        int x = (b[0] + b[2]) / 2, bottom = b[3];
        List<MoonScreen.Cover> covers = now.covers;
        for (MoonScreen.Cover cover : covers) if (cover.from < 0 && cover.top > b[1] && cover.holds(x, bottom - 1)) bottom = cover.top; // the keyboard over its end
        int high = b[1] + (bottom - b[1]) / 4, low = bottom - (bottom - b[1]) / 4;
        MoonScreen.Cover cover = now.coverAt(x, high, at) != null ? now.coverAt(x, high, at) : now.coverAt(x, low, at);
        if (cover != null) { over = cover.name; return no("over"); }
        return hands.swipe(x, up ? high : low, x, up ? low : high) || no("person");
    }
}
