// Owns: how the bubble's unsent line and the Tasks page's come together when both changed (T123, 19.12.2026) – the twin of
// apps/desktop/src/shared/model/task-draft.ts, from the state both last agreed on (`base`). What was sent or deleted on one
// side stays gone; changes at different places both stand; and where both wrote at the same place the line keeps the other
// side's words and mine come back as `apart`, for the caller to keep as an unsent task of its own: two texts are never put
// under each other (2.1.263, 25.12.2026). A file goes only where a side that had it took it away (sent or removed).
// Both run the cases of apps/desktop/test/fixtures/task-draft-merge.json (test/phoneuse/DraftMergeTest.java).
// Files stay the PC's own objects (fileId, name, mime, size …), so none of their fields is lost on the way through here.
// Never: Android classes, storage, a call, or a guess at which side is newer.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

final class DraftMerge {
    /** The line at one moment: its words and its files on the PC. */
    static final class Body {
        static final Body EMPTY = new Body("", Collections.emptyList());
        final String text;
        final List<Map<String, Object>> files;
        Body(String text, List<Map<String, Object>> files) {
            this.text = text == null ? "" : text;
            this.files = Collections.unmodifiableList(new ArrayList<>(files));
        }

        boolean same(Body other) { return text.equals(other.text) && ids(files).equals(ids(other.files)); }
        boolean has(String fileId) { return ids(files).contains(fileId); }
    }

    /** The line as it stands now, and what this side wrote that has no place in it (null: nothing): whole rows with the files that came with them. */
    static final class Merged {
        final Body line, apart;
        private Merged(Body line, Body apart) { this.line = line; this.apart = apart; }
    }

    private DraftMerge() {}

    static Merged merge(Body base, Body mine, Body theirs) { return merge(base, base.text, mine, theirs); }

    /** `said`: the base text with the better words a recording got on this side since – the recognition's change, not the person's. */
    static Merged merge(Body base, String said, Body mine, Body theirs) {
        String[] text = text(base.text, said == null ? base.text : said, mine.text, theirs.text);
        List<Map<String, Object>> files = files(base.files, mine.files, theirs.files);
        if (text[1].isEmpty()) return new Merged(new Body(text[0], files), null);
        List<Map<String, Object>> known = new ArrayList<>(), own = new ArrayList<>();
        for (Map<String, Object> file : files) (base.has(id(file)) || theirs.has(id(file)) ? known : own).add(file);
        return new Merged(new Body(text[0], known), new Body(text[1], own));
    }

    /** The line's text, and mine apart ("" when nothing is). */
    private static String[] text(String base, String said, String mine, String theirs) {
        if (mine.equals(base) || mine.equals(theirs)) return line(theirs);
        if (theirs.equals(base)) return line(mine);
        // one side sent or cleared the shared words while the other wrote on: only what was written on is still unsent
        if (theirs.isEmpty()) {
            String added = writtenOn(mine, said);
            if (added == null) added = writtenOn(mine, base);
            return line(added != null ? added : newRows(mine, base, said));
        }
        if (mine.isEmpty()) {
            String added = writtenOn(theirs, base);
            return line(added != null ? added : newRows(theirs, base));
        }
        if (said.equals(base) && base.indexOf('\n') >= 0) {
            String rows = mergeRowDeletion(base, mine, theirs);
            if (rows != null) return line(rows);
        }
        List<String> words = pieces(base);
        Change here = new Change(words, pieces(mine)), there = new Change(words, pieces(theirs));
        String both = together(words, here, there);
        if (both != null) return line(both);
        if (there.wrote() && holds(mine, theirs)) return line(mine);
        if (!here.wrote() || holds(theirs, mine)) return line(theirs);
        return new String[] { theirs, newRows(mine, base, said, theirs) };
    }

    private static String[] line(String text) { return new String[] { text, "" }; }

    /** One side only removed whole rows, the other only edited one. Keep the edit and remove the other deleted rows. */
    private static String mergeRowDeletion(String base, String mine, String theirs) {
        String[] rows = base.split("\n", -1), here = mine.split("\n", -1), there = theirs.split("\n", -1);
        String[] kept = here.length < there.length ? here : there, edited = kept == here ? there : here;
        if (kept.length >= rows.length || edited.length != rows.length) return null;
        Set<String> unique = new HashSet<>();
        for (String row : rows) if (!unique.add(row)) return null;

        int change = -1, next = 0;
        boolean independent = false;
        List<String> out = new ArrayList<>();
        for (int i = 0; i < rows.length; i++) {
            String row = rows[i], edit = edited[i];
            boolean keep = next < kept.length && row.equals(kept[next]);
            if (keep) next++;
            if (!row.equals(edit)) {
                if (change != -1 || unique.contains(edit) || edit.trim().isEmpty() || edit.trim().equals(row.trim())) return null;
                change = i;
                out.add(edit);
            } else if (keep) out.add(row);
            else independent = true;
        }
        // With no independent deletion, the existing same-row conflict handling decides where the edit belongs.
        return next == kept.length && change != -1 && independent ? String.join("\n", out) : null;
    }

    /** One side's change: the pieces `from` to `to` of the base became `now` (what is the same at both ends is left out). */
    private static final class Change {
        final int from, to;
        final List<String> now;

        Change(List<String> base, List<String> text) {
            int shorter = Math.min(base.size(), text.size()), start = 0, same = 0;
            while (start < shorter && base.get(start).equals(text.get(start))) start++;
            while (same < shorter - start && base.get(base.size() - 1 - same).equals(text.get(text.size() - 1 - same))) same++;
            from = start;
            to = base.size() - same;
            now = text.subList(start, text.size() - same);
        }

        boolean wrote() { return !String.join("", now).trim().isEmpty(); }
    }

    /** Words and the spaces between them, in turn. */
    private static List<String> pieces(String text) {
        List<String> out = new ArrayList<>();
        for (int at = 0, end; at < text.length(); at = end) {
            boolean gap = blank(text.charAt(at));
            for (end = at + 1; end < text.length() && blank(text.charAt(end)) == gap; ) end++;
            out.add(text.substring(at, end));
        }
        return out;
    }

    private static boolean blank(char c) { return c == ' ' || c == '\t' || c == '\r' || c == '\n'; }

    /** The base with both changes in it, or null when they meet at the same place. */
    private static String together(List<String> base, Change mine, Change theirs) {
        boolean mineFirst = mine.from < theirs.from || (mine.from == theirs.from && mine.to <= theirs.to);
        Change first = mineFirst ? mine : theirs, second = mineFirst ? theirs : mine;
        boolean deletions = first.now.isEmpty() && second.now.isEmpty(); // what either side deleted stays gone, also where they overlap
        if (!deletions && (first.to > second.from || (first.to == second.from && !besides(base, first, second)))) return null;
        List<String> out = new ArrayList<>(base.subList(0, first.from));
        out.addAll(first.now);
        if (second.from > first.to) out.addAll(base.subList(first.to, second.from));
        out.addAll(second.now);
        out.addAll(base.subList(Math.max(first.to, second.to), base.size()));
        return String.join("", out);
    }

    /** Two changes side by side fit when one only deleted – but never so that the rest of a deleted row runs into another one. */
    private static boolean besides(List<String> base, Change first, Change second) {
        if (!first.now.isEmpty() && !second.now.isEmpty()) return false;
        List<String> deleted = first.now.isEmpty() ? base.subList(first.from, first.to) : base.subList(second.from, second.to);
        if (!String.join("", deleted).contains("\n")) return true;
        return first.now.isEmpty()
            ? deleted.get(deleted.size() - 1).contains("\n") || second.now.get(0).contains("\n")
            : deleted.get(0).contains("\n") || first.now.get(first.now.size() - 1).contains("\n");
    }

    /** The rows of `text` that stand in none of the others: each row is a task of its own. */
    private static String newRows(String text, String... others) {
        Set<String> known = new HashSet<>();
        for (String other : others) for (String row : other.split("\n", -1)) known.add(row.trim());
        List<String> out = new ArrayList<>();
        for (String row : text.split("\n", -1)) if (!row.trim().isEmpty() && !known.contains(row.trim())) out.add(row);
        return String.join("\n", out);
    }

    /** What `text` has behind `base`, or null when it does not start with it as whole words. */
    private static String writtenOn(String text, String base) {
        if (!text.startsWith(base)) return null;
        String rest = text.substring(base.length());
        boolean whole = base.isEmpty() || rest.isEmpty() || space(base.charAt(base.length() - 1)) || space(rest.charAt(0));
        if (!whole) return null;
        int from = 0;
        while (from < rest.length() && space(rest.charAt(from))) from++;
        return rest.substring(from);
    }

    private static boolean space(char c) { return c == ' ' || c == '\n'; }

    private static boolean holds(String whole, String part) {
        return whole.startsWith(part) || ("\n" + whole + "\n").contains("\n" + part + "\n");
    }

    private static List<Map<String, Object>> files(List<Map<String, Object>> base, List<Map<String, Object>> mine, List<Map<String, Object>> theirs) {
        Set<String> had = ids(base), here = ids(mine), there = ids(theirs);
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> file : theirs) if (here.contains(id(file)) || !had.contains(id(file))) out.add(file);
        for (Map<String, Object> file : mine) if (!there.contains(id(file)) && !had.contains(id(file))) out.add(file);
        return out;
    }

    static String id(Map<String, Object> file) { return String.valueOf(Json.str(file, "fileId")); }

    private static Set<String> ids(List<Map<String, Object>> files) {
        Set<String> out = new HashSet<>();
        for (Map<String, Object> file : files) out.add(id(file));
        return out;
    }
}
