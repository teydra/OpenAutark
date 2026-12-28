// Owns: host checks of phone use's pure parts – the flattened screen tree (order, parents, invisible nodes left out but not what shows in one, no
// password text, short class names) and the finger-like swipe (curved, on screen, about the
// asked duration). Never: an Android device test (UseService itself needs a phone).
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Random;

public final class ScreenTreeTest {
    private static int assertions;

    static class Fake implements ScreenTree.Node {
        final String cls; final String text; final int[] bounds; final boolean visible; final boolean clickable; final boolean password;
        final List<ScreenTree.Node> children = new ArrayList<>();
        String id;
        Fake(String cls, String text, int[] bounds, boolean visible, boolean clickable, boolean password, ScreenTree.Node... kids) {
            this.cls = cls; this.text = text; this.bounds = bounds; this.visible = visible; this.clickable = clickable; this.password = password;
            children.addAll(Arrays.asList(kids));
        }
        Fake(String cls, String text, int[] bounds, boolean visible, boolean clickable, boolean password, String id, ScreenTree.Node... kids) {
            this(cls, text, bounds, visible, clickable, password, kids);
            this.id = id;
        }
        @Override public CharSequence text() { return text; }
        @Override public CharSequence desc() { return null; }
        @Override public String id() { return id; }
        @Override public CharSequence cls() { return cls; }
        @Override public CharSequence pkg() { return "com.example"; }
        @Override public int[] bounds() { return bounds; }
        @Override public boolean visible() { return visible; }
        @Override public boolean clickable() { return clickable; }
        @Override public boolean scrollable() { return false; }
        @Override public boolean checkable() { return false; }
        @Override public boolean checked() { return false; }
        @Override public boolean enabled() { return true; }
        @Override public boolean focused() { return false; }
        @Override public boolean selected() { return false; }
        @Override public boolean password() { return password; }
        @Override public int childCount() { return children.size(); }
        @Override public ScreenTree.Node child(int index) { return children.get(index); }
    }

    public static void main(String[] args) {
        Fake send = new Fake("android.widget.Button", "Send", new int[] {100, 200, 300, 260}, true, true, false);
        Fake card = new Fake("android.widget.LinearLayout", null, new int[] {0, 150, 1080, 400}, true, true, false, send);
        Fake hidden = new Fake("android.widget.TextView", "secret banner", new int[] {0, 0, 10, 10}, false, false, false);
        Fake pin = new Fake("android.widget.EditText", "1234", new int[] {0, 500, 1080, 600}, true, true, true);
        Fake root = new Fake("android.widget.FrameLayout", null, new int[] {0, 0, 1080, 2400}, true, false, false, card, hidden, pin);
        List<ScreenTree.Node> visited = new ArrayList<>();
        List<Map<String, Object>> rows = ScreenTree.flatten(root, visited);
        equal(4, rows.size());
        equal(4, visited.size());
        equal("FrameLayout", rows.get(0).get("cls"));
        equal(-1, rows.get(0).get("parent"));
        equal(0, rows.get(1).get("parent"));
        equal(1, rows.get(2).get("parent"));
        equal(2, rows.get(2).get("depth"));
        equal("Send", rows.get(2).get("text"));
        check(!rows.get(3).containsKey("text"));
        equal(true, rows.get(3).get("password"));
        check(visited.get(2) == send);

        // Contacts draws "First name" in a box that calls itself invisible: the box gets no row, the field in it does, one step
        // under the row above. What is invisible itself stays out, and so does all in a box without an area.
        int[] line = {63, 464, 477, 548};
        Fake name = new Fake("android.widget.EditText", null, line, true, true, false, "com.example:id/first", new Fake("android.widget.TextView", "First name", line, true, false, false));
        Fake form = new Fake("android.widget.ScrollView", null, new int[] {0, 200, 1080, 900}, true, false, false,
                new Fake("cww", null, line, false, false, false, new Fake("cwx", null, line, false, false, false, name, hidden)),
                new Fake("cww", null, new int[] {0, 0, 0, 0}, false, false, false, send), send);
        visited.clear();
        List<Map<String, Object>> filled = ScreenTree.flatten(form, visited);
        equal(4, filled.size());
        equal(4, visited.size());
        equal("com.example:id/first", filled.get(1).get("id"));
        equal(0, filled.get(1).get("parent"));
        equal(1, filled.get(1).get("depth"));
        equal("First name", filled.get(2).get("text"));
        equal(1, filled.get(2).get("parent"));
        equal(2, filled.get(2).get("depth"));
        equal("Send", filled.get(3).get("text"));
        equal(0, filled.get(3).get("parent"));
        check(visited.get(1) == name && visited.get(3) == send);
        // a page of thousands of invisible boxes is not walked to its end
        ScreenTree.Node[] many = new ScreenTree.Node[ScreenTree.MAX];
        for (int i = 0; i < many.length; i++) many[i] = new Fake("cww", null, line, false, false, false, send);
        int opened = ScreenTree.flatten(new Fake("cwx", null, line, true, false, false, many), null).size();
        check(opened > 100 && opened < 400);

        // Android may need to ask the app for each child. Once full, not even the next sibling can add a row.
        int[] requests = {0};
        Fake wide = new Fake("ListView", null, line, true, false, false) {
            @Override public int childCount() { return 2 * ScreenTree.MAX; }
            @Override public ScreenTree.Node child(int index) { requests[0]++; return send; }
        };
        visited.clear();
        equal(ScreenTree.MAX, ScreenTree.flatten(wide, visited).size());
        equal(ScreenTree.MAX, visited.size());
        check(visited.get(ScreenTree.MAX - 1) == send);
        equal(ScreenTree.MAX - 1, requests[0]);
        requests[0] = 0;
        Fake deep = wide;
        for (int i = 0; i < 60; i++) deep = new Fake("FrameLayout", null, line, true, false, false, deep);
        equal(61, ScreenTree.flatten(deep).size());
        equal(0, requests[0]);

        // With bubble: Autark's overlays first, each under a row that names it; parents stay right for the app after them.
        Fake dot = new Fake("android.widget.FrameLayout", null, new int[] {900, 800, 1020, 920}, true, true, false, "com.example:id/autark_todo");
        Fake bar = new Fake("android.widget.LinearLayout", null, new int[] {60, 100, 1020, 200}, true, false, false, "com.example:id/autark_ai_bar", send);
        Fake gone = new Fake("android.widget.FrameLayout", null, new int[] {0, 0, 10, 10}, false, false, false);
        List<Map<String, Object>> seen = ScreenTree.withOverlays(Arrays.<ScreenTree.Node>asList(bar, gone, dot), root);
        equal(5 + rows.size(), seen.size());
        equal("AutarkOverlay", seen.get(0).get("cls"));
        check(seen.get(0).get("desc").toString().contains("AI bar"));
        equal(0, seen.get(1).get("parent"));
        equal("Send", seen.get(2).get("text"));
        check(seen.get(3).get("desc").toString().contains("to-do button"));
        equal(3, seen.get(4).get("parent"));
        equal(-1, seen.get(5).get("parent"));
        equal(5, seen.get(6).get("parent"));
        equal(rows.size(), ScreenTree.withOverlays(new ArrayList<>(), root).size());

        // A typing activity is an application window. Only its marked actions precede the usual overlays and app.
        String typing = "com.example.BubbleTyping";
        String prefix = "com.example:id/autark_action_";
        int[] box = {10, 20, 90, 60};
        Fake action = new Fake("ImageView", "private title", box, true, true, false, prefix + "send_task") {
            @Override public CharSequence desc() { return "private recipient"; }
            @Override public boolean selected() { return true; }
            @Override public boolean focused() { return true; }
        };
        Fake editor = new Fake("android.widget.EditText", "mint comet", box, true, true, false, action) {
            @Override public CharSequence text() { throw new AssertionError("read draft"); }
            @Override public CharSequence desc() { throw new AssertionError("read selection"); }
        };
        Fake panel = new Fake(typing, "private decor", box, true, false, false,
                new Fake("FrameLayout", null, box, true, false, false, action) {
                    @Override public CharSequence pkg() { return "other.app"; }
                },
                editor, new Fake("TextView", "private status", box, true, true, false),
                new Fake("ImageView", null, box, false, true, false, prefix + "attach"),
                new Fake("LinearLayout", null, box, true, false, false, action),
                new Fake("ImageView", null, box, true, true, false, prefix + "collapse"));
        check(ScreenTree.isPanel(panel, "com.example", typing));
        check(!ScreenTree.isPanel(panel, "another.package", typing));
        check(!ScreenTree.isPanel(root, "com.example", typing));
        Fake reply = new Fake(typing, null, box, true, false, false, editor);
        equal(rows, ScreenTree.withOverlays(List.of(), root, reply));
        List<Map<String, Object>> open = ScreenTree.withOverlays(List.of(dot), root, panel);
        equal(5 + rows.size(), open.size());
        equal("Autark task panel", open.get(0).get("desc"));
        equal(Map.of("cls", "Button", "desc", "Send task", "clickable", true, "bounds", List.of(10, 20, 90, 60),
                "parent", 0, "depth", 1), open.get(1));
        equal("Collapse", open.get(2).get("desc"));
        check(!open.toString().contains("private"));
        equal(3, open.get(4).get("parent"));
        equal(-1, open.get(5).get("parent"));
        equal(5, open.get(6).get("parent"));
        // No readable app behind the panel. Keep only the same safe rows, even with no other overlays.
        equal(open.subList(0, 3), ScreenTree.withOverlays(List.of(), null, panel));
        equal(open.subList(0, 5), ScreenTree.withOverlays(List.of(dot), null, panel));
        equal(List.of(), ScreenTree.withOverlays(List.of(), null, reply));
        equal(rows, ScreenTree.flatten(root));
        Map<String, Object> ordinary = ScreenTree.flatten(action).get(0);
        equal("private title", ordinary.get("text"));
        equal("private recipient", ordinary.get("desc"));
        equal(true, ordinary.get("selected"));
        equal(true, ordinary.get("focused"));

        Random random = new Random(7);
        for (int run = 0; run < 50; run++) {
            Gestures.Stroke stroke = Gestures.swipe(540, 1800, 540, 600, 400, 1080, 2400, random);
            check(stroke.durationMs >= 330 && stroke.durationMs <= 470);
            float maxOff = 0;
            for (int i = 0; i < stroke.points.length; i += 2) {
                check(stroke.points[i] >= 0 && stroke.points[i] < 1080 && stroke.points[i + 1] >= 0 && stroke.points[i + 1] < 2400);
                maxOff = Math.max(maxOff, Math.abs(stroke.points[i] - 540));
            }
            check(maxOff > 10 && maxOff < 120); // a light curve, not a straight line or a detour
            check(Math.abs(stroke.points[stroke.points.length - 1] - 600) <= 6);
        }
        float[] pattern = { 270, 1400, 270, 1700, 270, 2000, 540, 2000 }; // an L through four lock dots
        Gestures.Stroke drawn = Gestures.path(pattern, 900, 1080, 2400, random);
        check(drawn.durationMs == 900 && drawn.points.length == pattern.length);
        for (int i = 0; i < pattern.length; i++) check(Math.abs(drawn.points[i] - pattern[i]) <= 2);
        Gestures.Stroke tap = Gestures.tap(0, 0, 1080, 2400, random);
        check(tap.points[0] >= 0 && tap.points[1] >= 0 && tap.durationMs >= 50 && tap.durationMs < 120);
        System.out.println(assertions + " phone use (tree, gestures) assertions passed.");
    }

    private static void check(boolean value) { assertions++; if (!value) throw new AssertionError("check failed"); }
    private static void equal(Object expected, Object actual) { assertions++; if (!expected.equals(actual)) throw new AssertionError("Expected " + expected + ", got " + actual); }
}
