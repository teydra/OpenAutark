// Owns: host checks of MoonScreen – what a reading tells of a field, a list and a small window over the page; which row a touch
// reaches and what lies over it, by the cases the PC's copy of these two rules is held to as well
// (apps/desktop/test/fixtures/moon-touch.json); and when a thing still counts as the one that was read.
// Never: the order of a step (MoonStepTest), an Android device test.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.List;
import java.util.Map;

public final class MoonScreenTest {
    private static int assertions, ids;

    public static void main(String[] args) throws Exception {
        rows();
        same();
        fields();
        around();
        sharedCases();
        gestures();
        System.out.println(assertions + " Moonwalk screen assertions passed.");
    }

    private static MoonScreen.Shot shot(MoonFake... page) {
        MoonScreen.Shot out = new MoonScreen.Shot(++ids, 7, "com.mail", "Inbox", 1000, 2000);
        out.read(new MoonFake("FrameLayout", null, 0, 0, 1000, 2000, page));
        return out;
    }

    private static void rows() {
        MoonFake empty = MoonFake.field("To", "To", 0, 0, 1000, 100), hinted = MoonFake.field(null, "Subject", 0, 100, 1000, 200);
        MoonFake pin = MoonFake.field("PIN", "1234", 0, 200, 1000, 300), noPin = MoonFake.field("New PIN", null, 0, 300, 1000, 400);
        MoonFake full = MoonFake.field("Name", "Anna", 0, 400, 1000, 500);
        hinted.showsHint = true;
        pin.password = noPin.password = noPin.showsHint = true;
        MoonScreen.Shot shot = shot(empty, hinted, pin, noPin, full, MoonFake.list(0, 500, 1000, 2000));
        check(!shot.rows.get(0).containsKey("pkg"));
        check(!shot.rows.get(1).containsKey("text")); // a hint that stands in the field is not its text
        equal("To", shot.rows.get(1).get("hint"));
        check(!shot.rows.get(2).containsKey("text"));
        equal("Subject", shot.rows.get(2).get("hint"));
        check(!shot.rows.get(3).containsKey("text"));
        equal(true, shot.rows.get(3).get("filled"));
        check(!Json.write(shot.reply()).contains("1234")); // what a password field holds never leaves the phone
        check(!shot.rows.get(4).containsKey("filled"));
        equal("Anna", shot.rows.get(5).get("text"));
        equal(true, shot.rows.get(6).get("down"));
        check(!shot.rows.get(6).containsKey("up"));

        shot.over(new int[] {0, 1200, 1000, 2000}, MoonScreen.KEYBOARD);
        shot.popup(new int[] {0, 500, 1000, 700}, "suggestions", new MoonFake("ListView", null, 0, 500, 1000, 700, MoonFake.button("Anna B", 0, 500, 1000, 600)));
        equal(9, shot.rows.size());
        equal(-1, shot.rows.get(7).get("parent"));
        equal(7, shot.rows.get(8).get("parent"));
        equal("suggestions", shot.coverAt(500, 550, 6).name); // it covers the page
        check(shot.coverAt(500, 550, 8) == null); // and not itself
        equal(MoonScreen.KEYBOARD, shot.coverAt(500, 1300, 8).name);
        List<?> covers = (List<?>) shot.reply().get("covers");
        check(!map(covers.get(0)).containsKey("from"));
        equal(7, map(covers.get(1)).get("from"));
    }

    private static void same() {
        MoonFake clock = new MoonFake("TextView", "00:01", 0, 0, 200, 100), send = MoonFake.button("Send", 0, 100, 200, 200);
        MoonScreen.Shot one = shot(clock, send).kept();
        check(one.same(shot(clock, send)));
        clock.text = "00:02";
        check(!one.same(shot(clock, send)) && one.nearly(shot(clock, send)));
        send.bounds = new int[] {0, 140, 200, 240}; // it still slides
        check(!one.nearly(shot(clock, send)));
        check(!one.nearly(shot(clock)));
        check(shot(new MoonFake("ProgressBar", null, 0, 0, 50, 50)).busier(one));
        check(!one.busier(shot(new MoonFake("ProgressBar", null, 0, 0, 50, 50))));

        MoonFake[] words = new MoonFake[10];
        for (int i = 0; i < 10; i++) words[i] = new MoonFake("TextView", "word " + i, 0, i * 100, 1000, i * 100 + 100);
        MoonScreen.Shot page = shot(words).kept();
        for (int i = 0; i < 4; i++) words[i].text = "new " + i;
        check(page.page(shot(words))); // six of ten words still stand
        words[4].text = "new 4";
        check(!page.page(shot(words))); // another page in the same window
        check(!shot().page(new MoonScreen.Shot(99, 8, "com.mail", "Inbox", 1000, 2000)));
        check(!shot().page(new MoonScreen.Shot(99, 7, "com.mail", "Inbox", 2000, 1000)));
        check(!shot().page(new MoonScreen.Shot(99, 7, "com.shop", "Inbox", 1000, 2000)));
    }

    private static void fields() {
        MoonFake to = MoonFake.field("To", "anna", 0, 0, 1000, 100), text = MoonFake.field("Message", null, 0, 1800, 1000, 1900);
        MoonScreen.Shot one = shot(to, text).kept();
        text.bounds = new int[] {0, 1000, 1000, 1100}; // the keyboard came up
        equal(2, one.fieldIn(2, shot(to, text)));
        equal(3, one.fieldIn(2, shot(to, new MoonFake("TextView", "Draft saved", 0, 100, 500, 200), text)));
        to.text = "bob";
        equal(-1, one.fieldIn(1, shot(to, text))); // other words in it: somebody wrote there

        MoonFake first = MoonFake.field("Name", null, 0, 0, 1000, 100), second = MoonFake.field("Name", null, 0, 200, 1000, 300);
        MoonScreen.Shot twins = shot(first, second).kept();
        equal(2, twins.fieldIn(2, shot(first, second))); // in its place
        second.bounds = new int[] {0, 300, 1000, 400};
        equal(-1, twins.fieldIn(2, shot(first, second))); // moved, and nobody can tell which of the two it is
        equal(-1, twins.fieldIn(2, shot(second)));

        MoonFake list = MoonFake.list(0, 100, 1000, 2000);
        MoonScreen.Shot lists = shot(list).kept();
        equal(1, lists.listIn(1, shot(list)));
        equal(2, lists.listIn(1, shot(new MoonFake("TextView", "New", 0, 0, 100, 100), list)));
        equal(-1, lists.listIn(1, shot(new MoonFake("TextView", "New", 0, 0, 100, 100))));
    }

    static MoonFake line(String name, int top) {
        return new MoonFake("LinearLayout", null, 0, top, 1000, top + 200, new MoonFake("TextView", name, 0, top, 700, top + 200), MoonFake.button("Delete", 700, top, 1000, top + 200));
    }

    private static void around() {
        MoonFake summer = line("Summer", 200), list = MoonFake.list(0, 200, 1000, 2000, summer, line("Winter", 400));
        MoonScreen.Shot one = shot(list).kept();
        equal("Delete", one.rows.get(4).get("text"));
        check(one.around(4).contains("Summer") && !one.around(4).contains("Winter"));
        MoonScreen.Shot now = shot(list);
        check(one.thing(4, now, 4) && now.fresh(4));
        // the first line went away and the next one slid up: the same button at the same place, for something else
        MoonScreen.Shot moved = shot(MoonFake.list(0, 200, 1000, 2000, line("Winter", 200), line("Spring", 400)));
        equal(MoonScreen.mark(one.rows, 4), MoonScreen.mark(moved.rows, 4));
        check(!one.thing(4, moved, 4));
        // Android's stored answer still says Summer, the app already says Winter
        MoonFake name = summer.children.get(0), delete = summer.children.get(1);
        name.later = "Winter";
        check(one.thing(4, now, 4) && !now.fresh(4));
        name.later = null;
        name.text = "Summer";
        delete.gone = true;
        check(!now.fresh(4));
        delete.gone = false;
        delete.visible = false;
        check(!now.fresh(4));
        // a big page is no neighbourhood: a button alone on it stands for itself
        equal("", shot(MoonFake.button("Next", 0, 1800, 1000, 1900), new MoonFake("TextView", "Hello", 0, 0, 1000, 100)).around(1));
        // a switch that was turned meanwhile is another state, not the same thing
        MoonFake wifi = MoonFake.button("Wi-Fi", 0, 0, 1000, 100);
        wifi.checked = true;
        MoonScreen.Shot on = shot(wifi).kept();
        wifi.checked = false;
        check(!on.thing(1, shot(wifi), 1));
        // more things around it than are asked again: the thing itself always is
        MoonFake[] many = new MoonFake[60];
        for (int i = 0; i < 59; i++) many[i] = new MoonFake("TextView", "w" + i, i * 10, 0, i * 10 + 10, 100);
        many[59] = MoonFake.button("Buy", 590, 0, 700, 100);
        MoonScreen.Shot crowd = shot(new MoonFake("LinearLayout", null, 0, 0, 1000, 100, many));
        check(crowd.fresh(61));
        many[59].later = "Pay";
        check(!crowd.fresh(61));
    }

    /** The PC's test reads the same file (test/unit/phone/moon-screen.test.ts). */
    private static void sharedCases() throws Exception {
        String file = new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "../desktop/test/fixtures/moon-touch.json")), StandardCharsets.UTF_8);
        int points = 0;
        for (Object each : (List<?>) Json.object(file).get("cases")) {
            Map<String, Object> one = map(each);
            MoonScreen.Shot shot = new MoonScreen.Shot(1, 7, "com.mail", "", 1000, 2000);
            for (Object row : (List<?>) one.get("rows")) shot.rows.add(map(row));
            for (Object row : (List<?>) one.get("covers")) {
                Map<String, Object> cover = map(row);
                shot.covers.add(new MoonScreen.Cover(MoonScreen.box(cover), Json.str(cover, "name"), MoonScreen.whole(cover, "from")));
            }
            for (Object row : (List<?>) one.get("points")) {
                Map<String, Object> point = map(row);
                int x = MoonScreen.whole(point, "x"), y = MoonScreen.whole(point, "y"), at = MoonScreen.touched(shot.rows, x, y);
                MoonScreen.Cover over = shot.coverAt(x, y, at);
                String where = one.get("name") + " at " + x + "," + y + ": ";
                equal(where + MoonScreen.whole(point, "row"), where + at);
                equal(where + Json.str(point, "over"), where + (over == null ? null : over.name));
                points++;
            }
        }
        check(points > 10);
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> map(Object value) { return (Map<String, Object>) value; }

    private static void gestures() {
        Gestures.Stroke hold = Gestures.hold(-5, 3000, 800, 1000, 2000);
        check(hold.durationMs == 800 && hold.points.length == 2 && hold.points[0] >= 0 && hold.points[1] < 2000);
        for (float[] way : new float[][] {{100, 100, 900, 1900}, {500, 500, 520, 500}, {999, 100, 999, 1500}}) {
            Gestures.Stroke drag = Gestures.drag(way[0], way[1], way[2], way[3], 700, 1000, 2000);
            float walked = 0, rested = 0;
            boolean left = false;
            for (int i = 0; i < drag.points.length; i += 2) {
                float x = drag.points[i], y = drag.points[i + 1];
                check(x >= 0 && x < 1000 && y >= 0 && y < 2000);
                if (i == 0) continue;
                float step = (float) Math.hypot(x - drag.points[i - 2], y - drag.points[i - 1]);
                walked += step;
                if (Math.hypot(x - way[0], y - way[1]) > Gestures.TREMBLE + 0.1) left = true;
                if (!left) rested += step;
            }
            int end = drag.points.length;
            check(Math.abs(drag.points[end - 2] - way[2]) < 1 && Math.abs(drag.points[end - 1] - way[3]) < 1);
            float before = rested / walked * drag.durationMs; // Android moves the stroke at one speed
            check(before > 600 && before < 850); // long enough that the app takes the thing up
            check(drag.durationMs < 4_000);
        }
    }

    private static void check(boolean value) { assertions++; if (!value) throw new AssertionError("check failed"); }
    private static void equal(Object expected, Object actual) { assertions++; if (!expected.equals(actual)) throw new AssertionError("Expected " + expected + ", got " + actual); }
}
