// Owns: host checks of MoonScreen – what a reading tells of a field, a list and a small window over the page; which row a touch
// reaches and what lies over it, by the cases the PC's copy of these two rules is held to as well
// (apps/desktop/test/fixtures/moon-touch.json); and when a thing still counts as the one that was read.
// Never: the order of a step (MoonStepTest), an Android device test.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

public final class MoonScreenTest {
    private static int assertions, ids;

    public static void main(String[] args) throws Exception {
        rows();
        same();
        fields();
        around();
        flat();
        elsewhere();
        dialogs();
        bars();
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

        // one of its kind, but the word that led to it is another one now
        MoonFake tea = words("Tea", 0, 0, 1000, 80), amount = MoonFake.field("Quantity", null, 0, 100, 1000, 200);
        MoonScreen.Shot lone = shot(tea, amount).kept();
        tea.text = "Coffee";
        equal(-1, lone.fieldIn(2, shot(tea, amount)));
        // two empty ones whose lines changed places, in a list that kept its boxes and in one that lost them
        for (boolean flat : new boolean[] { false, true }) {
            MoonScreen.Shot order = shot(order(flat, "Coffee", "Tea")).kept(), other = shot(order(flat, "Tea", "Coffee"));
            int coffee = row(order, "Coffee") + 1;
            equal("Quantity", order.rows.get(coffee).get("hint"));
            equal(coffee, order.fieldIn(coffee, shot(order(flat, "Coffee", "Tea"))));
            int at = order.fieldIn(coffee, other);
            check(at == -1 || at == row(other, "Coffee") + 1);
        }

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
        // a button in no box of its own has what stands closest to it
        check(shot(MoonFake.button("Next", 0, 1800, 1000, 1900), words("Hello", 0, 0, 1000, 100)).around(1).contains("Hello"));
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

    static MoonFake words(String text, int left, int top, int right, int bottom) { return new MoonFake("TextView", text, left, top, right, bottom); }

    private static int row(MoonScreen.Shot shot, String text) {
        for (int i = 0; i < shot.rows.size(); i++) if (text.equals(shot.rows.get(i).get("text"))) return i;
        throw new AssertionError("no " + text);
    }

    private static MoonFake order(boolean flat, String... names) {
        List<MoonFake> out = new ArrayList<>();
        for (int i = 0; i < names.length; i++) {
            int top = 200 + i * 200;
            MoonFake name = words(names[i], 0, top, 600, top + 200), amount = MoonFake.field("Quantity", null, 600, top, 1000, top + 200);
            if (flat) { out.add(name); out.add(amount); }
            else out.add(new MoonFake("ViewGroup", null, 0, top, 1000, top + 200, name, amount));
        }
        return MoonFake.list(0, 200, 1000, 2000, out.toArray(new MoonFake[0]));
    }

    /** Lines without a box of their own, as Android reports them where the box only lays things out. */
    static MoonFake[] lines(String... names) {
        MoonFake[] out = new MoonFake[names.length * 2];
        for (int i = 0; i < names.length; i++) {
            out[2 * i] = words(names[i], 0, 200 + i * 200, 700, 400 + i * 200);
            out[2 * i + 1] = MoonFake.button("Add", 700, 200 + i * 200, 1000, 400 + i * 200);
        }
        return out;
    }

    /** Two columns with a caption above or below, each with its button in the same column. */
    private static MoonFake[] grid(boolean above, String... names) {
        MoonFake[] out = new MoonFake[names.length * 2];
        for (int i = 0; i < names.length; i++) {
            int left = i % 2 * 500, top = 200 + i / 2 * 400;
            out[2 * i] = words(names[i], left, above ? top : top + 200, left + 500, above ? top + 100 : top + 300);
            out[2 * i + 1] = MoonFake.button("Add", left, above ? top + 200 : top, left + 500, above ? top + 300 : top + 100);
        }
        return out;
    }

    private static MoonFake stepper(int top) {
        return new MoonFake("ViewGroup", null, 500, top, 1000, top + 100, MoonFake.button("-", 500, top, 600, top + 100), words("2", 600, top, 900, top + 100), MoonFake.button("+", 900, top, 1000, top + 100));
    }

    private static void flat() {
        MoonScreen.Shot shop = shot(lines("Tea", "Coffee", "Milk")).kept();
        for (int at : new int[] { 2, 4, 6 }) check(shop.thing(at, shot(lines("Tea", "Coffee", "Milk")), at));
        MoonScreen.Shot turned = shot(lines("Coffee", "Tea", "Milk"));
        equal(MoonScreen.mark(shop.rows, 4), MoonScreen.mark(turned.rows, 4)); // the same button at the same place
        check(!shop.thing(2, turned, 2) && !shop.thing(4, turned, 4)); // and it adds something else now

        for (boolean above : new boolean[] { true, false }) {
            MoonScreen.Shot grid = shot(grid(above, "Tea", "Coffee", "Milk", "Salt")).kept();
            for (int at : new int[] { 2, 4, 6, 8 }) check(grid.thing(at, shot(grid(above, "Tea", "Coffee", "Milk", "Salt")), at));
            check(!grid.thing(2, shot(grid(above, "Coffee", "Tea", "Milk", "Salt")), 2));
            check(!grid.thing(4, shot(grid(above, "Tea", "Salt", "Milk", "Coffee")), 4));
            check(!grid.thing(6, shot(grid(above, "Milk", "Coffee", "Tea", "Salt")), 6));
        }

        // a card with more between the name and the button: all of it is what the button is for
        MoonFake name = words("Tea", 0, 200, 1000, 260);
        MoonFake[] card = { name, words("4.00 EUR", 0, 260, 1000, 320), words("In stock", 0, 320, 1000, 380), MoonFake.button("Add", 0, 400, 1000, 460) };
        MoonScreen.Shot tea = shot(card).kept();
        name.text = "Coffee";
        check(!tea.thing(4, shot(card), 4));

        // the box of a stepper says "2" for every line: what it counts stands outside
        MoonFake first = words("Tea", 0, 200, 500, 300), second = words("Coffee", 0, 300, 500, 400);
        MoonFake[] cart = { first, stepper(200), second, stepper(300) };
        MoonScreen.Shot two = shot(cart).kept();
        equal("+", two.rows.get(5).get("text"));
        check(two.thing(5, shot(cart), 5));
        first.text = "Coffee";
        second.text = "Tea";
        check(!two.thing(5, shot(cart), 5));
    }

    private static void elsewhere() {
        // a clock that runs beside the only button of its kind makes it no other button
        MoonFake clock = words("00:01", 0, 0, 500, 100), pause = MoonFake.button("Pause", 500, 0, 1000, 100);
        MoonScreen.Shot player = shot(clock, pause).kept();
        clock.text = "00:02";
        check(player.thing(2, shot(clock, pause), 2));
        clock.text = "Song two";
        check(!player.thing(2, shot(clock, pause), 2));
        // two alarms are told apart by nothing but their time, so there it counts
        MoonFake seven = words("07:00", 0, 0, 500, 100), eight = words("08:00", 0, 100, 500, 200);
        MoonFake[] alarms = { seven, MoonFake.button("Delete", 500, 0, 1000, 100), eight, MoonFake.button("Delete", 500, 100, 1000, 200) };
        MoonScreen.Shot both = shot(alarms).kept();
        seven.text = "08:00";
        eight.text = "09:00";
        check(!both.thing(2, shot(alarms), 2) && !both.slid(2, shot(alarms)));

        // a list of times moved up by one line, or two of its lines changed places: the button at the same place is another one's
        String[] free = { "09:00", "09:10", "09:20", "09:30" };
        check(!touched("Buchen", free, "09:10", "09:20", "09:30", "09:40") && !touched("Buchen", free, "09:10", "09:00", "09:20", "09:30"));
        check(!touched("Buchen", new String[] { "09:00 Uhr", "09:15 Uhr", "09:30 Uhr" }, "09:15 Uhr", "09:30 Uhr", "09:45 Uhr"));
        check(!touched("Erinnern", new String[] { "Bus 25, 14:02", "Bus 25, 14:12" }, "Bus 25, 14:12", "Bus 25, 14:22"));
        check(!touched("Aktivieren", new String[] { "10 %", "15 %", "20 %" }, "15 %", "20 %", "25 %"));
        // nothing moved, and the one download that runs on
        check(touched("Buchen", free, free) && touched("Abbrechen", new String[] { "film.mp4, 41 %" }, "film.mp4, 42 %"));

        // the page slid: the same line, 50 lower
        MoonFake[] page = lines("Tea", "Coffee");
        MoonScreen.Shot was = shot(page).kept();
        for (MoonFake each : page) each.bounds = new int[] { each.bounds[0], each.bounds[1] + 50, each.bounds[2], each.bounds[3] + 50 };
        MoonScreen.Shot now = shot(page);
        check(!was.thing(2, now, 2) && was.slid(2, now) && was.slid(4, now));
        // another took its place, came on top, or the two changed places: that is no sliding
        check(!was.slid(2, shot(lines("Milk", "Coffee"))) && !was.slid(2, shot()));
        check(!was.slid(2, shot(lines("Milk", "Tea", "Coffee"))) && !was.slid(2, shot(lines("Coffee", "Tea"))));
        // two that nothing tells apart: nobody can say which of them moved
        MoonFake[] same = { MoonFake.button("Add", 0, 200, 300, 300), MoonFake.button("Add", 600, 900, 900, 1000) };
        check(!shot(same).slid(1, shot(same)));
    }

    /** Would the button behind one of these lines still be touched when the page reads like this now? */
    private static boolean touched(String button, String[] was, String... now) {
        MoonScreen.Shot before = shot(table(button, was)).kept();
        for (int i = 0; i < was.length; i++) if (before.thing(2 * i + 2, shot(table(button, now)), 2 * i + 2)) return true;
        return false;
    }

    /** Lines of words, the same button behind each. */
    private static MoonFake[] table(String button, String... lines) {
        MoonFake[] out = new MoonFake[lines.length * 2];
        for (int i = 0; i < lines.length; i++) {
            out[2 * i] = words(lines[i], 0, 200 + i * 100, 700, 300 + i * 100);
            out[2 * i + 1] = MoonFake.button(button, 800, 200 + i * 100, 1000, 300 + i * 100);
        }
        return out;
    }

    /** Repeated looks during redraw. Count requests to read a window root, not elapsed time on the host. */
    private static void bars() {
        int[] reads = {0};
        for (int i = 0; i < 13; i++) {
            MoonScreen.Shot page = shot();
            String panel = "Panel " + i;
            java.util.function.Supplier<String> owner = () -> { reads[0]++; return panel; };
            page.system(new int[] {0, 0, 1000, 80}, true, " Status bar ", owner);
            page.system(new int[] {0, 1900, 1000, 2000}, true, "Navigation", owner);
            page.system(new int[] {0, 80, 1000, 1800}, true, "  ", owner);
            equal(3, page.covers.size());
            equal("Status bar", page.coverAt(50, 79, 0).name);
            equal(panel, page.coverAt(50, 80, 0).name);
            check(page.coverAt(50, 1800, 0) == null);
            equal("Navigation", page.coverAt(50, 1900, 0).name);
        }
        equal(13, reads[0]); // just the untitled window, freshly named on each pass
        MoonScreen.Shot legacy = shot();
        legacy.system(new int[] {0, 0, 1000, 2000}, false, "", () -> { throw new AssertionError(); });
        legacy.system(new int[] {0, 0, 1000, 80}, false, "", () -> "Bar");
        equal(1, legacy.covers.size());
        equal("Bar", legacy.coverAt(50, 0, 0).name);
    }

    private static void dialogs() {
        check(MoonScreen.dialog(60, 940, 1000));
        check(!MoonScreen.dialog(0, 1000, 1000)); // the page itself, or a sheet at the bottom
        check(!MoonScreen.dialog(0, 500, 1000) && !MoonScreen.dialog(500, 1000, 1000)); // half of a split screen
        check(!MoonScreen.dialog(0, 0, 1000) && !MoonScreen.dialog(400, 300, 1000));
        MoonFake note = MoonFake.field("Note", null, 0, 0, 1000, 400);
        note.lines = true;
        MoonScreen.Shot shot = shot(note, MoonFake.field("Name", null, 0, 400, 1000, 500));
        equal(true, shot.rows.get(1).get("lines"));
        check(!shot.rows.get(2).containsKey("lines"));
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
