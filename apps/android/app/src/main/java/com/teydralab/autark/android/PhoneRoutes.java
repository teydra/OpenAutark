// Owns: the few places of the phone UI that a notification, a home-screen shortcut or a share may open (#/chats,
// #/tasks, #/chat/<id>, #/meeting/<id> (a meeting's "Soon" notice), #/settings/<page>, the router's own hashes; the to-do button's call #/chat/<id>?call=1 or #/chat/<id>?spoken=<ref> and
// its task #/tasks?task=<id>, phoneuse/TodoButton; an accepted ring #/chat/<id>?answer=<call>&autoAudio=1, CallNotice), and which 'notify' event becomes a phone
// notification (every kind but 'info', unless its chat is quiet: toast false, or the PC's settings leave it out: push false) with its route (the notice's own place,
// e.g. a connect request's #/settings/devices, else its chat, else #/tasks), tag and count (chat messages accumulate;
// a task remains one outstanding notice; a notice's own route never carries a query). A notice's own tag (the due notice)
// comes first, then a task's, then the chat it belongs to.
// Pure, so a host test pins it. Never: Android classes, or a route with characters a script string could break out of.
package com.teydralab.autark.android;

public final class PhoneRoutes {
    /** The intent extra that carries a route (notifications, shortcuts in res/xml/shortcuts.xml). */
    public static final String EXTRA = "route";

    /** Separate action so the original host (request code 0) never shares the summary's PendingIntent. */
    public static final String OPEN_HOST = "com.teydralab.autark.android.OPEN_HOST";

    private PhoneRoutes() {}

    /** The route when it is one of the phone UI's places, else null. */
    static String valid(String route) {
        if (route == null) return null;
        if (route.equals("#/chats") || route.equals("#/tasks")) return route;
        // '#/chat/<id>?answer=<call>&autoAudio=1': the Accept tap of a ring (CallRingPlan.acceptRoute) – the page answers that ring and starts its audio
        return route.matches("#/chat/[A-Za-z0-9._~-]{1,200}(\\?call=1|\\?spoken=[A-Za-z0-9._~:-]{1,200}|\\?answer=[A-Za-z0-9._~-]{1,200}&autoAudio=1)?") || route.matches("#/tasks\\?task=[A-Za-z0-9._~-]{1,200}")
                || route.matches("#/settings/[a-z-]{1,40}") || route.matches("#/meeting/[A-Za-z0-9._~-]{1,200}") ? route : null;
    }

    /** The to-do button's call: the chat with `conversationId` whose page starts a call (null for an id the route cannot carry). */
    public static String call(String conversationId) {
        return conversationId == null ? null : valid("#/chat/" + conversationId + "?call=1");
    }

    /** A numbered chat can change owners before unlock. Older pages must not see a call=1 for a bound call. */
    public static String spoken(String chat, String chatRef) {
        if (chat == null) return null;
        if (chatRef == null) return chat.matches("[0-9]+\\.[0-9]+\\.[0-9]+") ? null : call(chat);
        return valid("#/chat/" + chat + "?spoken=" + chatRef);
    }

    /** What an intent opens: with this app's own mark (OwnIntent) `route` as it is, else its chat alone, without a call or an Accept. */
    static String opened(String route, boolean own) {
        int query = own || route == null || !route.startsWith("#/chat/") ? -1 : route.indexOf('?');
        return query < 0 ? route : route.substring(0, query);
    }

    /** The script that opens `route` on a page that has only just loaded: in the place of its start screen, not after it, so Back
     *  walks up from there (a chat: Chats) as from any link into a new page. A page already in use gets location.hash, and Back
     *  returns to what it showed (ui/lib/router.ts). */
    static String opening(String route) {
        return "history.replaceState(history.state,'','" + route + "');dispatchEvent(new HashChangeEvent('hashchange'))";
    }

    /** The chat that `route` calls (call), or null when it calls none. */
    static String called(String route) {
        if (valid(route) == null || !route.startsWith("#/chat/") || !(route.endsWith("?call=1") || route.contains("?spoken="))) return null;
        return route.substring("#/chat/".length(), route.indexOf('?'));
    }

    /** `route` after its intent waited for the page: a call that waited longer than `keepMs` opens its chat alone. */
    static String inTime(String route, long waited, long keepMs) { return waited > keepMs && called(route) != null ? opened(route, false) : route; }

    /** The to-do button's task when no agent took it: the task list with `taskId` open (null for an id the route cannot carry). */
    public static String task(String taskId) {
        return taskId == null ? null : valid("#/tasks?task=" + taskId);
    }

    /** The place a page address shows ("#/…" of plain characters, e.g. to restore it after the activity was recreated), or null. */
    static String place(String url) {
        int at = url == null ? -1 : url.indexOf('#');
        String hash = at < 0 ? null : url.substring(at);
        return hash != null && hash.matches("#/[A-Za-z0-9._~/-]{1,300}") ? hash : null;
    }

    /** Restore a person's place only on their own display, in the company it came from. */
    static String restore(String place, String company, String screen, String current) {
        return screen == null && company != null && company.equals(current) ? place : null;
    }

    /** A chat's route, or null for an id the route cannot carry as it is (also the bubble's quick area, phoneuse/TodoButton). */
    public static String chat(String conversationId) {
        return conversationId == null || conversationId.contains("?") ? null : valid("#/chat/" + conversationId);
    }

    /** A 'notify' event's route (its own `route` when that is a phone UI place), or null when the phone shows nothing for it. */
    static String forNotice(String kind, Object toast, Object push, String conversationId, String route) {
        if (kind == null || kind.equals("info") || Boolean.FALSE.equals(toast) || Boolean.FALSE.equals(push)) return null; // an older PC sends no push
        if (valid(route) != null && route.indexOf('?') < 0) return route; // a notice's tap never starts a call by itself
        String chat = chat(conversationId);
        return chat != null ? chat : "#/tasks";
    }

    /**
     * One notification per tag; a newer one replaces it: the notice's own tag first (the PC's due notice, "due" – built once by
     * the runtime, runtime/notify/due.ts, 17.11.2026 the owner: no stacked cards), else its task, else its chat.
     */
    static String tag(String own, String conversationId, String taskId) {
        if (own != null && !own.isEmpty()) return own;
        if (taskId != null && !taskId.isEmpty()) return "task:" + taskId;
        if (conversationId != null && !conversationId.isEmpty()) return "chat:" + conversationId;
        return "notice";
    }

    /** The chat a notice under this tag can be answered in (NoticeReply), or null: only a chat's own notice, never a to-do's or the due notice. */
    static String replyChat(String tag) {
        return tag != null && tag.startsWith("chat:") && chat(tag.substring(5)) != null ? tag.substring(5) : null;
    }

    /** Number represented by one bundled notification; null is a newly opened notice, zero an older uncounted one. */
    static int noticeCount(String tag, Integer previous) {
        return tag != null && tag.startsWith("chat:") && previous != null
                ? (int) Math.min(Integer.MAX_VALUE, Math.max(1L, previous.longValue()) + 1) : 1;
    }
}
