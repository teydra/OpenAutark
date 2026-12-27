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
// 10.12.2026 (S9): a chat goes by the name the app's chat list gives it – the PC sends it (name) –, never by its id, and
// the panel says whom Call rings under the button (callLine).
// Pure, so a host test pins it. Never: Android classes.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.PhoneRoutes;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;

public final class BubbleTarget {
    private BubbleTarget() {}

    /** The SharedPreferences file the bubble keeps its state in (TodoButton's `place`). */
    public static final String PREFS = "todo_button";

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
        String id = idKey(device), name = nameKey(device), auto = autoKey(device);
        if (id == null || keys == null || (others != null && others.contains(device))) return out;
        for (String key : keys) if (id.equals(key) || name.equals(key) || auto.equals(key)) out.add(key);
        return out;
    }

    // Auto call (CEO 15.12.2026, chat #83: "Call" rang only the head's chat). In Auto – the default – the words already in the
    // draft pick whom the call goes to: the PC's calls.auto chooses among the person's 1:1s, groups and running meetings
    // (a name said, else its router) and posts the words there; the call then opens in that chat. Without words, or when the
    // PC picks none, the call goes to the head's chat as before. Picking a chat in the chooser turns Auto off (always that chat).

    /** The chooser's row that turns Auto on. */
    static final String AUTO_ROW = "Auto – whom you say";

    /** The key of the Auto choice (a boolean, absent = on) for the company paired as `deviceId`, or null without one. */
    public static String autoKey(String deviceId) {
        return deviceId == null || deviceId.isEmpty() ? null : "call_auto." + deviceId;
    }

    /** Whether a tap on Call asks the PC whom to call first: in Auto, with words in the draft. */
    static boolean asksAuto(boolean auto, String words) {
        return auto && words != null && !words.trim().isEmpty();
    }

    // Stanislaus, 20.12.2026: a tap on Call with nothing written listens first, the chooser under it; the first words say whom
    // (calls.auto, as above), a row tapped says it by hand, and the call opens. Nothing said: the head's chat, as before.
    // A chooser touched meanwhile means picking by hand: then silence calls nobody, and a list left alone folds away.
    static final long CALL_QUIET_MS = 1_500, CALL_SILENT_MS = 6_000, CALL_LONGEST_MS = 15_000, CALL_CHOOSING_MS = 30_000;

    /** Whether a tap on Call listens for whom first: Auto on, nothing written yet, and no other take on the microphone. */
    static boolean listensFirst(boolean auto, String words, boolean micBusy) {
        return auto && (words == null || words.trim().isEmpty()) && !micBusy;
    }

    /** Whether the call's words are all there at `now` (elapsedRealtime; `spokeAt` 0: not a word yet; `touched` 0: the
     *  chooser was not touched): a short quiet after speaking, a long silence from the start, or a long speech. */
    static boolean callHeard(long since, long touched, long spokeAt, long now) {
        if (spokeAt <= 0) return touched <= 0 && now - since >= CALL_SILENT_MS;
        return now - spokeAt >= CALL_QUIET_MS || now - since >= CALL_LONGEST_MS;
    }

    /** Whether the person looked through the chooser, said nothing and has left it alone since. */
    static boolean callLeft(long touched, long spokeAt, long now) {
        return touched > 0 && spokeAt <= 0 && now - touched >= CALL_CHOOSING_MS;
    }

    /** A pick keeps its route across unlock and microphone permission. Only a null answer means no pick. */
    static final class AutoPick {
        final String id, name, route;
        AutoPick(String id, String name, String route) { this.id = id; this.name = name; this.route = route; }
    }
    static final AutoPick REFUSED = new AutoPick(null, null, null);

    static AutoPick autoPick(Object answer) {
        if (answer == null) return null;
        if (!(answer instanceof Map)) return REFUSED;
        Map<?, ?> picked = (Map<?, ?>) answer;
        Object id = picked.get("conversationId"), name = picked.get("name"), ref = picked.get("chatRef");
        if (!(id instanceof String) || (picked.containsKey("chatRef") && !(ref instanceof String))) return REFUSED;
        String route = PhoneRoutes.spoken((String) id, (String) ref);
        if (route == null) return REFUSED;
        String title = name instanceof String ? ((String) name).trim() : "";
        return new AutoPick((String) id, title.isEmpty() ? null : title, route);
    }

    /** Whether Call asks back instead of ringing the head's chat: the words were said to it, and they fit nobody it knows. */
    static boolean asksBack(boolean spoken, AutoPick pick) {
        return spoken && pick == null;
    }

    /** The line of that question, with what was understood – a name heard wrong shows. */
    static String whom(String words) {
        String said = words == null ? "" : words.trim();
        if (said.length() > 60) said = said.substring(0, 59).trim() + "…";
        return said.isEmpty() ? "Whom do you mean?" : "“" + said + "” – whom do you mean?";
    }

    /** What the panel's line says of its own call (the dot has its ring for it), or null without one. */
    static String callSays(DotCall.Dot state, String name) {
        if (state == null || state == DotCall.Dot.NONE) return null;
        String who = name == null ? "" : name.trim();
        if (state == DotCall.Dot.LIVE) return who.isEmpty() ? "In a call" : "In a call with " + who;
        return who.isEmpty() ? "Calling…" : "Calling " + who + "…";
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
    static String label(String chatId, String title) {
        if (chatId == null) return "To: choose a chat";
        String name = title == null || title.trim().isEmpty() ? "…" : title.trim();
        return ("To: ") + name;
    }

    /**
     * Why a call cannot start in the head's chat, or null. Only a missing or gone chat stops it: the chat's title is for the
     * label and never a condition (9.12.2026: a title that did not come left "still loading" under the call button for good;
     * the call itself needs the chat's id only).
     */
    static String callProblem(String chatId, boolean gone) {
        if (chatId == null) return "No chat for the call yet – pick it here.";
        if (gone) return "The chat for the call is gone – pick another.";
        return null;
    }

    /** Whether a tap on Call asks for the PC's last chat first and goes on with it: only while the head has no chat and none is gone (never a dead end on "no chat yet"). */
    static boolean seekFirst(String chatId, boolean gone) {
        return chatId == null && !gone;
    }

    /** What a screen reader says for the head. */
    static String says(String chatId, String title) {
        return label(chatId, title) + (" – tap to change");
    }

    /**
     * The chat a send goes to: the pinned one (what the head showed when Send was tapped or the hold began) with its agent
     * {chatId, agentId}, when chats.get's summary still is that chat, not archived and with an agent – else null and
     * nothing goes out. Whatever the target is now does not count.
     */
    static String[] sendTo(String pinned, Object summary) {
        return BubbleChat.target(pinned, summary);
    }

    /**
     * What the app's chat list calls the chat of a chats.list or chats.get summary: the PC's `displayTitle`. An older PC
     * sends none – then the chat's own title. Null while nothing names it (never the id).
     */
    static String name(Object summary) {
        if (!(summary instanceof Map)) return null;
        for (String key : new String[] { "displayTitle", "title" }) {
            Object value = ((Map<?, ?>) summary).get(key);
            if (value instanceof String && !((String) value).trim().isEmpty()) return ((String) value).trim();
        }
        return null;
    }

    /** The call button's own words (its content description): whom a tap on it rings (`name` null: not known). */
    static String calls(String chatId, boolean gone, String name) {
        String line = callLine(chatId, gone, name);
        if (line != null) return line;
        return chatId == null || gone ? "Choose chat for call" : "Call";
    }

    /** The line under the call button, "Call <name>"; null (no line) while no chat or no name is known (offline it said a bare "Call"). */
    static String callLine(String chatId, boolean gone, String name) {
        return chatId == null || gone || name == null || name.trim().isEmpty() ? null : "Call " + name;
    }

    /** The same line in Auto: the call goes where the words say, else to the head's chat. */
    static String callLine(boolean auto, String chatId, boolean gone, String name) {
        if (!auto) return callLine(chatId, gone, name);
        String head = callLine(chatId, gone, name);
        return head == null ? "Call: say whom" : "Call: say whom, or " + name.trim();
    }

    /** chats.list's chats Call can go to, every one of them (Stanislaus, 20.12.2026: "welche Agenten gibt es, welche Chaträume"), newest first; {id, name()}. */
    static List<String[]> pickable(Object list) {
        List<Map<?, ?>> found = new ArrayList<>();
        if (list instanceof List) {
            for (Object entry : (List<?>) list) {
                if (entry instanceof Map && callable(((Map<?, ?>) entry).get("id"), entry) && own((Map<?, ?>) entry)) found.add((Map<?, ?>) entry);
            }
        }
        found.sort((a, b) -> Long.compare(newest(b), newest(a)));
        List<String[]> rows = new ArrayList<>();
        for (Map<?, ?> chat : found) rows.add(new String[] { (String) chat.get("id"), name(chat) });
        return rows;
    }

    /** Whether Call can go to `chatId`, by its summary: a chat of the list with somebody in it – an agent or a person – or a meeting room, which people join. */
    static boolean callable(Object chatId, Object summary) {
        if (chatId == null || !(summary instanceof Map)) return false;
        Map<?, ?> chat = (Map<?, ?>) summary;
        if (!chatId.equals(chat.get("id")) || !shown(chat)) return false;
        return setting(chat, "room") || BubbleChat.target((String) chatId, chat) != null || peopleIn(chat);
    }

    /** Whether it is the person's own chat or a room, as in the app – not the agents' talk among themselves (shared/text/chat-sections.ts). */
    private static boolean own(Map<?, ?> chat) {
        if (setting(chat, "room")) return true;
        if (setting(chat, "hiddenFromList")) return false;
        Object members = chat.get("members");
        if (!(members instanceof List)) return false;
        for (Object entry : (List<?>) members) {
            if (entry instanceof Map && "human".equals(((Map<?, ?>) entry).get("kind")) && ((Map<?, ?>) entry).get("leftAt") == null) return true;
        }
        return false;
    }

    /** Whether the app's chat list has it: not archived, not a task's room (04.12.2026: a stamped one carries task: true), not one of Autark's own. */
    static boolean shown(Map<?, ?> chat) {
        Object id = chat.get("id");
        return id instanceof String && !((String) id).isEmpty() && !((String) id).startsWith("task_") && !Boolean.TRUE.equals(chat.get("task"))
                && chat.get("archivedAt") == null && !setting(chat, "system");
    }

    /** Whether somebody besides the owner and the agents is in it. */
    static boolean peopleIn(Map<?, ?> chat) {
        Object members = chat.get("members");
        if (!(members instanceof List)) return false;
        for (Object entry : (List<?>) members) {
            if (!(entry instanceof Map)) continue;
            Map<?, ?> member = (Map<?, ?>) entry;
            if (!"agent".equals(member.get("kind")) && !"human".equals(member.get("memberId")) && member.get("leftAt") == null) return true;
        }
        return false;
    }

    private static boolean setting(Map<?, ?> chat, String key) {
        Object settings = chat.get("settings");
        return settings instanceof Map && Boolean.TRUE.equals(((Map<?, ?>) settings).get(key));
    }

    /** When a chat's newest line came, else when it changed last. */
    static long newest(Map<?, ?> chat) {
        Object line = chat.get("lastMessageAt"), changed = chat.get("updatedAt");
        return line instanceof Number ? ((Number) line).longValue() : changed instanceof Number ? ((Number) changed).longValue() : 0;
    }
}
