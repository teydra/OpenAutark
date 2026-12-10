// Owns: whom a line from the bubble goes to (Mika, S9 1.12.2026, task_244tjyzf: the bubble named no recipient, and its
// target was ui.lastConversationId – shared by the PC and the phone, moved by the PC unseen and not by opening a chat on
// the phone). The phone keeps its own target per paired company (SharedPreferences "todo_button": "target.<deviceId>"
// and the chat's name as last seen): the chat last opened in the Autark app on this phone (its page address
// #/chat/<id>, MainActivity), or the one picked in the bubble's head. Only while the phone has none does the PC's last
// chat (ui.state) seed it, and the seed is then kept here – nothing the PC does later moves it. The head shows the
// recipient before any send and a tap on it changes it; a draft (words, shots, files) keeps the recipient it was shown
// with; a send goes only to the chat the head showed when Send was tapped or the hold began – never to a newer target –
// and a chat that is gone, archived or without an agent sends nothing (no other chat is guessed).
// 04.12.2026: a task's room may have a stamp id now, so the id alone no longer tells it from a chat: the list and the summary
// say it (`task: true`) – pickable and BubbleChat.target skip those; openedChat keeps skipping old task_ ids (a stamp opened
// from a page address is taken as a chat; target() then refuses it when the summary says task).
// 10.12.2026 (S9): a chat goes by the name the app's chat list gives it – a 1:1 by its agent's –, never by its id, and the
// panel says whom Call rings under the button (calls).
// Pure, so a host test pins it. Never: Android classes.
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;

public final class BubbleTarget {
    private BubbleTarget() {}

    /** The SharedPreferences file the bubble keeps its state in (TodoButton's `place`). */
    public static final String PREFS = "todo_button";
    /** How many chats the head's chooser lists. */
    static final int PICK_MAX = 8;

    /** The key of the phone's target chat for the company paired as `deviceId`, or null without one. */
    public static String idKey(String deviceId) {
        return deviceId == null || deviceId.isEmpty() ? null : "target." + deviceId;
    }

    /** The key of that chat's name as last seen (the line by Call shows it at once). */
    public static String nameKey(String deviceId) {
        return deviceId == null || deviceId.isEmpty() ? null : "target_name." + deviceId;
    }

    /** Whether a key of PREFS is one of these targets (any company's). */
    public static boolean isTargetKey(String key) {
        return key != null && (key.startsWith("target.") || key.startsWith("target_name."));
    }

    /**
     * The keys of `keys` (PREFS) a Forget of the company paired as `device` drops: that company's target and its title, and
     * nothing of another company (N5, 4.12.2026: a Forget used to drop every company's target). `others` are the device ids of
     * the companies that stay paired; a device id one of them shares keeps its keys. Without a device id nothing goes.
     */
    public static List<String> forgetKeys(Collection<String> keys, String device, Collection<String> others) {
        List<String> out = new ArrayList<>();
        String id = idKey(device), name = nameKey(device);
        if (id == null || keys == null || (others != null && others.contains(device))) return out;
        for (String key : keys) if (id.equals(key) || name.equals(key)) out.add(key);
        return out;
    }

    /** The chat a page address shows (#/chat/<id>, a query left out), or null: any other place, or a task's own thread (task_…). */
    public static String openedChat(String url) {
        int at = url == null ? -1 : url.indexOf('#');
        if (at < 0) return null;
        String hash = url.substring(at);
        int query = hash.indexOf('?');
        if (query >= 0) hash = hash.substring(0, query);
        if (!hash.matches("#/chat/[A-Za-z0-9._~-]{1,200}")) return null;
        String id = hash.substring("#/chat/".length());
        return id.startsWith("task_") ? null : id;
    }

    /**
     * The chat the head shows now: the one already shown while a draft is there (a draft stays with its recipient), else the
     * phone's own target, else the PC's last chat as a seed (only while the phone has none); null when there is nothing.
     */
    static String head(String shown, boolean draftEmpty, String phone, String pcSeed) {
        if (shown != null && !draftEmpty) return shown;
        if (phone != null && !phone.isEmpty()) return phone;
        return pcSeed != null && !pcSeed.isEmpty() ? pcSeed : null;
    }

    /** Whether the PC's last chat may be asked for at all: only while the phone has no target of its own. */
    static boolean needsSeed(String phone) {
        return phone == null || phone.isEmpty();
    }

    /** The head's words for chat `title` (null: not known yet, or no chat). */
    static String label(String chatId, String title, boolean german) {
        if (chatId == null) return german ? "An: Chat wählen" : "To: choose a chat";
        String name = title == null || title.trim().isEmpty() ? "…" : title.trim();
        return (german ? "An: " : "To: ") + name;
    }

    /**
     * Why a call cannot start in the head's chat, or null. Only a missing or gone chat stops it: the chat's title is for the
     * label and never a condition (9.12.2026: a title that did not come left "still loading" under the call button for good;
     * the call itself needs the chat's id only).
     */
    static String callProblem(String chatId, boolean gone, boolean german) {
        if (chatId == null) return german ? "Noch kein Chat für den Anruf – wähle ihn hier." : "No chat for the call yet – pick it here.";
        if (gone) return german ? "Der Chat für den Anruf ist nicht mehr da – wähle einen anderen." : "The chat for the call is gone – pick another.";
        return null;
    }

    /** Whether a tap on Call asks for the PC's last chat first and goes on with it: only while the head has no chat and none is gone (never a dead end on "no chat yet"). */
    static boolean seekFirst(String chatId, boolean gone) {
        return chatId == null && !gone;
    }

    /** What a screen reader says for the head. */
    static String says(String chatId, String title, boolean german) {
        return label(chatId, title, german) + (german ? " – tippen zum Wechseln" : " – tap to change");
    }

    /**
     * The chat a send goes to: the pinned one (what the head showed when Send was tapped or the hold began) with its agent
     * {chatId, agentId}, when chats.get's summary still is that chat, not archived and with an agent – else null and
     * nothing goes out. Whatever the target is now does not count.
     */
    static String[] sendTo(String pinned, Object summary) {
        return BubbleChat.target(pinned, summary);
    }

    /** A summary's title, or null. */
    static String title(Object summary) {
        if (!(summary instanceof Map)) return null;
        Object title = ((Map<?, ?>) summary).get("title");
        return title instanceof String && !((String) title).trim().isEmpty() ? ((String) title).trim() : null;
    }

    /**
     * A chats.list or chats.get summary as {id, title, partner}, what name() puts together: partner is the agent the person
     * has the chat with alone (else null), title the chat's own words (null for none, and for the default 1:1, which the app
     * names by its agent only). Null without an id.
     */
    static String[] row(Object summary) {
        if (!(summary instanceof Map)) return null;
        Map<?, ?> chat = (Map<?, ?>) summary;
        Object id = chat.get("id");
        if (!(id instanceof String)) return null;
        List<Map<?, ?>> others = new ArrayList<>(); // the active members besides the person ('human' is always the caller)
        Object members = chat.get("members");
        if (members instanceof List) {
            for (Object entry : (List<?>) members) {
                if (!(entry instanceof Map)) continue;
                Map<?, ?> member = (Map<?, ?>) entry;
                if (member.get("leftAt") == null && !"human".equals(member.get("memberId"))) others.add(member);
            }
        }
        String partner = others.size() == 1 && "agent".equals(others.get(0).get("kind")) && others.get(0).get("memberId") instanceof String
                ? (String) others.get(0).get("memberId") : null;
        Object settings = chat.get("settings");
        boolean direct = partner != null && settings instanceof Map && Boolean.TRUE.equals(((Map<?, ?>) settings).get("direct"));
        return new String[] { (String) id, direct ? null : title(summary), partner };
    }

    /**
     * What the app's chat list calls the chat of `row` (shared/text/chat-names.ts displayTitle), `agent` being its partner's
     * name (null: no partner, or not known yet): the agent of a 1:1, "agent · title" when it has words of its own, a room's
     * title; null while nothing names it.
     */
    static String name(String[] row, String agent) {
        if (agent == null) return row[1];
        return row[1] == null || row[1].equals(agent) ? agent : agent + " · " + row[1];
    }

    /** The words by the call button: whom a tap on it rings (`name` null: not known yet). */
    static String calls(String chatId, boolean gone, String name) {
        if (chatId == null || gone) return "Choose chat for call";
        return name == null ? "Call" : "Call " + name;
    }

    /** chats.list's chats a person can pick in the head: with an agent, not archived, no task thread, newest first; row()s, at most `max`. */
    static List<String[]> pickable(Object list, int max) {
        List<Map<?, ?>> found = new ArrayList<>();
        if (list instanceof List) {
            for (Object entry : (List<?>) list) {
                if (!(entry instanceof Map)) continue;
                Map<?, ?> chat = (Map<?, ?>) entry;
                Object id = chat.get("id");
                if (!(id instanceof String) || ((String) id).startsWith("task_") || Boolean.TRUE.equals(chat.get("task"))) continue; // 04.12.2026: a stamped task room carries task: true
                if (BubbleChat.target((String) id, chat) == null) continue;
                found.add(chat);
            }
        }
        found.sort((a, b) -> Double.compare(number(b.get("lastMessageAt"), b.get("updatedAt")), number(a.get("lastMessageAt"), a.get("updatedAt"))));
        List<String[]> rows = new ArrayList<>();
        for (Map<?, ?> chat : found) {
            if (rows.size() >= max) break;
            rows.add(row(chat));
        }
        return rows;
    }

    private static double number(Object first, Object second) {
        if (first instanceof Number) return ((Number) first).doubleValue();
        return second instanceof Number ? ((Number) second).doubleValue() : 0;
    }
}
