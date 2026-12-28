// Owns: what the bubble's quick area (TodoButton) shows of "what matters now" (C25, 19.12.2026): the PC's answer to tasks.now
// as rows – due to-dos and chats with unread lines, in the PC's order –, the words of each row, and an opened row's newest
// lines. A PC from before tasks.now and a colleague's phone (refused there) get the important chats instead (BubbleQuick).
// Pure, so a host test pins it. Never: Android classes, its own order, or words for a locked phone (only `waiting`).
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;

import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;

final class BubbleNow {
    private BubbleNow() {}

    /** At most this many rows are drawn; the PC has the most pressing first. */
    static final int MAX = 60;
    /** All to-dos and all chats, behind the two words under the list; drawn as the finger comes to them. */
    static final int ALL = 500;
    /** An opened row's newest lines. */
    static final int LINES = 12;
    /** How many messages are asked for it: silent and status lines among them are left out. */
    static final int PAGE = 40;
    /** One of these lines' length at most. */
    static final int TEXT_MAX = 700;

    /** One thing that is up: a to-do (its room has its id) or a chat. `people`: somebody besides the owner and the agents reads there. */
    static final class Row {
        final boolean task;
        final String id;
        final String title;
        final String words;
        final long at;
        final boolean late;
        final int unread;
        final boolean important;
        final boolean tick;
        final boolean people;
        /** It can wait (the PC's word): the first look leaves it out. */
        final boolean later;
        // null: not identified. Keep a line written here, but do not deliver it.
        final String chatRef;
        final String roomPublished;
        final long taskCreatedAt;
        Row(boolean task, String id, String title, String words, long at, boolean late, int unread, boolean important, boolean tick, boolean people, boolean later) {
            this(task, id, title, words, at, late, unread, important, tick, people, later, null, 0);
        }
        Row(boolean task, String id, String title, String words, long at, boolean late, int unread, boolean important, boolean tick, boolean people, boolean later,
                String chatRef, long taskCreatedAt) {
            this(task, id, title, words, at, late, unread, important, tick, people, later, chatRef, taskCreatedAt, null);
        }
        Row(boolean task, String id, String title, String words, long at, boolean late, int unread, boolean important, boolean tick, boolean people, boolean later,
                String chatRef, long taskCreatedAt, String roomPublished) {
            this.roomPublished = roomPublished;
            this.chatRef = chatRef;
            this.taskCreatedAt = taskCreatedAt;
            this.task = task;
            this.id = id;
            this.title = title;
            this.words = words;
            this.at = at;
            this.late = late;
            this.unread = unread;
            this.important = important;
            this.tick = tick;
            this.people = people || roomPublished != null;
            this.later = later;
        }

        boolean needsRoom() { return task && chatRef == null && taskCreatedAt > 0; }

        Row room(Object result) {
            if (!(result instanceof Map)) return null;
            Map<?, ?> room = (Map<?, ?>) result;
            String address = text(room.get("id")), ref = text(room.get("chatRef"));
            if (address.isEmpty() || ref.isEmpty()) return null;
            return new Row(task, address, title, words, at, late, unread, important, tick && address.equals(id), true, later, ref, 0, roomPublished);
        }

        /** A chat known only from chats.list: who reads there is not known, so `people` holds. */
        static Row chat(String id, String title, String words, int unread) {
            return chat(id, title, words, unread, null);
        }

        static Row chat(String id, String title, String words, int unread, String ref) {
            return chat(id, title, words, unread, ref, null);
        }

        static Row chat(String id, String title, String words, int unread, String ref, String roomPublished) {
            return new Row(false, id, title, words, 0, false, unread, true, false, true, false, ref, 0, roomPublished);
        }
    }

    /** One line of an opened row: its message, who wrote it (null: the owner), its words. */
    static final class Line {
        final String id;
        final String author;
        final String text;
        Line(String id, String author, String text) { this.id = id; this.author = author; this.text = text; }
    }

    /** tasks.now's answer as rows, in its order; an entry without an id is left out. */
    static List<Row> rows(Object answer) { return rows(answer, MAX); }

    static List<Row> rows(Object answer, int most) {
        List<Row> found = new ArrayList<>();
        Object list = answer instanceof Map ? ((Map<?, ?>) answer).get("rows") : null;
        if (!(list instanceof List)) return found;
        for (Object entry : (List<?>) list) {
            if (!(entry instanceof Map) || found.size() >= most) continue;
            Map<?, ?> row = (Map<?, ?>) entry;
            String id = text(row.get("id"));
            if (id.isEmpty()) continue;
            found.add(new Row("task".equals(row.get("kind")), id, text(row.get("title")), text(row.get("words")), number(row.get("at")), yes(row.get("late")),
                    (int) number(row.get("unread")), yes(row.get("important")), yes(row.get("tick")), yes(row.get("people")), yes(row.get("later")), reference(row), number(row.get("taskCreatedAt")), published(row)));
        }
        return found;
    }

    /** What the first look shows: only what matters now (Stanislaus, 20.12.2026: "einfach nur wichtige Dinge"). */
    static List<Row> up(List<Row> rows) {
        List<Row> found = new ArrayList<>();
        for (Row row : rows) if (!row.later) found.add(row);
        return found;
    }

    /** The to-dos among `rows`, in their order. */
    static List<Row> todos(List<Row> rows) {
        List<Row> found = new ArrayList<>();
        for (Row row : rows) if (row.task) found.add(row);
        return found;
    }

    /** The word under the list that opens all chats, with how many new lines the first look left out there. */
    static String chatsWord(List<Row> rows) {
        int fresh = 0;
        for (Row row : rows) if (row.later && !row.task) fresh += row.unread;
        return fresh == 0 ? "Chats" : "Chats · " + fresh + " new";
    }

    /** chats.list as rows, the newest first, those already read too: no archived one, no to-do's room, none of Autark's own. */
    static List<Row> chats(Object list) {
        List<Map<?, ?>> found = new ArrayList<>();
        if (list instanceof List) for (Object entry : (List<?>) list) {
            if (entry instanceof Map && BubbleTarget.shown((Map<?, ?>) entry)) found.add((Map<?, ?>) entry);
        }
        found.sort((a, b) -> Long.compare(BubbleTarget.newest(b), BubbleTarget.newest(a)));
        List<Row> rows = new ArrayList<>();
        for (Map<?, ?> chat : found) {
            if (rows.size() >= ALL) break;
            String name = BubbleTarget.name(chat);
            Object last = chat.get("last");
            List<Line> words = last instanceof Map ? lines(java.util.Collections.singletonList(last)) : java.util.Collections.emptyList();
            rows.add(new Row(false, text(chat.get("id")), name == null ? "" : name, words.isEmpty() ? "" : words.get(0).text, 0, false,
                    (int) number(chat.get("unread")), yes(chat.get("importantUnread")), false, BubbleTarget.peopleIn(chat), false, reference(chat), 0, published(chat)));
        }
        return rows;
    }

    /** Whether the AI chose the order. */
    static boolean ranked(Object answer) { return answer instanceof Map && yes(((Map<?, ?>) answer).get("ranked")); }

    /** A refusal of tasks.now that says: ask the way from before it. */
    static boolean older(String code) { return "not_found".equals(code) || "forbidden".equals(code); }

    /** The small line above a row: a chat's name, or when a to-do is due; and how much is new there. */
    static String top(Row row, long now, ZoneId zone) {
        StringBuilder line = new StringBuilder();
        if (row.task) line.append(row.late ? "Overdue" : row.at > 0 ? due(row.at, now, zone) : "To-do");
        else line.append(name(row));
        if (row.important) line.append(" · important");
        if (row.unread > 0) line.append(" · ").append(row.unread).append(" new");
        return line.toString();
    }

    private static String due(long at, long now, ZoneId zone) {
        Instant then = Instant.ofEpochMilli(at);
        boolean today = then.atZone(zone).toLocalDate().equals(Instant.ofEpochMilli(now).atZone(zone).toLocalDate());
        return DateTimeFormatter.ofPattern(today ? "'Today' HH:mm" : "d MMM HH:mm", Locale.ENGLISH).withZone(zone).format(then);
    }

    /** A row's words: a chat's newest line; a to-do's title and, below it, what is said about it. */
    static String body(Row row) {
        if (!row.task) return row.words;
        return row.words.isEmpty() ? row.title : row.title + "\n" + row.words;
    }

    /** The small line above a row in its own list: "To-do" says nothing among to-dos. */
    static String topInList(Row row, long now, ZoneId zone) {
        String line = top(row, now, zone);
        return !row.task ? line : line.equals("To-do") ? "" : line.startsWith("To-do · ") ? line.substring("To-do · ".length()) : line;
    }

    static final String NOTHING = "Nothing is up right now.";

    /** Whether the list is read once more as the way to the PC changed: it stands open with a problem and the PC can be reached. An open row asks by itself. */
    static boolean again(String problem, boolean reachable, boolean open, boolean row) { return problem != null && reachable && open && !row; }

    /** messages.list's answer (oldest first): the newest lines people and agents wrote – no silent, status or unfinished one. */
    static List<Line> lines(Object messages) {
        List<Line> found = new ArrayList<>();
        if (!(messages instanceof List)) return found;
        for (Object entry : (List<?>) messages) {
            if (!(entry instanceof Map)) continue;
            Map<?, ?> message = (Map<?, ?>) entry;
            if (yes(message.get("silent")) || "status".equals(message.get("kind")) || "streaming".equals(message.get("state"))) continue;
            String words = plain(message.get("body") instanceof String ? (String) message.get("body") : "");
            Object files = message.get("attachments");
            int count = files instanceof List ? ((List<?>) files).size() : 0;
            if (count > 0) words = (words.isEmpty() ? "" : words + "\n") + (count == 1 ? "1 file" : count + " files");
            if (words.isEmpty()) continue;
            found.add(new Line(text(message.get("id")), "human".equals(message.get("authorId")) ? null : text(message.get("authorId")), words));
        }
        return found.size() > LINES ? new ArrayList<>(found.subList(found.size() - LINES, found.size())) : found;
    }

    /** A message's words for a small area: no blocks, no Markdown marks, its own line breaks; a long one cut at the end. */
    static String plain(String body) {
        String text = body.replaceAll("(?s)```.*?(```|$)", " ");
        text = text.replaceAll("!?\\[([^\\]]*)\\]\\([^)]*\\)", "$1");
        text = text.replaceAll("(?m)^\\s{0,3}(#{1,6}|>)\\s+", "").replaceAll("(?m)^(\\s{0,6})[-*+]\\s+", "$1• ");
        text = text.replaceAll("[*_`~]{1,3}(\\S)", "$1").replaceAll("(\\S)[*`~]{1,3}", "$1");
        text = text.replaceAll("[ \\t]+", " ").replaceAll(" ?\\n ?", "\n").replaceAll("\\n{3,}", "\n\n").trim();
        return text.length() <= TEXT_MAX ? text : text.substring(0, TEXT_MAX - 1).trim() + "…";
    }

    /** What a row is called where its name stands alone (the head, the way back, a refused line). */
    static String name(Row row) {
        return row.roomPublished == null ? title(row) : "Company · " + title(row);
    }

    static String title(Row row) {
        return !row.title.isEmpty() ? row.title : row.task ? "To-do" : "Chat";
    }

    /** Whether two reads of a row say the same (nothing to draw again). */
    static boolean same(List<Line> one, List<Line> other) {
        if (one == null || other == null || one.size() != other.size()) return one == other;
        for (int i = 0; i < one.size(); i++) {
            Line a = one.get(i), b = other.get(i);
            if (!a.id.equals(b.id) || !Objects.equals(a.author, b.author) || !a.text.equals(b.text)) return false;
        }
        return true;
    }

    /** Where an entry written into an opened row goes (Outbox kind "chat"): its chat, whether that is a to-do's room, its name. */
    static Map<String, Object> to(Row row) {
        Map<String, Object> fields = row.task ? Json.map("chat", row.id, "name", name(row), "task", true) : Json.map("chat", row.id, "name", name(row));
        if (row.roomPublished != null) fields.put("roomPublished", row.roomPublished);
        return target(fields, row.chatRef);
    }

    /** Snapshot only the audience shown in this list. Never take it from a later lookup of the same chat. */
    static String published(Map<?, ?> row) {
        Object settings = row.get("settings");
        Object value = (settings instanceof Map ? (Map<?, ?>) settings : row).get("roomPublished");
        return value instanceof String && !((String) value).isEmpty() ? (String) value : null;
    }

    static String reference(Map<?, ?> live) {
        String ref = text(live.get("chatRef"));
        return ref.isEmpty() ? null : ref;
    }

    static Map<String, Object> target(Map<String, Object> params, String ref) {
        if (ref != null && !ref.isEmpty()) params.put("chatRef", ref);
        return params;
    }

    private static String text(Object value) { return value instanceof String ? ((String) value).trim() : ""; }

    private static long number(Object value) { return value instanceof Number ? ((Number) value).longValue() : 0; }

    private static boolean yes(Object value) { return Boolean.TRUE.equals(value); }
}
