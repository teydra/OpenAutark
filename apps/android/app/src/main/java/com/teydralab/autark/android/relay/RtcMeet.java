// Android's only data path after a server introduction. Signalling callbacks run on
// the link's thread. SDP and ICE waits never block that thread or libwebrtc.
package com.teydralab.autark.android.relay;

import com.teydralab.autark.android.relay.find.Pass;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Map;
import java.util.concurrent.CancellationException;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.FutureTask;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.function.Consumer;
import java.util.function.Function;

public final class RtcMeet {
    private static volatile RtcEngine engine;
    private static final Semaphore SLOTS = new Semaphore(8);
    private static final Executor WORK = Executors.newCachedThreadPool(task -> {
        Thread thread = new Thread(task, "autark-intro");
        thread.setDaemon(true);
        return thread;
    });

    public static void use(RtcEngine nativeEngine) { engine = nativeEngine; }
    private static final java.util.List<String> STUN = Arrays.asList("stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302");

    /** A connection whose offer and answer go over the public relays (Finding), with no meeting server: `exchange` hands the
        other device's answer to an offer. `pass`: also through this company PC (null: straight only). `then` gets the pipe,
        or null when none came about. */
    static void offer(Pass pass, Function<String, CompletableFuture<String>> exchange, Consumer<Pipe> then) {
        make(rtc -> RtcIntro.offer(rtc, STUN, pass, sdp -> waitFor(exchange.apply(sdp), 15_000)), then);
    }

    /** The other end of it. */
    static void answer(Pass pass, String offer, Consumer<String> send, Consumer<Pipe> then) {
        make(rtc -> RtcIntro.answer(rtc, STUN, pass, offer, send::accept), then);
    }

    private interface Making { Pipe with(RtcEngine rtc) throws IOException; }

    private static void make(Making making, Consumer<Pipe> then) {
        RtcEngine rtc = engine;
        if (rtc == null || !SLOTS.tryAcquire()) { then.accept(null); return; }
        WORK.execute(() -> {
            Pipe pipe = null;
            try { pipe = making.with(rtc); } catch (IOException | RuntimeException none) { /* null says it */ }
            finally { SLOTS.release(); }
            then.accept(pipe);
        });
    }

    interface Signalling {
        CompletableFuture<Map<String,Object>> send(Map<String,Object> frame);
        void reply(Map<String,Object> frame);
        boolean up();
    }

    private final Signalling link;
    private final RelayLink.Person person;

    RtcMeet(Signalling link, RelayLink.Person person) { this.link = link; this.person = person; }

    private boolean post(Runnable work) {
        if (person != null) return person.post(work);
        work.run();
        return true;
    }

    static boolean matches(String fp, String pub) {
        if (fp == null || pub == null || pub.length() > 64) return false;
        try {
            byte[] key = Crypto.fromB64url(pub);
            return key.length == 32 && fp.equals(Crypto.fingerprint(key));
        } catch (IllegalArgumentException bad) { return false; }
    }

    private static <T> T waitFor(CompletableFuture<T> result, long ms) throws IOException {
        try { return result.get(ms, TimeUnit.MILLISECONDS); }
        catch (InterruptedException stopped) { Thread.currentThread().interrupt(); throw new IOException("Interrupted."); }
        catch (ExecutionException | TimeoutException failed) { throw new IOException("No direct connection."); }
        finally { result.cancel(false); }
    }

    private static final class Refusal extends IOException {
        final String code;
        final long wait;
        Refusal(String code, long wait) { this.code = code; this.wait = wait; }
    }

    private String exchange(String fp, String offer) throws IOException {
        CompletableFuture<Map<String,Object>> result = new CompletableFuture<>();
        if (!post(() -> {
            if (result.isDone()) return;
            CompletableFuture<Map<String,Object>> request = link.send(Json.map("t","intro","to",fp,"op","offer","sdp",offer));
            request.whenComplete((frame,error) -> result.complete(frame));
            result.whenComplete((frame,error) -> request.cancel(false));
        })) return null;
        Map<String,Object> answer = waitFor(result, 15_000);
        if (answer != null && "error".equals(answer.get("t"))) {
            String code = Json.str(answer,"code");
            if (person != null) throw new Refusal(code, Json.num(answer,"wait",0));
            if ("update_required".equals(code)) throw new RelayLink.UpdateRequired(RelayLink.UPDATE_DEVICES);
            if ("rate_limited".equals(code)) throw new RelayLink.Busy(RelayLink.refusal(code));
        }
        if (answer == null || !fp.equals(answer.get("from")) || !matches(fp, Json.str(answer,"pub"))
                || !"answer".equals(answer.get("op"))) return null;
        return Json.str(answer,"sdp");
    }

    Pipe dial(String fp) throws IOException {
        if (!link.up() || engine == null || !SLOTS.tryAcquire()) throw new IOException("No direct connection available.");
        try { return RtcIntro.offer(engine, STUN, sdp -> exchange(fp, sdp)); }
        finally { SLOTS.release(); }
    }

    /** Called on My ID's thread, and so is the handoff. Cancelling never leaves an unowned pipe. */
    CompletableFuture<Map<String,Object>> open(String fp, Consumer<Pipe> then, java.util.function.BiConsumer<String,Long> refused) {
        CompletableFuture<Map<String,Object>> result = new CompletableFuture<>();
        result.whenComplete((ignored,error) -> { if (error != null) then.accept(null); });
        WORK.execute(() -> {
            Pipe came;
            try { came = dial(fp); }
            catch (Refusal reason) {
                post(() -> { if (result.complete(Json.map())) refused.accept(reason.code, reason.wait); });
                return;
            } catch (IOException | RuntimeException failed) { came = null; }
            Pipe raw = came;
            if (!post(() -> {
                boolean completed = result.complete(Json.map());
                if (completed && link.up()) then.accept(raw);
                else {
                    if (raw != null) raw.close();
                    if (completed) then.accept(null);
                }
            }) && raw != null) raw.close();
        });
        return result;
    }

    void incoming(Map<String,Object> frame, boolean eligible) {
        Object ref = frame.get("ref");
        String fp = Json.str(frame,"from"), src = Json.str(frame,"src");
        Runnable no = () -> link.reply(Json.map("t","intro","ref",ref,"op","no"));
        if (person == null || src == null || !src.matches("[0-9a-f]{16}") || !eligible || !matches(fp, Json.str(frame,"pub")) || engine == null || !SLOTS.tryAcquire()) {
            no.run();
            return;
        }
        WORK.execute(() -> {
            boolean[] replied = { false };
            try {
                Pipe raw = RtcIntro.answer(engine, STUN, Json.str(frame,"sdp"), sdp -> {
                    replied[0] = post(() -> link.reply(Json.map("t","intro","ref",ref,"op","answer","sdp",sdp)));
                    if (!replied[0]) throw new IOException("Stopped.");
                });
                if (!post(() -> { if (link.up()) person.introduced(raw, fp, src); else raw.close(); })) raw.close();
            } catch (IOException | RuntimeException failed) {
                if (!replied[0]) post(no);
            } finally { SLOTS.release(); }
        });
    }

    // Pairing can have two requests at once: the original wait and the person's cancel.
    // These are temporary channels only. A connected PC owns its own pipe after handoff.
    private final Set<FutureTask<?>> pairs = new HashSet<>();
    private boolean ended;

    synchronized void stopPairs() {
        ended = true;
        for (FutureTask<?> pair : pairs) pair.cancel(true);
    }

    /** Exactly one sealed request/reply per direct pairing channel. */
    Map<String,Object> pair(String fp, String e, String c, long timeoutMs) throws IOException {
        FutureTask<Map<String,Object>> task = new FutureTask<>(() -> exchangePair(fp, e, c, timeoutMs));
        synchronized (this) {
            if (ended) throw new IOException("Pairing ended.");
            pairs.add(task);
        }
        try {
            WORK.execute(task);
            return task.get(timeoutMs, TimeUnit.MILLISECONDS);
        } catch (ExecutionException failed) {
            if (failed.getCause() instanceof IOException) throw (IOException) failed.getCause();
            throw new IOException("Pairing failed.", failed.getCause());
        } catch (InterruptedException stopped) {
            Thread.currentThread().interrupt();
            throw new IOException("Interrupted.");
        } catch (CancellationException | TimeoutException stopped) {
            throw new IOException("Pairing ended.");
        } finally {
            task.cancel(true);
            synchronized (this) { pairs.remove(task); }
        }
    }

    private Map<String,Object> exchangePair(String fp, String e, String c, long timeoutMs) throws IOException {
        Pipe pipe = dial(fp);
        CompletableFuture<Map<String,Object>> result = new CompletableFuture<>();
        try {
            pipe.listen(new Pipe.Listener() {
                @Override public void message(byte[] data, boolean text) {
                    if (text) try {
                        Map<String,Object> frame = Json.object(new String(data, StandardCharsets.UTF_8));
                        if ("pairReply".equals(frame.get("t")) && frame.size() == 2
                                && (frame.get("c") instanceof String || frame.get("error") instanceof String)) {
                            result.complete(frame);
                            return;
                        }
                    } catch (IllegalArgumentException bad) { /* end below */ }
                    closed();
                }
                @Override public void closed() { result.completeExceptionally(new IOException("No pairing reply.")); }
            });
            if (Thread.currentThread().isInterrupted()) throw new IOException("Pairing ended.");
            pipe.sendText(Json.write(Json.map("t","pair","e",e,"c",c)));
            return waitFor(result, timeoutMs);
        } finally { pipe.close(); }
    }
}
