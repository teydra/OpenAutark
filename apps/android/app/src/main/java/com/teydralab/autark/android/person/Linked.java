// A phone that is linked to the person's PC comes into the My ID of that PC by itself (28.12.2026), as the desktop's runtime/person/linked.ts:
// it asks over the line of the company they share (myId.linked), which proved both device keys, and gives its word there without digits.
// - The phone only ever asks: it begins no My ID here and lets nobody in this way.
// - The PC names its My ID only where this person is the only human its company ever had. A phone cannot see that itself, so it looks at
//   what it can: a My ID opens all companies of the person, and a PC that does not know every company of this phone is not enough.
// - An older Autark does not know the method: the link stays as it is, and nothing is joined until that PC was updated.
// - Two devices that each have a My ID stay as they are: the page says so, and the person decides.
// Owns: when the phone asks, whether it goes on, and what the page says meanwhile. Never: the steps of joining (JoinRun).
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.PageLink;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.function.Consumer;

final class Linked {
    static final String METHOD = "myId.linked";
    static final long ASK_MS = 60_000;
    /** The PC begins any moment. */
    static final long SOON_MS = 5_000;
    static final long CALL_MS = 20_000;
    /** The same word again gets the same list, so a call that broke is made again. */
    static final int TRIES = 3;
    static final long BETWEEN_MS = 2_000;

    interface Host {
        MyIdService.Host phone();
        Look look();
        void join(String root, String by, JoinRun.Knows knows);
    }

    /** What the PC said last. `root` and `by` only where it lets this phone in. */
    private static final class Said {
        final boolean in, soon, enough;
        final String root, by, name;
        Said(Map<?, ?> given, Collection<String> mine) {
            in = "in".equals(given.get("is"));
            soon = Boolean.TRUE.equals(given.get("soon"));
            name = Notes.plain(given.get("name"));
            boolean named = in && Keys.isKey(given.get("root")) && Keys.isKey(given.get("by"));
            root = named ? (String) given.get("root") : null;
            by = named ? (String) given.get("by") : null;
            Object known = given.get("companies");
            enough = named && mine != null && known instanceof List && ((List<?>) known).containsAll(mine);
        }
        boolean same(Said other) {
            return other != null && in == other.in && soon == other.soon && enough == other.enough && Objects.equals(root, other.root) && Objects.equals(name, other.name);
        }
    }

    private final Host host;
    private final Timers timers;
    private Said said;
    /** The PC answered that this is no phone of its person: there is nothing to wait for. */
    private boolean strange;
    private boolean asking;
    private Object timer;
    private boolean stopped;

    Linked(Host host, Timers timers) { this.host = host; this.timers = timers; }

    void stop() {
        stopped = true;
        if (timer != null) timers.clear(timer);
        timer = null;
    }

    /** The line to a PC came up, the phone woke, or it is time. */
    void wake() {
        if (stopped || asking) return;
        if (timer != null) timers.clear(timer);
        timer = null;
        MyIdService.Pc pc = host.phone().pc();
        if (pc == null) return; // the next line wakes it
        Look.Is is;
        try { is = host.look().is; } catch (RuntimeException notNow) { later(ASK_MS); return; }
        if (is != Look.Is.NONE && is != Look.Is.IN) return;
        asking = true;
        call(pc, Json.map("what", "look", "is", is == Look.Is.IN ? "in" : "none", "name", host.phone().card().name), given -> {
            asking = false;
            heard(pc, new Said(given, host.phone().mine()));
        }, code -> {
            asking = false;
            boolean now = "forbidden".equals(code);
            if (now != strange || said != null) { strange = now; said = null; host.phone().changed(); }
            // An older PC, somebody else's, or none: the next line asks again.
            if (!now && !"not_found".equals(code) && !"unavailable".equals(code)) later(ASK_MS);
        });
    }

    private void heard(MyIdService.Pc pc, Said now) {
        boolean same = !strange && now.same(said);
        strange = false;
        said = now;
        if (!same) host.phone().changed();
        Look look;
        try { look = host.look(); } catch (RuntimeException notNow) { later(ASK_MS); return; }
        if (look.is != Look.Is.NONE) return; // it is in, and the PC heard so
        later(now.soon ? SOON_MS : ASK_MS);
        if (now.enough && look.joinsBy == null) host.join(now.root, now.by, (word, then) -> let(pc, now.root, word, TRIES, then));
    }

    /** On the same line to the end: another PC could only say that it knows nothing of this word. */
    private void let(MyIdService.Pc pc, String root, Map<String, Object> word, int left, Consumer<JoinRun.Let> then) {
        if (stopped) return;
        Map<String, Object> params = Json.map("what", "join", "root", root);
        params.putAll(word);
        call(pc, params, given -> then.accept(new JoinRun.Let(Boolean.TRUE.equals(given.get("no")), given.get("list"), given.get("card"))), code -> {
            if (left == 1) then.accept(null); // nobody knows whether it arrived: the run goes on asking for the list
            else timers.set(() -> let(pc, root, word, left - 1, then), BETWEEN_MS);
        });
    }

    /** One of the two hears once, on My ID's thread. */
    private void call(MyIdService.Pc pc, Map<String, Object> params, Consumer<Map<?, ?>> good, Consumer<String> bad) {
        boolean[] done = new boolean[1];
        Object[] late = new Object[1];
        Consumer<Runnable> once = work -> {
            if (done[0] || stopped) return;
            done[0] = true;
            if (late[0] != null) timers.clear(late[0]);
            work.run();
        };
        late[0] = timers.set(() -> once.accept(() -> bad.accept("timeout")), CALL_MS);
        pc.call(METHOD, params, new PageLink.Answer() {
            @Override public void result(Object result) { timers.set(() -> once.accept(() -> { if (result instanceof Map) good.accept((Map<?, ?>) result); else bad.accept("bad"); }), 0); }
            @Override public void error(String message, String code) { timers.set(() -> once.accept(() -> bad.accept(code)), 0); }
        });
    }

    private void later(long ms) {
        if (stopped) return;
        if (timer != null) timers.clear(timer);
        timer = timers.set(() -> { timer = null; wake(); }, ms);
    }

    /** Where the My ID of a phone without one comes from: {name?, there?, asks?} (shared/model/my-id.ts). Null: the person says whether this is their first device. */
    Map<String, Object> from() {
        MyIdService.Pc pc = host.phone().pc();
        if (strange || host.phone().companies() == 0 || said == null && pc == null) return null;
        Map<String, Object> from = Json.map();
        String name = said != null && said.name != null ? said.name : pc == null ? null : Notes.plain(pc.name());
        if (name != null) from.put("name", name);
        if (said != null && said.in && !said.enough) from.put("there", true);
        // It has none and begins none by itself: what it needs stands on its own screen, and no second question here.
        if (said != null && !said.in && !said.soon) from.put("asks", true);
        return from;
    }

    /** The PC of this person that has another My ID than `root`; null: none. */
    String twin(String root) {
        if (said == null || said.root == null || said.root.equals(root)) return null;
        return said.name == null ? "Another device" : said.name;
    }
}
