// Host wire tests: typed and dictated words use the same normalized plan; screenshots,
// pasted pictures and other files use the task attachment frame. A retry preserves each key.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;

public final class BubbleTaskTest {
    private static void check(boolean value) {
        if (!value) throw new AssertionError();
    }

    public static void main(String[] args) {
        Object plan = Json.parse("[{\"title\":\"Call the dentist\",\"at\":4102444800000,\"minutes\":30},{\"title\":\"Buy a stamp\"}]");
        List<Map<String,Object>> rows = BubbleTask.rows(plan);
        check(rows != null && rows.size() == 2);
        List<String[]> images = Arrays.asList(new String[]{"f_shot", "Screen.jpg"}, new String[]{"f_clip", "Clipboard.png"});
        List<Map<String,Object>> post = BubbleTask.posts(rows, images, "try-1", false);
        check("Call the dentist".equals(post.get(0).get("text")));
        check(Json.num(post.get(0), "at", 0) == 4102444800000L && Json.num(post.get(0), "minutes", 0) == 30);
        check(post.get(0).get("attachments").equals(Arrays.asList(Json.map("fileId", "f_shot", "name", "Screen.jpg"),
                Json.map("fileId", "f_clip", "name", "Clipboard.png"))));
        check(!post.get(0).containsKey("target") && !post.get(0).containsKey("conversationId"));
        check(!post.get(1).containsKey("attachments") && !post.get(1).containsKey("at"));
        check("try-1:0".equals(post.get(0).get("clientId")) && "try-1:1".equals(post.get(1).get("clientId")));
        check(post.equals(BubbleTask.posts(rows, images, "try-1", false)));
        check(!post.get(0).get("clientId").equals(BubbleTask.posts(rows, images, "try-2", false).get(0).get("clientId")));
        List<Map<String,Object>> attachmentOnly = BubbleTask.posts(Collections.emptyList(), images, "photo", false);
        check(attachmentOnly.size() == 1 && "".equals(attachmentOnly.get(0).get("text")));
        check(BubbleTask.posts(Collections.emptyList(), Collections.emptyList(), "empty", false).isEmpty());
        List<Map<String,Object>> locked = BubbleTask.posts(rows, images, "try-1", true);
        check(locked.size() == 2 && locked.get(0).get("text").equals(BubbleLock.body("Call the dentist", true)));
        check(rows.get(0).get("text").equals("Call the dentist")); // no mutation of the plan
        check(BubbleTask.rows(Json.parse("[{\"title\":\"ok\"},{}]")) == null && BubbleTask.rows(Json.map()) == null);
        check(BubbleTask.needsUpdate("Unknown method.") && !BubbleTask.needsUpdate("timeout"));
        check(BubbleTask.accepted(Json.map("task", Json.map("id", "task_1"))) && !BubbleTask.accepted(Json.map("id", "message_1")));
        check(BubbleTask.PREPARE.equals("tasks.prepareLine") && BubbleTask.POST.equals("tasks.quickCreate"));
        System.out.println("BubbleTaskTest: task frames, attachments, lock note and retry passed");
    }
}
