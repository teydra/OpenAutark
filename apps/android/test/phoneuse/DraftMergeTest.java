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
            DraftMerge.Body out = DraftMerge.merge(body(one, "base"), body(one, "mine"), body(one, "theirs")), want = body(one, "out");
            if (!out.same(want)) throw new AssertionError(one.get("name") + ": " + out.text + " " + out.files);
        }
        if (cases.size() < 20) throw new AssertionError("only " + cases.size() + " cases");
        System.out.println(cases.size() + " draft merge cases passed.");
    }

    private static DraftMerge.Body body(Map<?, ?> one, String side) {
        List<?> pair = (List<?>) one.get(side);
        List<Map<String, Object>> files = new ArrayList<>();
        for (Object id : (List<?>) pair.get(1)) files.add(Json.map("fileId", id));
        return new DraftMerge.Body((String) pair.get(0), files);
    }
}
