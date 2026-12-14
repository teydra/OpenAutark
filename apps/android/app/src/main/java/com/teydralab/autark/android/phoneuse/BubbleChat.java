// Owns: the frames the bubble (TodoButton) speaks to Autark. Einfach-Runde 29.11.2026: the bubble sends tasks through
// tasks.addLine, the Tasks line's own door (owner: what is typed or said in the bubble and sent is a TASK – exactly what
// typing it into the Tasks page's input line and pressing Send does, its screenshots attached like that line's + files):
// addLine builds the params {text, clientId, attachments?, from: "phone"} and assistantId/allFailed read the result {tasks,
// assistantId?, failed}. Rebuild tasks P7 (30.11.2026): `from` makes the phone the task's origin; a PC from before it
// refuses the key, and the send goes once more without it (olderPc); the toast names the task and who got it (sentLine:
// its agent owner, else the assistant that sorts it – receiverId; the door's own default, none is picked here). What stays
// of the chat is only what the call in the bubble (BubbleCall, TodoButton.route) needs: the call's chat is the phone's own
// target (BubbleTarget, task_244tjyzf – ui.state's lastConversationId only seeds it once) and its agent, and one silent
// line with the draft's shots before a call (shotsLine). The head and the hold say where a send goes (destination). Each shot is named for the agent, which reads "[Image: <name>]" with the
// picture: SHOT. The plus menu's files (task_r0y9wcex) go with the same task after the shots, named for the agent too: a
// photo as PHOTO, a recording as "Audio recording, <length>.m4a" (sound, not words), a picked file by its own name.
// The words go whole: the phone keeps no length cap of its own (12.12.2026: an 8000 cap cut a 42,000-character dictation);
// the PC's one limit (desktop shared/model/task-center.ts LINE_TEXT_MAX) refuses a longer line, and a refused send comes back
// into the bubble's field with its words (TodoButton.holdToPanel). Pure, so a host test pins it.
// Never: Android classes, or a chat line for a send from the to-do bubble – that is a task. The line written into the use
// bubble while an agent uses the phone is no chat line either: it is one phoneUse.line for the run that holds the phone.
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

final class BubbleChat {
    private BubbleChat() {}

    /** The image name the agent reads (Konrad 26.11.: the hint is this sentence, not "a line on the Tasks page"). */
    static final String SHOT = "Screenshot of the page the person was on when asking";
    /** tasks.addLine's limit for the client id (the text has none here: see the header). */
    static final int CLIENT_ID_MAX = 100;

    /** The name of shot `index` (1 …): the sentence, a number from the second on. */
    static String shotName(int index) {
        return index <= 1 ? SHOT + ".jpg" : SHOT + " (" + index + ").jpg";
    }

    /** The plus menu's photo, named for the agent like the shots (owner 24.11.2026, task_r0y9wcex). */
    static final String PHOTO = "Photo taken with the phone camera";

    /** The name of photo `index` (1 …). */
    static String photoName(int index) {
        return index <= 1 ? PHOTO + ".jpg" : PHOTO + " (" + index + ").jpg";
    }

    /** The name of audio recording `index` (1 …) of `ms`: the agent reads that it is a recording, sent as sound – not words. */
    static String audioName(long ms, int index) {
        return "Audio recording" + (index <= 1 ? "" : " (" + index + ")") + ", " + spoken(ms) + ".m4a";
    }

    /** The name of dictation `index` (1 …) of `ms` nobody could hear on the phone (Einfach-Runde 2 point 26): it goes as sound, Autark hears it. */
    static String dictationName(long ms, int index) {
        return "Dictation" + (index <= 1 ? "" : " (" + index + ")") + ", " + spoken(ms) + ".wav";
    }

    /** A picked file keeps its own name (no folder, no control characters, at most 120 characters with its extension); without one "File (n)". */
    static String fileName(String original, int index) {
        String name = original == null ? "" : original;
        int slash = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'));
        if (slash >= 0) name = name.substring(slash + 1);
        name = name.replaceAll("[\\u0000-\\u001f]", "_").trim();
        if (name.isEmpty() || name.equals(".") || name.equals("..")) return index <= 1 ? "File" : "File (" + index + ")";
        if (name.length() <= 120) return name;
        int dot = name.lastIndexOf('.');
        String extension = dot > 0 && name.length() - dot <= 10 ? name.substring(dot) : "";
        return name.substring(0, 120 - extension.length()) + extension;
    }

    /** A length as people say it: "12 s", "1 min 5 s", "3 min". */
    static String spoken(long ms) {
        long seconds = Math.max(1, Math.round(ms / 1000.0));
        long minutes = seconds / 60;
        seconds %= 60;
        if (minutes == 0) return seconds + " s";
        return seconds == 0 ? minutes + " min" : minutes + " min " + seconds + " s";
    }

    /** A running or recorded length on the chip and the status line: "0:07", "12:30". */
    static String clock(long ms) {
        long seconds = Math.max(0, ms / 1000);
        long rest = seconds % 60;
        return (seconds / 60) + ":" + (rest < 10 ? "0" : "") + rest;
    }

    // ------------------------------------------------------------------ the use bubble's line: a chat line to the agent

    /** What the use bubble's empty field says it writes to (owner 08.12.2026). */
    static String destination(boolean german, String name) {
        return (german ? "An: " : "To: ") + (name == null || name.isEmpty() ? "Autark" : name);
    }

    /** messages.send's params: the person's words into their 1:1 with the agent on the phone (the step's `chat`), said to
     *  come from the phone bubble (`via`), so the agent reads "(from the phone bubble)". */
    static Map<String, Object> line(String chatId, String words, String clientId) {
        Map<String, Object> params = new LinkedHashMap<>();
        params.put("conversationId", chatId);
        params.put("body", words);
        params.put("clientId", "bubble:" + clientId);
        params.put("via", FROM);
        return params;
    }

    // ------------------------------------------------------------------ a send: tasks.addLine

    /** Where the bubble's line comes from (tasks.addLine `from`): the phone – the task's origin. */
    static final String FROM = "phone";

    /** What the bubble's head and the dot's hold say a send goes to (main 94892f5b): the person's Tasks, never a chat. */
    static String destination(boolean german) {
        return german ? "An: Deine Aufgaben" : "To: Your tasks";
    }

    /** phoneUse.line: the person's line for the exact run that holds the phone (the PC tells it to that running turn at once,
     *  no chat line). `job` is the run id the bubble showed, `id` the outbox entry's durable client id (the PC answers a repeat
     *  with the first, so a resend after a lost answer delivers once), `text` trimmed and whole. */
    static Map<String, Object> holdLine(String job, String words, String clientId) {
        String text = words.trim();
        Map<String, Object> params = new LinkedHashMap<>();
        params.put("job", job);
        params.put("id", clientId);
        params.put("text", text);
        return params;
    }

    /** The PC's call that takes a line for a run (see holdLine). */
    static final String HOLD_LINE = "phoneUse.line";

    /** tasks.addLine's params: the person's words (whole), the post's client id, the uploaded files {fileId, name} on the first to-do, from the phone.
     *  `taskId`: the draft line's task id when the bubble wrote one (the Send turns that row into the task; null: none). */
    static Map<String, Object> addLine(String text, String clientId, String taskId, List<String[]> attachments) {
        Map<String, Object> params = addLineAsBefore(text, clientId, taskId, attachments);
        params.put("from", FROM);
        return params;
    }

    static Map<String, Object> addLine(String text, String clientId, List<String[]> attachments) { return addLine(text, clientId, null, attachments); }

    static Map<String, Object> addLineAsBefore(String text, String clientId, List<String[]> attachments) { return addLineAsBefore(text, clientId, null, attachments); }

    /** The same params without `from`, for a PC from before rebuild tasks P7 (it refuses keys it does not know: olderPc). */
    static Map<String, Object> addLineAsBefore(String text, String clientId, String taskId, List<String[]> attachments) {
        Map<String, Object> params = new LinkedHashMap<>();
        String words = text == null ? "" : text;
        params.put("text", words);
        params.put("clientId", clientId.length() > CLIENT_ID_MAX ? clientId.substring(0, CLIENT_ID_MAX) : clientId);
        if (taskId != null && !taskId.isEmpty()) params.put("taskId", taskId);
        List<Map<String, Object>> files = new ArrayList<>();
        for (String[] file : attachments) {
            Map<String, Object> one = new LinkedHashMap<>();
            one.put("fileId", file[0]);
            if (file[1] != null) one.put("name", file[1]);
            files.add(one);
        }
        if (!files.isEmpty()) params.put("attachments", files);
        return params;
    }

    // ------------------------------------------------------------------ the draft line (Outbox): tasks.addLine {draft: true}

    static final String ADD_LINE = "tasks.addLine";
    static final String LIST = "tasks.list";
    static final String DELETE = "tasks.delete";

    /**
     * One write of the draft line (12.12.2026, the desktop contract AddLineParams.draft): the words verbatim (`text` null keeps
     * the PC's), their version `seq`, how many audio pieces the bubble holds in all, whether the bubble is open, and the files
     * newly up {fileId, name}. `taskId` (null before the PC's first answer) rides along once known.
     */
    static Map<String, Object> draftWrite(String clientId, String taskId, String text, long seq, int pieces, boolean open, List<String[]> attachments) {
        Map<String, Object> params = addLine(text, clientId, taskId, attachments);
        params.put("draft", true);
        if (text == null) params.remove("text");
        params.put("seq", seq);
        params.put("pieces", pieces);
        params.put("open", open);
        return params;
    }

    /** tasks.list for the drafts only (a call without `status` never returns them). */
    static Map<String, Object> draftList() {
        Map<String, Object> params = new LinkedHashMap<>();
        List<Object> status = new ArrayList<>();
        status.add("draft");
        params.put("status", status);
        return params;
    }

    /** tasks.delete's params. */
    static Map<String, Object> delete(String taskId) {
        Map<String, Object> params = new LinkedHashMap<>();
        params.put("id", taskId);
        return params;
    }

    /** The first task view of an answer {tasks:[…]}, or null. */
    static Map<?, ?> firstView(Object result) { return firstTask(result); }

    /** The task views of tasks.list's answer (a bare list, or {tasks:[…]}). */
    static List<Map<?, ?>> views(Object result) {
        List<Map<?, ?>> out = new ArrayList<>();
        Object list = result instanceof List ? result : result instanceof Map ? ((Map<?, ?>) result).get("tasks") : null;
        if (list instanceof List) for (Object one : (List<?>) list) if (one instanceof Map) out.add((Map<?, ?>) one);
        return out;
    }

    /** A view's ledger.draft = {clientId, seq, pieces, open}, or null. */
    static Map<?, ?> draftMeta(Map<?, ?> view) {
        Object ledger = view.get("ledger");
        Object draft = ledger instanceof Map ? ((Map<?, ?>) ledger).get("draft") : null;
        return draft instanceof Map ? (Map<?, ?>) draft : null;
    }

    /** The words with a note for the agent (BubbleLock's lock-screen note, TodoButton's missing screenshot) at the end of
     *  their last line, never a line of its own: tasks.addLine makes one to-do per non-empty line. No words: the note alone. */
    static String withNote(String words, String note) {
        String text = words == null ? "" : words.replaceAll("\\s+$", "");
        if (note == null || note.isEmpty()) return text;
        return text.isEmpty() ? note : text + " " + note;
    }

    /** True when a PC refused a call because it has no such method (a PC from before it: not_found "Unknown method."). */
    static boolean unknownMethod(String refusal) {
        return refusal != null && refusal.startsWith("Unknown method");
    }

    /** True when a PC refused the send only for not knowing `from` (a PC from before rebuild tasks P7: "Invalid parameter "params.from""). */
    static boolean olderPc(String refusal) {
        return refusal != null && refusal.contains("\"params.from\"");
    }

    /** The PC refused the call's files: ids of uploads it does not hold (they went up through another PC of the company). The
     *  phone still has the bytes, so it sends them up again, once – never a refused Send for that (Outbox). */
    static boolean unknownFile(String refusal) {
        return refusal != null && refusal.contains("\"attachments\"");
    }

    /** An older PC's refusal names one key it does not know: that key leaves `params`, and the call goes once more. */
    static boolean dropUnknown(Map<String, Object> params, String refusal) {
        if (refusal == null) return false;
        for (String key : new String[] { "from", "taskId", "seq" }) {
            if (refusal.contains("\"params." + key + "\"") && params.containsKey(key)) {
                params.remove(key);
                return true;
            }
        }
        return false;
    }

    /** The file ids the answer's tasks list: what the PC's task has. */
    static java.util.Set<String> fileIds(Object result) {
        java.util.Set<String> out = new java.util.HashSet<>();
        for (Map<?, ?> view : views(result)) {
            Object files = view.get("files");
            if (!(files instanceof List)) continue;
            for (Object one : (List<?>) files) if (one instanceof Map && ((Map<?, ?>) one).get("fileId") instanceof String) out.add((String) ((Map<?, ?>) one).get("fileId"));
        }
        return out;
    }

    /** Who got the task, as an agent id: its owner when that is an agent, else the assistant woken to sort it; null when neither. */
    static String receiverId(Object result) {
        Map<?, ?> task = firstTask(result);
        Object owner = task == null ? null : task.get("assigneeId");
        if (task != null && "agent".equals(task.get("assigneeKind")) && owner instanceof String && !((String) owner).isEmpty()) return (String) owner;
        return assistantId(result);
    }

    /** The first task's title, or null. */
    static String taskTitle(Object result) {
        Map<?, ?> task = firstTask(result);
        Object title = task == null ? null : task.get("title");
        return title instanceof String && !((String) title).trim().isEmpty() ? ((String) title).trim() : null;
    }

    private static Map<?, ?> firstTask(Object result) {
        Object tasks = result instanceof Map ? ((Map<?, ?>) result).get("tasks") : null;
        Object first = tasks instanceof List && !((List<?>) tasks).isEmpty() ? ((List<?>) tasks).get(0) : null;
        return first instanceof Map ? (Map<?, ?>) first : null;
    }

    /** How much of a task's title the toast shows. */
    static final int TITLE_MAX = 40;

    /** The toast after a send: ✓, the task (its title, cut to TITLE_MAX) and who got it – "✓ Aufgabe „…“ → Mia" / "✓ Task “…” → Mia". */
    static String sentLine(String title, String name, boolean german) {
        String what = title == null ? "" : title.length() <= TITLE_MAX ? title : title.substring(0, TITLE_MAX - 1).trim() + "…";
        String task = what.isEmpty() ? (german ? "Aufgabe" : "Task") : german ? "Aufgabe „" + what + "“" : "Task “" + what + "”";
        if (name != null && !name.isEmpty()) return "✓ " + task + " → " + name;
        return "✓ " + task + (german ? " angelegt" : " added");
    }

    /** The assistant that took the line (`assistantId` in the result), or null. */
    static String assistantId(Object result) {
        if (!(result instanceof Map)) return null;
        Object id = ((Map<?, ?>) result).get("assistantId");
        return id instanceof String && !((String) id).isEmpty() ? (String) id : null;
    }

    /** The lines of a Send the PC did not add (the result's `failed`). */
    static List<String> failedLines(Object result) {
        List<String> out = new ArrayList<>();
        Object failed = result instanceof Map ? ((Map<?, ?>) result).get("failed") : null;
        if (failed instanceof List) for (Object one : (List<?>) failed) if (one instanceof String && !((String) one).isEmpty()) out.add((String) one);
        return out;
    }

    /** True when the result shows no task came of the line: `failed` names titles and no `tasks` stand, or the answer is not a result at all. */
    static boolean allFailed(Object result) {
        if (!(result instanceof Map)) return true;
        Map<?, ?> map = (Map<?, ?>) result;
        Object tasks = map.get("tasks");
        Object failed = map.get("failed");
        boolean none = !(tasks instanceof List) || ((List<?>) tasks).isEmpty();
        return none && failed instanceof List && !((List<?>) failed).isEmpty();
    }

    /** The agent's name in agents.get's answer, or null. */
    static String agentName(Object agent) {
        if (!(agent instanceof Map)) return null;
        Object name = ((Map<?, ?>) agent).get("name");
        return name instanceof String && !((String) name).trim().isEmpty() ? ((String) name).trim() : null;
    }

    // ------------------------------------------------------------------ the call (BubbleCall, TodoButton.route)

    /** ui.state's lastConversationId, or null – since task_244tjyzf only the first seed of the phone's own target (BubbleTarget). */
    static String lastChatId(Object uiState) {
        if (!(uiState instanceof Map)) return null;
        Object id = ((Map<?, ?>) uiState).get("lastConversationId");
        return id instanceof String && !((String) id).isEmpty() ? (String) id : null;
    }

    /**
     * The target from chats.get's summary of `chatId`: {chatId, agentId} – the chat's lead agent, else its first agent
     * that has not left – or null when the summary is another chat, archived, or has no agent.
     */
    static String[] target(String chatId, Object summary) {
        if (chatId == null || !(summary instanceof Map)) return null;
        Map<?, ?> chat = (Map<?, ?>) summary;
        if (!chatId.equals(chat.get("id")) || chat.get("archivedAt") != null) return null;
        if (Boolean.TRUE.equals(chat.get("task"))) return null; // 04.12.2026: a task's room is no chat to send to (a stamp id looks like a chat's)
        Object members = chat.get("members");
        if (!(members instanceof List)) return null;
        String first = null;
        for (Object entry : (List<?>) members) {
            if (!(entry instanceof Map)) continue;
            Map<?, ?> member = (Map<?, ?>) entry;
            if (!"agent".equals(member.get("kind")) || member.get("leftAt") != null || !(member.get("memberId") instanceof String)) continue;
            String id = (String) member.get("memberId");
            if (id.isEmpty()) continue;
            if ("lead".equals(member.get("role"))) return new String[] { chatId, id };
            if (first == null) first = id;
        }
        return first == null ? null : new String[] { chatId, first };
    }

    /** messages.send's params for the silent line with a call's shots {fileId, name} that goes before the call. */
    static Map<String, Object> shotsLine(String chatId, List<String[]> attachments, String clientId) {
        Map<String, Object> params = new LinkedHashMap<>();
        params.put("conversationId", chatId);
        params.put("body", "");
        List<Map<String, Object>> files = new ArrayList<>();
        for (String[] file : attachments) {
            Map<String, Object> one = new LinkedHashMap<>();
            one.put("fileId", file[0]);
            one.put("name", file[1]);
            files.add(one);
        }
        if (!files.isEmpty()) params.put("attachments", files);
        if (clientId != null) params.put("clientId", "bubble:" + clientId);
        params.put("silent", true);
        return params;
    }

    /** The message id in messages.send's answer, or null (nothing stood in the chat). */
    static String messageId(Object result) {
        if (!(result instanceof Map)) return null;
        Object id = ((Map<?, ?>) result).get("id");
        return id instanceof String && !((String) id).isEmpty() ? (String) id : null;
    }
}
