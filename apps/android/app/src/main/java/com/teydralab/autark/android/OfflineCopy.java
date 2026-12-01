// Owns: the rules of the phone's offline copy of recent messages (FCMX0UP4) as plain data, so a
// host test checks them: the copy belongs to one company and one account ({company, account, chats}); at most CHATS chats
// (the ones opened last) with at most LINES lines each, and of a line only id, conversationId, seq, authorId, authorKind,
// kind (text or answer), body (masked by the page before, at most BODY_CHARS), createdAt and editedAt – no attachments,
// meta, run or task; V6: a chat shows for MAX_AGE_MS after its last load the PC confirmed (loadedAt – a write from the copy
// never moves it), a loadedAt after now counts as expired, and a clock behind the highest time seen expires the whole copy.
// Never: depends on Android (OfflineVault encrypts and stores it), masks text, or decides whether the company allows it.
package com.teydralab.autark.android;

import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

final class OfflineCopy {
    private OfflineCopy() {}

    /** At most this many chats – the ones opened last. */
    static final int CHATS = 10;
    /** At most this many lines per chat – the newest. */
    static final int LINES = 20;
    /** V6: a chat shows this long after the last load the PC confirmed. */
    static final long MAX_AGE_MS = 24L * 60 * 60 * 1000;
    /** A longer text is cut (the page masked it before). */
    static final int BODY_CHARS = 8_000;
    private static final int ID_CHARS = 120;
    private static final Set<String> KINDS = new HashSet<>(Arrays.asList("text", "answer"));
    private static final Set<String> AUTHORS = new HashSet<>(Arrays.asList("human", "agent", "system", "external"));

    /** True when `copy` is this company's and this account's (BEFUND 21.11.: the owner of a copy is checked on reading). */
    static boolean owns(Map<String, Object> copy, String company, String account) {
        return copy != null && company != null && account != null && company.equals(Json.str(copy, "company")) && account.equals(Json.str(copy, "account"));
    }

    /** V6: the clock stands before the highest time seen – the copy counts as expired. */
    static boolean clockBack(long now, long highestSeen) { return now < highestSeen; }

    /**
     * The copy after the page's write: `chats` ({id, openedAt, loadedAt, lines}) replace those chats whole (A: no merging
     * with what was kept), chats not named in `keep` go, then the CHATS opened last stay. `stored` that is not this
     * company's and account's is not carried over.
     */
    static Map<String, Object> put(Map<String, Object> stored, String company, String account, List<?> chats, List<?> keep, long now) {
        Map<String, Map<String, Object>> byId = new LinkedHashMap<>();
        if (owns(stored, company, account)) for (Map<String, Object> chat : chats(stored)) byId.put(Json.str(chat, "id"), chat);
        if (chats != null) for (Object raw : chats) {
            Map<String, Object> chat = chat(raw, now);
            if (chat != null) byId.put(Json.str(chat, "id"), chat);
        }
        Set<String> kept = new HashSet<>();
        if (keep != null) for (Object id : keep) if (id instanceof String) kept.add((String) id);
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> chat : byId.values()) if (kept.contains(Json.str(chat, "id"))) out.add(chat);
        out.sort((a, b) -> Long.compare(Json.num(b, "openedAt", 0), Json.num(a, "openedAt", 0)));
        Map<String, Object> copy = Json.map("company", company, "account", account);
        copy.put("chats", new ArrayList<Object>(out.subList(0, Math.min(CHATS, out.size()))));
        return copy;
    }

    /** The copy without one chat (deleted on the PC, refused, gone from the list). */
    static Map<String, Object> without(Map<String, Object> stored, String chatId) {
        List<Object> out = new ArrayList<>();
        for (Map<String, Object> chat : chats(stored)) if (!chatId.equals(Json.str(chat, "id"))) out.add(chat);
        Map<String, Object> copy = Json.map("company", Json.str(stored, "company"), "account", Json.str(stored, "account"));
        copy.put("chats", out);
        return copy;
    }

    /** V6: the chats that may still show at `now` – within MAX_AGE_MS of their last confirmed load, none loaded "later" than now. */
    static List<Map<String, Object>> visible(Map<String, Object> stored, long now) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> chat : chats(stored)) {
            long loaded = Json.num(chat, "loadedAt", -1);
            if (loaded >= 0 && loaded <= now && now - loaded <= MAX_AGE_MS) out.add(chat);
        }
        return out;
    }

    /** The copy with only what may still show (written back at a start and with every write: expired chats leave the phone). */
    static Map<String, Object> fresh(Map<String, Object> stored, long now) {
        Map<String, Object> copy = Json.map("company", Json.str(stored, "company"), "account", Json.str(stored, "account"));
        copy.put("chats", new ArrayList<Object>(visible(stored, now)));
        return copy;
    }

    @SuppressWarnings("unchecked")
    static List<Map<String, Object>> chats(Map<String, Object> stored) {
        Object list = stored == null ? null : stored.get("chats");
        if (!(list instanceof List)) return Collections.emptyList();
        List<Map<String, Object>> out = new ArrayList<>();
        for (Object chat : (List<Object>) list) if (chat instanceof Map) out.add((Map<String, Object>) chat);
        return out;
    }

    /** One chat as kept, or null: an id, the times, and its newest LINES lines as kept (loadedAt never after now). */
    @SuppressWarnings("unchecked")
    static Map<String, Object> chat(Object raw, long now) {
        if (!(raw instanceof Map)) return null;
        Map<String, Object> in = (Map<String, Object>) raw;
        String id = id(Json.str(in, "id"));
        long loaded = Json.num(in, "loadedAt", -1);
        if (id == null || loaded < 0 || loaded > now) return null;
        List<Object> lines = new ArrayList<>();
        Object list = in.get("lines");
        if (list instanceof List) for (Object line : (List<Object>) list) { Map<String, Object> kept = line(line, id); if (kept != null) lines.add(kept); }
        lines.sort((a, b) -> Long.compare(Json.num((Map<String, Object>) a, "seq", 0), Json.num((Map<String, Object>) b, "seq", 0)));
        Map<String, Object> chat = Json.map("id", id, "openedAt", (double) Math.max(0, Json.num(in, "openedAt", 0)), "loadedAt", (double) loaded);
        chat.put("lines", new ArrayList<Object>(lines.subList(Math.max(0, lines.size() - LINES), lines.size())));
        return chat;
    }

    /** One line as kept, or null: only the named fields, only a text or an answer of this chat. */
    @SuppressWarnings("unchecked")
    static Map<String, Object> line(Object raw, String chatId) {
        if (!(raw instanceof Map)) return null;
        Map<String, Object> in = (Map<String, Object>) raw;
        String id = id(Json.str(in, "id"));
        String kind = Json.str(in, "kind");
        String author = Json.str(in, "authorKind");
        String body = Json.str(in, "body");
        if (id == null || !chatId.equals(Json.str(in, "conversationId")) || !KINDS.contains(kind) || !AUTHORS.contains(author) || body == null) return null;
        String authorId = id(Json.str(in, "authorId"));
        if (authorId == null) return null;
        Map<String, Object> out = Json.map("id", id, "conversationId", chatId, "seq", (double) Json.num(in, "seq", 0), "authorId", authorId,
                "authorKind", author, "kind", kind, "body", body.length() > BODY_CHARS ? body.substring(0, BODY_CHARS) : body,
                "createdAt", (double) Json.num(in, "createdAt", 0));
        long edited = Json.num(in, "editedAt", -1);
        if (edited >= 0) out.put("editedAt", (double) edited);
        return out;
    }

    private static String id(String value) { return value == null || value.isEmpty() || value.length() > ID_CHARS ? null : value; }
}
