// Owns: the one channel between the PC's page and the app (B-084 decision 4). After every new main-frame document of
// the app's own origin it makes a WebMessageChannel, hands the page one end as 'autark-port' (posted to that origin
// only, so opaque-origin agent frames never get it), keeps the other and drops the previous one. Messages are JSON
// {t, …} both ways. Page → app: 'colors' (SystemBars), 'speak'/'stopSpeech' (PhoneSpeech), 'download' (PhoneDownloads),
// 'save' {url, name, mime} (1.12.2026: the app fetches that stored file of the PC into Downloads itself, going on after a
// lost connection – PhoneDownloads; 'status' says save:true so the page asks), 'haptic' and 'shot' (16.11.2026: a picture of the app's own window for a feedback report – PixelCopy, longest side
// SHOT_SIDE, JPEG 85, answered as 'shot' {data} or {error}) are handled here; 'card', 'switch', 'add', 'forget', 'leave' {id, all}
// (Stanislaus 21.12.2026: the company list's Delete…, confirmed on the page; 'status' says leave:true so the page offers it),
// 'offers' and 'offerAdd' {key} (23.12.2026: the companies on the person's other devices; CompanyOffers answers 'offers' {list} and
// 'offerAdded' {key, …}; 'status' says offers:true), 'fullVersion' (24.12.2026: the person's tap on "Get" beside "Whole version" –
// PhoneUseUpgrade.begin; 'status' says fullVersion:true only in the website's Lite app, never in Google Play's),
// 'refused' (the PC refused the page), 'feedback.closed' (18.12.2026: the person closed the feedback form) and 'wake' {id, key, name} (W 19.11.2026: wake a closed PC through the
// phone's own meeting-server link, answered 'woken' {id} or {id, error}; 'status' says wake:true so the page knows) go to
// the activity (Listener). App → page: send(), with the latest
// 'companies' and 'status' sent again to every new page, a crash report the person chose to send ('crash' {text},
// CrashReport's Report) once, to the first page that has its port – then the report's file goes,
// and 'feedback' {down} (16.11.2026: volume up and down pressed together, then let go – VolumePair); 'feedback.open' {image?} (18.12.2026:
// the same press on a pairing screen or while the page loads) waits for the page's port like the crash report. Owner
// 19.11.2026 (a call or recording goes on outside the app): the page's 'voice.live' {on, kind, connected, starting, held} – any voice capture of
// the page started or ended, kind 'call' or 'dictation' – goes to the activity (Listener.voiceLive; KeepAlive), `held` – the
// chat of a live voice one PC holds – to the connection (PhoneConnection.held: the page returns to that PC), a page
// that goes away ends it, and 'voice.stop' asks the page to end its voice (the voice notice's End). Owner 19.11.2026
// (the way back to the to-do bubble): the page's 'bubble.pull' {x, y}, 'bubble.move' {x, y}, 'bubble.drop' {x, y} and 'bubble.park' {x, y} (dropped on the icon's own place: the bubble goes, as with the ✕), 'bubble.back' (the icon tapped while the bubble is out: it goes back in)
// (CSS px of the page; a pull without x is a press without a finger) go to phoneuse/BubblePull in screen px, and
// 'bubble.state' {available, out} goes to every new page and on every change, so its header icon knows. 25.12.2026 (2.1.263, phoneuse/BubbleTasks):
// 'bubble.tasks' {list, away?, gone?} – the bubble's unsent tasks – goes to every new page and on every change; the page's 'bubble.task'
// {id, act: 'send'|'delete'|'text', text?} acts on one, its 'bubble.took' {store, rev} says it made a task of the line's agreed state,
// its 'bubble.gone' {store, rev, text?, files?} – as `gone` in the list – what he deleted of it there, and 'status' says bubbleTasks:true. STIMME 21.11.2026
// (the phone hears dictation itself): the page's 'hear' {id, data (base64), mime, language} – a dictation piece – goes to
// the person's ChatGPT plan from here (phoneuse/PlanHearing over the company's UseLink, on a thread of its own) and is
// answered 'heard' {id, text} or {id, error} (the page then sends it to the PC as before); 'status' says hear:true so
// the page knows. Owner 25.11.2026 (anonymous usage count): 21.12.2026 the switch is this phone's own (task 2.1.75): {t:'usage', on,
// own:true, title, text} goes to every new page and as the answer (Settings › General shows it, ui/lib/phone-usage.ts); only the
// page's 'usage' {on, set:true} – the person's tap – changes it. A 0.3.71/0.3.72 page's {on:true, carried:true} is dropped unanswered (an answer would loop).
// The phone's "Hey Autark" switches stand in the bubble alone (23.12.2026, TodoButton.renderSettings): no 'hotword' goes to the page any
// more, and a page that never hears it shows no row for it (ui/lib/hotword.ts).
// 29.12.2026: the page's 'moon' {} is a tap on its header's moon (BubblePull.moon); 'status' says moon:true.
// 22.12.2026 (AgentsHere, the website's whole version only): 'agentsHere' {on} or {screen} is the person's tap on "Agents may work on this
// phone" or "Use its screen and apps"; {t:'agentsHere', on, asks, screen:'on'|'off'|'step', screenAsks} goes to every new page and whenever it changes.
// 22.12.2026 (run agents on this phone, docs/PHONE_RUNTIME.md; the website's app only): 'phonePc' {on:true, code?} with a join code of this company,
// {on:false}, {remove:true}, {get:'claude'} (a plan's program) or {licences:true}, and {t:'phonePc', on, state, joined, …} (phonepc/PhonePc.state) goes to every new page, as the
// answer and on every change (Settings › Devices). The code is only handed on: never kept, never logged. On an agents' screen
// (AgentScreen) a runtime that is another company's stays as it is.
// 19.12.2026 (beta versions): 'beta' {on} hands over the person's switch (Settings › About), which UpdateCheck keeps, and is
// answered 'beta' {on} – so the page knows that this app follows it.
// 28.11.2026 (task_ce8270pp, "Include phone audio"): 'phoneAudio' {on?} sets the phone's switch (phoneuse/PhoneAudio) and
// {t:'phoneAudio', on, available, title, text} goes to every new page and as the answer (Settings › General); the page's
// dictation with the switch on sends 'mix.start' {id} – Android's question for the take (PhoneAudioAsk), then the
// microphone with other apps' sound (MixedMic) as 16 kHz mono PCM16, base64 little-endian, in 'mix.pcm' {id, data}
// blocks, after 'mix.started' {id, phone, problem?, mic?} ('mix.failed' {id, problem} when the microphone did not open: the
// page records itself), 'mix.alone' {id, problem} when the phone's sound stops, 'mix.lost' {id} when the microphone does;
// 'mix.stop' {id}, a newer 'mix.start' and a page that goes end it.
// 26.12.2026 (calls of other apps in Meetings): 'callWatch' {open?} is answered {t:'callWatch', access, available} (CallWatch);
// `open` shows Android's notification access page, and the answer goes again each time the app is back in front.
// 19.12.2026 (the phone's screen in a call): 'screen.start' {id} – Android's question, then 'screen.started' {id} or 'screen.failed'
// {id, problem}; each 'screen.next' {id} is answered by one 'screen.frame' {id, data} (a JPEG, base64) once the screen changed;
// 'screen.stop' {id} ends it, 'screen.stopped' {id} says the phone did (phoneuse/ScreenShare); a page that goes stops it too, and
// one whose voice or link to the PC stays away for as long as phoneuse/ShareWait gives it; 'status' says screenShare:true.
// task_zz5dc291 01.12.2026: the page's 'clip' {id} (a tap on "Paste picture from clipboard") – ClipPicture reads the
// clipboard's picture then and answers 'clip' {id, name, mime, data} or {id, problem}; 'status' says clip:true.
// 07.12.2026 (calls rebuild P3): the page's 'call.audioRoutes' is answered {t:'call.audioRoutes', routes:['earpiece'|'speaker'|'bluetooth'…],
// current, error?} and its 'call.audioRoute' {route} switches and is answered with the same message (CallAudioRoute); the same message
// goes to the page again when a headset comes or goes; 'status' says audioRoute:true so the page knows. 22.12.2026: a running call's
// {t:'call.sound', …} says how the phone's sound stands, and the page's own 'call.sound' has the app take it back (CallSound). An accepted ring's call:
// 'voice.live' also tells CallSession (MainActivity.voiceLive) – the Accept's route, #/chat/<id>?answer=<call>&autoAudio=1, is the page's cue.
// The page takes that cue only after asking {t:'call.accepted'}, answered {t:'call.accepted', callId} with the ring whose Accept was
// tapped here ('' when none): an address alone never opens the microphone (calls review U-1, 07.12.2026). App → page
// 'call.native' {ids}: the rings the app shows itself, to every new page and on every change.
// 21.1.69: when a PC says the ring rang on another PC, the page says {t:'call.pc', pc}; the app pins the page to that PC for
// a minute (PhoneConnection.pageTo – it also returns there after a link flap) and answers {t:'call.pc', pc, on} once the page
// rides it (on: true) or gives up after MOVE_MS (on: false); 'status' says callPc:true.
// 23.12.2026: the page starts the call of #/chat/<id>?call=1 or ?spoken=<ref> only after asking {t:'call.opened'}, answered {t:'call.opened', chat, chatRef?, left} with
// the chat whose call this app just opened ('' when none; OpenedCall: once) and the ms its bubble still waits (DotCall.startLeft);
// 'status' says callOpened:true.
// 22.12.2026 (task 2.1.110): 'signin' {id, url, port, path, state, open} – a plan's sign-in in this phone's browser, whose answer the app
// takes itself (PhoneSignIn) – is answered 'signin.back' {id, query, pc?} or {id, error}, again to every new page until its 'signin.done'
// {id}; 'status' says signIn:true. Without a port it only opens the page over the app until 'signin.done' (signInPage:true).
// 18.12.2026: 'download' of a stored file names it as `file`, 'saved' says it back, and 'open' {file} opens it from
// Downloads, answered 'opened' {file, error?, gone?}.
// 26.12.2026: a frame of the page goes to the PC with the app's own word whose press it may come from (`tap`, LastTap).
// FCMWSZNH 24.11.2026: 'paste' {name, mime, data (base64)} – a picture from the keyboard's clipboard row (KeyboardContent) – goes to the page, which pastes it into its focused field. Never: addJavascriptInterface, a second port, a message from another origin, a picture of anything but
// the app's window, or the plan login to the page.
package com.teydralab.autark.android;

import android.app.Activity;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Base64;
import android.util.Log;
import android.view.HapticFeedbackConstants;
import android.view.InputDevice;
import android.view.InputEvent;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.PixelCopy;
import android.view.View;
import android.view.Window;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebView;
import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;
import java.util.function.Supplier;
import com.teydralab.autark.android.phonepc.PhonePc;
import com.teydralab.autark.android.phoneuse.BubblePull;
import com.teydralab.autark.android.phoneuse.BubbleTasks;
import com.teydralab.autark.android.phoneuse.DotCall;
import com.teydralab.autark.android.phoneuse.MixedMic;
import com.teydralab.autark.android.phoneuse.PhoneAudio;
import com.teydralab.autark.android.phoneuse.PhoneAudioAsk;
import com.teydralab.autark.android.phoneuse.PhoneAudioText;
import com.teydralab.autark.android.phoneuse.PlanHearing;
import com.teydralab.autark.android.phoneuse.ScreenShare;
import com.teydralab.autark.android.phoneuse.ShareWait;
import com.teydralab.autark.android.phoneuse.UseLink;
import com.teydralab.autark.android.phoneuse.UseService;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.PageLink;
import com.teydralab.autark.android.relay.PageTexts;
import com.teydralab.autark.android.relay.PhoneConnection;
import com.teydralab.autark.android.shell.FullAccess;
import com.teydralab.autark.android.usage.UsageCount;
import com.teydralab.autark.android.usage.UsageText;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class NativePort {
    /** What the page asks of the activity (main thread). */
    interface Listener {
        /** The current company's name and 64 px picture (data URL or null) – Companies.setCard. */
        void card(String name, String avatar, String person, String logo);
        /** Switch to this company (an id from the 'companies' list). */
        void switchCompany(String id);
        /** Add a company: the pairing screens, Back returns. */
        void addCompany();
        /** Forget this phone (the current company): the same confirm as autark-app:forget. */
        void forget();
        /** Stanislaus 21.12.2026: the company list's Delete… was confirmed on the page – `all` false: this company's Forget on this
         *  phone; true: a PC of it takes the person out on all their devices first, and without its yes nothing changes. */
        void leave(String id, boolean all);
        /** The page wants the companies this phone can add. */
        void offers();
        /** The person wants the whole version in place of the website's Lite app (Settings › Devices). */
        void fullVersion();
        /** The person tapped "Add to this phone" on the company with this public key. */
        void offerAdd(String key, String join, boolean shifted);
        /** The person closed the page's feedback form: a pairing parked behind the page shows again. */
        void feedbackClosed();
        /** The PC refused the page (4401): the page goes to the next PC of the company that has not refused. */
        void refused();
        /** W: wake the PC `id` whose wake helper key is `key`; the answer goes back with woken(). */
        void wake(String id, String key, String name);
        /** The page's voice capture went live (on) or ended; kind 'call', 'dictation' or null; connected: a call's voice is up;
         *  starting: a call was tapped and has no voice yet (7.1.13; a page before it never says so). */
        void voiceLive(boolean on, String kind, boolean connected, boolean starting);
        /** A call with a friend by My ID has its sound in the page now, or no longer. It belongs to no company. */
        void friendTalk(boolean on);
        void updateIdle(long request, boolean ready);
        boolean inFront();
        /** The company on the screen, null without one, and this phone's device id in it. */
        String company();
        String device();
    }

    private static final String TAG = "AutarkPort";
    /** The longest side of a window picture (the PC's feedback form shows it full size). */
    static final int SHOT_SIDE = 1600;
    /** As much of a crash report as a feedback report carries (the PC keeps clientDiagnostics to 12 000 characters). */
    static final int CRASH_CHARS = 12_000;
    /** The largest dictation piece the page hands over to hear (base64 chars of 25 MB). */
    static final int HEAR_CHARS = 34 * 1024 * 1024;
    private final Activity activity;
    private final Supplier<String> origin;
    /** P8: the current company's connection (its PageLink carries the page's frames), or null. */
    private final Supplier<PhoneConnection> connection;
    private final Listener listener;
    private final LastTap tap = new LastTap();
    /** P8: the link the page's frames are attached to now, and the page's end of it. */
    private PageLink attached;
    private PageLink.Page sink;
    /** The PC the page rides now (its 'link.state'), or null. */
    private String ridden;
    /** Where a browser sign-in's answer goes while this page is the one (PhoneSignIn). */
    private final Consumer<JSONObject> signIn = this::send;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final PhoneSpeech speech;
    private final PhoneDownloads downloads;
    private WebMessagePort port;
    /** The port the page has answered on; what the page gets only once waits for it (PageHello). */
    private WebMessagePort answered;
    private static final java.util.concurrent.atomic.AtomicInteger SYNC_PORTS = new java.util.concurrent.atomic.AtomicInteger();
    private int syncGeneration, syncProbe;
    private WebView view;
    /** The page's audio picker hears devices come and go (CallAudioRoute.watch). */
    private android.media.AudioDeviceCallback routeWatch;
    /** How a running call's sound stands, to the page (CallSound). */
    private final Consumer<JSONObject> callSound = this::send;
    private JSONObject companies;
    private JSONObject status;
    private String crash;
    /** 'feedback.open' until a page has its port; it goes with the page it waits for (leave). */
    private JSONObject feedbackOpen;
    /** What was shared into the app, until the page has answered; it goes with the page it waits for too. */
    private JSONObject shared;
    /** The page reported live voice (and has not ended it yet). */
    private boolean voice;
    /** The longest the page waits to be moved to the PC that rang (movePage); the page gives up a little later. */
    private static final long MOVE_MS = 5_000;
    private final OpenedCall openedCall = new OpenedCall(com.teydralab.autark.android.phoneuse.DotCall.START_MS);
    /** One native dictation source for mic.start or the opt-in mix.start. A stop invalidates pending answers. */
    private MixedMic mix;
    static final int DICTATION_PERMISSION = 49;
    private int permissionRound = -1;
    private boolean permissionReturned;
    /** The page asked about notification access (callWatch): it hears the state again when the app is back. */
    private boolean callWatchAsked;
    private int mixRound;
    private String mixId;
    private final ScreenShare screen;
    /** How long a shared screen outlives its call's voice or link (main thread), and what happens then. */
    private final ShareWait shareWait;
    private final Runnable shareEnds;
    /** The bubble's state to the page ('bubble.state'). */
    private final BubblePull.State bubble = (available, out) -> {
        try { send(new JSONObject().put("t", "bubble.state").put("available", available).put("out", out)); } catch (JSONException ignored) { /* never for booleans */ }
    };
    /** What the bubble has not sent yet, to the page ('bubble.tasks'). */
    private final BubbleTasks.Page tasks = (message) -> { WebMessagePort target = port; if (target != null) sendText(target, message); };
    /** The phone's own switch for agents and its row for running them, to the page. */
    private final Runnable phonePc = this::sendPhonePc, agents = this::sendAgents;

    private final MyIdScreen myId;
    /** The page of a phone without a company; null while it is switched off. */
    private final HomePage home;

    NativePort(Activity activity, Supplier<String> origin, Supplier<PhoneConnection> connection, Listener listener, MyIdScreen myId, HomePage home) {
        this.myId = myId;
        this.home = home;
        this.activity = activity;
        this.origin = origin;
        this.connection = connection;
        this.listener = listener;
        this.speech = new PhoneSpeech(activity, (id) -> send(message("speechDone", "id", id)));
        this.downloads = new PhoneDownloads(activity, (name, file) -> send(message("saved", "name", name, "file", file)));
        this.screen = new ScreenShare(activity, (type, id, key, value) -> send(key == null ? message(type, "id", id) : message(type, "id", id, key, value)));
        this.shareEnds = () -> screen.stop(null);
        this.shareWait = new ShareWait(SystemClock::uptimeMillis, (ms) -> { main.removeCallbacks(shareEnds); if (ms != ShareWait.NONE) main.postDelayed(shareEnds, ms); });
    }

    /** A new main-frame document finished loading in view (PhoneNavigation: newDocument). Main thread. */
    void pageLoaded(WebView loaded, String url) { hello(loaded, url, 0); }

    /** Hands the page a port, and a new one in its place while it does not answer; the page keeps the newest. */
    private void hello(WebView loaded, String url, int again) {
        String own = origin.get();
        if (own == null || !ConnectionAddress.sameOrigin(own, url)) return;
        close();
        // A stored file opened as the whole page (GET /files/<sha>) is the person's content, not the app: no port.
        String path = Uri.parse(url).getPath();
        if (path != null && path.startsWith("/files/")) return;
        WebMessagePort[] ends = loaded.createWebMessageChannel();
        WebMessagePort mine = ends[0];
        mine.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
            @Override public void onMessage(WebMessagePort from, WebMessage message) { if (port == mine) { heard(mine); receive(message.getData()); } }
        }, main);
        loaded.postWebMessage(new WebMessage("autark-port", new WebMessagePort[] { ends[1] }), Uri.parse(own));
        port = mine;
        long wait = PageHello.waitMs(again);
        if (wait != PageHello.NEVER) main.postDelayed(() -> { if (port == mine && answered != mine) hello(loaded, loaded.getUrl(), again + 1); }, wait);
        syncGeneration = SYNC_PORTS.incrementAndGet();
        view = loaded;
        if (myId != null && "/".equals(path) && !AgentScreen.aside(activity)) {
            myId.open(loaded, text -> { if (port == mine) mine.postMessage(new WebMessage(text)); }, this::myIdStatus);
            capability();
        }
        if (atHome()) { send(status); sendUsage(); return; } // no company: no calls, no link, no agents on it
        if (companies != null) send(companies);
        if (status != null) send(status);
        sendUsage();
        calls();
        attachLink(mine);
        sendPhoneAudio();
        sendAgents();
        AgentsHere.listen(agents);
        sendPhonePc();
        PhonePc.listen(phonePc);
        BubblePull.listen(activity, bubble); // sends the current state to this page at once
        BubbleTasks.listen(tasks); // and so do the bubble's unsent tasks
        PhoneSignIn.page(own, signIn);
        CallSound.listen(callSound);
        routeWatch = CallAudioRoute.watch(activity, main, () -> send(CallAudioRoute.message(activity, null))); // a headset comes or goes: the page's audio picker hears
    }

    /** The page has its port: now it gets what it is told only once. */
    private void heard(WebMessagePort mine) {
        if (answered == mine) return;
        answered = mine;
        sendCrash();
        sendFeedbackOpen();
        sendShared();
        if (myId != null) myId.page.answered();
    }

    /** Like send(), for what is said only once: false until the page has answered. */
    private boolean sendOnce(JSONObject message) { return port != null && answered == port && send(message); }

    /** 21.12.2026: this phone's own usage-count switch with its words, for its row in Settings › General (ui/lib/phone-usage.ts); `own` tells a page it is not a PC's value. */
    private void sendUsage() {
        try { send(new JSONObject().put("t", "usage").put("on", UsageCount.on(activity)).put("own", true).put("title", UsageText.TITLE).put("text", UsageText.SENTENCE)); } catch (JSONException ignored) { /* never for these values */ }
    }

    /** The rings the app shows itself (CallNotice.owned): the page shows no card and plays no tone for them. Main thread, and
     *  posted at once – not queued like send() – so it reaches the page before a call list frame that waits behind it. */
    void calls() {
        if (port == null) return;
        try { port.postMessage(new WebMessage(new JSONObject().put("t", "call.native").put("ids", new JSONArray(CallNotice.owned())).toString())); }
        catch (JSONException | IllegalStateException ignored) { /* strings only; a closing port: the next page gets it */ }
    }

    /** The ring whose Accept was tapped on this phone ('' when none): the page answers an accept address only for this call. */
    private void sendAccepted() {
        String id = CallSession.callId();
        try { send(new JSONObject().put("t", "call.accepted").put("callId", id == null ? "" : id)); } catch (JSONException ignored) { /* never for a string */ }
    }

    /** The app opens `route` in the page now: the call in it, if any, is this app's own. Main thread. */
    void opening(String route) { openedCall.put(route, SystemClock.elapsedRealtime()); }

    /** The chat whose call this app just opened ('' when none), and how long its bubble still waits for it (`left`, ms): the page
     *  starts the call of its address only for this chat, and only in that time. */
    private void sendOpened() {
        long now = SystemClock.elapsedRealtime();
        OpenedCall.Target target = openedCall.take(now);
        String chat = target == null ? null : target.chat;
        long left = DotCall.PHONE.startLeft(chat, now);
        try {
            JSONObject out = new JSONObject().put("t", "call.opened").put("chat", chat == null ? "" : chat);
            if (target != null && target.chatRef != null) out.put("chatRef", target.chatRef);
            if (left >= 0) out.put("left", left);
            send(out);
        } catch (JSONException ignored) { /* never for a string and a number */ }
    }

    /** The page answers a ring from another PC: the phone pins it there (PhoneConnection.pageTo) and the page hears
     *  {t:'call.pc', pc, on} once it rides that PC (on: true), or after MOVE_MS without (on: false – this phone has no channel
     *  to it: the page answers where it is). A page with live voice stays where it is. */
    private void movePage(String pc, long until) {
        PhoneConnection current = connection.get();
        boolean there = current != null && !voice && current.pageTo(pc);
        if (current == null || voice || there || !current.knows(pc) || SystemClock.uptimeMillis() >= until) {
            try { send(new JSONObject().put("t", "call.pc").put("pc", pc).put("on", there)); } catch (JSONException ignored) { /* never for these values */ }
            return;
        }
        main.postDelayed(() -> movePage(pc, until), 100);
    }

    /** 22.12.2026: "Agents may work on this phone" as it stands, for its rows in Settings › Devices; an app without the switch says nothing. */
    private void sendAgents() {
        java.util.Map<String, Object> agentsHere = AgentsHere.state(activity);
        if (agentsHere != null) send(new JSONObject(agentsHere));
    }

    /** This phone's runtime is the shown company's, or nobody's yet. */
    private boolean phonePcHere() {
        java.util.Map<String, Object> now = PhonePc.state(activity, listener.company());
        return now != null && Boolean.TRUE.equals(now.get("here"));
    }

    /** 22.12.2026: "Run agents on this phone" as it stands, for its row in Settings › Devices; the Play version has none and says nothing. */
    private void sendPhonePc() {
        java.util.Map<String, Object> pc = PhonePc.state(activity, listener.company());
        if (pc != null) send(new JSONObject(pc));
    }

    /** 28.11.2026: the phone's "Include phone audio" switch and its words to the page (Settings › General), in English like the page. */
    private void sendPhoneAudio() {
        try {
            send(new JSONObject().put("t", "phoneAudio").put("on", PhoneAudio.on(activity)).put("available", PhoneAudio.available())
                    .put("title", PhoneAudioText.title())
                    .put("text", PhoneAudio.available() ? PhoneAudioText.sentence() : PhoneAudioText.unavailable()));
        } catch (JSONException ignored) { /* never for these values */ }
    }

    /** 26.12.2026: whether Android lets the app notice other apps' calls (CallWatch), for Meetings; `available` false in the Lite app. */
    private void sendCallWatch() {
        try { send(new JSONObject().put("t", "callWatch").put("access", CallWatch.access(activity)).put("available", CallWatch.available(activity))); }
        catch (JSONException ignored) { /* never for booleans */ }
    }

    /** mic.start uses the existing PCM channel but never requests a projection, even if the switch changes. */
    private void micStart(String id) {
        if (id == null) return;
        if (!foregroundPage() || permissionRound != -1) { micFailed(id); return; }
        mixStop(null);
        mixId = id;
        if (activity.checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) == android.content.pm.PackageManager.PERMISSION_GRANTED) {
            sourceFor(id, mixRound).got(null, null);
            return;
        }
        permissionRound = mixRound;
        activity.requestPermissions(new String[] { android.Manifest.permission.RECORD_AUDIO }, DICTATION_PERMISSION);
    }

    private boolean foregroundPage() {
        return listener.inFront() && port != null && view != null && origin.get() != null
                && ConnectionAddress.sameOrigin(origin.get(), view.getUrl());
    }

    void micPermissionResult() {
        if (permissionRound == -1) return;
        permissionReturned = true;
        resumeMic();
    }

    /** Permission can return before onResume. A stop or navigation invalidates the waiting take. */
    private void resumeMic() {
        if (!permissionReturned || !listener.inFront()) return;
        permissionReturned = false;
        int round = permissionRound;
        permissionRound = -1;
        if (round != mixRound || mixId == null) return;
        if (foregroundPage()) sourceFor(mixId, round).got(null, null); // Mic.start checks RECORD_AUDIO again
        else micFailed(mixId);
    }

    private void micFailed(String id) {
        send(message("mix.failed", "id", id, "problem", "The microphone did not open."));
    }

    private void mixStart(String id) {
        if (id == null) return;
        mixStop(null);
        mixId = id;
        PhoneAudioAsk.Done answer = sourceFor(id, mixRound);
        if (PhoneAudio.on(activity)) PhoneAudioAsk.ask(activity, () -> {}, answer);
        else answer.got(null, null);
    }

    private PhoneAudioAsk.Done sourceFor(String id, int round) {
        return (projection, why) -> {
            if (round != mixRound || port == null) { PhoneAudio.release(activity, projection); return; } // the take went meanwhile
            MixedMic source = new MixedMic(activity, projection, (reason) -> main.post(() -> {
                if (round == mixRound) send(message("mix.alone", "id", id, "problem", PhoneAudioText.line(reason)));
            }));
            UseService.takes(source); // "Hey Autark" lets go first (Fable's review: both recorded, and a wrong reaction opened the panel over the app)
            boolean opened = source.start((block, count) -> sendPcm(id, round, block, count), () -> main.post(() -> {
                if (round != mixRound) return;
                mixStop(null);
                send(message("mix.lost", "id", id));
            }));
            if (!opened) { source.stop(); UseService.took(source); mixId = null; micFailed(id); return; }
            mix = source;
            try {
                JSONObject started = new JSONObject().put("t", "mix.started").put("id", id).put("phone", source.phoneOn());
                String line = PhoneAudioText.line(why);
                if (line != null) started.put("problem", line);
                if (source.name() != null) started.put("mic", source.name()); // told to the model that hears the take
                send(started);
            } catch (JSONException ignored) { /* never for these values */ }
        };
    }

    /** The page's take `id` ended (null: whichever runs – the page went, a new take): the recording and its projection end. */
    private void mixStop(String id) {
        if (id != null && !id.equals(mixId)) return; // an older take's late stop
        mixRound++;
        mixId = null;
        MixedMic running = mix;
        mix = null;
        if (running == null) return;
        running.stop();
        UseService.took(running);
    }

    /** One mixed block to the page (the microphone's thread): PCM16 little-endian, base64. */
    private void sendPcm(String id, int round, short[] block, int count) {
        byte[] bytes = new byte[count * 2];
        for (int i = 0; i < count; i++) { bytes[2 * i] = (byte) block[i]; bytes[2 * i + 1] = (byte) (block[i] >> 8); }
        String data = Base64.encodeToString(bytes, Base64.NO_WRAP);
        // Order the first block after mix.started and never hand a late block to another page.
        main.post(() -> {
            if (round == mixRound && mix != null) send(message("mix.pcm", "id", id, "data", data));
        });
    }

    /** The last crash's report the person chose to send (main thread): it goes to the page once it has its port. */
    void crash(String report) {
        crash = report.length() > CRASH_CHARS ? report.substring(0, CRASH_CHARS) : report;
        sendCrash();
    }

    private void sendCrash() {
        if (crash == null || !sendOnce(message("crash", "text", crash))) return;
        crash = null;
        CrashReport.clear(activity); // handed over: the page keeps it in its report (and its outbox while the PC is away)
    }

    /** Main thread. A stopped/crashed renderer that cannot answer is not idle. */
    void askUpdateIdle(long id) {
        if (port == null) return;
        try { port.postMessage(new WebMessage(updateIdleMessage(id).toString())); }
        catch (RuntimeException closed) { /* no valid reply, no silent commit */ }
    }

    /** update.idle {id} with id as a JSON number: the page answers only a safe positive integer (desktop.ts
     *  `typeof id !== 'number'` → no reply, so a string id would never let a silent install pass). */
    static JSONObject updateIdleMessage(long id) {
        JSONObject out = message("update.idle");
        try { out.put("id", id); } catch (JSONException ignored) { /* never for a long */ }
        return out;
    }

    /** App → page; false while the page has no port. Any thread. */
    boolean send(JSONObject message) {
        WebMessagePort target = port;
        if (target == null || message == null) return false;
        String text = message.toString();
        main.post(() -> { if (port == target) target.postMessage(new WebMessage(text)); });
        return true;
    }

    /** The company list (Companies.listJson) – kept and sent again to every new page. */
    void companies(String listJson) {
        try { companies = new JSONObject().put("t", "companies").put("list", new JSONArray(listJson)); } catch (JSONException error) { return; }
        send(companies);
    }

    /**
     * The connection line: the PC tunnelled to (or null), whether the link is up and – 0.3.20, no PC outranks another – how many
     * of the company's PCs have a channel now (`online` of `total`, both 0 when unknown; the page words it) – kept and sent again to every new page.
     * Konrad #1425: `limitUntil` (ms, 0: none) – while the meeting server's daily limit holds, when it ends at the latest;
     * the page's away line names it (ui/shell/connection-line.ts).
     * Floor hint 0.3.29: `floor` (or null) – why a PC gave this app no channel: floor 'app' (this app is older than floorPc,
     * Autark floorApp) or 'pc' (floorPc is older than this app); the connection line says it at once.
     * 2.1.199: `removed` – the company let this phone go (RemovedMark): the page says so and offers adding it again.
     */
    void status(String pc, boolean connected, int online, int total, long limitUntil, com.teydralab.autark.android.relay.PhoneFloor floor, boolean removed, String connectionHint) {
        try {
            status = new JSONObject().put("t", "status").put("connected", connected).put("wake", true).put("texts", true).put("hear", true).put("hearBest", true).put("clip", true).put("bubbleTasks", true).put("moon", true).put("audioRoute", true).put("callPc", true).put("callOpened", true).put("screenShare", true).put("leave", true).put("offers", true).put("signIn", true).put("signInPage", true).put("saveMax", PhoneDownloads.LIMIT);
            if (pc != null) status.put("pc", pc);
            if (total > 0) status.put("online", online).put("total", total);
            status.put("dictationMic", true);
            if (limitUntil > 0) status.put("limit", limitUntil);
            if (floor != null) status.put("floor", floor.appOld ? "app" : "pc").put("floorPc", floor.pc);
            if (floor != null && floor.app != null) status.put("floorApp", floor.app);
            if (removed) status.put("removed", true);
            else if (!connected && connectionHint != null) status.put("connectionHint", connectionHint);
            if (PhoneUseUpgrade.offered(activity)) status.put("fullVersion", true);
            if (home != null && home.accepted() > 0) status.put("termsAccepted", home.accepted()); // before the first company: its PC need not ask again
        } catch (JSONException error) { return; }
        capability();
        send(status);
    }

    private boolean atHome() { return home != null && home.stands(origin.get()); }

    /** The home opens: from here 'status' says so, and nothing of a company before it is told again. */
    void home() {
        companies = null;
        try { status = home.status(); } catch (JSONException ignored) { return; /* only booleans */ }
        capability();
    }

    private void myIdStatus() { if (capability()) send(status); }

    /** The status can have been made before the first onStart, and is also sent again on each new page. */
    private boolean capability() {
        if (status == null || myId == null) return false;
        boolean on = myId.ready();
        if (status.optBoolean("myId") == on) return false;
        try {
            if (on) status.put("myId", true).put("myIdPad", true).put("myIdFour", true).put("myIdFriends", true);
            else for (String name : new String[] { "myId", "myIdPad", "myIdFour", "myIdFriends" }) status.remove(name);
        } catch (JSONException ignored) { /* only booleans */ }
        return true;
    }

    /** Shared into Autark: the text (or null) and how many files wait for the page's next file chooser. */
    void share(String text, int files) {
        try { JSONObject out = new JSONObject().put("t", "share").put("files", files); if (text != null) out.put("text", text); shared = out; } catch (JSONException ignored) { /* never for these values */ }
        sendShared();
    }

    private void sendShared() { if (sendOnce(shared)) shared = null; }

    /** FCMWSZNH: a picture the keyboard handed over (KeyboardContent) – the page pastes it into its focused field. Any thread. */
    void paste(String name, String mime, String base64) {
        try { send(new JSONObject().put("t", "paste").put("name", name).put("mime", mime).put("data", base64)); } catch (JSONException ignored) { /* never for strings */ }
    }

    /** task_zz5dc291: the clipboard's picture for the page's 'clip' {id} (ClipPicture) – the picture or the problem. Any thread. */
    private void clip(String id, String name, String mime, String base64, String problem) {
        try {
            JSONObject out = new JSONObject().put("t", "clip").put("id", id);
            if (problem != null) out.put("problem", problem);
            else out.put("name", name).put("mime", mime).put("data", base64);
            send(out);
        } catch (JSONException ignored) { /* never for strings */ }
    }

    /** W: how the wake of PC `id` went – null: woken, else the sentence why not. Any thread. */
    void woken(String id, String error) {
        try { JSONObject out = new JSONObject().put("t", "woken").put("id", id); if (error != null) out.put("error", error); send(out); } catch (JSONException ignored) { /* never for strings */ }
    }

    /** The link came back after a pause or a network change: the page refreshes its data. */
    void resume() { send(message("resume")); }

    /** Android foreground alone is not readiness: the current page must echo the probe over this port. */
    void syncFront(boolean front) {
        syncProbe++;
        if (front) {
            resumeMic();
            if (callWatchAsked) sendCallWatch(); // back from Android's notification access page
            try { send(new JSONObject().put("t", "sync.probe").put("probe", syncProbe)); }
            catch (JSONException ignored) { /* fixed keys and an integer */ }
        } else if (attached != null) attached.pageState(syncGeneration, false, false);
    }

    private void syncReady(int probe) {
        if (attached == null || (probe != 0 && (probe != syncProbe || !listener.inFront()))) return;
        attached.pageState(syncGeneration, listener.inFront(), true);
    }

    private boolean friendTalk;
    private void friendTalk(boolean on) {
        if (friendTalk == on) return;
        friendTalk = on;
        listener.friendTalk(on);
    }

    /** The voice notice's End: the page ends its call or recording (and answers 'voice.live' off); false without a page. */
    boolean voiceStop() { return send(message("voice.stop")); }

    /** Volume up and down together went down (true) or were let go (false). */
    void feedback(boolean down) {
        try { send(new JSONObject().put("t", "feedback").put("down", down)); } catch (JSONException ignored) { /* never for these values */ }
    }

    /** The page's feedback form opens, with `image` (a data URL, or null) as its picture – now, or once a page has its port. Main thread. */
    void openFeedback(String image) {
        feedbackOpen = message("feedback.open", "image", image);
        sendFeedbackOpen();
    }

    private void sendFeedbackOpen() { if (sendOnce(feedbackOpen)) feedbackOpen = null; }

    PhoneDownloads downloads() { return downloads; }

    /** The page's 'open' {file}: answered 'opened' {file}, or with the plain reason it did not open ('gone': save it again). */
    private void openSaved(String file) {
        if (file == null) return;
        downloads.open(file, (error, gone) -> {
            JSONObject out = message("opened", "file", file, "error", error);
            try { if (gone) out.put("gone", true); } catch (JSONException ignored) { /* never for a boolean */ }
            send(out);
        });
    }

    /** The page is gone (renderer gone, forget, onDestroy): ends the port, the voice and a half-received file. */
    void dispose() {
        BubblePull.unlisten(bubble);
        BubbleTasks.unlisten(tasks);
        PhonePc.unlisten(phonePc);
        AgentsHere.unlisten(agents);
        PhoneSignIn.pageGone(signIn);
        leave();
        speech.shutdown();
    }

    /** The page is left for good: a picture that still waits for it never reaches the next page, which may be another company's. */
    void leave() {
        feedbackOpen = null;
        shared = null;
        close();
    }

    /** The page goes (a new document, the app page left, dispose): its port, voice, speech and half-received file end. */
    void close() {
        if (myId != null) { myId.close(); capability(); }
        if (attached != null && sink != null) attached.detach(sink); // P8: its topics go at the device too
        attached = null;
        sink = null;
        ridden = null;
        if (voice) voice(false, null, false, false, null);
        friendTalk(false);
        CallSound.unlisten(callSound);
        CallAudioRoute.unwatch(activity, routeWatch);
        routeWatch = null;
        screen.stop(null);
        shareWait.gone(); // the next page's share is not this one's
        mixStop(null);
        if (port != null) { try { port.close(); } catch (IllegalStateException ignored) { /* already closed */ } }
        port = null;
        view = null;
        speech.stop();
        downloads.cancel();
    }

    /** What a message calls itself, short enough and plain enough for a log. */
    private static String kind(JSONObject in) {
        String kind = in.optString("t").replaceAll("[^A-Za-z.\\-]", "");
        return kind.length() > 24 ? kind.substring(0, 24) : kind;
    }

    private void receive(String data) {
        if (!atHome() && data != null && data.startsWith("{\"t\":\"link\"")) { linkFrame(data); return; } // P8: the page's frames, parsed once
        JSONObject in;
        try { in = new JSONObject(data == null ? "" : data); } catch (JSONException error) { Log.w(TAG, "not JSON"); return; }
        if (atHome() && !HomeRule.takes(in.optString("t"))) { Log.w(TAG, "home: not taken: " + kind(in)); return; }
        switch (in.optString("t")) {
            case "home": if (atHome()) home.heard(in, origin.get(), this::send); else if (home != null) HomePage.refuse(in, this::send); break;
            case "myId": case "myId.pad": if (myId != null) myId.heard(in, data); break;
            case "myId.friendTalk": friendTalk(myId != null && in.optBoolean("on")); break;
            case "link": linkFrame(data); break;
            case "texts": texts(data); break;
            case "sync.ready": syncReady(in.optInt("probe", 0)); break;
            case "sync.lists-received": if (attached != null) attached.listsReceived(in.optLong("id", -1), syncGeneration, listener.inFront()); break;
            case "frame": frame(text(in, "key"), text(in, "html"), text(in, "policy")); break;
            case "colors": SystemBars.apply(text(in, "top"), text(in, "bottom")); break;
            case "speak": speech.speak(text(in, "id"), text(in, "text"), text(in, "lang")); break;
            case "stopSpeech": speech.stop(); break;
            case "download": downloads.chunk(text(in, "name"), text(in, "mime"), text(in, "data"), in.optBoolean("last"), in.optInt("seq", -1), text(in, "file")); break;
            case "open": openSaved(text(in, "file")); break;
            case "haptic": if (view != null) view.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP); break;
            case "card": listener.card(text(in, "name"), text(in, "avatar"), text(in, "person"), text(in, "logo")); break;
            case "switch": { String id = text(in, "id"); if (id != null) listener.switchCompany(id); break; }
            case "add": listener.addCompany(); break;
            case "forget": listener.forget(); break;
            case "leave": { String id = text(in, "id"); if (id != null) listener.leave(id, in.optBoolean("all", false)); break; }
            case "offers": listener.offers(); break;
            case "fullVersion": listener.fullVersion(); break;
            case "offerAdd": { String key = text(in, "key"); if (key != null) listener.offerAdd(key, text(in, "join"), Boolean.TRUE.equals(in.opt("shifted"))); break; }
            case "refused": listener.refused(); break;
            case "feedback.closed": listener.feedbackClosed(); break;
            case "wake": { String id = text(in, "id"); if (id != null) listener.wake(id, text(in, "key"), text(in, "name")); break; }
            case "shot": shot(); break;
            case "signin": PhoneSignIn.ask(activity, origin.get(), ridden, in); break;
            case "signin.done": PhoneSignIn.done(text(in, "id")); break;
            case "clip": { String id = text(in, "id"); if (id != null) ClipPicture.read(activity, id, this::clip); break; }
            case "usage": // 21.12.2026: only the person's tap changes this phone's switch; a PC never hands it a value
                if (in.optBoolean("carried")) break; // a 0.3.71/0.3.72 page's "on" – dropped, and unanswered, or that page would answer again
                if (in.has("on") && in.optBoolean("set")) UsageCount.set(activity, in.optBoolean("on"));
                sendUsage();
                break;
            case "hear": hear(text(in, "id"), text(in, "data"), text(in, "mime"), text(in, "language"), text(in, "prompt")); break;
            case "call.hungUp": DotCall.PHONE.hungUp(text(in, "chat")); break;
            case "voice.live": voice(in.optBoolean("on"), text(in, "kind"), in.optBoolean("connected"), in.optBoolean("starting"), text(in, "held")); break;
            case "call.audioRoute": send(CallAudioRoute.set(activity, text(in, "route"))); break;
            case "call.audioRoutes": send(CallAudioRoute.message(activity, null)); break;
            case "call.sound": CallSound.mend(text(in, "why"), true); break;
            case "call.accepted": sendAccepted(); break;
            case "call.opened": sendOpened(); break;
            case "call.pc": { String pc = text(in, "pc"); if (pc != null) movePage(pc, SystemClock.uptimeMillis() + MOVE_MS); break; }
            case "update.idle": listener.updateIdle(in.optLong("id"), Boolean.TRUE.equals(in.opt("ready"))); break;
            case "phoneAudio": if (in.has("on")) PhoneAudio.set(activity, in.optBoolean("on")); sendPhoneAudio(); break;
            case "callWatch":
                callWatchAsked = true;
                if (in.optBoolean("open")) CallWatch.openAccess(activity);
                sendCallWatch();
                break;
            case "beta":
                if (in.has("on")) UpdateCheck.beta(activity, in.optBoolean("on"));
                try { send(new JSONObject().put("t", "beta").put("on", UpdateCheck.beta(activity))); } catch (JSONException ignored) { /* never for a boolean */ }
                break;
            case "agentsHere":
                if (in.has("on")) AgentsHere.set(activity, in.optBoolean("on"));
                else if (in.has("screen")) AgentsHere.setScreen(activity, in.optBoolean("screen"));
                sendAgents();
                break;
            case "phonePc":
                if (AgentScreen.sign(activity) != null && !in.optBoolean("licences") && !in.optBoolean("on") && !phonePcHere()) { sendPhonePc(); break; }
                if (in.optBoolean("remove")) { if (PhonePc.isOwn(activity, listener.company())) listener.forget(); else PhonePc.remove(activity, listener.company()); }
                else if (in.optBoolean("licences")) PhonePc.licences(activity);
                else if (in.has("get")) PhonePc.get(activity, listener.company(), text(in, "get"));
                else if (in.has("on")) { if (in.optBoolean("on")) { PhonePc.on(activity, listener.company(), listener.device(), text(in, "code")); BatteryExempt.ask(activity, activity.getSharedPreferences("pairing", android.content.Context.MODE_PRIVATE)); } else PhonePc.off(activity, listener.company()); }
                sendPhonePc();
                break;
            case "mic.start": micStart(text(in, "id")); break;
            case "mix.start": mixStart(text(in, "id")); break;
            case "mix.stop": mixStop(text(in, "id")); break;
            case "screen.start": screen.start(text(in, "id")); break;
            case "screen.next": screen.next(text(in, "id")); break;
            case "screen.stop": screen.stop(text(in, "id")); break;
            case "bubble.gear": BubblePull.gear(activity); break;
            case "moon": BubblePull.moon(activity); break;
            case "bubble.hey": {
                if (!com.teydralab.autark.android.phoneuse.Hotword.available(activity)) break;
                try { send(new JSONObject().put("t", "bubble.hey").put("ready", com.teydralab.autark.android.phoneuse.Hotword.ready(activity))); }
                catch (JSONException ignored) { /* boolean only */ }
                break;
            }
            case "bubble.pull": { int[] at = onScreen(in); BubblePull.pull(activity, at == null ? -1 : at[0], at == null ? -1 : at[1]); break; }
            case "bubble.park": BubblePull.park(); break;
            case "bubble.back": BubblePull.back(); break;
            case "bubble.task": BubbleTasks.act(text(in, "id"), text(in, "act"), text(in, "text")); break;
            case "bubble.took": BubbleTasks.took(text(in, "store"), in.optLong("rev", -1)); break;
            case "bubble.gone": BubbleTasks.gone(text(in, "store"), in.optLong("rev", -1), in.optBoolean("text"), texts(in.optJSONArray("files"))); break;
            case "bubble.home": { int[] at = onScreen(in); BubblePull.home(at == null ? -1 : at[0], at == null ? -1 : at[1]); break; }
            case "bubble.move": case "bubble.drop": { int[] at = onScreen(in); if (at != null) BubblePull.move(at[0], at[1], "bubble.drop".equals(in.optString("t"))); break; }
            default: Log.w(TAG, "unknown message " + in.optString("t"));
        }
    }

    /** P8: the page's frames reach the company's device through the current connection's link (main thread: it only hands them over). */
    private void attachLink(WebMessagePort mine) {
        PhoneConnection current = connection.get();
        if (current == null) return;
        attached = current.pageLink();
        sink = new PageLink.Page() {
            @Override public void frame(java.util.Map<String, Object> frame) { sendText(mine, Json.write(Json.map("t", "link", "f", frame))); }
            @Override public void syncLists(java.util.Map<String, Object> frame, java.util.function.BiConsumer<Integer, Boolean> posted) {
                String text = Json.write(Json.map("t", "link", "f", frame));
                main.post(() -> {
                    if (port != mine) return;
                    mine.postMessage(new WebMessage(text));
                    posted.accept(syncGeneration, listener.inFront());
                });
            }
            @Override public void pcRemoved(String deviceId) {
                sendText(mine, Json.write(Json.map("t", "pc.removed", "deviceId", deviceId)));
            }
            @Override public void state(boolean up, String pc) {
                main.post(() -> { if (port == mine) { ridden = up ? pc : null; shareWait.link(up); } }); // before the page hears it, and so before its voice ends over it
                sendText(mine, Json.write(pc == null ? Json.map("t", "link.state", "up", up, "syncReady", true) : Json.map("t", "link.state", "up", up, "syncReady", true, "pc", pc)));
            }
        };
        attached.attach(sink);
        PageTexts texts = current.texts();
        if (texts != null) texts.page(said -> sendText(mine, Json.write(said)));
    }

    /** A press in the app's window, on its way to the page (MainActivity). Of the keys only those that press what has the focus. */
    void touched(InputEvent event) {
        int action;
        if (event instanceof MotionEvent) action = ((MotionEvent) event).getActionMasked();
        else if (event instanceof KeyEvent && presses((KeyEvent) event)) action = ((KeyEvent) event).getAction();
        else return;
        InputDevice on = event.getDevice();
        boolean glass = event.isFromSource(InputDevice.SOURCE_TOUCHSCREEN) || event.isFromSource(InputDevice.SOURCE_STYLUS);
        tap.touched(LastTap.from(event.getDeviceId(), glass, on == null || Build.VERSION.SDK_INT >= 29 && on.isExternal()), action, SystemClock.elapsedRealtime());
    }

    /** The on-screen keyboard's own keys carry no FLAG_FROM_SYSTEM: they are typing. */
    private static boolean presses(KeyEvent key) {
        if ((key.getFlags() & KeyEvent.FLAG_FROM_SYSTEM) == 0) return false;
        int code = key.getKeyCode();
        return code == KeyEvent.KEYCODE_ENTER || code == KeyEvent.KEYCODE_NUMPAD_ENTER || code == KeyEvent.KEYCODE_DPAD_CENTER || code == KeyEvent.KEYCODE_SPACE;
    }

    /** P8: one frame of the page ({t:'link', f}) to its link. */
    private void linkFrame(String data) {
        PageLink target = attached;
        if (target == null) return;
        java.util.Map<String, Object> message;
        try { message = Json.object(data); } catch (IllegalArgumentException error) { return; }
        Object frame = message.get("f");
        if (frame instanceof java.util.Map) {
            @SuppressWarnings("unchecked") java.util.Map<String, Object> map = (java.util.Map<String, Object>) frame;
            if (AgentScreen.aside(activity)) map.put("aside", true); else map.remove("aside"); // where a tap was made is the app's to say, never the page's
            String by = tap.by(UseService.acted(), FullAccess.used(), SystemClock.elapsedRealtime()); // and so is whose it may be
            if (by != null) map.put("tap", by); else map.remove("tap");
            target.fromPage(map);
        }
    }

    /** The page's chat lines while no link stands, and what it took of those that came so (relay/PageTexts). */
    private void texts(String data) {
        PhoneConnection current = connection.get();
        PageTexts texts = current == null ? null : current.texts();
        if (texts == null) return;
        try { texts.said(Json.object(data)); } catch (IllegalArgumentException error) { /* not a word of the page */ }
    }

    /** P8: an ```app frame the page fetched over the link: the entrance keeps it; the page hears where. */
    private void frame(String key, String html, String policy) {
        PhoneConnection current = connection.get();
        String path = current == null ? null : current.frame(key, html, policy);
        try { send(new JSONObject().put("t", "frame").put("key", key == null ? "" : key).put("ok", path != null)); } catch (JSONException ignored) { /* never for these values */ }
    }

    /** App → this page's port as it was when the frame left (a newer page never gets an older one's frames). Any thread. */
    private void sendText(WebMessagePort target, String text) {
        main.post(() -> { if (port == target) target.postMessage(new WebMessage(text)); });
    }
    /** `held`: the chat of a live voice, which the PC the page is on holds (PhoneConnection.held). */
    private void voice(boolean on, String kind, boolean connected, boolean starting, String held) {
        voice = on;
        PhoneConnection current = connection.get();
        if (current != null) current.held(on ? held : null);
        shareWait.voice(on);
        listener.voiceLive(on, kind, connected, starting);
    }

    /** A dictation piece heard by the person's plan from this phone (a thread of its own); answered 'heard' by id. With a
     *  `prompt` (2.1.114) the plan's hearing model writes the take's better words instead. */
    private void hear(String id, String data, String mime, String language, String prompt) {
        if (id == null) return;
        UseLink link = UseLink.linked();
        if (link == null || data == null || data.length() > HEAR_CHARS) { send(message("heard", "id", id, "error", "missed")); return; }
        Thread worker = new Thread(() -> {
            JSONObject answer;
            try {
                byte[] audio = Base64.decode(data, Base64.DEFAULT);
                answer = message("heard", "id", id, "text", prompt == null ? link.hearing().hear(audio, mime, language) : link.hearing().best(audio, mime, prompt));
            } catch (PlanHearing.Missed missed) {
                Log.i(TAG, (prompt == null ? "dictation goes over the PC: " : "no better words from the plan: ") + missed.getMessage()); // a reason, never a value
                answer = message("heard", "id", id, "error", "missed");
            } catch (InterruptedException stopped) {
                Thread.currentThread().interrupt();
                answer = message("heard", "id", id, "error", "missed");
            } catch (IllegalArgumentException | OutOfMemoryError broken) {
                answer = message("heard", "id", id, "error", "missed");
            }
            send(answer);
            if (prompt == null) try { link.hearing().upToDate(); } catch (InterruptedException stopped) { Thread.currentThread().interrupt(); }
        }, "autark-hear");
        worker.setDaemon(true);
        worker.start();
    }

    private void shot() { copyWindow(this::send); }

    /** The window as it is now, as a data URL (null when Android gave none). Main thread, the answer too. */
    void picture(Consumer<String> done) { copyWindow((shot) -> main.post(() -> done.accept(text(shot, "data")))); }

    /** A picture of the app's own window (main thread): PixelCopy, then scaled and encoded off the main thread. */
    private void copyWindow(Consumer<JSONObject> done) {
        Window window = activity.getWindow();
        View decor = window == null ? null : window.peekDecorView();
        if (decor == null || decor.getWidth() <= 0 || decor.getHeight() <= 0) { done.accept(message("shot", "error", "The app's window is not drawn yet.")); return; }
        Bitmap full = Bitmap.createBitmap(decor.getWidth(), decor.getHeight(), Bitmap.Config.ARGB_8888);
        try {
            PixelCopy.request(window, full, (result) -> {
                if (result != PixelCopy.SUCCESS) { full.recycle(); done.accept(message("shot", "error", "Android did not copy the window (" + result + ").")); return; }
                Thread encode = new Thread(() -> done.accept(encoded(full)), "autark-shot");
                encode.setDaemon(true);
                encode.start();
            }, main);
        } catch (IllegalArgumentException | IllegalStateException error) {
            full.recycle();
            done.accept(message("shot", "error", "Android did not copy the window."));
        }
    }

    /** The picture as {t:'shot', data:'data:image/jpeg;base64,…'} (longest side at most SHOT_SIDE). */
    private static JSONObject encoded(Bitmap full) {
        try {
            float scale = Math.min(1f, SHOT_SIDE / (float) Math.max(full.getWidth(), full.getHeight()));
            Bitmap sized = scale >= 1f ? full : Bitmap.createScaledBitmap(full, Math.round(full.getWidth() * scale), Math.round(full.getHeight() * scale), true);
            ByteArrayOutputStream jpeg = new ByteArrayOutputStream();
            sized.compress(Bitmap.CompressFormat.JPEG, 85, jpeg);
            if (sized != full) sized.recycle();
            return message("shot", "data", "data:image/jpeg;base64," + Base64.encodeToString(jpeg.toByteArray(), Base64.NO_WRAP));
        } catch (RuntimeException | OutOfMemoryError error) {
            return message("shot", "error", "The picture could not be made on this phone.");
        } finally {
            full.recycle();
        }
    }

    /** The page's {x, y} (CSS px of its viewport) in screen px, or null without them. */
    private int[] onScreen(JSONObject in) {
        WebView page = view;
        if (page == null || !in.has("x") || !in.has("y")) return null;
        int[] origin = new int[2];
        page.getLocationOnScreen(origin);
        float density = activity.getResources().getDisplayMetrics().density;
        return new int[] { origin[0] + Math.round((float) in.optDouble("x") * density), origin[1] + Math.round((float) in.optDouble("y") * density) };
    }

    private static String text(JSONObject in, String key) { return in.isNull(key) ? null : in.optString(key, null); }

    private static List<String> texts(JSONArray in) {
        List<String> out = new ArrayList<>();
        for (int i = 0; in != null && i < in.length(); i++) out.add(in.optString(i));
        return out;
    }

    private static JSONObject message(String type, String... pairs) {
        JSONObject out = new JSONObject();
        try { out.put("t", type); for (int i = 0; i + 1 < pairs.length; i += 2) out.put(pairs[i], pairs[i + 1]); } catch (JSONException ignored) { /* never for strings */ }
        return out;
    }
}
