// The joins of person-join-v1.json, the file every device answers alike, played as the device that joins and as the one that lets it in.
// How many there are for the second stands here: a case that is new in the file, or gone from it, is seen.
package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.PersonLineTest.known;
import static com.teydralab.autark.android.person.PersonLineTest.rows;

import com.teydralab.autark.android.relay.Json;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

public final class PersonJoinCasesTest {
    /** The cases of the device that lets one in, by group. */
    private static final Map<String, Object> OLDER = Json.map("talks", 7, "here", 11, "asking", 0, "rounds", 7, "later", 6, "desk", 48);

    static Map<String, Object> read() throws Exception {
        String at = System.getProperty("autark.android");
        Map<String, Object> file = Json.object(new String(Files.readAllBytes(Paths.get(at, "../desktop/test/link-vectors/person-join-v1.json")), StandardCharsets.UTF_8));
        // A new kind of case in the file is seen here first.
        known(file, "v", "begin", "keys", "boxes", "roots", "entries", "sealing", "sealed", "code", "near", "answers", "calls", "talks", "here",
                "asking", "rounds", "desk", "later");
        return file;
    }

    public static void main(String[] args) throws Exception {
        Map<String, Object> file = read();
        for (Map.Entry<String, Object> each : OLDER.entrySet()) {
            String group = each.getKey();
            List<Map<String, Object>> newer = new ArrayList<>(), older = new ArrayList<>();
            for (Map<String, Object> one : rows(file, group)) ("old".equals(one.get("side")) ? older : newer).add(one);
            if (!newer.isEmpty()) PersonLineTest.all(group, newer, one -> {
                if ("in".equals(one.get("side"))) JoinPlay.asks(file, one);
                else if ("new".equals(one.get("side"))) JoinPlay.run(file, one, "later".equals(group));
                else throw new AssertionError("a side nobody plays: " + one.get("side"));
            });
            if (!older.isEmpty()) PersonLineTest.all(group + " (lets in)", older, one -> JoinOldPlay.run(file, one, "later".equals(group)));
            People.equal(each.getValue(), older.size(), "the cases of the device that lets one in, group " + group);
        }
        PersonLineTest.ended("person join cases");
    }

    private PersonJoinCasesTest() {}
}
