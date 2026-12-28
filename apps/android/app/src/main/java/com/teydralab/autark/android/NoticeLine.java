// Owns: how a line typed into a chat's notification (NoticeReply) reaches that chat. Locate it by the notice's reference
// on the current link before sending anything. If the chat moves during the reply the PC refuses it; the person sees
// the typed words on the notification. A notification from before the references cannot choose a destination.
// Pure, so a host test pins it. Never: Android classes, or a line into a chat that is not surely the notice's own.
package com.teydralab.autark.android;

import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.PageLink;

import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.function.Consumer;

final class NoticeLine {
    /** Arm once for the whole reply, not once per call. Returns the disarm action. */
    interface Deadline { Runnable arm(Runnable timeout); }

    private final PageLink.Pinned wire;
    private final Consumer<End> end;
    private Runnable disarm, cancelCall;
    private End ifLate = End.NOT_SENT;
    private boolean done;

    private NoticeLine(PageLink.Pinned wire, Consumer<End> end) {
        this.wire = wire;
        this.end = end;
    }

    /** What came of it: the PC has it; it surely has it not; no answer came, so nobody knows. */
    enum End { SENT, NOT_SENT, UNKNOWN }

    /** A call's answer: `code` is null when it went well, "" when no answer came. */
    interface Answer { void of(Object result, String code); }

    /** A dropped connection also says "unavailable". Unlike a refusal from the PC, it is not proof
     *  that the PC did not post the line before the connection ended. */
    private void ask(String method, Map<String, Object> params, Answer answer) {
        ifLate = "messages.send".equals(method) ? End.UNKNOWN : End.NOT_SENT;
        wire.call(method, params, new PageLink.TimedAnswer() {
            @Override public void pending(Runnable cancel) { cancelCall = cancel; }
            @Override public void result(Object result) { reply(result, null); }
            @Override public void error(String message, String code) {
                reply(null, PageLink.UNLINKED.equals(message) || code == null ? "" : code);
            }

            // Serialize the answer AND any next call with timeout. A late lookup can never start a send.
            private void reply(Object result, String code) {
                synchronized (NoticeLine.this) {
                    if (done) return;
                    cancelCall = null;
                    answer.of(result, code);
                }
            }
        });
    }

    private synchronized void timeout() {
        if (done) return;
        if (cancelCall != null) cancelCall.run();
        finish(ifLate);
    }

    private void finish(End outcome) {
        done = true;
        disarm.run();
        end.accept(outcome);
    }

    static void send(PageLink.Pinned wire, String chatRef, String roomPublished, String text, Deadline deadline, Consumer<End> end) {
        new NoticeLine(wire, end).start(chatRef, roomPublished, text, deadline);
    }

    private synchronized void start(String ref, String roomPublished, String text, Deadline deadline) {
        disarm = deadline.arm(this::timeout);
        if (ref == null || ref.trim().isEmpty()) { finish(End.NOT_SENT); return; }
        ask("chats.list", Json.map("chatRef", ref), (rows, code) -> {
            if (code != null || !(rows instanceof List<?> list) || list.size() != 1
                    || !(list.get(0) instanceof Map<?, ?> row) || !ref.equals(row.get("chatRef"))
                    || !(row.get("id") instanceof String id) || id.trim().isEmpty()) {
                finish(End.NOT_SENT);
                return;
            }
            // The chat number can move, but the reply is only for the audience on the displayed notice.
            // Compare here; send that original value so the PC can check again if sharing races the send.
            Object current = row.get("settings") instanceof Map<?, ?> settings ? settings.get("roomPublished") : null;
            if (!Objects.equals(roomPublished, current)) { finish(End.NOT_SENT); return; }
            Map<String, Object> line = Json.map("conversationId", id, "chatRef", ref, "body", text,
                    "clientId", "msg_" + UUID.randomUUID().toString().replace("-", ""));
            if (roomPublished != null) line.put("roomPublished", roomPublished);
            ask("messages.send", line, (result, refused) -> finish(end(refused)));
        });
    }

    private static End end(String code) { return code == null ? End.SENT : code.isEmpty() ? End.UNKNOWN : End.NOT_SENT; }
}
