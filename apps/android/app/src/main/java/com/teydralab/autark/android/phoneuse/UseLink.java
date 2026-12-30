// Owns: the app's own calls on the phone's one link (B-078, D6; identity-sync P8, 30.11.2026: no second socket – the
// app's frames share the page's channel through relay/PageLink, with negative ids), so phone use lives as long as the
// phone's connection, also while the app is in the background. It calls phoneUse.attach (model, screen, whether phone use
// is on – again whenever that changes, and at every link to a device) and keeps the list of my PCs the answer brings (the
// connection then pins all of them), and answers the device's call phoneUse.request – one step at a time, on a thread of
// its own (StepThread), with the request's agent (`by`) for the bubble; the AI's question (say with ask) holds the next
// steps until it is answered. Every attach goes there too: a change arrives on Android's main thread (service on/off, the
// disclosure's "Agree"), which may not write to the network (10.11.2026).
// Main 4bd9f24a (phone use status honest on connection loss), in the P8 shape: the bubble hears this link's own owner
// object (stable while the link object lives) go up at each attach answer and down when the link to every device ends, so
// a redraw never shows a lost link as working; 'done' is taken at once, never queued behind the run's own steps, and the
// steps of that run still waiting are refused instead of reviving it (StepOrder, cleared when the link ends); a step
// starts only while no silent update is being handed to Android (UpdatePhoneGate). 'alive', also taken at once, says that a
// run still works (Relock: the phone it opened stays open for it); 'done' with `over` says that it really ended.
// When phone use is off it answers 'off' and shows the enable notification; a build without phone use offers its
// phone-use build instead (PhoneUseUpgrade).
// The device's 'notify' live frames on the 'system' topic become the app's own notifications (AppNotices, B-084).
// It also carries the to-do button's own calls (TodoButton and its Outbox: files.uploadChunk, tasks.addLine, ui.state,
// chats.get, phoneUse.line) – call() sends one request and hands its result or error {message, code} to the caller's
// Answer; a link that ends fails every call still waiting on it; request() is the same, waited for on the caller's thread.
// Every paired company has its link, whichever is on screen (running()); linked() is the one of the company on screen (show(),
// CompanyLink), which the bubble, the drafts and "Hey Autark" follow. One screen: agents of two companies take turns (OneScreen).
// The to-do button shows while there is a linked() one; an attach answer tells
// the same listener, so the bubble's outbox goes out once the link stands again. The bubble's call (BubbleCall) listens to
// the live frames of the chat topic it subscribed (listen(): every live frame besides the two above, and the link's end).
// `task.draft` (the PC's old shared line changed) goes nowhere: the bubble's draft is its own (DraftHandover).
// The app's incoming calls use it too (CallNotice: calls.live after each attach answer, calls.decline at a tap), and so do
// other apps' calls noticed for Meetings (CallWatch: appCalls.report).
// An adb stream with the phone's debugging rights (op `shell`, 2.1.145) goes to shell/FullAccess, which asks its own switch.
// A program an agent wrote for the app (op `code`) goes to code/AgentCode, which has a switch of its own too; every 'done' of its job ends it.
// 28.12.2026: when a runtime lives inside this phone beside the PC the page is on (PageLink.here), the phone attaches there too, over
// 127.0.0.1, and that runtime works this phone's screen by itself: its steps, its done and its status are a side of their own
// (Side). The person's moonwalk.* calls go to the runtime that does the job (MoonWay); every other call stays with the PC.
// Each attach answer also keeps the plan login the phone hears with by itself young, for a time without the PC (T62).
// Never: acts on a request for another device, or keeps a step beyond its answer.
package com.teydralab.autark.android.phoneuse;

import android.content.Context;
import android.os.Build;
import android.util.DisplayMetrics;
import com.teydralab.autark.android.AgentsHere;
import com.teydralab.autark.android.AppNotices;
import com.teydralab.autark.android.CallNotice;
import com.teydralab.autark.android.CallWatch;
import com.teydralab.autark.android.PhoneUseUpgrade;
import com.teydralab.autark.android.UpdatePhoneGate;
import com.teydralab.autark.android.code.AgentCode;
import com.teydralab.autark.android.phonepc.PhonePc;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.PageLink;
import com.teydralab.autark.android.shell.FullAccess;
import com.teydralab.autark.android.relay.PhoneConnection;
import java.util.Collections;
import java.util.List;
import java.util.Map;

public final class UseLink {
    /** The PCs of the company arrived (phoneUse.attach). */
    public interface Pcs { void changed(List<PhoneConnection.Pc> pcs); }

    /** The answer to one call(): exactly one of the two, on a thread of the link (or the caller's when nothing went out). */
    public interface Answer extends PageLink.Answer {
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
    /** Every company's link, whichever is on screen. */
    private static final java.util.Set<UseLink> RUNNING = new java.util.concurrent.CopyOnWriteArraySet<>();
    private static volatile Runnable linkChanged;
    private static volatile Runnable reachChanged;
    private static volatile java.util.function.Consumer<Map<String, Object>> moonEar;

    private final Context context;
    private final String origin;
    private final String deviceId;
    /** The phone's Ed25519 device key (the pairing key): signs voice.planLogin's proof. */
    private final byte[] seed;
    /** The last proof's `at`: each one rises (the PC takes a proof once). */
    private long proofAt;
    private final Pcs pcs;
    private final PageLink link;
    private final SharedFiles sharedFiles;
    /** Checks the connection now (a call that heard nothing in time: a half-dead link ends and comes back). */
    private final Runnable probe;
    /** The fingerprint of the PC the link is on now, or null: whose login the phone holds (PlanHearing). */
    private final java.util.function.Supplier<String> pcNow;
    private final StepThread steps = new StepThread((line) -> android.util.Log.w("autark", line));
    private final StepDeadline deadline = new StepDeadline();
    /** My listener for the service turning on or off (one object, so stop() drops exactly mine). */
    private final Runnable onService = this::changed;
    private volatile boolean stopped;
    private volatile String company;
    private volatile Events events;
    /** One runtime that works this phone's screen: the PC the page is on, or the one inside this phone. */
    private static final class Side {
        /** Who the bubble's status belongs to (UseService.link / finished / beginStep): stable while the link object lives. */
        final Object owner = new Object();
        /** Steps received but not yet admitted, per run (done refuses that run's waiting ones); guarded by lock. */
        final StepOrder order = new StepOrder();
        final boolean here;
        Side(boolean here) { this.here = here; }
    }
    private final Side pc = new Side(false), here = new Side(true);
    private final MoonWay moon = new MoonWay();
    /** The channel on which the runtime inside this phone knows the screen, or null. */
    private volatile Object hereReady;
    private final Object lock = new Object();
    private static final String FINISHED = "This phone-use job finished before the step could run.";

    /** The company this link goes to (its local origin, no secret): what a value read from the PC belongs to. */
    String origin() { return origin; }

    /** Whether the paired company has a live device link now. */
    boolean reachable() { return !stopped && link.linked(); }

    /** This phone's device id in the paired company: the bubble keeps its recipient per company under it (BubbleTarget). */
    public String deviceId() { return deviceId; }

    /** The company's id in this phone's own list: its notices and calls carry it. */
    public UseLink of(String company) { this.company = company; return this; }
    public String company() { return company; }

    /** Until stop(); reachable() says whether a device answers. */
    public boolean running() { return !stopped; }

    /** The running links of all companies. */
    public static java.util.List<UseLink> all() { return new java.util.ArrayList<>(RUNNING); }

    /** The running link of `company`, on screen or not, or null. */
    public static UseLink find(String company) {
        for (UseLink one : RUNNING) if (company != null && company.equals(one.company)) return one;
        return null;
    }

    /** The link of the company on screen, or null (not paired, or between two companies). */
    public static UseLink linked() { return linked; }

    /** ✕ already blocks every touch here. Cancel the person's model call too, even if it is still thinking. */
    static void stopMoon(UseState.Run shown) {
        UseLink link = runs(shown);
        String prefix = MoonWay.JOB;
        if (link == null || shown.job == null || !shown.job.startsWith(prefix)) return;
        String id = shown.job.substring(prefix.length());
        if (id.isEmpty()) return;
        Answer nobody = new Answer() {
            @Override public void result(Object result) {}
            @Override public void error(String message) {} // the phone itself still refuses this run
        };
        if (shown.link == link.here.owner) link.steps.post(() -> link.hereCall("moonwalk.stop", Json.map("id", id), nobody));
        else if (shown.link == link.pc.owner) link.steps.post(() -> link.call("moonwalk.stop", Json.map("id", id), nobody));
    }

    /** The link whose agent does `shown`: the company on screen may be another one. */
    private static UseLink runs(UseState.Run shown) {
        if (shown != null) for (UseLink one : RUNNING) if (shown.link == one.pc.owner || shown.link == one.here.owner) return one;
        return null;
    }

    /** The person's words for the run `shown`, when the runtime inside this phone runs it: they go straight there (the outbox knows
     *  only the PC). False: it is not one of its runs. */
    static boolean lineHere(UseState.Run shown, String words, Runnable taken, Runnable lost) {
        UseLink link = runs(shown);
        if (link == null || shown.link != link.here.owner) return false;
        Map<String, Object> line = Json.map("job", shown.job, "id", java.util.UUID.randomUUID().toString(), "text", words);
        if (!link.steps.post(() -> link.hereCall("phoneUse.line", line, new Answer() {
            @Override public void result(Object result) { taken.run(); }
            @Override public void error(String message) { lost.run(); }
        }))) lost.run();
        return true;
    }

    /** `listener` hears (any thread) when linked() changes – the to-do button shows or goes. */
    public static void onLinked(Runnable listener) { linkChanged = listener; }

    /** `listener` hears (any thread) when reachable() changed: the way to the device ended or stands again. */
    static void onReach(Runnable listener) { reachChanged = listener; }

    /** `listener` hears (any thread) what the linked company's Moonwalk jobs do now (moonwalk.state): the open session in the bubble. */
    static void onMoon(java.util.function.Consumer<Map<String, Object>> listener) { moonEar = listener; }

    private static void tellLinked() {
        Runnable listener = linkChanged;
        if (listener != null) listener.run();
    }

    private static void tellReach() {
        Runnable listener = reachChanged;
        if (listener != null) listener.run();
    }

    public UseLink(Context context, String origin, String deviceId, byte[] seed, Pcs pcs, PageLink link, Runnable probe, java.util.function.Supplier<String> pcNow) {
        this.context = context.getApplicationContext();
        sharedFiles = new SharedFiles(this.context, deviceId);
        this.origin = origin; this.deviceId = deviceId; this.seed = seed; this.pcs = pcs; this.link = link; this.probe = probe; this.pcNow = pcNow;
    }

    private synchronized long nextProofAt() {
        proofAt = Math.max(System.currentTimeMillis(), proofAt + 1);
        return proofAt;
    }

    public void start() {
        UseService.onChange(onService);
        AgentsHere.link(onService);
        link.serve("phoneUse.request", this::received); // P8: the device's call on the one link
        link.onLive(this::live);
        link.onLinked(this::reach); // told apart from what the link does then: "Hey Autark" hears it whatever that comes to
        link.onLinked(() -> steps.post(this::attach)); // every link to a device (another one, or back after none): attach there
        link.onUnlinked(this::unlinked);
        link.onUnlinked(this::reach);
        link.onHereLive(this::hereLive);
        link.onHere(() -> steps.post(this::attachHere));
        steps.post(this::attachHere);
        if (link.linked()) steps.post(this::attach);
        RUNNING.add(this);
    }

    private void reach() { if (linked == this) tellReach(); }

    /** The company on screen is `next`'s now (null: none); the others keep running. Any thread. */
    public static void show(UseLink next) {
        synchronized (UseLink.class) {
            if (linked == next) return;
            linked = next;
        }
        tellLinked();
        tellReach();
        if (next != null && next.reachable()) CallWatch.linked(next); // a call that waited while no company was on screen
    }

    /** Any thread (a company switch stops the old link on a thread of its own, CompanyLink.stop). */
    public void stop() {
        synchronized (lock) { stopped = true; pc.order.clear(); here.order.clear(); }
        RUNNING.remove(this);
        OneScreen.HERE.gone(this);
        UseService.dropChange(onService);
        AgentsHere.unlink(onService);
        steps.stop();
        deadline.stop();
        sharedFiles.stop();
        FullAccess.end(deviceId);
        AgentCode.end(deviceId);
        UseService service = UseService.current();
        if (service != null) { service.link(pc.owner, false); service.link(here.owner, false); }
        depart();
    }

    /** Unpublish at the UI's switch, not after asynchronous socket cleanup. */
    public void depart() {
        synchronized (UseLink.class) {
            if (linked != this) return;
            linked = null;
        }
        tellLinked();
    }

    /** One request to the PC with this phone's rights (any thread: the write goes out on the link's own); `answer` hears its result or error once. */
    public void call(String method, Map<String, Object> params, Answer answer) {
        if (stopped) { answer.error(UNLINKED); return; }
        link.appCall(method, params, new PageLink.Answer() {
            @Override public void result(Object result) { answer.result(result); }
            @Override public void error(String message, String code) { answer.error(message, code); }
        });
    }

    /** A request from a UI surface: queue the write on this link's step thread. */
    public void callAsync(String method, Map<String, Object> params, Answer answer) {
        Answer told = method.startsWith("moonwalk.") ? moonAnswer(false, answer) : answer;
        if (!steps.post(() -> routed(method, params, answer, () -> call(method, params, told)))) answer.error(UNLINKED);
    }

    /** One moonwalk.* call to the runtime inside this phone. */
    private void hereCall(String method, Map<String, Object> params, Answer answer) {
        if (stopped) { answer.error(UNLINKED); return; }
        Answer told = moonAnswer(true, answer);
        link.hereCall(method, params, new PageLink.Answer() {
            @Override public void result(Object result) { told.result(result); }
            @Override public void error(String message, String code) { told.error(message, code); }
        });
    }

    /** `toPc` as before, or the runtime inside this phone for a Moonwalk that is its own (MoonWay). */
    private void routed(String method, Map<String, Object> params, Answer answer, Runnable toPc) {
        Object channel = hereReady;
        boolean ready = channel != null && channel == link.herePeer();
        if (!method.startsWith("moonwalk.") || !moon.here(method, params, ready, now())) { toPc.run(); return; }
        if (!MoonWay.isStart(method)) {
            hereCall(method, params, answer);
            if (MoonWay.STATE.equals(method) && link.linked() && !link.pageIsHere()) toPc.run(); // both tell theirs; each answer holds all
            return;
        }
        hereCall(method, params, new Answer() {
            @Override public void result(Object result) { answer.result(result); }
            @Override public void error(String message) { error(message, null); }
            @Override public void error(String message, String code) {
                boolean linkedToPc = link.linked() && !link.pageIsHere();
                // Without a PC the phone's own sentence stands: it says what is missing here.
                if (linkedToPc && MoonWay.pcMayStart(code, UNLINKED.equals(message))) steps.post(toPc);
                else answer.error(message, code);
            }
        });
    }

    /** The person opened the moon: the runtime that will do the job gets its model ready, so that the first look waits for less. */
    void moonOpens() {
        Answer nobody = new Answer() {
            @Override public void result(Object result) {}
            @Override public void error(String message) {} // an older one starts it with the job
        };
        moonWarm(Json.map(), nobody);
    }

    /** One moonwalk.warm to the runtime that will do the job. */
    void moonWarm(Map<String, Object> params, Answer answer) {
        Runnable toPc = () -> call(MoonWay.WARM, params, answer);
        if (!steps.post(() -> routed(MoonWay.WARM, params, new Answer() {
            @Override public void result(Object result) {
                if (result instanceof Map && Boolean.FALSE.equals(((Map<?, ?>) result).get("ready"))) steps.post(toPc); // no account here: the PC will do it
                else answer.result(result);
            }
            @Override public void error(String message) { steps.post(toPc); }
        }, toPc))) answer.error(UNLINKED);
    }

    /** Whether a Moonwalk on this phone can start now: on the PC or on the phone itself. */
    boolean moonReach() { return reachable() || !stopped && hereReady != null; }

    /** Why none can, and where the person turns on that the phone does it alone. */
    static String noMoon(Context context) {
        if (PhonePc.wanted(context)) return "Autark on this phone is not ready yet. Settings › Devices shows why.";
        Map<String, Object> own = PhonePc.state(context, null);
        return own != null && Boolean.TRUE.equals(own.get("available"))
                ? "Autark is not connected. To use Moonwalk with this phone alone, turn on “Run agents on this phone” in Settings › Devices."
                : "No connection. Try again when Autark is connected.";
    }

    private static long now() { return android.os.SystemClock.elapsedRealtime(); }

    /** This tap is for the link and device channel checked on the screen, never a later one. */
    void callCurrentAsync(String method, Map<String, Object> params, Answer answer) {
        Pinned channel = pinned();
        Answer told = method.startsWith("moonwalk.") ? moonAnswer(false, answer) : answer;
        if (!steps.post(() -> {
            if (linked != this) { answer.error(UNLINKED); return; }
            routed(method, params, answer, () -> channel.call(method, params, told));
        })) answer.error(UNLINKED);
    }

    /** A notice reply or outbox round uses one channel, including the check for an older PC. */
    public Pinned pinned() { return new Pinned(); }

    public final class Pinned implements PageLink.Pinned {
        private final PageLink.Pinned channel = link.pinned();
        private Pinned() {}

        @Override public void call(String method, Map<String, Object> params, PageLink.Answer answer) {
            if (stopped) { answer.error(UNLINKED, "unavailable"); return; }
            channel.call(method, params, answer);
        }

        Object request(String method, Map<String, Object> params, long ms) throws Refused, InterruptedException {
            return UseLink.this.request(this, method, params, ms);
        }
    }

    /** call(), waited for on this (non-main) thread at most `ms`: the result, or Refused. */
    Object request(String method, Map<String, Object> params, long ms) throws Refused, InterruptedException {
        return request(null, method, params, ms);
    }

    private Object request(Pinned pinned, String method, Map<String, Object> params, long ms) throws Refused, InterruptedException {
        java.util.concurrent.atomic.AtomicReference<Object> result = new java.util.concurrent.atomic.AtomicReference<>();
        java.util.concurrent.atomic.AtomicReference<String> error = new java.util.concurrent.atomic.AtomicReference<>();
        java.util.concurrent.atomic.AtomicReference<String> code = new java.util.concurrent.atomic.AtomicReference<>();
        java.util.concurrent.CountDownLatch done = new java.util.concurrent.CountDownLatch(1);
        Answer answer = new Answer() {
            @Override public void result(Object value) { result.set(value); done.countDown(); }
            @Override public void error(String message) { error(message, null); }
            @Override public void error(String message, String why) { code.set(why); error.set(message); done.countDown(); }
        };
        if (pinned == null) call(method, params, answer);
        else pinned.call(method, params, answer);
        if (!done.await(ms, java.util.concurrent.TimeUnit.MILLISECONDS)) throw new Refused(null, true);
        // A broken link is not a PC refusing this address. Keep the entry for another round
        // (also when only the acknowledgement was lost), rather than looking for a move on a dead link.
        if (error.get() != null) throw new Refused(error.get(), false, pinned != null && UNLINKED.equals(error.get()) ? null : code.get());
        return result.get();
    }

    /** task_7h78g0xj: "Forget this phone" – the device the link is on ends this phone's own row (phone.forget over the
     *  link; a device names nobody else; it answers before that ends the link). `gone` (LeaveWishes.gone, may be null): the
     *  signed goodbye the device hands on; one from before 23.12.2026 refuses it and is asked without. True only when the device
     *  answered {ok: true} within `ms`; no link, an error or no answer is false. A thread of the caller's own, never the main one. */
    public boolean forgetHere(long ms, Map<String, Object> gone) throws InterruptedException {
        try {
            Object answer = request(FORGET_METHOD, gone == null ? Json.map() : Json.map("gone", gone), ms);
            return answer instanceof Map && Boolean.TRUE.equals(((Map<?, ?>) answer).get("ok"));
        } catch (Refused refused) {
            return gone != null && !refused.late && !"unavailable".equals(refused.code) && forgetHere(ms, null);
        }
    }

    /** The PC's method by which a paired phone removes itself (apps/desktop runtime/rpc/handlers/phone-use.ts). */
    static final String FORGET_METHOD = "phone.forget";

    /** Stanislaus 21.12.2026: "Delete › All my devices" – the device the link is on takes this phone's person out of the
     *  company on all their devices (phone.leave, no params: it names only the caller's own person; it answers once another PC
     *  of the company kept the leave, or it was the last one). True only on {ok: true} within `ms`; anything else is no PC's yes. */
    public boolean leaveHere(long ms) throws InterruptedException {
        try {
            Object answer = request(LEAVE_METHOD, Json.map(), ms);
            return answer instanceof Map && Boolean.TRUE.equals(((Map<?, ?>) answer).get("ok"));
        } catch (Refused refused) {
            return false;
        }
    }

    /** The PC's method by which a paired phone's person leaves the company on all their devices (phone-use.ts). */
    static final String LEAVE_METHOD = "phone.leave";

    /** STIMME 21.11.2026: the phone's own dictation hearing (PlanHearing) with the plan login this PC hands to this phone
     *  (voice.planLogin, proven with the device key `seed` – only this native side has it; `fresh` after the plan refused
     *  the copy, or when it and the PC's own are ageing). */
    public PlanHearing hearing() {
        return PlanHearing.of(new PlanHearing.Pc() {
            @Override public Map<String, Object> login(String language, boolean fresh) throws PlanHearing.Missed, InterruptedException {
                return ask("voice.planLogin", PlanHearing.loginParams(seed, deviceId, nextProofAt(), language, fresh), fresh ? PlanHearing.FRESH_MS : PlanHearing.LOGIN_MS);
            }
            @Override public Map<String, Object> live(String language) throws PlanHearing.Missed, InterruptedException {
                return ask("voice.liveLogin", PlanHearing.liveParams(seed, deviceId, nextProofAt(), language), FluxPass.ASK_MS);
            }
            private Map<String, Object> ask(String method, Map<String, Object> params, long ms) throws PlanHearing.Missed, InterruptedException {
                Object answer;
                try { answer = request(method, params, ms); }
                catch (Refused refused) { throw new PlanHearing.Missed(refused.late ? "Autark did not answer" : "Autark gives no login"); }
                if (!(answer instanceof Map)) throw new PlanHearing.Missed("no login");
                @SuppressWarnings("unchecked") Map<String, Object> map = (Map<String, Object>) answer;
                return map;
            }
            @Override public String place() { return origin; }
            @Override public String id() { return pcNow.get(); }
        }, KeptLogins.of(context)); // 29.11.2026: kept between starts, encrypted – the plan hears without the PC
    }

    /** A call heard nothing in time: the connection checks its link now (a half-dead one ends and comes back). */
    void reconnect() { probe.run(); }

    /** `listener` hears the live frames and the link's end from now on (one at a time: the bubble's call). */
    void listen(Events listener) { events = listener; }

    /** Stops `listener` – only while it is still the one. */
    void unlisten(Events listener) { if (events == listener) events = null; }

    /** Phone use turned on or off, the person agreed or changed what agents may do here (any thread, often the main one): attach again on the step thread. */
    private void changed() {
        if (stopped) return;
        steps.post(this::attach);
        steps.post(this::attachHere);
    }

    /** This phone's list of PCs misses the runtime that runs in here: phoneUse.attach brings the list (any thread). */
    public void listAgain() { if (!stopped) steps.post(this::attach); }

    private Map<String, Object> screen() {
        DisplayMetrics metrics = context.getResources().getDisplayMetrics();
        return Json.map("model", model(), "ready", ready(UseService.current()),
                "screen", Json.map("width", metrics.widthPixels, "height", metrics.heightPixels));
    }

    /** The same at the runtime inside this phone (on the step thread), at each of its channels and at every change; without one its
     *  side goes down. Its list of PCs is the company's, which the page's PC tells already. */
    private void attachHere() {
        if (stopped) return;
        Object channel = link.herePeer();
        if (channel == null || channel != hereReady) hereDown();
        if (channel == null) return;
        link.hereCall("events.subscribe", Json.map("topics", Collections.singletonList("system")), null);
        hereCall("phoneUse.attach", screen(), new Answer() {
            @Override public void result(Object result) {
                synchronized (lock) {
                    if (stopped || channel != link.herePeer()) return;
                    hereReady = channel;
                    UseService service = UseService.current();
                    if (service != null) service.link(here.owner, true);
                }
            }
            @Override public void error(String message) { /* the next channel attaches again */ }
        });
    }

    private void hereDown() {
        synchronized (lock) {
            if (hereReady == null) return;
            hereReady = null;
            down(here);
        }
    }

    /** The way to that runtime ended: its waiting steps go and its status in the bubble goes down (with lock). */
    private void down(Side side) {
        side.order.clear();
        moon.gone(side.here);
        UseService service = UseService.current();
        if (service != null) service.link(side.owner, false);
    }

    /** phoneUse.attach (on the step thread), with the 'system' topic for the device's notices. */
    private void attach() {
        if (stopped || !link.linked()) return;
        link.appCall("events.subscribe", Json.map("topics", Collections.singletonList("system")), null);
        call("phoneUse.attach", screen(), new Answer() {
            @Override public void result(Object result) {
                synchronized (lock) {
                    UseService service = UseService.current();
                    if (!stopped && service != null) service.link(pc.owner, true); // back: the AI's bubble drops its "no connection"
                }
                if (result instanceof Map) {
                    List<PhoneConnection.Pc> list = PhoneConnection.Paired.pcsOf(((Map<?, ?>) result).get("pcs"));
                    if (!list.isEmpty()) pcs.changed(list);
                }
                tellAgents();
                if (linked == UseLink.this) tellLinked(); // the link stands (again): the bubble's outbox goes out now (TodoButton.sync)
                CallNotice.restore(context, UseLink.this); // rings missed or ended while it was away
                CallWatch.linked(UseLink.this); // and what other apps' calls did meanwhile
                readyWithoutPc();
            }
            @Override public void error(String message) { /* the next link attaches again */ }
        });
    }

    /** T62: the login the phone hears with by itself is made young again while a PC is there to do it (PlanHearing.upToDate); on a
     *  thread of its own, because the PC's answers come on the link's. */
    private void readyWithoutPc() {
        Thread worker = new Thread(() -> {
            try { hearing().upToDate(); } catch (InterruptedException stopped) { Thread.currentThread().interrupt(); }
        }, "autark-login");
        worker.setDaemon(true);
        worker.start();
    }

    /** What the person decided here about agents, to this company's PC, which shows it. An older PC does not know the call; the phone
     *  refuses by itself all the same. */
    private void tellAgents() {
        AgentsHere.Word word = AgentsHere.word(context, deviceId);
        if (word == null) return;
        call("phoneUse.agents", Json.map("on", word.on, "news", word.news), new Answer() {
            @Override public void result(Object result) {
                if (!stopped && result instanceof Map) AgentsHere.heard(context, deviceId, word, !Boolean.FALSE.equals(((Map<?, ?>) result).get("on")));
            }
            @Override public void error(String message) { /* an older PC, or the link went: the next attach tells it */ }
        });
    }

    /** An agent's step may run: the person lets it (AgentsHere, the disclosure) and Android has the service on. */
    private boolean ready(UseService service) { return service != null && UseConsent.agreed(context) && AgentsHere.screen(context); }

    /** A live frame of the device: a notice becomes the app's own, the old shared line's change is nobody's here; every
     *  other one goes to the bubble's call, if it listens. */
    private void live(String event, Map<String, Object> data) {
        if ("notify".equals(event)) { AppNotices.event(context, company, data); return; }
        if ("task.draft".equals(event)) return;
        if ("moonwalk.state".equals(event)) moonState(link.pageIsHere(), data);
        Events ear = events;
        if (ear != null) ear.event(event, data);
    }

    /** What one runtime's Moonwalk jobs do now, to the open session, together with the other's: a job that one does not know is not over. */
    @SuppressWarnings("unchecked")
    private void moonState(boolean here, Map<String, Object> data) {
        Object all = moon.heard(here, data, link.pageIsHere());
        java.util.function.Consumer<Map<String, Object>> ear = moonEar;
        if (ear != null && linked == this) ear.accept((Map<String, Object>) all);
    }

    /** The answer of a moonwalk.* call, with the jobs of both runtimes in it. */
    private Answer moonAnswer(boolean here, Answer answer) {
        return new Answer() {
            @Override public void result(Object result) { answer.result(moon.heard(here || link.pageIsHere(), result, link.pageIsHere())); }
            @Override public void error(String message) { answer.error(message); }
            @Override public void error(String message, String code) { answer.error(message, code); }
        };
    }

    /** A live frame of the runtime inside this phone while the page is on a PC: only what its Moonwalk jobs say and how one ended. */
    private void hereLive(String event, Map<String, Object> data) {
        if ("moonwalk.state".equals(event)) moonState(true, data);
        else if ("notify".equals(event) && "moonwalk".equals(Json.str(data, "tag"))) live(event, data);
    }

    /** The device's phoneUse.request (the link's thread): 'done' at once, every other step in order on the step thread. */
    private void received(Map<String, Object> request, PageLink.Reply reply) {
        String op = Json.str(request, "op");
        if (op == null) { reply.error("bad_request", "No step."); return; }
        String job = Json.str(request, "job");
        Object peer = reply.peer();
        Side side = peer != null && peer == link.herePeer() ? here : pc; // by the channel, so a job keeps its side when the page moves
        if ("done".equals(op)) { finish(side, job, over(request), reply); return; }
        if ("alive".equals(op)) { // the run still works (2.1.98): a phone it opened stays open for it, never behind its own steps
            UseService service = UseService.current();
            moon.alive(side.here, job, now());
            OneScreen.HERE.alive(this, job, now());
            reply.result(Json.map("relock", service != null && OneScreen.HERE.holds(this) && service.alive(job)));
            return;
        }
        if ("call".equals(op)) { CallWatch.request(context, this, request, reply); return; } // the person's own tap in Meetings, no agent's step
        if (!AgentsHere.allowed(context)) { reply.error("off", AgentsHere.refusal(context)); return; } // the phone's own switch, before anything an agent does
        if ("files".equals(op)) { sharedFiles.request(request, reply); return; }
        if ("shell".equals(op)) { FullAccess.request(context, deviceId, request, reply); return; }
        if ("code".equals(op)) { AgentCode.request(context, deviceId, request, reply); return; }
        // One recording per phone, answered at once: queued behind the open one it would wait out its whole time (09.12.2026)
        if ("record".equals(op) && RecordSession.busy()) { reply.error("conflict", RecordSession.ALREADY_OPEN); return; }
        synchronized (lock) {
            if (stopped) { reply.error("cancelled", "Phone use stopped on the phone."); return; }
            StepOrder.Ticket ticket = side.order.received(job);
            if (!steps.post(() -> {
                try { handle(side, request, op, ticket, reply); }
                finally { synchronized (lock) { side.order.take(ticket); } }
            })) { side.order.take(ticket); reply.error("cancelled", "Phone use stopped on the phone."); }
        }
    }

    /** `done` also comes when a run is only quiet for a while; with `over` it really ended (2.1.98). */
    private static boolean over(Map<String, Object> request) {
        Object args = request.get("args");
        return args instanceof Map && Boolean.TRUE.equals(((Map<?, ?>) args).get("over"));
    }

    /** The run `job` is over: its waiting steps are refused, the bubble of exactly this run goes (the person's Pause and ✕ stay);
     *  `really`: and a phone it opened is locked again. */
    private void finish(Side side, String job, boolean really, PageLink.Reply reply) {
        synchronized (lock) {
            side.order.finished(job);
            moon.over(side.here, job);
            UseService service = UseService.current();
            if (!stopped && service != null && UseConsent.agreed(context)) service.finished(side.owner, job);
            if (really && service != null && OneScreen.HERE.holds(this)) service.over(job);
            if (really) OneScreen.HERE.over(this, job);
        }
        AgentCode.finished(deviceId, job);
        reply.result(Json.map());
    }

    /** One step's admission and run (the deadline's worker): refused once its run finished or the service changed meanwhile. */
    private Object runStep(Side side, UseService service, String op, Map<String, Object> params, StepOrder.Ticket ticket, String by) throws UseService.UseError {
        if (!UpdatePhoneGate.beginStep())
            throw new UseService.UseError("unavailable", "Autark is installing its update. Try again when the phone reconnects.");
        boolean mine = false;
        try {
            UseService.Step step;
            synchronized (lock) {
                if (stopped || service != UseService.current()) throw new UseService.UseError("cancelled", "Phone use stopped on the phone.");
                if (!UseConsent.agreed(context)) throw new UseService.UseError("off", "The person has not yet agreed to the phone-use disclosure in the app.");
                if (!AgentsHere.screen(context)) throw new UseService.UseError("off", AgentsHere.refusal(context));
                if (!side.order.take(ticket)) throw new UseService.UseError("cancelled", FINISHED);
                if (!OneScreen.HERE.begins(this, ticket.job, now())) throw new UseService.UseError("conflict", OneScreen.TAKEN);
                mine = true;
                if (!moon.begins(side.here, ticket.job, now())) throw new UseService.UseError("conflict", MoonWay.TAKEN);
                step = service.beginStep(side.owner, op, params, ticket.job, by);
            }
            return step.run();
        } finally {
            if (mine) OneScreen.HERE.ends(this, ticket.job, now());
            UpdatePhoneGate.endStep();
        }
    }

    private void handle(Side side, Map<String, Object> request, String op, StepOrder.Ticket ticket, PageLink.Reply reply) {
        Object args = request.get("args");
        @SuppressWarnings("unchecked") Map<String, Object> params = args instanceof Map ? (Map<String, Object>) args : Json.map();
        UseService service = UseService.current();
        boolean ready = ready(service);
        boolean cancelled;
        synchronized (lock) {
            cancelled = !side.order.waiting(ticket);
            if (!ready) side.order.take(ticket);
        }
        if (cancelled) { reply.error("cancelled", FINISHED); return; }
        if (!AgentsHere.screen(context)) { reply.error("off", AgentsHere.refusal(context)); return; } // a no of the person's: nothing asks again
        if (!ready) {
            EnablePrompt.show(context);
            PhoneUseUpgrade.prompt(context);
            reply.error("off", offText(service != null));
            return;
        }
        // StepDeadline: the step runs on its worker within its limit, so one app that hangs never holds the later steps
        long limit = StepDeadline.limitMs(op, Boolean.TRUE.equals(params.get("ask")), UseService.ASK_MS, Json.num(params, "durationMs", 0));
        try { reply.result(deadline.run(() -> runStep(side, service, op, params, ticket, Json.str(request, "by")), limit)); }
        catch (StepDeadline.Late late) { reply.error("timeout", StepDeadline.lateMessage(op, late.ms)); }
        catch (UseService.UseError error) { reply.error(error.code, String.valueOf(error.getMessage())); }
        catch (InterruptedException stopped) { Thread.currentThread().interrupt(); reply.error("cancelled", "Phone use stopped on the phone."); }
        catch (Exception error) { reply.error("conflict", "The step failed on the phone: " + error.getClass().getSimpleName()); }
    }

    /** The link to every device ended: the bubble's call hears it, the bubble's status of this link goes down, waiting steps go.
     *  What the runtime inside this phone does goes on. */
    private void unlinked() {
        synchronized (lock) { down(pc); }
        FullAccess.end(deviceId);
        AgentCode.end(deviceId);
        Events ear = events;
        if (ear != null) ear.closed();
    }

    /** The 'off' answer the AI reads: what this phone has and what I do next. */
    private String offText(boolean serviceOn) {
        if (UseConsent.available(context)) return serviceOn ? "The person has not yet agreed to the phone-use disclosure in the app." : "Phone use is off on this phone.";
        if (PhoneUseUpgrade.offered(context)) return "In Autark Lite the person can tap 'Let the AI use this phone' "
                + "or Settings › Devices › Whole version › Get. I try again once they agree and switch phone use on.";
        return "Phone use is unavailable in the Google Play edition of Autark.";
    }

    private static String model() {
        String name = (Build.MANUFACTURER + " " + Build.MODEL).trim();
        return name.isEmpty() ? "Android phone" : name.length() > 60 ? name.substring(0, 60) : name;
    }
}
