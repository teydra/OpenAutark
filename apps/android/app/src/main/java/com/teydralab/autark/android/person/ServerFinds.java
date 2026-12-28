// Looks for the devices of a number over one connection to the meeting server, and asks one of them, like the desktop's
// runtime/person/join/relay-asks.ts together with `find` of its meeting.ts. A new device has a connection of its own for it (JoinLine), a
// device of a My ID uses the one it has (Meeting).
// Owns: what the server answers to a number and to a request, and the talks of that connection. Never: the connection itself, which answer
// is right (Found, SealedTalk), a number, digit or key in a log. On My ID's one thread.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.Pipe;
import java.util.concurrent.ForkJoinPool;
import java.util.HashSet;
import java.util.Set;
import com.teydralab.autark.android.relay.RelayLink;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.function.BiConsumer;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.function.Supplier;

final class ServerFinds {
    private final Supplier<RelayLink> link;
    private final Timers timers;
    private final ServerTalks talks;

    /** `link`: the connection, null while the server has not taken this device in. `ear` null: nobody is let in over it. */
    ServerFinds(Supplier<RelayLink> link, Timers timers, ServerTalks.Ear ear) {
        this.link = link;
        this.timers = timers;
        this.talks = new ServerTalks(timers, ear);
    }

    void find(String number, JoinFinds.Answer then) {
        answered(now -> now.findPerson(number), then::no, reply -> {
            Found found = Found.in(reply, number, Signatures::fits);
            if (found == null) { then.nobody(); return; }
            RelayLink on = link.get();
            Set<String> used = new HashSet<>();
            long at = System.nanoTime();
            then.found(found, JoinRequest.By.SERVER, (fp, first, answer) -> {
                if (on == link.get() && used.add(fp) && System.nanoTime() - at < 50_000_000_000L) {
                    ask(fp, first, answer);
                    return;
                }
                // A find grant is single-use, socket-bound and short-lived. Only the original key and box may answer.
                answered(now -> now.findPerson(number), answer::no, again -> {
                    Found next = Found.in(again, number, Signatures::fits);
                    if (next != null && found.root.equals(next.root)) {
                        for (Found.Device before : found.devices) for (Found.Device after : next.devices) {
                            if (fp.equals(before.fp) && before.pub.equals(after.pub) && before.box.equals(after.box)) {
                                ask(fp, first, answer);
                                return;
                            }
                        }
                    }
                    answer.no(JoinWords.UNAVAILABLE, 0);
                });
            });
        });
    }

    Pipe wrap(Pipe raw) {
        return raw == null ? null : new Apart(raw, timers, ForkJoinPool.commonPool(), () -> {});
    }

    void incoming(Pipe raw, String fp, String src, byte[][] box, Consumer<Pipe> linked) { talks.incoming(wrap(raw), fp, src, box, linked); }

    void dropped() { talks.dropped(); }

    private void ask(String fp, JoinRequest.First first, JoinRequest.Reply then) {
        RelayLink now = link.get();
        if (now == null) { then.no(JoinWords.UNAVAILABLE, 0); return; }
        CompletableFuture<Map<String,Object>> opening = now.openJoin(fp, raw -> {
            if (link.get() != now || raw == null) {
                if (raw != null) raw.close();
                then.no(JoinWords.UNAVAILABLE, 0);
                return;
            }
            talks.ask(wrap(raw), first, then);
        }, (code,wait) -> then.no(JoinWords.UPDATE_REQUIRED.equals(code) ? code : ServerTalks.refusal(code), wait));
        Object timer = timers.set(() -> opening.cancel(false), Meeting.OPEN_MS);
        opening.whenComplete((reply,error) -> timers.clear(timer));
    }

    /** One of the two, once. An answer that does not come in time counts as none. */
    private void answered(Function<RelayLink, CompletableFuture<Map<String, Object>>> question, BiConsumer<String, Long> no, Consumer<Map<String, Object>> then) {
        RelayLink now = link.get();
        if (now == null) { no.accept(null, 0L); return; }
        CompletableFuture<Map<String, Object>> asked = question.apply(now);
        Object timer = asked.isDone() ? null : timers.set(() -> asked.cancel(false), Meeting.OPEN_MS);
        asked.whenComplete((reply, error) -> {
            if (timer != null) timers.clear(timer);
            if (error != null) no.accept(null, 0L);
            else if ("error".equals(Json.str(reply, "t"))) no.accept(codeOf(reply), Json.num(reply, "wait", 0));
            else then.accept(reply);
        });
    }

    private static String codeOf(Map<String, Object> error) {
        String code = Json.str(error, "code");
        return code == null ? JoinWords.UNAVAILABLE : code;
    }
}
