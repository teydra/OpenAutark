// Owns: the screen as Moonwalk reads it (the PC's phone.moonwalk, apps/desktop/src/runtime/phone/moon-screen.ts) – the rows of
// ScreenTree with what a worker without eyes needs besides (fields and their hints, lists that go on, what lies over the app) –
// and the one question before every touch: is the thing that was read still the same, still there, and does a finger at this
// point reach it? The two rules `touched` and `coverAt` stand on the PC too, word for word the same. Pure Java over a small
// Node view (test/phoneuse/MoonScreenTest.java). Never: touches (MoonStep, MoonHands), reads what a password field holds.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

final class MoonScreen {
    /** What a step needs of a node beyond the plain tree. */
    interface Node extends ScreenTree.Node {
        boolean editable();
        CharSequence hint();
        /** What reads as its text is only its hint. */
        boolean showsHint();
        boolean heading();
        /** This list goes on below, or above; never sideways. */
        boolean goesOn();
        boolean goesBack();
        /** Asks the app itself again instead of Android's stored answer; false: the thing is gone. */
        boolean refresh();
    }

    /** The PC knows the keyboard among the covers by this name (moon-run.ts KEYBOARD). */
    static final String KEYBOARD = "keyboard";
    /** At most this many things around a target are asked again right before the touch. */
    private static final int ASK_AGAIN = 40;

    private MoonScreen() {}

    /** What lies over the app. A small window of the app itself (the suggestions under a field) is read as well: its rows start
     *  at `from`, and those it does not cover. */
    static final class Cover {
        final int left, top, right, bottom, from;
        final String name;
        Cover(int[] b, String name, int from) { left = b[0]; top = b[1]; right = b[2]; bottom = b[3]; this.name = name; this.from = from; }
        boolean holds(int x, int y) { return x >= left && x < right && y >= top && y < bottom; }
        private Map<String, Object> reply() {
            Map<String, Object> out = Json.map("bounds", Arrays.<Object>asList(left, top, right, bottom), "name", name);
            if (from >= 0) out.put("from", from);
            return out;
        }
    }

    /** One reading of the screen. */
    static final class Shot {
        final int id, window, width, height;
        final String pkg, title;
        boolean front, locked;
        final List<Map<String, Object>> rows = new ArrayList<>();
        final List<Cover> covers = new ArrayList<>();
        /** The thing behind each row; null in the reading that is kept for the next step. */
        private List<ScreenTree.Node> nodes = new ArrayList<>();

        /** `window`: Android's number of the window in front. Another one is another place, also in the same app. */
        Shot(int id, int window, String pkg, String title, int width, int height) {
            this.id = id; this.window = window; this.pkg = pkg; this.title = title; this.width = width; this.height = height;
        }

        /** Reads a window of the app. The later one lies over the earlier. */
        void read(Node root) {
            int from = rows.size();
            ScreenTree.add(root, rows, nodes);
            for (int i = from; i < rows.size(); i++) more(rows.get(i), (Node) nodes.get(i));
        }

        void over(int[] bounds, String name) { covers.add(new Cover(bounds, name, -1)); }

        /** A small window of the app itself over its page. */
        void popup(int[] bounds, String name, Node root) {
            covers.add(new Cover(bounds, name, rows.size()));
            read(root);
        }

        Node node(int row) { return (Node) nodes.get(row); }
        List<ScreenTree.Node> nodes() { return nodes; }
        /** Without the things themselves, which hold on to the app's memory. */
        Shot kept() { nodes = null; return this; }

        Map<String, Object> reply() {
            List<Object> over = new ArrayList<>();
            for (Cover cover : covers) over.add(cover.reply());
            Map<String, Object> out = Json.map("id", id, "pkg", pkg, "title", title, "window", window, "width", width, "height", height,
                    "nodes", rows, "covers", over);
            if (front) out.put("front", true);
            if (locked) out.put("locked", true);
            return out;
        }

        /** The same window in front, at the same size. */
        boolean place(Shot other) {
            return window == other.window && width == other.width && height == other.height && locked == other.locked && pkg.equals(other.pkg);
        }

        /** Nothing at all is different. */
        boolean same(Shot other) { return place(other) && rows.equals(other.rows); }

        /** All but one or two things that keep changing by themselves: a clock that runs, a picture that turns. */
        boolean nearly(Shot other) {
            if (!place(other) || rows.size() != other.rows.size()) return false;
            int changes = 0;
            for (int i = 0; i < rows.size(); i++) {
                if (rows.get(i).equals(other.rows.get(i))) continue;
                if (++changes > 1 + rows.size() / 50 || !Objects.equals(rows.get(i).get("bounds"), other.rows.get(i).get("bounds"))) return false;
            }
            return true;
        }

        /** It loads something that it did not load before. */
        boolean busier(Shot before) { return turning() > before.turning(); }
        private int turning() {
            int count = 0;
            for (Map<String, Object> row : rows) if ("ProgressBar".equals(row.get("cls"))) count++;
            return count;
        }

        /** Still the page of that reading: most of its words stand there. One window often shows one page after another. */
        boolean page(Shot now) {
            if (!place(now)) return false;
            Set<String> was = new LinkedHashSet<>(wordsIn(rows, 0, rows.size()));
            if (was.isEmpty()) return true;
            Set<String> is = new LinkedHashSet<>(wordsIn(now.rows, 0, now.rows.size()));
            int still = 0;
            for (String word : was) if (is.contains(word)) still++;
            return still * 10 >= was.size() * 6;
        }

        /** What lies over the app at this point for a touch meant for `row`. */
        Cover coverAt(int x, int y, int row) {
            for (Cover cover : covers) if (cover.holds(x, y) && (cover.from < 0 || row < cover.from)) return cover;
            return null;
        }

        /** Where the field of that reading stands now, or -1: the same field with the same words in it. The keyboard may have moved
         *  it; of several that look the same only the one that stayed in its place counts. */
        int fieldIn(int row, Shot now) {
            String mark = field(rows.get(row));
            int hit = -1, hits = 0, before = 0;
            for (int i = 0; i < now.rows.size(); i++) {
                Map<String, Object> at = now.rows.get(i);
                if (!mark.equals(field(at))) continue;
                if (Objects.equals(at.get("bounds"), rows.get(row).get("bounds"))) return i;
                hit = i;
                hits++;
            }
            for (Map<String, Object> at : rows) if (mark.equals(field(at))) before++;
            return hits == 1 && before == 1 ? hit : -1;
        }

        /** Where the list of that reading stands now, or -1. */
        int listIn(int row, Shot now) {
            if (row < now.rows.size() && list(rows.get(row)).equals(list(now.rows.get(row)))) return row;
            for (int i = 0; i < now.rows.size(); i++) if (list(rows.get(row)).equals(list(now.rows.get(i)))) return i;
            return -1;
        }

        /** The thing of that reading at `row` is the one at `at` now: the same words and state in it, at the same place, and the same
         *  words around it. A list that moved on by one line has the same button at the same place, for somebody else. */
        boolean thing(int row, Shot now, int at) {
            return mark(rows, row).equals(mark(now.rows, at)) && around(row).equals(now.around(at));
        }

        /** Asks the app once more whether the thing and the words around it are what was just read. */
        boolean fresh(int row) {
            int top = Math.max(row, 0);
            int place = placeOf(row);
            if (place >= 0 && end(rows, place) - place <= ASK_AGAIN) top = place;
            for (int i = top, last = Math.min(end(rows, top), top + ASK_AGAIN); i < last; i++) if (!asked(i)) return false;
            return row < top + ASK_AGAIN || asked(row);
        }

        private boolean asked(int i) {
            Node node = node(i);
            if (!node.refresh() || !node.visible()) return false;
            Map<String, Object> now = ScreenTree.row(node, whole(rows.get(i), "parent"), whole(rows.get(i), "depth"));
            more(now, node);
            return line(now).equals(line(rows.get(i)));
        }

        /** The words of the nearest place around a row that says more than the row itself; "" without one. */
        String around(int row) {
            int place = placeOf(row);
            return place < 0 ? "" : String.join("\u0002", wordsIn(rows, place, end(rows, place)));
        }

        private int placeOf(int row) {
            Set<String> own = new LinkedHashSet<>(wordsIn(rows, row, end(rows, row)));
            for (int at = whole(rows.get(row), "parent"); at >= 0; at = whole(rows.get(at), "parent")) {
                Map<String, Object> around = rows.get(at);
                if (Boolean.TRUE.equals(around.get("scrollable")) || area(around) * 2 > (long) width * height) return -1;
                if (!own.containsAll(wordsIn(rows, at, end(rows, at)))) return at;
            }
            return -1;
        }
    }

    /** The row a touch at this point reaches: the last one drawn there that takes a touch; -1: none. */
    static int touched(List<Map<String, Object>> rows, int x, int y) {
        for (int i = rows.size() - 1; i >= 0; i--) {
            Map<String, Object> row = rows.get(i);
            if (!Boolean.TRUE.equals(row.get("clickable")) && !Boolean.TRUE.equals(row.get("edit"))) continue;
            int[] b = box(row);
            if (b != null && x >= b[0] && x < b[2] && y >= b[1] && y < b[3]) return i;
        }
        return -1;
    }

    /** What a row tells besides the plain tree. A hint is never its text. */
    private static void more(Map<String, Object> row, Node node) {
        row.remove("pkg"); // the reading says it once
        if (node.editable()) {
            row.put("edit", true);
            boolean empty = node.showsHint() || TypedText.placeholder(node.text(), node.hint());
            String hint = TypedText.plain(node.hint());
            if (hint.isEmpty() && node.showsHint()) hint = TypedText.plain(node.text());
            if (!hint.isEmpty()) row.put("hint", hint.length() > 300 ? hint.substring(0, 300) : hint);
            if (empty) row.remove("text");
            else if (node.password()) row.put("filled", true);
        }
        if (node.heading()) row.put("heading", true);
        if (node.goesOn()) row.put("down", true);
        if (node.goesBack()) row.put("up", true);
    }

    // ---- comparing ----

    /** A row and everything in it. */
    static String mark(List<Map<String, Object>> rows, int row) {
        StringBuilder out = new StringBuilder();
        for (int i = row, last = end(rows, row); i < last; i++) out.append(line(rows.get(i))).append('\u0003');
        return out.toString();
    }

    private static String line(Map<String, Object> row) { return parts(row, "cls", "id", "text", "desc", "hint", "filled", "checked", "enabled", "bounds"); }
    private static String field(Map<String, Object> row) { return parts(row, "edit", "cls", "id", "text", "desc", "hint", "filled", "enabled", "password"); }
    private static String list(Map<String, Object> row) { return parts(row, "cls", "id", "bounds"); }

    private static String parts(Map<String, Object> row, String... keys) {
        StringBuilder out = new StringBuilder();
        for (String key : keys) out.append(row.get(key)).append('\u0001');
        return out.toString();
    }

    /** The first row after everything in this one. */
    private static int end(List<Map<String, Object>> rows, int row) {
        int depth = whole(rows.get(row), "depth"), i = row + 1;
        while (i < rows.size() && whole(rows.get(i), "depth") > depth) i++;
        return i;
    }

    private static List<String> wordsIn(List<Map<String, Object>> rows, int from, int to) {
        List<String> out = new ArrayList<>();
        for (int i = from; i < to; i++) {
            for (String key : new String[] { "text", "desc" }) {
                Object words = rows.get(i).get(key);
                if (words != null) out.add(words.toString());
            }
        }
        return out;
    }

    static int whole(Map<String, Object> map, String key) {
        Object value = map.get(key);
        return value instanceof Number ? Math.round(((Number) value).floatValue()) : -1;
    }

    /** left, top, right, bottom of a row; null without a place. */
    static int[] box(Map<String, Object> row) {
        Object bounds = row.get("bounds");
        if (!(bounds instanceof List) || ((List<?>) bounds).size() != 4) return null;
        int[] out = new int[4];
        for (int i = 0; i < 4; i++) out[i] = ((Number) ((List<?>) bounds).get(i)).intValue();
        return out;
    }

    private static long area(Map<String, Object> row) {
        int[] b = box(row);
        return b == null ? 0 : (long) (b[2] - b[0]) * (b[3] - b[1]);
    }
}
