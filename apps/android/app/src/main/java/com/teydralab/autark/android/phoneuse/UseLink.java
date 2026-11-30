// Owns: the app's own calls on the phone's one link (B-078, D6; identity-sync P8, 30.11.2026: no second socket – the
// app's frames share the page's channel through relay/PageLink, with negative ids), so phone use lives as long as the
// phone's connection, also while the app is in the background. It calls phoneUse.attach (model, screen, whether phone use
// is on – again whenever that changes, and at every link to a device) and keeps the list of my PCs the answer brings (the
// connection then pins all of them), and answers the device's call phoneUse.request – one step at a time, on a thread of
// its own (StepThread), with the request's agent (`by`) for the bubble; the AI's question (say with ask) holds the next
// steps until it is answered. Every attach goes there too: a change arrives on Android's main thread (service on/off, the
// disclosure's "Agree"), which may not write to the network (10.11.2026).
// When phone use is off it answers 'off' and shows the enable notification; a build without phone use offers its
// phone-use build instead (PhoneUseUpgrade).
// The device's 'notify' live frames on the 'system' topic become the app's own notifications (AppNotices, B-084).
// It also carries the to-do button's own calls (TodoButton and its Outbox: files.uploadChunk, tasks.addLine, ui.state,
// chats.get, messages.send) – call() sends one request and hands its result or error {message, code} to the caller's
// Answer; a link that ends fails every call still waiting on it; request() is the same, waited for on the caller's thread.
// The link that runs is linked() (one per paired company; the to-do button shows while one does); an attach answer tells
// the same listener, so the bubble's outbox goes out once the link stands again. The bubble's call (BubbleCall) listens to
// the live frames of the chat topic it subscribed (listen(): every live frame besides the two above, and the link's end).
// A notice of the app sends its answer over the same link without waiting for one (the static call: CallNotice's calls.decline).
// Never: acts on a request for another device, or keeps a step beyond its answer.
package com.teydralab.autark.android.phoneuse;

import android.content.Context;
import android.os.Build;
import android.util.DisplayMetrics;
import com.teydralab.autark.android.AppNotices;
import com.teydralab.autark.android.PhoneUseUpgrade;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.PageLink;
import com.teydralab.autark.android.relay.PhoneConnection;
import java.util.Collections;
import java.util.List;
import java.util.Map;

public final class UseLink {
    /** The PCs of the company arrived (phoneUse.attach). */
    public interface Pcs { void changed(List<PhoneConnection.Pc> pcs); }

    /** The answer to one call(): exactly one of the two, on a thread of the link (or the caller's when nothing went out). */
    public interface Answer {
        void result(Object result);
        void error(String message);
        /** The PC's error with its code (null: none given); by default only the message counts. */
        default void error(String message, String code) { error(message); }
    }

    /** The live frames of a topic the bubble's call subscribed, and the link's end. */
    interface Events {
        void event(String name, Map<String, Object> data);
        void closed();
    }

    /** request()'s failure: the PC's message and error code (null: none given), or none when it did not answer in time (`late`). */
    static final class Refused extends Exception {
        final boolean late;
        final String code;
        Refused(String message, boolean late) { this(message, late, null); }
        Refused(String message, boolean late, String code) { super(message); this.late = late; this.code = code; }
    }

    /** What a call hears when this phone has no link to a device right now, or the link ended before the answer. */
    static final String UNLINKED = PageLink.UNLINKED;
    private static volatile UseLink linked;
    private static volatile Runnable linkChanged;

    private final Context context;
    private final String origin;
    private final String deviceId;
    /** The phone's Ed25519 device key (the pairing key): signs voice.planLogin's proof. */
    private final byte[] seed;
    /** The last proof's `at`: each one rises (the PC takes a proof once). */
    private long proofAt;
    private final Pcs pcs;
    private final PageLink link;
    /** Checks the connection now (a call that heard nothing in time: a half-dead link ends and comes back). */
    private final Runnable probe;
    private final StepThread steps = new StepThread((line) -> android.util.Log.w("autark", line));
    private final StepDeadline deadline = new StepDeadline();
    /** My listener for the service turning on or off (one object, so stop() drops exactly mine). */
    private final Runnable onService = this::changed;
    private volatile boolean stopped;
    private volatile Events events;

    /** The company this link goes to (its local origin, no secret): what a value read from the PC belongs to. */
    String origin() { return origin; }

    /** The running link of the paired company, or null (not paired, or between two companies). */
    public static UseLink linked() { return linked; }

    /** `listener` hears (any thread) when linked() changes – the to-do button shows or goes. */
    public static void onLinked(Runnable listener) { linkChanged = listener; }

    private static void tellLinked() {
        Runnable listener = linkChanged;
        if (listener != null) listener.run();
    }

    public UseLink(Context context, String origin, String deviceId, byte[] seed, Pcs pcs, PageLink link, Runnable probe) {
        this.context = context.getApplicationContext();
        this.origin = origin; this.deviceId = deviceId; this.seed = seed; this.pcs = pcs; this.link = link; this.probe = probe;
    }

    private synchronized long nextProofAt() {
        proofAt = Math.max(System.currentTimeMillis(), proofAt + 1);
        return proofAt;
    }

    public void start() {
        UseService.onChange(onService);
        link.serve("phoneUse.request", (params, reply) -> steps.post(() -> handle(params, reply))); // P8: the device's call on the one link
        link.onLive(this::live);
        link.onLinked(() -> steps.post(this::attach)); // every link to a device (another one, or back after none): attach there
        link.onUnlinked(() -> { Events ear = events; if (ear != null) ear.closed(); });
        if (link.linked()) steps.post(this::attach);
        linked = this;
        tellLinked();
    }

    /** Any thread (a company switch stops the old link on a thread of its own, CompanyLink.stop). */
    public void stop() {
        stopped = true;
        UseService.dropChange(onService);
        steps.stop();
        deadline.stop();
        if (linked == this) { linked = null; tellLinked(); }
    }

    /** One request to the PC with this phone's rights (any thread but the main one); `answer` hears its result or error once. */
    public void call(String method, Map<String, Object> params, Answer answer) {
        if (stopped) { answer.error(UNLINKED); return; }
        link.appCall(method, params, new PageLink.Answer() {
            @Override public void result(Object result) { answer.result(result); }
            @Override public void error(String message, String code) { answer.error(message, code); }
        });
    }

    /** call(), waited for on this (non-main) thread at most `ms`: the result, or Refused. */
    Object request(String method, Map<String, Object> params, long ms) throws Refused, InterruptedException {
        java.util.concurrent.atomic.AtomicReference<Object> result = new java.util.concurrent.atomic.AtomicReference<>();
        java.util.concurrent.atomic.AtomicReference<String> error = new java.util.concurrent.atomic.AtomicReference<>();
        java.util.concurrent.atomic.AtomicReference<String> code = new java.util.concurrent.atomic.AtomicReference<>();
        java.util.concurrent.CountDownLatch done = new java.util.concurrent.CountDownLatch(1);
        call(method, params, new Answer() {
            @Override public void result(Object value) { result.set(value); done.countDown(); }
            @Override public void error(String message) { error(message, null); }
            @Override public void error(String message, String why) { code.set(why); error.set(message); done.countDown(); }
        });
        if (!done.await(ms, java.util.concurrent.TimeUnit.MILLISECONDS)) throw new Refused(null, true);
        if (error.get() != null) throw new Refused(error.get(), false, code.get());
        return result.get();
    }

    /** STIMME 21.11.2026: the phone's own dictation hearing (PlanHearing) with the plan login this PC hands to this phone
     *  (voice.planLogin, proven with the device key `seed` – only this native side has it; `fresh` after the plan refused
     *  the copy). */
    public PlanHearing hearing() {
        return PlanHearing.of(new PlanHearing.Pc() {
            @Override public Map<String, Object> login(String language, boolean fresh) throws PlanHearing.Missed, InterruptedException {
                Map<String, Object> params = PlanHearing.loginParams(seed, deviceId, nextProofAt(), language, fresh);
                Object answer;
                try { answer = request("voice.planLogin", params, fresh ? PlanHearing.FRESH_MS : PlanHearing.LOGIN_MS); }
                catch (Refused refused) { throw new PlanHearing.Missed(refused.late ? "Autark did not answer" : "Autark gives no plan login"); }
                if (!(answer instanceof Map)) throw new PlanHearing.Missed("no login");
                @SuppressWarnings("unchecked") Map<String, Object> map = (Map<String, Object>) answer;
                return map;
            }
            @Override public String place() { return origin; }
        }, KeptLogins.of(context)); // 29.11.2026: kept between starts, encrypted – the plan hears without the PC
    }

    /** A call heard nothing in time: the connection checks its link now (a half-dead one ends and comes back). */
    void reconnect() { probe.run(); }

    /** `listener` hears the live frames and the link's end from now on (one at a time: the bubble's call). */
    void listen(Events listener) { events = listener; }

    /** Stops `listener` – only while it is still the one. */
    void unlisten(Events listener) { if (events == listener) events = null; }

    /** Phone use turned on or off, or the person agreed (any thread, often the main one): attach again on the step thread. */
    private void changed() { if (!stopped) steps.post(this::attach); }

    /** phoneUse.attach (on the step thread), with the 'system' topic for the device's notices. */
    private void attach() {
        if (stopped || !link.linked()) return;
        link.appCall("events.subscribe", Json.map("topics", Collections.singletonList("system")), null);
        DisplayMetrics metrics = context.getResources().getDisplayMetrics();
        call("phoneUse.attach", Json.map("model", model(), "ready", UseService.current() != null && UseConsent.agreed(context),
                "screen", Json.map("width", metrics.widthPixels, "height", metrics.heightPixels)), new Answer() {
            @Override public void result(Object result) {
                if (result instanceof Map) {
                    List<PhoneConnection.Pc> list = PhoneConnection.Paired.pcsOf(((Map<?, ?>) result).get("pcs"));
                    if (!list.isEmpty()) pcs.changed(list);
                }
                tellLinked(); // the link stands (again): the bubble's outbox goes out now (TodoButton.sync)
            }
            @Override public void error(String message) { /* the next link attaches again */ }
        });
    }

    /** A live frame of the device: a notice becomes the app's own; every other one goes to the bubble's call, if it listens. */
    private void live(String event, Map<String, Object> data) {
        if ("notify".equals(event)) { AppNotices.event(context, data); return; }
        Events ear = events;
        if (ear != null) ear.event(event, data);
    }

    private void handle(Map<String, Object> request, PageLink.Reply reply) {
        String op = Json.str(request, "op");
        if (op == null) { reply.error("bad_request", "No step."); return; }
        Object args = request.get("args");
        @SuppressWarnings("unchecked") Map<String, Object> params = args instanceof Map ? (Map<String, Object>) args : Json.map();
        UseService service = UseService.current();
        if (service == null || !UseConsent.agreed(context)) {
            EnablePrompt.show(context);
            PhoneUseUpgrade.prompt(context);
            reply.error("off", offText(service != null));
            return;
        }
        // StepDeadline: the step runs on its worker within its limit, so one app that hangs never holds the later steps
        long limit = StepDeadline.limitMs(op, Boolean.TRUE.equals(params.get("ask")), UseService.ASK_MS, Json.num(params, "durationMs", 0));
        try { reply.result(deadline.run(() -> service.run(op, params, Json.str(request, "job"), Json.str(request, "by")), limit)); }
        catch (StepDeadline.Late late) { reply.error("timeout", StepDeadline.lateMessage(op, late.ms)); }
        catch (UseService.UseError error) { reply.error(error.code, String.valueOf(error.getMessage())); }
        catch (InterruptedException stopped) { Thread.currentThread().interrupt(); reply.error("cancelled", "Phone use stopped on the phone."); }
        catch (Exception error) { reply.error("conflict", "The step failed on the phone: " + error.getClass().getSimpleName()); }
    }

    /** The 'off' answer the AI reads: what this phone has and what I do next. */
    private String offText(boolean serviceOn) {
        if (UseConsent.available(context)) return serviceOn ? "The person has not yet agreed to the phone-use disclosure in the app." : "Phone use is off on this phone.";
        if (PhoneUseUpgrade.offered(context)) return "This app build carries no phone use. Autark is fetching its phone-use build by itself now "
                + "(or after one tap on 'Let the AI use this phone'); then the person agrees and switches it on. I try again after that.";
        return "This app build (from Google Play) carries no phone use and cannot add it by itself.";
    }

    /** One RPC call over the running link (any thread: it goes out on the step thread); false without a link. The answer is not awaited. */
    public static boolean call(String method, Map<String, Object> params) {
        UseLink running = linked;
        return running != null && running.link.linked() && running.steps.post(() -> running.link.appCall(method, params, null));
    }

    private static String model() {
        String name = (Build.MANUFACTURER + " " + Build.MODEL).trim();
        return name.isEmpty() ? "Android phone" : name.length() > 60 ? name.substring(0, 60) : name;
    }
}
