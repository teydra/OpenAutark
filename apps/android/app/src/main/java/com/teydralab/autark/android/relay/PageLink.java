// Owns: the one frame set on this phone's link (identity-sync P8, 30.11.2026; the desktop's shared/link/frames.ts) between the
// page, the app and the company's device the page is on. The page talks to the app over its port (NativePort: {t:'link', f}),
// the app to the device over the encrypted channel – no HTTP, no stream, no second socket. The page's calls keep their ids
// (positive), the app's own calls (phone use's attach, the to-do button, a notice's decline) take negative ones; an answer
// goes back by its id. Live frames go to the page and to the app's listeners (notices, the bubble's call), beats to the
// page. A call from the device is served by the app when it registered the method (phoneUse.request), else by the page
// (the sync's window, ui/pwa/units.ts) – its answer goes back on the channel the call came on; with no page it is answered
// 'unavailable'. The device keeps one subscription set per phone, so the topics are the union of the page's and the
// app's: an unsubscribe of one never drops a topic the other holds. linked() says which channel the page's frames take
// now; a move to another device of the company, or a new channel after the shown one ended, tells the page its link went
// down and up again (it reconnects and reloads) – also when no one reported "down" because another channel carried on at
// once; a better way to the same device only moves the frames, and whenQuiet() says when no call runs any more on the channel it
// left (Leaving). Every write leaves on one thread of its own (`out`), never on Android's main thread.
// Never: reads, keeps or logs a frame's content, or answers a call for the device.
package com.teydralab.autark.android.relay;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.BiConsumer;

public final class PageLink {
    /** The page's end (NativePort): frames to it, and whether its link is up (which device). */
    public interface Page {
        void frame(Map<String, Object> frame);
        default void syncLists(Map<String, Object> frame, BiConsumer<Integer, Boolean> posted) { frame(frame); }
        void state(boolean up, String pc);
        default void pcRemoved(String deviceId) {}
    }

    /** The channel the page's frames take now (PhoneConnection: its PC's channel), or null. */
    public interface Channels { PeerChannel used(); }

    /** The answer to one of the app's calls: exactly one of the two. */
    public interface Answer {
        void result(Object result);
        void error(String message, String code);
    }

    /** A caller with its own deadline can stop waiting. An answer or write already underway can race the cancellation. */
    public interface TimedAnswer extends Answer { void pending(Runnable cancel); }

    /** How the app answers a call of the device (once, any thread). */
    public interface Reply {
        default Object peer() { return this; }
        default boolean connected() { return true; }
        void result(Object result);
        void error(String code, String message);
    }

    /** A call of the device the app serves (it answers through `reply`, also later on a thread of its own). */
    public interface Server { void serve(Map<String, Object> params, Reply reply); }

    /** A live frame of a topic the app holds. */
    public interface Live { void live(String event, Map<String, Object> data); }

    /** What a call hears when no device of the company is reachable right now. */
    public static final String UNLINKED = "Autark is not reachable right now.";

    private final Channels channels;
    private final Executor out;
    private volatile Page page;
    private final Map<Long, Answer> appCalls = new ConcurrentHashMap<>();
    private final Map<Long, PeerChannel> callChannel = new ConcurrentHashMap<>();
    private final Map<Long, PeerChannel> pcCalls = new ConcurrentHashMap<>();
    /** The device's calls the app serves, each by its reply, until the answer is written: it goes back on the channel the call came on. */
    private final Map<Reply, PeerChannel> serving = new ConcurrentHashMap<>();
    /** Channels a better way took the place of, and what to do once no call runs on one any more (whenQuiet). */
    private final Map<PeerChannel, Runnable> leaving = new ConcurrentHashMap<>();
    private final Map<String, Server> served = new ConcurrentHashMap<>();
    private final List<Live> lives = new CopyOnWriteArrayList<>();
    private final List<Runnable> linkedListeners = new CopyOnWriteArrayList<>();
    private final List<Runnable> unlinkedListeners = new CopyOnWriteArrayList<>();
    private final Set<String> pageTopics = new HashSet<>();
    private final Set<String> appTopics = new HashSet<>();
    private final AtomicLong nextApp = new AtomicLong();
    private volatile PeerChannel shown;
    private volatile String shownPc;
    /** 28.12.2026: the channel to the runtime inside this phone while its company lives on other PCs (OnThisPhone.beside); null: none. */
    private volatile PeerChannel here;
    private final List<Runnable> hereListeners = new CopyOnWriteArrayList<>();
    private final List<Live> hereLives = new CopyOnWriteArrayList<>();

    public PageLink(Channels channels, Executor out) { this.channels = channels; this.out = out; }

    /** One daemon thread for every write of a link (the app's network never runs on the main thread). */
    public static Executor background() {
        return Executors.newSingleThreadExecutor(task -> { Thread thread = new Thread(task, "autark-page-link"); thread.setDaemon(true); return thread; });
    }

    // ------------------------------------------------------------------ the page

    /** A live voice can still be connected directly. Tell only this company's current page, never a later one. */
    void pcRemoved(String deviceId) {
        Page now = page;
        if (now != null) now.pcRemoved(deviceId);
    }

    /** A page got its port: it hears the link's state at once. */
    public void attach(Page next) {
        page = next;
        PeerChannel now = shown;
        next.state(now != null && !now.isClosed(), shownPc);
    }

    /** The page went (a reload, another document): the topics only it held go at the device too. */
    public void detach(Page gone) {
        if (page != gone) return;
        page = null;
        List<String> only;
        synchronized (this) {
            only = new ArrayList<>(pageTopics);
            only.removeAll(appTopics);
            pageTopics.clear();
        }
        if (!only.isEmpty()) appCall("events.unsubscribe", Json.map("topics", only), null);
    }

    /** One frame of the page: a call goes to the device (topics as the union), an answer to the device's call back. */
    public void fromPage(Map<String, Object> frame) {
        Object id = frame.get("id");
        if (!(id instanceof Number)) return;
        long n = ((Number) id).longValue();
        String method = Json.str(frame, "method");
        if (method == null) { // the page's answer to a call of the device
            PeerChannel back = pcCalls.get(n);
            if (back == null) send(channels.used(), frame);
            else send(back, frame, () -> pcCalls.remove(n, back));
            return;
        }
        Map<String, Object> outgoing = topics(frame, method, pageTopics, appTopics);
        if (outgoing == null) { deliver(Json.map("id", n, "result", Json.map("ok", true))); return; } // every topic stays for the app
        PeerChannel channel = channels.used();
        if (channel == null || channel.isClosed()) { deliver(Json.map("id", n, "error", Json.map("code", "unavailable", "message", UNLINKED))); return; }
        send(channel, outgoing);
    }

    /** Send current-port readiness only to the PC carrying the page. */
    public void pageState(int gen, boolean front, boolean ready) {
        send(channels.used(), Json.map("t", "sync.page", "gen", gen, "front", front, "ready", ready));
    }

    /** Page received the lists call; its marker takes the channel the call arrived on, not a newer route. */
    public void listsReceived(long id, int gen, boolean front) {
        listsHop(pcCalls.get(id), id, "page", gen, front);
    }

    private void listsHop(PeerChannel channel, long id, String phase, int gen, boolean front) {
        send(channel, Json.map("t", "sync.lists-hop", "id", id, "phase", phase, "gen", gen, "front", front));
    }

    // ------------------------------------------------------------------ the app

    /** One call of the app over the page's channel; `answer` (null: none awaited) hears its result or error once. */
    public void appCall(String method, Map<String, Object> params, Answer answer) {
        long id = nextApp.decrementAndGet();
        Map<String, Object> call = topics(Json.map("id", id, "method", method, "params", params == null ? Json.map() : params), method, appTopics, pageTopics);
        if (call == null) { if (answer != null) answer.result(Json.map("ok", true)); return; }
        call(channels.used(), id, call, answer);
    }

    /** One sequence of app calls (no subscriptions). A capability learned on one channel must never
     *  authorize a send on its replacement. Check the route, then write only on the captured channel. */
    public interface Pinned { void call(String method, Map<String, Object> params, Answer answer); }

    public Pinned pinned() {
        PeerChannel channel = channels.used();
        return (method, params, answer) ->
                appCallOn(channel == channels.used() ? channel : null, method, params, answer);
    }

    /** The runtime inside this phone is on `channel` now, null: it is not there. Only ever a direct one to a pinned device
     *  (PhoneConnection.openBeside): what works on this phone's screen takes no way through a server. */
    void here(PeerChannel channel) {
        PeerChannel now = channel == null || channel.isClosed() ? null : channel;
        synchronized (hereListeners) { if (here == now) return; here = now; }
        for (Runnable listener : hereListeners) { try { listener.run(); } catch (RuntimeException ignored) { /* the others still run */ } }
    }

    /** What Reply.peer() is for a call of the runtime inside this phone, or null while there is none. */
    public Object herePeer() { PeerChannel now = here; return now == null || now.isClosed() ? null : now; }

    /** `listener` runs when the runtime inside this phone came, went or has another channel. */
    public void onHere(Runnable listener) { hereListeners.add(listener); }

    /** `live` hears the live frames of the runtime inside this phone while the page is on another PC: they are not the page's. */
    public void onHereLive(Live live) { hereLives.add(live); }

    /** Whether the page itself is on the runtime inside this phone too (no other PC in reach). */
    public boolean pageIsHere() { PeerChannel now = here; return now != null && now == channels.used(); }

    /** One call to the runtime inside this phone, whichever PC the page is on. */
    public void hereCall(String method, Map<String, Object> params, Answer answer) { appCallOn(here, method, params, answer); }

    /** The same on `channel`, also one the page does not ride (Door: the small tunnel before the page has it); no call about topics. */
    void appCallOn(PeerChannel channel, String method, Map<String, Object> params, Answer answer) {
        long id = nextApp.decrementAndGet();
        call(channel, id, Json.map("id", id, "method", method, "params", params), answer);
    }

    private void call(PeerChannel channel, long id, Map<String, Object> call, Answer answer) {
        if (channel == null || channel.isClosed()) { if (answer != null) answer.error(UNLINKED, "unavailable"); return; }
        if (answer != null) {
            appCalls.put(id, answer);
            callChannel.put(id, channel);
            if (channel.isClosed()) { // channelClosed may already have run before the call was registered
                callChannel.remove(id);
                if (appCalls.remove(id) != null) answer.error(UNLINKED, "unavailable");
                return;
            }
        }
        if (answer instanceof TimedAnswer) {
            ((TimedAnswer) answer).pending(() -> {
                if (!appCalls.remove(id, answer)) return;
                callChannel.remove(id);
                if (!leaving.isEmpty()) out.execute(this::quiet);
            });
            // A backed-up writer must not start a new send after its caller stopped waiting.
            out.execute(() -> { if (!channel.isClosed() && appCalls.containsKey(id)) channel.send(call); });
        } else send(channel, call);
    }

    /** The app serves calls of `method` from the device (phoneUse.request). */
    public void serve(String method, Server server) { served.put(method, server); }

    /** `live` hears every live frame from now on. */
    public void onLive(Live live) { lives.add(live); }

    /** `listener` runs whenever the page's frames move to another device or come back after none (the app attaches again). */
    public void onLinked(Runnable listener) { linkedListeners.add(listener); }

    /** `listener` runs when the page's frames have no channel any more (the bubble's call ends its listening). */
    public void onUnlinked(Runnable listener) { unlinkedListeners.add(listener); }

    /** True while the page's frames have a channel. */
    public boolean linked() { PeerChannel now = channels.used(); return now != null && !now.isClosed(); }

    // ------------------------------------------------------------------ the device

    /** One frame from the device on `from`. */
    public void fromPc(PeerChannel from, Map<String, Object> message) {
        Object id = message.get("id");
        Object method = message.get("method");
        if (id instanceof Number && method == null) { // an answer or an error
            long n = ((Number) id).longValue();
            if (n < 0) { // it comes on the device's newest channel, whichever the call went on
                callChannel.remove(n);
                Answer answer = appCalls.remove(n);
                if (!leaving.isEmpty()) out.execute(this::quiet);
                if (answer != null) answered(answer, message);
                return;
            }
            deliver(message);
            return;
        }
        if (id == null && message.get("event") instanceof String) {
            Object data = message.get("data");
            @SuppressWarnings("unchecked") Map<String, Object> map = data instanceof Map ? (Map<String, Object>) data : Json.map();
            boolean beside = from != null && from == here && from != channels.used();
            for (Live live : beside ? hereLives : lives) { try { live.live((String) message.get("event"), map); } catch (RuntimeException ignored) { /* the others still hear it */ } }
            if (!beside) deliver(message);
            return;
        }
        if ("beat".equals(message.get("t"))) { deliver(message); return; }
        if (id instanceof Number && method instanceof String) serveCall(from, ((Number) id).longValue(), (String) method, message.get("params"));
    }

    /** A channel ended: the app's calls that went on it end (their answers cannot come). */
    public void channelClosed(PeerChannel channel) {
        for (Map.Entry<Long, PeerChannel> entry : new ArrayList<>(callChannel.entrySet())) {
            if (entry.getValue() != channel) continue;
            callChannel.remove(entry.getKey());
            Answer answer = appCalls.remove(entry.getKey());
            if (answer != null) answer.error(UNLINKED, "unavailable");
        }
        pcCalls.values().removeIf(each -> each == channel);
        serving.values().removeIf(each -> each == channel);
        leaving.remove(channel);
        if (channel == here) here(null);
    }

    /** `then` runs on `out` once no call runs on `channel` either way – the app's without an answer yet, the device's with its
     *  answer not written – and everything given to it before is sent; at once when none runs. Not when the channel ends first. */
    void whenQuiet(PeerChannel channel, Runnable then) {
        leaving.put(channel, then);
        out.execute(this::quiet);
    }

    /** `then` runs on `out`, behind every frame given to a channel before. */
    void afterWrites(Runnable then) { out.execute(then); }

    /** The page's frames take `channel` to the device named `pc` now; `anew`: it moved to another device, or the shown channel owes an
     *  answer (Probe) and what came on it since may be lost. A new session there (that, or the shown channel ended) tells the page
     *  down and up: it reconnects and reloads. */
    public void linked(PeerChannel channel, String pc, boolean anew) {
        PeerChannel before = shown;
        boolean back = before == null || before.isClosed();
        shown = channel;
        shownPc = pc;
        if (!anew && !back) return;
        Page now = page;
        if (now != null) {
            if (before != null) now.state(false, null); // it still counts the old session as up (unlinked() leaves `shown` null)
            now.state(true, pc);
        }
        List<String> mine;
        synchronized (this) { mine = new ArrayList<>(appTopics); }
        if (!mine.isEmpty()) send(channel, Json.map("id", nextApp.decrementAndGet(), "method", "events.subscribe", "params", Json.map("topics", mine)));
        for (Runnable listener : linkedListeners) { try { listener.run(); } catch (RuntimeException ignored) { /* the others still run */ } }
    }

    /** No channel for the page now. */
    public void unlinked() {
        synchronized (this) { if (shown == null) return; shown = null; } // the loop and a channel's own end both report: the first one tells
        Page now = page;
        if (now != null) now.state(false, null);
        for (Runnable listener : unlinkedListeners) { try { listener.run(); } catch (RuntimeException ignored) { /* the others still run */ } }
    }

    // ------------------------------------------------------------------ internals

    private void serveCall(PeerChannel from, long id, String method, Object params) {
        Server server = served.get(method);
        @SuppressWarnings("unchecked") Map<String, Object> args = params instanceof Map ? (Map<String, Object>) params : Json.map();
        if (server != null) {
            boolean[] once = new boolean[1];
            Reply reply = new Reply() {
                @Override public Object peer() { return from; }
                @Override public boolean connected() { return !from.isClosed(); }
                @Override public void result(Object result) { if (take(once)) back(Json.map("id", id, "result", result)); }
                @Override public void error(String code, String message) { if (take(once)) back(Json.map("id", id, "error", Json.map("code", code, "message", message == null ? "" : message))); }
                private void back(Map<String, Object> frame) { send(from, frame, () -> serving.remove(this)); }
            };
            serving.put(reply, from);
            server.serve(args, reply);
            return;
        }
        Page now = page;
        if (now == null) { send(from, Json.map("id", id, "error", Json.map("code", "unavailable", "message", "The page on this phone is not open."))); return; }
        pcCalls.put(id, from);
        Map<String, Object> frame = Json.map("id", id, "method", method, "params", args);
        if ("sync.lists".equals(method)) now.syncLists(frame, (gen, front) -> listsHop(from, id, "posted", gen, front));
        else now.frame(frame);
    }

    private static synchronized boolean take(boolean[] once) {
        if (once[0]) return false;
        once[0] = true;
        return true;
    }

    /** `call` with its topics as the union needs (null: nothing for the device – every topic stays for the other side). */
    private Map<String, Object> topics(Map<String, Object> call, String method, Set<String> mine, Set<String> others) {
        boolean subscribe = "events.subscribe".equals(method);
        if (!subscribe && !"events.unsubscribe".equals(method)) return call;
        Object params = call.get("params");
        Object list = params instanceof Map ? ((Map<?, ?>) params).get("topics") : null;
        if (!(list instanceof List)) return call;
        List<Object> keep = new ArrayList<>();
        synchronized (this) {
            for (Object topic : (List<?>) list) {
                if (!(topic instanceof String)) continue;
                if (subscribe) { mine.add((String) topic); keep.add(topic); }
                else { mine.remove(topic); if (!others.contains(topic)) keep.add(topic); }
            }
        }
        if (!subscribe && keep.isEmpty() && !((List<?>) list).isEmpty()) return null;
        Map<String, Object> copy = new java.util.LinkedHashMap<>(call);
        copy.put("params", Json.map("topics", keep));
        return copy;
    }

    private void answered(Answer answer, Map<String, Object> message) {
        Object error = message.get("error");
        if (error == null) { answer.result(message.get("result")); return; }
        @SuppressWarnings("unchecked") Map<String, Object> failure = error instanceof Map ? (Map<String, Object>) error : Collections.<String, Object>emptyMap();
        String text = Json.str(failure, "message");
        answer.error(text == null || text.isEmpty() ? "Autark refused it." : text, Json.str(failure, "code"));
    }

    private void deliver(Map<String, Object> frame) {
        Page now = page;
        if (now != null) now.frame(frame);
    }

    /** One frame to the page's PC that wants no answer (this phone's device mark, CompanyLink). */
    public void tell(Map<String, Object> frame) { send(channels.used(), frame); }

    private void send(PeerChannel channel, Map<String, Object> frame) {
        if (channel == null) return;
        out.execute(() -> { if (!channel.isClosed()) channel.send(frame); });
    }

    /** The answer to a call of the device: `written` takes the call off its channel's list only once the answer is out. */
    private void send(PeerChannel channel, Map<String, Object> frame, Runnable written) {
        send(channel, frame);
        out.execute(() -> { written.run(); quiet(); });
    }

    /** On `out`: every channel that was left and carries no call any more is done. */
    private void quiet() {
        for (PeerChannel each : leaving.keySet()) {
            if (callChannel.containsValue(each) || pcCalls.containsValue(each) || serving.containsValue(each)) continue;
            Runnable then = leaving.remove(each);
            if (then != null) then.run();
        }
    }
}
