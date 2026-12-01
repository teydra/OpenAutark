// The Tasks composer protocol, not a second router. Desktop prepares text and each
// row goes through tasks.quickCreate, the same write as the Tasks field.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

final class BubbleTask {
    static final String PREPARE = "tasks.prepareLine";
    static final String POST = "tasks.quickCreate";

    private BubbleTask() {}

    static String destination(boolean german) {
        return german ? "An: Deine Aufgaben" : "To: Your tasks";
    }

    static boolean needsUpdate(String message) {
        return "Unknown method.".equals(message) || "Unknown method".equals(message);
    }

    /** Reject a malformed response before uploading files or writing any row. */
    static List<Map<String,Object>> rows(Object answer) {
        if (!(answer instanceof List)) return null;
        List<Map<String,Object>> rows = new ArrayList<>();
        for (Object entry : (List<?>) answer) {
            if (!(entry instanceof Map)) return null;
            Map<?,?> row = (Map<?,?>) entry;
            Object title = row.get("title");
            Object at = row.get("at");
            Object minutes = row.get("minutes");
            if (!(title instanceof String) || ((String) title).trim().isEmpty()
                    || (at != null && !(at instanceof Number)) || (minutes != null && !(minutes instanceof Number))) return null;
            Map<String,Object> prepared = Json.map("text", title);
            if (at != null) prepared.put("at", at);
            if (minutes != null) prepared.put("minutes", minutes);
            rows.add(prepared);
        }
        return rows;
    }

    static List<Map<String,Object>> posts(List<Map<String,Object>> prepared, List<String[]> files, String clientId, boolean lockedNote) {
        List<Map<String,Object>> rows = new ArrayList<>();
        for (Map<String,Object> row : prepared) rows.add(new java.util.LinkedHashMap<>(row));
        if (rows.isEmpty() && !files.isEmpty()) rows.add(Json.map("text", ""));
        for (int i = 0; i < rows.size(); i++) {
            Map<String,Object> row = rows.get(i);
            row.put("clientId", clientId + ":" + i);
            // Lock-screen safety context belongs to the task, not a new task after a newline.
            if (lockedNote) row.put("text", BubbleLock.body((String) row.get("text"), true));
            if (i == 0 && !files.isEmpty()) {
                List<Map<String,Object>> attachments = new ArrayList<>();
                for (String[] file : files) attachments.add(Json.map("fileId", file[0], "name", file[1]));
                row.put("attachments", attachments);
            }
        }
        return rows;
    }

    static boolean accepted(Object answer) {
        if (!(answer instanceof Map)) return false;
        Object task = ((Map<?,?>) answer).get("task");
        if (!(task instanceof Map)) return false;
        Object id = ((Map<?,?>) task).get("id");
        return id instanceof String && !((String) id).isEmpty();
    }
}
