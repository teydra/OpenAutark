// Owns: the screen as an agent reads it – the accessibility tree flattened in document order into the node rows the PC's
// phone tools render (apps/desktop/src/runtime/phone/uiautomator.ts PhoneNode: depth, parent, text, desc, id, cls, pkg,
// bounds, clickable, scrollable, checkable, checked, enabled, focused, selected, password), invisible nodes left out but not what shows inside one,
// at most MAX nodes (a tap is a finger's press, UseService). Pure Java over a
// small Node view, so it runs in host tests (test/phoneuse/ScreenTreeTest.java). Never: reads a password field's text.
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public final class ScreenTree {
    public static final int MAX = 1500;
    private static final int HIDDEN = 200;

    /** What the tree needs of one accessibility node (UseService wraps AccessibilityNodeInfo). */
    public interface Node {
        CharSequence text();
        CharSequence desc();
        String id();
        CharSequence cls();
        CharSequence pkg();
        /** left, top, right, bottom in screen pixels. */
        int[] bounds();
        boolean visible();
        boolean clickable();
        boolean scrollable();
        boolean checkable();
        boolean checked();
        boolean enabled();
        boolean focused();
        boolean selected();
        boolean password();
        int childCount();
        /** null when the child is gone. */
        Node child(int index);
    }

    private ScreenTree() {}

    /** The rows of the tree under `root`, document order; parents point at the row index of their parent. */
    public static List<Map<String, Object>> flatten(Node root) { return flatten(root, null); }

    /** The same; `visited` (when given) gets each row's node at the row's index (a tap clicks that node). */
    public static List<Map<String, Object>> flatten(Node root, List<Node> visited) {
        List<Map<String, Object>> out = new ArrayList<>();
        if (root != null) walk(root, -1, 0, out, visited);
        return out;
    }

    /** Another window's rows behind those of the ones before it (MoonScreen). */
    static void add(Node root, List<Map<String, Object>> out, List<Node> visited) { walk(root, -1, 0, out, visited); }

    /** phone.ui_tree with bubble: Autark's own overlay windows, then the app under them. Each overlay stands under a row
     *  that says whose elements these are and whether the AI's finger reaches them. They come first: the PC shows only the
     *  first lines of a long tree. */
    public static List<Map<String, Object>> withOverlays(List<Node> overlays, Node app) {
        return withOverlays(overlays, app, null);
    }

    static List<Map<String, Object>> withOverlays(List<Node> overlays, Node app, Node panel) {
        List<Map<String, Object>> out = new ArrayList<>();
        if (panel != null) {
            int[] remaining = { MAX };
            panelActions(panel, String.valueOf(panel.pkg()), 0, remaining, out);
        }
        for (Node overlay : overlays) {
            if (!overlay.visible() || out.size() >= MAX) continue;
            String id = overlay.id() == null ? "" : overlay.id();
            Map<String, Object> head = new LinkedHashMap<>();
            head.put("depth", 0);
            head.put("parent", -1);
            head.put("cls", "AutarkOverlay");
            head.put("desc", id.endsWith(":id/autark_ai_bar") ? "Autark's AI bar over the app: the person's own controls, my taps pass through it"
                    : id.endsWith(":id/autark_todo") ? "Autark's to-do button over the app: phone.act tap with bubble true reaches it"
                    : "Autark's own overlay over the app");
            int at = out.size();
            out.add(head);
            walk(overlay, at, 1, out, null);
        }
        if (app != null) walk(app, -1, 0, out, null);
        return out;
    }

    static boolean isPanel(Node root, String ownPackage, String typingClass) {
        return ownPackage.equals(String.valueOf(root.pkg())) && typingClass.equals(String.valueOf(root.cls())) && root.visible();
    }

    // Only named controls, never the activity tree. Even a button description can contain a person's name.
    private static void panelActions(Node node, String pkg, int depth, int[] remaining, List<Map<String, Object>> out) {
        if (--remaining[0] < 0 || depth > 60 || out.size() >= MAX || !node.visible() || node.password()
                || !pkg.equals(String.valueOf(node.pkg())) || "EditText".equals(shortClass(node.cls()))) return;
        String prefix = pkg + ":id/autark_action_";
        String id = node.id();
        if (id != null && id.startsWith(prefix) && id.length() > prefix.length() && node.clickable()) {
            int[] b = node.bounds();
            if (b == null || b.length != 4 || b[2] <= b[0] || b[3] <= b[1]) return;
            if (out.isEmpty()) {
                Map<String, Object> head = new LinkedHashMap<>();
                head.put("depth", 0);
                head.put("parent", -1);
                head.put("cls", "AutarkOverlay");
                head.put("desc", "Autark task panel");
                out.add(head);
            }
            String label = id.substring(prefix.length()).replace('_', ' ');
            Map<String, Object> action = new LinkedHashMap<>();
            action.put("depth", 1);
            action.put("parent", 0);
            action.put("cls", "Button");
            action.put("desc", Character.toUpperCase(label.charAt(0)) + label.substring(1));
            action.put("clickable", true);
            if (!node.enabled()) action.put("enabled", false);
            action.put("bounds", java.util.Arrays.asList(b[0], b[1], b[2], b[3]));
            out.add(action);
            return;
        }
        for (int i = 0; remaining[0] > 0 && i < node.childCount(); i++) {
            Node child = node.child(i);
            if (child != null) panelActions(child, pkg, depth + 1, remaining, out);
        }
    }

    private static void walk(Node node, int parent, int depth, List<Map<String, Object>> out, List<Node> visited) {
        walk(node, parent, depth, 0, new int[] { HIDDEN }, out, visited);
    }

    /** An invisible node gets no row. Some apps wrap a field they show in a box that calls itself invisible (Contacts: "First name"),
     *  so what is in it is read all the same and hangs under the row above; `hidden` counts down how many such boxes are opened. */
    private static void walk(Node node, int parent, int depth, int level, int[] hidden, List<Map<String, Object>> out, List<Node> visited) {
        if (out.size() >= MAX) return;
        int above = parent, below = depth;
        if (parent < 0 || node.visible()) {
            above = out.size();
            below = depth + 1;
            out.add(row(node, parent, depth));
            if (visited != null) visited.add(node);
        } else if (!area(node.bounds()) || hidden[0]-- <= 0) return;
        // child() may cross into the app. Stop before asking for nodes we would immediately discard.
        if (level >= 60) return;
        for (int i = 0; out.size() < MAX && i < node.childCount(); i++) {
            Node child = node.child(i);
            if (child != null) walk(child, above, below, level + 1, hidden, out, visited);
        }
    }

    private static boolean area(int[] b) { return b != null && b.length == 4 && b[2] > b[0] && b[3] > b[1]; }

    /** What one node says of itself. */
    static Map<String, Object> row(Node node, int parent, int depth) {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("depth", depth);
        row.put("parent", parent);
        boolean password = node.password();
        put(row, "text", password ? null : node.text());
        put(row, "desc", node.desc());
        put(row, "id", node.id());
        put(row, "cls", shortClass(node.cls()));
        put(row, "pkg", node.pkg());
        int[] b = node.bounds();
        if (area(b)) {
            List<Object> bounds = new ArrayList<>();
            for (int v : b) bounds.add(v);
            row.put("bounds", bounds);
        }
        flag(row, "clickable", node.clickable());
        flag(row, "scrollable", node.scrollable());
        if (node.checkable()) { row.put("checkable", true); row.put("checked", node.checked()); }
        if (!node.enabled()) row.put("enabled", false);
        flag(row, "focused", node.focused());
        flag(row, "selected", node.selected());
        flag(row, "password", password);
        return row;
    }

    /** "android.widget.Button" → "Button". */
    static String shortClass(CharSequence cls) {
        if (cls == null) return null;
        String name = cls.toString();
        int dot = name.lastIndexOf('.');
        return dot >= 0 ? name.substring(dot + 1) : name;
    }

    private static void put(Map<String, Object> row, String key, Object value) {
        if (value == null) return;
        String text = value.toString();
        if (text.isEmpty()) return;
        row.put(key, text.length() > 300 ? text.substring(0, 300) : text);
    }

    private static void flag(Map<String, Object> row, String key, boolean value) { if (value) row.put(key, true); }
}
