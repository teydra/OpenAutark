// Owns: how the bubble's unsent line and the Tasks page's come together when both changed (T123, 19.12.2026) – the twin of
// apps/desktop/src/shared/model/task-draft.ts, from the state both last agreed on (`base`): what only one side changed is
// taken, what both wrote stands under each other, and a file goes only where a side that had it took it away (sent or
// removed). Both run the cases of apps/desktop/test/fixtures/task-draft-merge.json (test/phoneuse/DraftMergeTest.java).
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

    private DraftMerge() {}

    static Body merge(Body base, Body mine, Body theirs) {
        return new Body(text(base.text, mine.text, theirs.text), files(base.files, mine.files, theirs.files));
    }

    private static String text(String base, String mine, String theirs) {
        if (mine.equals(base) || mine.equals(theirs)) return theirs;
        if (theirs.equals(base)) return mine;
        String added = writtenOn(mine, base);
        String addedThere = writtenOn(theirs, base);
        // one side sent or cleared the shared words while the other wrote on: only what was written on is still unsent
        if (theirs.isEmpty()) return added != null ? added : mine;
        if (mine.isEmpty()) return addedThere != null ? addedThere : theirs;
        if (holds(mine, theirs)) return mine;
        if (holds(theirs, mine)) return theirs;
        String own = addedThere == null || added == null ? mine : added; // both wrote on behind the same words: those stand once
        return own.isEmpty() ? theirs : theirs + "\n" + own;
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
