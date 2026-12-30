// Owns: host checks of MoonStep on a pretend phone with a pretend clock – a touch that hits says so and brings the new screen;
// whatever is not the thing that was read is refused with its word and untouched; the waiting ends when the screen stands.
// The reading for the next step is kept without its things, as the app keeps it. Never: an Android device test.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

public final class MoonStepTest {
    private static int assertions;

    /** Shows `page`, notes every touch in `did`, and lets things happen at a time (`at`) or by a touch (`onTouch`). */
    private static final class Phone implements MoonStep.Hands<IOException> {
        List<MoonFake> page = new ArrayList<>();
        final List<String> did = new ArrayList<>();
        final TreeMap<Long, Runnable> at = new TreeMap<>();
        Runnable onTouch = () -> { }, onReady = () -> { };
        int window = 7, ids, reads, keyboard;
        long clock;
        boolean locked, guarded, paused, broke, none, deaf, noAction, missing, sealed, focuses = true;
        MoonFake popup;
        String pkg = "com.mail";
        MoonScreen.Shot last;

        Phone(MoonFake... things) { show(things); }
        void show(MoonFake... things) { page = new ArrayList<>(List.of(things)); }
        private void pass(long ms) {
            clock += ms;
            while (!at.isEmpty() && at.firstKey() <= clock) at.pollFirstEntry().getValue().run();
        }

        @Override public MoonScreen.Shot read(boolean fresh) {
            reads++;
            pass(20);
            if (none) return null;
            MoonScreen.Shot out = new MoonScreen.Shot(++ids, window, pkg, "Inbox", 1000, 2000);
            out.locked = locked;
            out.read(new MoonFake("FrameLayout", null, 0, 0, 1000, 2000, page.toArray(new MoonFake[0])));
            if (keyboard > 0) out.over(new int[] {0, keyboard, 1000, 2000}, MoonScreen.KEYBOARD);
            if (popup != null) out.popup(popup.bounds, "suggestions", popup);
            return out;
        }
        @Override public IOException none() { return new IOException("no window"); }
        @Override public void ready() throws IOException { onReady.run(); if (paused) throw new IOException("paused"); }
        @Override public boolean guarded() { return guarded; }
        @Override public int window() { return window; }
        private boolean touch(String what) { did.add(what); if (!broke) onTouch.run(); return !broke; }
        @Override public boolean tap(int x, int y) { return touch("tap " + x + "," + y); }
        @Override public boolean hold(int x, int y) { return touch("hold " + x + "," + y); }
        @Override public boolean drag(int x1, int y1, int x2, int y2) { return touch("drag " + x1 + "," + y1 + " " + x2 + "," + y2); }
        @Override public boolean swipe(int x1, int y1, int x2, int y2) { return touch("swipe " + x1 + "," + y1 + " " + x2 + "," + y2); }
        @Override public boolean scroll(MoonScreen.Node list, boolean up) { return !noAction && touch("scroll " + (up ? "up" : "down")); }
        @Override public boolean back() { return touch("back"); }
        @Override public boolean enter(MoonScreen.Node field) { return !noAction && touch("enter " + ((MoonFake) field).hint); }
        @Override public boolean focus(MoonScreen.Node field) { did.add("focus"); return focuses; }
        @Override public String held(MoonScreen.Node field, boolean clear) { check(!sealed); String text = ((MoonFake) field).text; return text == null ? "" : text; }
        @Override public boolean write(MoonScreen.Node field, String text) {
            did.add("write " + text);
            if (!deaf) ((MoonFake) field).text = text;
            return true;
        }
        @Override public boolean open(String app) throws IOException {
            if (app == null || missing) throw new IOException("no app called " + app);
            boolean came = !pkg.equals(app);
            did.add("open " + app);
            if (came) onTouch.run();
            return came;
        }
        @Override public long clock() { return clock; }
        @Override public void sleep(long ms) { pass(ms); }

        /** One step; what the phone keeps afterwards has no things in it any more. */
        Map<String, Object> step(Object... args) throws IOException {
            clock = 0;
            did.clear();
            Map<String, Object> all = Json.map(args);
            if (last != null && !all.containsKey("seen")) all.put("seen", last.id);
            MoonStep.Answer answer = MoonStep.run(all, last, this);
            last = answer.shot == null ? null : answer.shot.kept();
            return answer.reply;
        }
        /** Reads, then something happens on the phone, then the step comes that was decided on the reading. */
        Map<String, Object> after(Runnable meanwhile, Object... args) throws IOException {
            step();
            meanwhile.run();
            return step(args);
        }
    }

    public static void main(String[] args) throws Exception {
        reading();
        touching();
        refusing();
        alike();
        writing();
        entering();
        scrolling();
        opening();
        waiting();
        System.out.println(assertions + " Moonwalk step assertions passed.");
    }

    private static MoonFake send() { return MoonFake.button("Send", 100, 100, 300, 200); }

    private static void reading() throws IOException {
        Phone phone = new Phone(send());
        Map<String, Object> first = phone.step();
        equal(true, first.get("changed"));
        check(!first.containsKey("done") && first.containsKey("screen"));
        equal(false, phone.step().get("changed"));
        phone.show(send(), new MoonFake("TextView", "New mail", 0, 300, 500, 400));
        equal(true, phone.step().get("changed"));
        equal(List.of(), phone.did);
        phone.none = true;
        try { phone.step(); check(false); } catch (IOException none) { equal("no window", none.getMessage()); }
    }

    private static void touching() throws IOException {
        Phone phone = new Phone(send());
        phone.onTouch = () -> phone.show(new MoonFake("TextView", "Sent", 0, 0, 1000, 100));
        Map<String, Object> done = phone.after(() -> { }, "act", "tap", "row", 1, "x", 200, "y", 150);
        equal(true, done.get("done"));
        equal(true, done.get("changed"));
        equal(List.of("tap 200,150"), phone.did);
        check(Json.write(done.get("screen")).contains("Sent"));

        Phone still = new Phone(send());
        Map<String, Object> nothing = still.after(() -> { }, "act", "hold", "row", 1, "x", 200, "y", 150);
        equal(true, nothing.get("done"));
        equal(false, nothing.get("changed")); // it was touched, and nothing came of it
        equal(List.of("hold 200,150"), still.did);

        Phone two = new Phone(send(), MoonFake.button("Bin", 100, 300, 300, 400), new MoonFake("TextView", "Drag it there", 0, 500, 500, 600));
        equal(true, two.after(() -> { }, "act", "drag", "row", 1, "x", 200, "y", 150, "toRow", 2, "toX", 200, "toY", 350).get("done"));
        equal(List.of("drag 200,150 200,350"), two.did);
        refused("changed", two, () -> two.page.get(1).text = "Archive", "act", "drag", "row", 1, "x", 200, "y", 150, "toRow", 2, "toX", 200, "toY", 350);

        Phone back = new Phone(send());
        equal(true, back.after(() -> { }, "act", "back").get("done"));
        equal(List.of("back"), back.did);
    }

    private static void refused(String why, Phone phone, Runnable meanwhile, Object... args) throws IOException {
        Map<String, Object> reply = phone.after(meanwhile, args);
        equal(false, reply.get("done"));
        equal(why, reply.get("why"));
        equal(List.of(), phone.did);
    }

    /** Two lines alike in all but their name, the second control at the place of the first when they change places. */
    private static MoonFake things(boolean flat, boolean field, String... names) {
        MoonFake[] out = new MoonFake[flat ? names.length * 2 : names.length];
        for (int i = 0; i < names.length; i++) {
            int top = 100 + i * 100;
            MoonFake name = MoonScreenTest.words(names[i], 0, top, 500, top + 100);
            MoonFake control = field ? MoonFake.field("Quantity", "", 500, top, 1000, top + 100) : MoonFake.button("Details", 500, top, 1000, top + 100);
            if (flat) { out[2 * i] = name; out[2 * i + 1] = control; }
            else out[i] = new MoonFake("LinearLayout", null, 0, top, 1000, top + 100, name, control);
        }
        return MoonFake.list(0, 0, 1000, 1900, out);
    }

    /** The step reaches the line that was read, or nothing. */
    private static void alike() throws IOException {
        for (boolean flat : new boolean[] {false, true}) for (boolean field : new boolean[] {false, true}) for (boolean swapped : new boolean[] {false, true}) {
            Phone phone = new Phone(things(flat, field, "Apples", "Pears"));
            MoonFake later = swapped ? things(flat, field, "Pears", "Apples") : things(flat, field, "Apples", "Pears");
            Map<String, Object> reply = phone.after(() -> phone.show(later), "act", field ? "text" : "tap", "row", flat ? 3 : 4, "x", 750, "y", 150, "mode", "set", "text", "2");
            MoonFake first = flat ? later.children.get(1) : later.children.get(0).children.get(1);
            if (!swapped) equal(true, reply.get("done"));
            else if (field) check(!"2".equals(first.text)); // the amount of the Pears stays as it is
            else equal(List.of(), phone.did);
        }
    }

    private static final Object[] TAP = {"act", "tap", "row", 1, "x", 200, "y", 150};

    private static void refusing() throws IOException {
        // the list moved on by one line between the reading and the touch: the same button at the same place, for somebody else
        Phone list = new Phone(MoonFake.list(0, 200, 1000, 2000, MoonScreenTest.line("Summer", 200), MoonScreenTest.line("Winter", 400)));
        refused("changed", list, () -> list.show(MoonFake.list(0, 200, 1000, 2000, MoonScreenTest.line("Winter", 200), MoonScreenTest.line("Spring", 400))),
                "act", "tap", "row", 4, "x", 850, "y", 300);

        Phone moved = new Phone(send());
        refused("gone", moved, () -> moved.page.get(0).bounds = new int[] {100, 300, 300, 400}, TAP);
        // a new mail came on top: Anna's button only stands lower, but the one on top may have been what was meant
        Phone newest = new Phone(MoonFake.list(0, 200, 1000, 2000, MoonScreenTest.line("Anna", 200), MoonScreenTest.line("Ben", 400)));
        refused("changed", newest, () -> newest.show(MoonFake.list(0, 200, 1000, 2000, MoonScreenTest.line("Carla", 200), MoonScreenTest.line("Anna", 400), MoonScreenTest.line("Ben", 600))),
                "act", "tap", "row", 4, "x", 850, "y", 300);
        Phone order = new Phone(MoonFake.list(0, 200, 1000, 2000, MoonScreenTest.line("Anna", 200), MoonScreenTest.line("Ben", 400)));
        refused("changed", order, () -> order.show(MoonFake.list(0, 200, 1000, 2000, MoonScreenTest.line("Ben", 200), MoonScreenTest.line("Anna", 400))),
                "act", "tap", "row", 4, "x", 850, "y", 300);
        Phone slid = new Phone(MoonFake.list(0, 200, 1000, 2000, MoonScreenTest.line("Anna", 200), MoonScreenTest.line("Ben", 400)));
        refused("gone", slid, () -> slid.show(MoonFake.list(0, 200, 1000, 2000, MoonScreenTest.line("Anna", 400), MoonScreenTest.line("Ben", 600))),
                "act", "tap", "row", 4, "x", 850, "y", 300);
        Phone sheet = new Phone(send());
        refused("changed", sheet, () -> sheet.page.add(MoonFake.button("Pay", 0, 0, 1000, 1000)), TAP); // a sheet of the page itself came over it
        Phone shop = new Phone(MoonScreenTest.lines("Tea", "Coffee"));
        refused("changed", shop, () -> shop.show(MoonScreenTest.lines("Coffee", "Tea")), "act", "tap", "row", 4, "x", 800, "y", 500); // the same button at the same place, for something else
        Phone asked = new Phone(send());
        refused("changed", asked, () -> asked.page.get(0).later = "Delete", TAP); // Android's stored answer was old
        Phone gone = new Phone(send());
        refused("changed", gone, () -> gone.page.get(0).gone = true, TAP);
        Phone off = new Phone(send());
        off.page.get(0).enabled = false;
        refused("off", off, () -> { }, TAP);
        refused("gone", new Phone(send()), () -> { }, "act", "tap", "row", 0, "x", 200, "y", 150); // another row than the one under the finger
        refused("changed", new Phone(send()), () -> { }, "act", "tap", "row", 40, "x", 200, "y", 150);
        refused("gone", new Phone(send()), () -> { }, "act", "tap", "row", 1, "x", 900, "y", 900);

        Phone other = new Phone(send());
        refused("changed", other, () -> other.window = 8, TAP);
        Phone app = new Phone(send());
        refused("changed", app, () -> app.pkg = "com.shop", TAP);
        Phone page = new Phone(send(), new MoonFake("TextView", "Draft", 0, 300, 500, 400), new MoonFake("TextView", "To Anna", 0, 400, 500, 500));
        refused("changed", page, () -> { page.page.get(1).text = "Pay now"; page.page.get(2).text = "49 EUR"; }, TAP);
        Phone seen = new Phone(send());
        refused("changed", seen, () -> { }, "seen", 40, "act", "tap", "row", 1, "x", 200, "y", 150);
        Phone fresh = new Phone(send()); // the app was started anew: it has no reading to compare with
        refused("changed", fresh, () -> fresh.last = null, "seen", 1, "act", "tap", "row", 1, "x", 200, "y", 150);
        Phone noWindow = new Phone(send());
        refused("changed", noWindow, () -> noWindow.none = true, TAP);
        refused("changed", new Phone(send()), () -> { }, "act", "fling", "row", 1, "x", 200, "y", 150);
        Phone last = new Phone(send()); // the other window comes in the very last moment, after everything was compared
        int[] asks = {0};
        refused("changed", last, () -> last.onReady = () -> { if (++asks[0] == 2) last.window = 9; }, TAP);

        Phone locked = new Phone(send());
        refused("locked", locked, () -> locked.locked = true, TAP);
        Phone guarded = new Phone(send());
        refused("locked", guarded, () -> guarded.guarded = true, TAP);

        Phone under = new Phone(send());
        under.keyboard = 120;
        Map<String, Object> over = under.after(() -> { }, TAP);
        equal("over", over.get("why"));
        equal(MoonScreen.KEYBOARD, over.get("over"));
        equal(List.of(), under.did);
        Phone small = new Phone(send());
        small.popup = new MoonFake("ListView", null, 0, 50, 1000, 400, MoonFake.button("Anna B", 0, 100, 1000, 200));
        equal(true, small.after(() -> { }, "act", "tap", "row", 3, "x", 200, "y", 150).get("done")); // a suggestion can be pressed
        refused("gone", small, () -> { }, TAP); // what lies under it cannot: the finger would reach the suggestion

        // the person takes over: nothing is touched, and the step ends with their word
        Phone paused = new Phone(send());
        paused.step();
        paused.paused = true;
        try { paused.step(TAP); check(false); } catch (IOException stop) { equal("paused", stop.getMessage()); }
        equal(List.of(), paused.did);
        Phone late = new Phone(send()); // paused between the comparing and the touch
        late.step();
        int[] turns = {0};
        late.onReady = () -> { if (++turns[0] == 2) late.paused = true; };
        try { late.step(TAP); check(false); } catch (IOException stop) { equal("paused", stop.getMessage()); }
        equal(List.of(), late.did);

        Phone broke = new Phone(send());
        broke.broke = true;
        Map<String, Object> half = broke.after(() -> { }, TAP);
        equal(false, half.get("done"));
        equal("person", half.get("why")); // Android broke the touch off: it may have had an effect, and nothing repeats it
        equal(List.of("tap 200,150"), broke.did);
    }

    private static void writing() throws IOException {
        Phone phone = new Phone(MoonFake.field("To", null, 0, 0, 1000, 100), new MoonFake("TextView", "New mail", 0, 200, 500, 300), new MoonFake("TextView", "No subject", 0, 300, 500, 400));
        phone.page.get(0).focused = true;
        equal(true, phone.after(() -> { }, "act", "text", "row", 1, "mode", "set", "text", "anna").get("done"));
        equal(List.of("write anna"), phone.did);
        equal(true, phone.step("act", "text", "row", 1, "mode", "add", "text", " and bob").get("done"));
        equal("anna and bob", phone.page.get(0).text);
        equal(true, phone.step("act", "text", "row", 1, "mode", "change", "old", "bob", "text", "carl").get("done"));
        equal("anna and carl", phone.page.get(0).text);
        refused("words", phone, () -> { }, "act", "text", "row", 1, "mode", "change", "old", "dora", "text", "x");
        refused("words", phone, () -> { }, "act", "text", "row", 1, "mode", "change", "old", "a", "text", "x"); // which of them?
        refused("changed", phone, () -> phone.page.get(0).text = "typed by a person", "act", "text", "row", 1, "mode", "set", "text", "x");
        equal("typed by a person", phone.page.get(0).text);

        Phone secret = new Phone(MoonFake.field("PIN", null, 0, 0, 1000, 100));
        secret.page.get(0).password = true;
        refused("text", secret, () -> { }, "act", "text", "row", 1, "mode", "set", "text", "1234");
        refused("text", secret, () -> { }, "act", "text", "row", 1, "mode", "add", "text", "1234", "secret", true); // only as a whole
        secret.sealed = true;
        Map<String, Object> filled = secret.after(() -> { }, "act", "text", "row", 1, "mode", "set", "text", "1234", "secret", true);
        equal(true, filled.get("done"));
        equal("1234", secret.page.get(0).text);
        check(!Json.write(filled).contains("1234")); // the answer to the PC says only that something stands in it
        Phone plain = new Phone(MoonFake.field("Search", null, 0, 0, 1000, 100));
        refused("text", plain, () -> { }, "act", "text", "row", 1, "mode", "set", "text", "1234", "secret", true); // everybody could read it there

        MoonFake bar = MoonFake.field("Address", "shop.test/login", 0, 0, 1000, 100), user = MoonFake.field("User name", null, 0, 200, 1000, 300);
        bar.id = "com.android.chrome:id/url_bar";
        MoonFake web = new MoonFake("WebView", null, 0, 100, 1000, 2000, user);
        web.itself = -7;
        Phone site = new Phone(bar, web);
        Object[] login = { "act", "text", "row", 3, "mode", "set", "text", "mara", "bar", 1 };
        refused("changed", site, () -> bar.text = "evil.test/login", login);
        bar.text = "shop.test/login";
        refused("changed", site, () -> site.show(web), login);
        site.show(bar, web);
        refused("changed", site, () -> web.itself = 8, login); // another page with the same form came under the same address
        MoonFake around = new MoonFake("WebView", null, 0, 100, 1000, 2000, web); // Android's own view around the page stays the same one
        Object[] within = { "act", "text", "row", 4, "mode", "set", "text", "mara", "bar", 1 };
        site.show(bar, around);
        refused("changed", site, () -> web.itself = 9, within);
        check(user.text == null);
        site.show(bar, web);
        equal(true, site.after(() -> { }, login).get("done"));
        equal("mara", user.text);

        for (String end : List.of("\n", "\r", "\u000B", "\u0085", "\u2028", "\u2029")) { // in a field of one line a break is Enter
            Phone line = new Phone(MoonFake.field("Message", null, 0, 0, 1000, 100));
            refused("text", line, () -> { }, "act", "text", "row", 1, "mode", "set", "text", "hi" + end);
            equal(List.of(), line.did);
        }
        Phone page = new Phone(MoonFake.field("Message", null, 0, 0, 1000, 100));
        page.page.get(0).lines = true;
        equal(true, page.after(() -> { }, "act", "text", "row", 1, "mode", "set", "text", "hi\nyou").get("done"));

        Phone slow = new Phone(MoonFake.field("User name", null, 0, 0, 1000, 100)); // Chrome can show the text long after it took it
        slow.deaf = true;
        equal(true, slow.after(() -> slow.at.put(1_500L, () -> slow.page.get(0).text = "mara"), "act", "text", "row", 1, "mode", "set", "text", "mara").get("done"));
        check(slow.clock < 2_500);
        slow.page.get(0).text = null;
        equal("text", slow.after(() -> { }, "act", "text", "row", 1, "mode", "set", "text", "mara").get("why")); // it never came
        equal(1L, slow.did.stream().filter("write mara"::equals).count());
        check(slow.clock < MoonStep.LATE);

        Phone moved = new Phone(MoonFake.field("Message", null, 0, 1800, 1000, 1900));
        equal(true, moved.after(() -> { moved.page.get(0).bounds = new int[] {0, 1000, 1000, 1100}; moved.keyboard = 1200; },
                "act", "text", "row", 1, "mode", "set", "text", "hi").get("done"));
        equal(List.of("focus", "write hi"), moved.did);

        Phone finger = new Phone(MoonFake.field("Message", null, 0, 0, 1000, 100)); // takes the cursor from a finger only
        finger.focuses = false;
        equal(true, finger.after(() -> { }, "act", "text", "row", 1, "mode", "set", "text", "hi").get("done"));
        equal(List.of("focus", "tap 500,50", "write hi"), finger.did);
        Phone hidden = new Phone(MoonFake.field("Message", null, 0, 1800, 1000, 1900));
        hidden.focuses = false;
        hidden.keyboard = 1200;
        Map<String, Object> over = hidden.after(() -> { }, "act", "text", "row", 1, "mode", "set", "text", "hi");
        equal("over", over.get("why"));
        check(hidden.page.get(0).text == null);

        Phone deaf = new Phone(MoonFake.field("Date", "1 May", 0, 0, 1000, 100));
        deaf.deaf = true;
        equal("text", deaf.after(() -> { }, "act", "text", "row", 1, "mode", "set", "text", "2 May").get("why"));
        refused("changed", new Phone(send()), () -> { }, "act", "text", "row", 1, "mode", "set", "text", "x"); // no field
    }

    private static void entering() throws IOException {
        Phone phone = new Phone(MoonFake.field("Search", "bread", 0, 0, 1000, 100));
        refused("changed", phone, () -> { }, "act", "enter", "row", 1); // the cursor is not in it: Enter would go elsewhere
        phone.page.get(0).focused = true;
        equal(true, phone.after(() -> { }, "act", "enter", "row", 1).get("done"));
        equal(List.of("enter Search"), phone.did);
        phone.noAction = true;
        refused("enter", phone, () -> { }, "act", "enter", "row", 1);
    }

    private static void scrolling() throws IOException {
        Phone phone = new Phone(MoonFake.list(0, 200, 1000, 1800, send()));
        equal(true, phone.after(() -> { }, "act", "scroll", "row", 1).get("done"));
        equal(List.of("scroll down"), phone.did);
        refused("end", phone, () -> { }, "act", "scroll", "row", 1, "up", true);
        phone.noAction = true;
        equal(true, phone.after(() -> { }, "act", "scroll", "row", 1).get("done"));
        equal(List.of("swipe 500,1400 500,600"), phone.did);
        phone.keyboard = 1000; // the finger stays above it
        equal(true, phone.after(() -> { }, "act", "scroll", "row", 1).get("done"));
        equal(List.of("swipe 500,800 500,400"), phone.did);
        refused("gone", phone, () -> phone.show(send()), "act", "scroll", "row", 1);
    }

    /** One request opens an app and brings its first screen, and the next step can touch what that one showed. */
    private static void opening() throws IOException {
        MoonFake cart = MoonFake.button("Cart", 100, 100, 300, 200);
        Phone phone = new Phone(send());
        // it says it came up while the screen before it still stands there for a moment
        phone.onTouch = () -> phone.at.put(phone.clock + 600, () -> { phone.pkg = "com.shop"; phone.show(cart); });
        Map<String, Object> opened = phone.step("act", "open", "app", "com.shop");
        equal(List.of("open com.shop"), phone.did);
        equal(true, opened.get("done"));
        check(Json.write(opened.get("screen")).contains("Cart") && !Json.write(opened.get("screen")).contains("Send"));
        check(phone.clock < 1_300);
        phone.onTouch = () -> { };
        equal(true, phone.step(TAP).get("done"));

        // it stood there already: nothing new is waited for
        phone.step("act", "open", "app", "com.shop");
        check(phone.clock < 400);

        // a page with a wheel that goes on turning is shown once it stands
        Phone turns = new Phone(send());
        turns.onTouch = () -> { turns.pkg = "com.shop"; turns.show(cart, new MoonFake("ProgressBar", null, 0, 0, 100, 100)); };
        check(Json.write(turns.step("act", "open", "app", "com.shop").get("screen")).contains("Cart"));
        check(turns.clock < 700);

        // an app that is just starting has no window for a while
        Phone starts = new Phone(send());
        starts.onTouch = () -> { starts.none = true; starts.pkg = "com.shop"; starts.at.put(starts.clock + 2_000, () -> { starts.none = false; starts.show(cart); }); };
        check(Json.write(starts.step("act", "open", "app", "com.shop").get("screen")).contains("Cart"));

        // paused, unknown, or a window nobody can read: it says so, and a paused phone opens nothing
        Phone paused = new Phone(send());
        paused.paused = true;
        try { paused.step("act", "open", "app", "com.shop"); check(false); } catch (IOException stop) { equal("paused", stop.getMessage()); equal(List.of(), paused.did); }
        Phone missing = new Phone(send());
        missing.missing = true;
        try { missing.step("act", "open", "app", "com.shop"); check(false); } catch (IOException none) { equal("no app called com.shop", none.getMessage()); }
        Phone game = new Phone(send());
        game.onTouch = () -> { game.none = true; game.pkg = "com.game"; };
        try { game.step("act", "open", "app", "com.game"); check(false); } catch (IOException none) { equal("no window", none.getMessage()); }
    }

    private static void waiting() throws IOException {
        // the next page loads for a second: the wheel is no result
        Phone loads = new Phone(send());
        loads.onTouch = () -> {
            loads.show(new MoonFake("ProgressBar", null, 0, 0, 100, 100));
            loads.at.put(loads.clock + 1_000, () -> loads.show(new MoonFake("TextView", "Sent", 0, 0, 1000, 100)));
        };
        check(Json.write(loads.after(() -> { }, TAP).get("screen")).contains("Sent"));
        check(loads.clock < 2_000);

        // a slow app shows nothing for a while
        Phone slow = new Phone(send());
        slow.onTouch = () -> slow.at.put(slow.clock + 800, () -> slow.show(new MoonFake("TextView", "Sent", 0, 0, 1000, 100)));
        equal(true, slow.after(() -> { }, TAP).get("changed"));
        Phone nothing = new Phone(send());
        nothing.after(() -> { }, TAP);
        check(nothing.clock >= MoonStep.REACTS && nothing.clock < 2_000);

        // a page that comes at once is read at once
        Phone quick = new Phone(send());
        quick.onTouch = () -> quick.show(new MoonFake("TextView", "Sent", 0, 0, 1000, 100));
        quick.after(() -> { }, TAP);
        check(quick.clock < 250); // a changed, steady page needs no quarter-second sleep

        // most apps answer a moment after the touch: that moment and one short second look, no more
        Phone soon = new Phone(send());
        soon.onTouch = () -> soon.at.put(soon.clock + 60, () -> soon.show(new MoonFake("TextView", "Sent", 0, 0, 1000, 100)));
        equal(true, soon.after(() -> { }, TAP).get("changed"));
        check(soon.clock < 350);
        Phone first = new Phone(send());
        first.step("still", true);
        check(first.clock < 200); // the first look of a job, on a screen that stands

        // a running clock does not hold it up for long, a page that never rests ends at the longest wait
        Phone runs = new Phone(new MoonFake("TextView", "0", 0, 0, 100, 100), send());
        tick(runs, () -> runs.page.get(0).text = "" + runs.clock);
        runs.step("still", true);
        check(runs.clock >= MoonStep.ENOUGH && runs.clock < 1_500);
        Phone slides = new Phone(send());
        tick(slides, () -> slides.page.get(0).bounds = new int[] {100, 100 + (int) (slides.clock / 10), 300, 200 + (int) (slides.clock / 10)});
        slides.step("still", true);
        check(slides.clock >= MoonStep.LONGEST && slides.clock < 3_600);

        // an app that is just starting has no window for two seconds: the first look of a job waits for it, a mere question does not
        Phone starts = new Phone(send());
        starts.none = true;
        try { starts.step(); check(false); } catch (IOException none) { check(starts.clock < 100); }
        starts.at.put(2_000L, () -> starts.none = false);
        check(Json.write(starts.step("still", true).get("screen")).contains("Send"));
        check(starts.clock >= 2_000 && starts.clock < 3_000);
        Phone leads = new Phone(send());
        leads.onTouch = () -> { leads.none = true; leads.at.put(leads.clock + 5_000, () -> { leads.none = false; leads.window = 8; leads.show(new MoonFake("TextView", "Map", 0, 0, 1000, 100)); }); };
        Map<String, Object> led = leads.after(() -> { }, TAP);
        equal(true, led.get("done"));
        check(Json.write(led.get("screen")).contains("Map"));
        Phone between = new Phone(send());
        between.after(() -> { between.none = true; between.at.clear(); between.at.put(1_000L, () -> between.none = false); });
        check(between.last != null && between.clock >= 1_000 && between.clock < 2_000);
        Phone game = new Phone(send());
        game.none = true;
        try { game.step("still", true); check(false); } catch (IOException none) { check(game.clock >= MoonStep.OPENS && game.clock < 9_000); }

        // late in a step it says what was done and waits for nothing
        Phone late = new Phone(send());
        late.step();
        late.onTouch = () -> late.clock = MoonStep.LATE + 1;
        Map<String, Object> done = late.step(TAP);
        equal(true, done.get("done"));
        check(!done.containsKey("screen") && late.last == null);
        refused("changed", late, () -> late.last = null, "seen", 3, "act", "tap", "row", 1, "x", 200, "y", 150);
    }

    private static void tick(Phone phone, Runnable change) {
        phone.at.put(100L, () -> repeat(phone, change, 100L));
    }
    private static void repeat(Phone phone, Runnable change, long at) {
        change.run();
        if (at < 6_000) phone.at.put(at + 100, () -> repeat(phone, change, at + 100));
    }

    private static void check(boolean value) { assertions++; if (!value) throw new AssertionError("check failed"); }
    private static void equal(Object expected, Object actual) { assertions++; if (!expected.equals(actual)) throw new AssertionError("Expected " + expected + ", got " + actual); }
}
