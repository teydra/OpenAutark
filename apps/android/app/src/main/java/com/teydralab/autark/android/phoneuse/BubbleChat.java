// Owns: the frames the bubble (TodoButton) speaks to Autark. Einfach-Runde 29.11.2026: the bubble sends tasks through
// tasks.addLine, the Tasks line's own door (owner: what is typed or said in the bubble and sent is a TASK – exactly what
// typing it into the Tasks page's input line and pressing Send does, its screenshots attached like that line's + files):
// addLine builds the params {text, clientId, attachments?, from: "phone"} and assistantId/allFailed read the result {tasks,
// assistantId?, failed}. Rebuild tasks P7 (30.11.2026): `from` makes the phone the task's origin; the toast names the task and who got it (sentLine:
// its agent owner, else the assistant that sorts it – receiverId; the door's own default, none is picked here). What stays
// of the chat is only what the call in the bubble (BubbleCall, TodoButton.route) needs: the call's chat is the phone's own
// target (BubbleTarget, task_244tjyzf – ui.state's lastConversationId only seeds it once) and its agent, and one silent
// line with the draft's shots before a call (shotsLine). The head and the hold say where a send goes (destination). Each shot is named for the agent, which reads "[Image: <name>]" with the
// picture: SHOT. The attach menu's files (task_r0y9wcex) go with the same task after the shots, named for the agent too: a
// photo as PHOTO, a recording as "Audio recording, <length>.m4a" (sound, not words), a picked file by its own name.
// The words go whole: the phone keeps no length cap of its own (12.12.2026: an 8000 cap cut a 42,000-character dictation).
// The PC takes LINE_MAX characters in one line and refuses a longer one; such a text (more than an hour and a half of speech)
// goes as the attached file WHOLE, and the line is its beginning with a note that says so (19.12.2026: long). A refused send stays
// an entry of its own that waits, with its words (Outbox). Pure, so a host test pins it.
// Never: Android classes, or a chat line for a send from the to-do bubble – that is a task. The line written into the use
// bubble while an agent uses the phone is no chat line either: it is one phoneUse.line for the run that holds the phone.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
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

    /** The composer's photo, named for the agent like the shots (owner 24.11.2026, task_r0y9wcex). */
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
    static String destination(String name) {
        return ("To: ") + (name == null || name.isEmpty() ? "Autark" : name);
    }

    // ------------------------------------------------------------------ a send: tasks.addLine

    /** Where the bubble's line comes from (tasks.addLine `from`): the phone – the task's origin. */
    static final String FROM = "phone";

    /** What the bubble's head and the dot's hold say a send goes to (main 94892f5b): the person's Tasks, never a chat. */
    static String destination() {
        return "To: Your tasks";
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

    /** tasks.addLine's params: the person's words (whole), the post's client id, the uploaded files {fileId, name} on the first to-do, from the phone. */
    static Map<String, Object> addLine(String text, String clientId, List<String[]> attachments) { return addLine(text, clientId, attachments, null, null); }

    /** `spoken`: as chatLine's; the to-do's title follows the better words, too. `slotAt`: its time, as the person said it (epoch ms), or null. */
    static Map<String, Object> addLine(String text, String clientId, List<String[]> attachments, Object spoken, Object slotAt) {
        Map<String, Object> params = new LinkedHashMap<>();
        String words = text == null ? "" : text;
        params.put("text", words);
        params.put("clientId", clientId.length() > CLIENT_ID_MAX ? clientId.substring(0, CLIENT_ID_MAX) : clientId);
        putFiles(params, attachments);
        putSpoken(params, attachments, spoken);
        if (slotAt != null) params.put("slotAt", slotAt);
        params.put("from", FROM);
        return params;
    }

    private static void putFiles(Map<String, Object> params, List<String[]> attachments) {
        List<Map<String, Object>> files = new ArrayList<>();
        for (String[] file : attachments) {
            Map<String, Object> one = new LinkedHashMap<>();
            one.put("fileId", file[0]);
            if (file[1] != null) one.put("name", file[1]);
            files.add(one);
        }
        if (!files.isEmpty()) params.put("attachments", files);
    }

    /** messages.send's params: the person's words written into an opened row of the quick area (BubbleNow), for the chat they
     *  stand in; the PC answers a repeat of the client id with the first message, `via` tells the agent they came from the phone. */
    static Map<String, Object> chatLine(String chat, String text, String clientId, List<String[]> attachments) { return chatLine(chat, text, clientId, attachments, null); }

    /** `spoken` (2.1.114, spokenAt): which of the words were spoken with which attached recording – the PC's hearing model writes them anew. */
    static Map<String, Object> chatLine(String chat, String text, String clientId, List<String[]> attachments, Object spoken) {
        return chatLine(chat, text, clientId, attachments, spoken, null);
    }

    static Map<String, Object> chatLine(String chat, String text, String clientId, List<String[]> attachments, Object spoken, String chatRef) {
        return chatLine(chat, text, clientId, attachments, spoken, chatRef, null);
    }

    static Map<String, Object> chatLine(String chat, String text, String clientId, List<String[]> attachments, Object spoken, String chatRef, String roomPublished) {
        Map<String, Object> params = new LinkedHashMap<>();
        params.put("conversationId", chat);
        if (chatRef != null) params.put("chatRef", chatRef);
        if (roomPublished != null) params.put("roomPublished", roomPublished);
        params.put("body", text == null ? "" : text);
        params.put("clientId", clientId.length() > CLIENT_ID_MAX ? clientId.substring(0, CLIENT_ID_MAX) : clientId);
        putFiles(params, attachments);
        putSpoken(params, attachments, spoken);
        params.put("via", FROM);
        return params;
    }

    /** As shared/ids.ts newId('msg'): nine time digits and eight random ones. */
    static String messageId(long now) {
        String alphabet = "0123456789abcdefghjkmnpqrstvwxyz";
        StringBuilder id = new StringBuilder("msg_");
        for (int shift = 40; shift >= 0; shift -= 5) id.append(alphabet.charAt((int) (now >>> shift) & 31));
        long random = java.util.UUID.randomUUID().getLeastSignificantBits();
        for (int shift = 35; shift >= 0; shift -= 5) id.append(alphabet.charAt((int) (random >>> shift) & 31));
        return id.toString();
    }

    /** The spoken words with the ids their recordings got. */
    private static void putSpoken(Map<String, Object> params, List<String[]> attachments, Object spoken) {
        List<Object> takes = new ArrayList<>();
        for (Object one : spoken instanceof List ? (List<?>) spoken : new ArrayList<>()) {
            if (!(one instanceof Map)) continue;
            Map<?, ?> take = (Map<?, ?>) one;
            for (String[] file : attachments) {
                if (file[1] != null && file[1].equals(take.get("name"))) takes.add(Json.map("start", take.get("start"), "end", take.get("end"), "file", file[0]));
            }
        }
        if (!takes.isEmpty()) params.put("marks", Json.map("dictated", takes));
    }

    /** Where the words of the recording `name` stand in the line, for chatLine and addLine; null: they do not. */
    static Map<String, Object> spokenAt(String line, String words, String name) {
        int start = line == null ? -1 : line.indexOf(words);
        return start < 0 ? null : Json.map("name", name, "start", (long) start, "end", (long) (start + words.length()));
    }

    /** What the PC takes with one line (desktop shared/model/task-center.ts LINE_TEXT_MAX; tasks.addLine's attachments). */
    static final int LINE_MAX = 100_000;
    static final int FILES_MAX = 20;
    /** Room in the line for the notes to the agent (withNote). */
    private static final int NOTES = 2_000;
    /** A text too long for one line: the file it goes in whole, and how much of its beginning stands in the line. */
    static final String WHOLE = "The whole text.txt";
    private static final int BEGINNING = 4_000;
    static final String WHOLE_NOTE = "… (This is only the beginning. The whole text is in the attached file “" + WHOLE + "” – read all of it.)";
    /** The line of an entry that carries the files one line could not take (Outbox.putAll). */
    static final String MORE = "More of the recording that belongs to the task sent just before this one.";
    /** The same in a chat. */
    static final String MORE_HERE = "More of the recording that belongs to the line just before this one.";

    /** Whether the words are too long for one line. */
    static boolean tooLong(String words) { return words != null && words.length() > LINE_MAX - NOTES; }

    /** The line for words that are too long: their beginning, on one line (each line is a to-do of its own), and WHOLE_NOTE. */
    static String beginning(String words) {
        String start = words.trim();
        int cut = start.lastIndexOf(' ', BEGINNING);
        if (cut < BEGINNING / 2) cut = BEGINNING - (Character.isHighSurrogate(start.charAt(BEGINNING - 1)) ? 1 : 0);
        return start.substring(0, cut).replaceAll("\\s+", " ").trim() + WHOLE_NOTE;
    }

    /** The words with a note for the agent (BubbleLock's lock-screen note, TodoButton's missing screenshot) at the end of
     *  their last line, never a line of its own: tasks.addLine makes one to-do per non-empty line. No words: the note alone. */
    static String withNote(String words, String note) {
        String text = words == null ? "" : words.replaceAll("\\s+$", "");
        if (note == null || note.isEmpty()) return text;
        return text.isEmpty() ? note : text + " " + note;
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
    static String sentLine(String title, String name) {
        String what = title == null ? "" : title.length() <= TITLE_MAX ? title : title.substring(0, TITLE_MAX - 1).trim() + "…";
        String task = what.isEmpty() ? ("Task") : "Task “" + what + "”";
        if (name != null && !name.isEmpty()) return "✓ " + task + " → " + name;
        return "✓ " + task + (" added");
    }

    /** The assistant that took the line (`assistantId` in the result), or null. */
    static String assistantId(Object result) {
        if (!(result instanceof Map)) return null;
        Object id = ((Map<?, ?>) result).get("assistantId");
        return id instanceof String && !((String) id).isEmpty() ? (String) id : null;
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
}
