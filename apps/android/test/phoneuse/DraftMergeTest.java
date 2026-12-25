// Owns: the bubble's way to bring two versions of the one unsent line together, against the cases the Tasks page runs too
// (apps/desktop/test/fixtures/task-draft-merge.json). Never: cases of its own.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

public final class DraftMergeTest {
    public static void main(String[] args) throws Exception {
        String file = new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "../desktop/test/fixtures/task-draft-merge.json")), StandardCharsets.UTF_8);
        List<?> cases = (List<?>) Json.object(file).get("cases");
        for (Object each : cases) {
            Map<?, ?> one = (Map<?, ?>) each;
            DraftMerge.Merged out = DraftMerge.merge(body(one, "base"), (String) one.get("said"), body(one, "mine"), body(one, "theirs"));
            same(one, out.line, body(one, "out"));
            if ((out.apart == null) != (one.get("apart") == null)) throw new AssertionError(one.get("name") + ": apart " + (out.apart == null ? null : out.apart.text));
            if (out.apart != null) same(one, out.apart, body(one, "apart"));
        }
        if (cases.size() < 40) throw new AssertionError("only " + cases.size() + " cases");
        System.out.println(cases.size() + " draft merge cases passed.");
    }

    private static void same(Map<?, ?> one, DraftMerge.Body out, DraftMerge.Body want) {
        if (!out.same(want)) throw new AssertionError(one.get("name") + ": " + out.text + " " + out.files);
    }

    private static DraftMerge.Body body(Map<?, ?> one, String side) {
        List<?> pair = (List<?>) one.get(side);
        List<Map<String, Object>> files = new ArrayList<>();
        for (Object id : (List<?>) pair.get(1)) files.add(Json.map("fileId", id));
        return new DraftMerge.Body((String) pair.get(0), files);
    }
}
