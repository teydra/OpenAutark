// Owns: phone use (B-078, D6) – an AccessibilityService that reads nothing until a request asks (its config listens to
// window changes only, and this class ignores them), then does one step: ui_tree (the active window's tree,
// ScreenTree), screenshot (Android 11+), tap (always a short press of a finger, Gestures: ACTION_CLICK reported success
// while nothing happened – in a WebView, and on Samsung's app search, where Konrad's taps on "SimplySign" never opened it
// on 19.11.2026), swipe (a curved, jittered finger path, Gestures), type (ACTION_SET_TEXT on the focused field, Enter
// between lines; answers what the field reads afterwards, TypedText.readback), key (wakeup – the dark screen goes on,
// WakeActivity, below Android 14 a short wake lock when the screen stayed dark; Awake keeps the phone reachable and a
// woken screen lit –, wake – the same under a black cover, so the phone still looks dark (DarkCover; 22.12.2026) –, show – the
// cover goes and the phone is the person's as it is (23.12.2026) –, lock – the display goes off and the phone locks –, back, home, recents, notifications,
// quick_settings, enter), open (an app by its package or by the name under its icon – AppNames –, a link, or an entry of the `shortcuts`
// list: an app, a settings page or an app's shortcut – Shortcuts, 23.12.2026) and say
// (16.11.2026: the AI's short line in the
// bubble, or with ask its question with ✓ and ✕ – {answer: yes|no|none}, none after ASK_MS; a ✓ makes the job active;
// owner 19.11.2026: with `buttons` the AI's own labels, small ones beside the line and bigger ones under it, answered
// with the tapped label (SayChoices); KI-Runde 17.11.2026: the question also vibrates once and, with the screen off or
// the app not in front, is a notification whose buttons answer it the same way – AskNotice, answerAsk) and done (owner
// 19.11.2026: the PC's run is over – the bubble goes at once instead of lingering).
// On the lock screen and with the display off the AI works too (22.12.2026): a tap, a swipe or a picture that needs the display
// turns it on under the cover first, and a phone the AI opened is locked again when its run ends or falls silent (Relock).
// Each step shows the bubble (UseBubble, naming the request's agent `by`; what the person types there goes to the exact run
// that holds the phone (UseState.Run, the step's `job`) as one phoneUse.line – no chat line – and ends that run's open question
// or its phone.wait – personWrote); the AI's screenshot leaves it out and its own
// gestures pass through it – unless it asks for the screen as the person sees it (`bubble`, to check Autark's own
// overlays): then screenshot can keep closed controls, ui_tree lists both first (ScreenTree.withOverlays)
// and bubble_tap lets the to-do button take the finger. The AI's bubble never takes one: Pause, ✕ and the answers to its
// questions stay the person's. Who has the phone is UseState (owner 10.11.2026 16:18, 15.11.2026, 20.11.2026): their Pause
// holds until Continue, their ✕ ends the job for good; a touch or typing of the person changes nothing – the AI's next
// look shows what changed, and a gesture of the AI that Android cancelled under a finger is a plain conflict that says to
// look again. Under the black cover a touch of the person locks the phone, also while a gesture runs (DarkCover), and that step
// says so (TOUCHED). Turning "Use this phone"
// on once (UseDisclosure) covers every app – no question per app (owner 10.11.2026). The PC asks through UseLink.
// While the service is on it also carries the person's own to-do button over every app (TodoButton, shown while this
// phone is paired); both the AI's screenshot (without `bubble`) and the to-do button's take the screen without the bubble
// and the button (capture, one at a time).
// Messages (3.1.216): its one background event is a notification (TYPE_NOTIFICATION_STATE_CHANGED): while phone use is on and
// agreed, Notices keeps the newest 50 in memory (NoticeBuffer; gone when the service goes off) for notifications (read) and
// notification_action (that action's own PendingIntent, with the reply's text for an action that takes text).
// moon (18.1.41): one step of the PC's phone.moonwalk – the screen as its rows, or one touch for a thing of the reading before,
// refused when it is no longer the same (MoonStep, MoonHands, MoonScreen); the newest reading stays in memory until the run ends.
// Never: acts while paused or ended, or reads a password's text.
package com.teydralab.autark.android.phoneuse;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Path;
import android.graphics.Rect;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.os.Bundle;
import android.util.Base64;
import android.util.Log;
import android.util.DisplayMetrics;
import android.view.Display;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Consumer;
import com.teydralab.autark.android.AgentsHere;
import com.teydralab.autark.android.OutsideLink;
import com.teydralab.autark.android.R;
import com.teydralab.autark.android.relay.Json;

public final class UseService extends AccessibilityService {
    /** A refused or failed step: `code` as phoneUse.reply's error code. */
    public static final class UseError extends Exception {
        public final String code;
        UseError(String code, String message) { super(message); this.code = code; }
    }

    private static final int SHOT_WIDTH = 720;
    /** A gesture Android cancelled (a finger on the glass at the same moment, a window change): a fact and my next step. */
    static final String CANCELLED = "My gesture did not finish: Android cancelled it part-way. The screen may have changed, so I "
            + "look again (phone.ui_tree) and repeat it if it is still needed.";
    /** A real finger on the black cover: Relock locks the phone at that moment. */
    static final String TOUCHED = "Somebody touched the phone while I worked on it under the black cover, so it is locked now. My "
            + "gesture may have stopped part-way, so I look again (phone.ui_tree) before I go on.";
    /** How long the AI's question waits for the person's ✓ or ✕ (the PC waits a little longer). */
    static final long ASK_MS = 60_000;
    private static volatile UseService current;
    private static volatile Runnable changed;

    final Random random = new Random();
    private final UseState state = new UseState();
    private final TypeTarget target = new TypeTarget();
    private volatile UseBubble bubble;
    /** The running question's answer (phone.say ask), for a tap on its notification; null while none runs. */
    private volatile Consumer<String> asking;
    /** The run that asked `asking` (set with it, under the state lock): only a line for that run answers it. */
    private volatile UseState.Run askRun;
    private volatile TodoButton todo;

    /** The bubble that stands while an AI uses this phone; the person's Moonwalk session lives in it too. */
    UseBubble agentBubble() { return bubble; }
    private final Object shooting = new Object();
    private volatile Awake awake;
    /** Locks a phone the AI opened again, and its black cover; null while the service is off. */
    private volatile Relock relock;
    /** The notifications heard while phone use is on (Messages, 3.1.216); null while the service is off. */
    private volatile Notices notices;

    /** The service while it is on (Accessibility settings), else null. */
    public static UseService current() { return current; }

    /** Main thread: protect the AI's run/question and the person's bubble (including a hidden draft). */
    public static boolean updateBusy() {
        UseService service = current;
        return service != null && (service.asking != null || service.state.inSession()
                || service.todo != null && service.todo.updateBusy());
    }

    /** The Autark app's main screen is in front (MainActivity tells; the main thread): read when the to-do button appears. */
    private static volatile boolean appFront;

    /** MainActivity stepped back behind the bubble's connected call (TodoButton.callBack). Main thread only. */
    public static void callBack() {
        UseService service = current;
        TodoButton button = service == null ? null : service.todo;
        if (button != null) button.callBack();
    }

    /** Autark's page is given the microphone now (PhoneChrome): "Hey Autark" lets go of it first. Main thread. */
    public static void microphone() {
        UseService service = current;
        TodoButton button = service == null ? null : service.todo;
        if (button != null) button.microphone();
    }

    /** A voice of the app began or ended (KeepAlive.voiceLive, the page's take): "Hey Autark" looks whether it may listen. Main thread. */
    public static void voiceChanged() {
        UseService service = current;
        TodoButton button = service == null ? null : service.todo;
        if (button != null) button.voiceChanged();
    }

    /** The page's take through the app's own microphone (NativePort's mixed sound), whichever port runs it: MicWatch cannot see
     *  it, because it is one of the app's own recordings (Mic.own). */
    private static Object pageTake;

    /** Such a take begins (main thread, before its microphone opens). */
    public static void takes(Object take) {
        pageTake = take;
        microphone();
    }

    /** It is over; a newer one stays. */
    public static void took(Object take) {
        if (pageTake != take) return;
        pageTake = null;
        voiceChanged();
    }

    /** Whether the page records that way now: "Hey Autark" waits until it is over. */
    static boolean pageTakes() { return pageTake != null; }

    /** MainActivity came to the front or left it: the resting to-do button is hidden in the open app and returns after it (DotDodge). */
    public static void appFront(boolean front) {
        appFront = front;
        UseService service = current;
        TodoButton button = service == null ? null : service.todo;
        if (button != null) button.appFront(front);
    }

    static boolean appFront() { return appFront; }

    /** An agent touched the screen less than `ms` ago, or while the phone was locked: a tap that arrives now may be its own, not the person's (ShellSetup). */
    public static boolean touched(long ms) { return BubbleTyping.aiTouched(ms); }

    /** task_7h78g0xj – "Forget this phone" (MainActivity, main thread): the to-do bubble's draft and its outbox entries for the
     *  company at `origin` were written for the company the phone forgets; they go with it (the Forget dialog says so) instead
     *  of going out to a company paired later on that origin. */
    public static void forgetDraft(Context context, String origin) {
        UseService service = current;
        TodoButton button = service == null ? null : service.todo;
        if (button != null) { button.forgetDraft(origin); return; }
        File files = context.getFilesDir(); // no bubble running: its entries, its takes and its recordings on the disk go
        new Outbox(new File(files, Outbox.FOLDER)).forget(origin);
        HeldAudio.wipe(new File(files, HeldAudio.FOLDER));
        new BubbleSound(new File(files, BubbleSound.FOLDER)).wipe();
    }

    /** 8.1.8 – the phone leaves the company at `origin`: the plan login its PC gave for the phone's own hearing goes, from memory and
     *  from the disk. True once none of it is on the disk (the Forget may end). */
    public static boolean forgetLogin(Context context, String origin) { return PlanHearing.leave(origin, KeptLogins.of(context)); }

    /** The AI's bubble or its question is on the screen (main thread). */
    boolean agentShows() { return (bubble != null && bubble.showing()) || asking != null; }

    /** A validated completion may end only the run presented by this same PC. No ownership change. */
    void finished(Object owner, String job) {
        state.finished(new UseState.Run(owner, job), () -> {
            UseBubble shown = bubble;
            if (shown != null) shown.finished();
            Awake hold = awake;
            Relock lock = relock; // under the cover the display stays on until the run really ends: this may only be a quiet while
            if (hold != null && (lock == null || !lock.held())) {
                try { hold.done(); }
                catch (RuntimeException error) { Log.w("autark", "phone-use wake release failed: " + error.getClass().getSimpleName()); }
            }
        });
    }

    /** The run `job` really ended: a phone it opened is locked again (any thread). */
    void over(String job) {
        Relock lock = relock;
        if (lock != null) lock.over(job);
    }

    /** The PC says `job` still works (any thread). True: a phone it opened stays open only as long as the PC says so. */
    boolean alive(String job) {
        Relock lock = relock;
        return lock != null && lock.alive(job);
    }

    // What Relock needs of the service: the display's wake lock, the lock screen lit for the person, and who stands on the cover.
    void stayLit() { Awake hold = awake; if (hold != null) hold.keepLit(RelockRule.SILENT_MS + 5_000); }

    void letDark() { Awake hold = awake; if (hold != null) hold.done(); }

    void letSee() { Awake hold = awake; if (hold != null) hold.letSee(); }

    void light() {
        try { wakeActivity(); }
        catch (RuntimeException refused) { Log.w("autark", "the lock screen was not lit: " + refused.getClass().getSimpleName()); }
    }

    /** The cover went up or away (main thread). */
    void covered(boolean on) {
        if (bubble != null) bubble.darkened();
        if (!on && todo != null) todo.darkened();
    }

    /** An agent holds this phone: it took the lock screen away, or lit the display under the black cover. The person did neither. */
    boolean agentHolds() {
        Relock lock = relock;
        return lock != null && lock.held();
    }

    /** The phone looks dark although its display is on. */
    boolean dark() {
        Relock lock = relock;
        return lock != null && lock.cover().up();
    }

    /** The socket that sent steps ended, or its replacement answered attach (any thread). */
    void link(Object owner, boolean up) {
        state.link(owner, () -> {
            UseBubble shown = bubble;
            if (shown != null) shown.linkLost(!up);
        });
    }

    /** task_244tjyzf (S9 B1): where the AI's bubble ends on the screen (0: none), so the person's open panel lies below it (main thread). */
    int agentBottom() { return bubble == null ? 0 : bubble.bottomOnScreen(); }

    /** Where the AI's bubble (its stack) begins on the screen (0: none), so the resting dot keeps out from under it (main thread). */
    int agentTop() { return bubble == null ? 0 : bubble.topOnScreen(); }

    /** The person's to-do button while the service is on (BubblePull: the app's pull brings it out). Main thread. */
    TodoButton todo() { return todo; }

    /** Throwaway: the ways the app's round icon has, without a finger on it. */
    static void testWaiting() {
        UseService service = current();
        if (service != null && service.todo != null) service.todo.testWaiting(); else TestLink.log("waiting unknown");
    }

    static void testTap(String what) {
        UseService service = current();
        if (service != null && service.todo != null) service.todo.testTap(what); else TestLink.log("tap " + what + ": no bubble");
    }

    static void testBubble(boolean on) {
        UseService service = current();
        TodoButton button = service == null ? null : service.todo;
        if (button == null) return;
        if (on) button.comeOut(-1, -1); else button.goBack();
    }

    /** Called when the service turns on or off (UseLink tells the PC). */
    public static synchronized void onChange(Runnable listener) { changed = listener; }

    /** `listener` stops listening – only while it is still the one (an old company's link closing on its own thread
     *  never silences the next company's). */
    public static synchronized void dropChange(Runnable listener) { if (changed == listener) changed = null; }

    /** Tells the listener again (the person just agreed to the disclosure: UseLink reports "ready"). */
    public static void notifyChanged() {
        UseService service = current;
        if (service != null) service.startButton();
        Runnable listener = changed;
        if (listener != null) listener.run();
        AgentsHere.tell();
        BubblePull.moonGoes();
    }

    /** The person's own switch for agents went off (AgentsHere): what one does here ends – its question, recording and bubble too.
     *  The service stays on for the person's own to-do button. */
    public static void halt() {
        UseService service = current;
        if (service == null) return;
        Runnable recording = service.endRecording;
        if (recording != null) recording.run();
        Consumer<String> open = service.asking;
        Notices kept = service.notices;
        Relock lock = service.relock; // a phone an agent opened is locked again now; until then its display stays under the cover
        synchronized (service.state) {
            service.state.halt(AgentsHere.refusal(service));
            if (service.bubble != null) service.bubble.close();
            if (service.awake != null && (lock == null || !lock.held())) service.awake.done();
        }
        if (lock != null) lock.end("agents switched off");
        if (open != null) open.accept("none");
        if (kept != null) kept.clear();
    }

    /** Switches the service off (the person said "Not now" to the disclosure). */
    public static void turnOff() {
        UseService service = current;
        if (service != null) service.disableSelf();
    }

    @Override protected void onServiceConnected() {
        android.accessibilityservice.AccessibilityServiceInfo info = getServiceInfo();
        plainEvents = info == null ? 0 : info.eventTypes;
        BubbleTyping.connect(this);
        bubble = new UseBubble(this, new UseBubble.Person() {
            @Override public void pause() { synchronized (state) { if (state.pause()) show(); } release("Pause"); }
            @Override public void resume() { synchronized (state) { if (state.resume()) show(); } }
            @Override public void end() {
                UseState.Run shown;
                synchronized (state) { shown = state.shownRun(); state.end(); bubble.close(); }
                release("ended by the person");
                UseLink.stopMoon(shown);
            }
            private void release(String why) { Relock lock = relock; if (lock != null) lock.end(why); }
            @Override public boolean mayWrite() { return todo != null && todo.mayWrite(); }
            @Override public void wrote(UseState.Run holder, String words) { personWrote(holder, words); }
            @Override public void moved() { TodoButton button = todo; if (button != null) button.dodgeAgent(); }
        });
        current = this;
        notices = new Notices(this);
        awake = new Awake(this);
        relock = new Relock(this);
        startButton();
        // Turned on by hand in Android's settings without the in-app disclosure: show it now (on "Not now" it switches itself off).
        if (!UseConsent.agreed(this)) {
            try { startActivity(new Intent(this, UseDisclosure.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); }
            catch (RuntimeException error) { EnablePrompt.show(this); }
        } else com.teydralab.autark.android.PhoneUseAsk.settle(this); // on and agreed: the standing request ("Let the AI use this phone") goes
        Runnable listener = changed;
        if (listener != null) listener.run();
        AgentsHere.tell();
        BubblePull.moonGoes(); // tapped while this was off
        com.teydralab.autark.android.MainActivity.linkBehind(this); // Android binds phone use by itself after a restart, an update or an ended process: the link comes back with it
    }

    /** Main thread, both when already agreed and when the disclosure returns while connected. */
    private void startButton() {
        if (todo != null || !UseConsent.agreed(this)) return;
        todo = new TodoButton(this);
        todo.start();
    }

    @Override public boolean onUnbind(Intent intent) {
        current = null;
        Runnable recording = endRecording;
        if (recording != null) recording.run(); // review of PR 894, M2: phone use goes off, so an open recording ends and keeps nothing
        Notices kept = notices;
        notices = null; // phone use is off: the notifications and their actions go with it
        if (kept != null) kept.clear();
        Relock lock = relock;
        if (lock != null) lock.close(); // while the service can still lock
        relock = null;
        synchronized (state) {
            if (awake != null) { awake.close(); awake = null; }
            if (bubble != null) bubble.close();
        }
        if (todo != null) { todo.close(); todo = null; }
        Hotword.follow(this); // nothing listens without the bubble: the microphone and its notice go
        com.teydralab.autark.android.shell.FullAccess.stopped(); // here, not in a company's link: it holds for every company, linked now or not
        Runnable listener = changed;
        if (listener != null) listener.run();
        AgentsHere.tell();
        return super.onUnbind(intent);
    }

    /** While phone.open waits for its app (and only then): the package of the last window that came up, not mine. */
    private volatile boolean watchingFront;
    private volatile String cameUp;

    /** While an input recording is open (and only then): what reads the apps' events about the person's touches (RecordWatch). */
    private volatile RecordWatch recordWatch;
    /** While an input recording is open (and only then): ends it, keeping nothing, when phone use goes off (onUnbind). */
    private volatile Runnable endRecording;

    @Override public void onAccessibilityEvent(AccessibilityEvent event) {
        // Messages (3.1.216): while phone use is on and agreed, a notification is kept in memory (Notices) – the only event read in
        // the background; the PC asks for it with phone.notifications and fires its actions with phone.notification_action.
        if (event != null && event.getEventType() == AccessibilityEvent.TYPE_NOTIFICATION_STATE_CHANGED) {
            Notices heard = notices;
            if (heard == null || !UseConsent.agreed(this) || !AgentsHere.screen(this)) return;
            try { heard.heard(event); } catch (RuntimeException unreadable) { Log.w("autark", "notification not kept: " + unreadable.getClass().getSimpleName()); }
            return;
        }
        // a popup came or went somewhere: the resting button gets out of its way (window frames only, nothing kept or sent)
        if (event != null && event.getEventType() == AccessibilityEvent.TYPE_WINDOWS_CHANGED) {
            TodoButton button = todo;
            if (button != null) button.popupsChanged();
            return;
        }
        RecordWatch watch = recordWatch; // its own event types, switched on from the person's Start to the end only
        if (watch != null) watch.heard(event);
        TodoButton open = todo; // the app's answer to a touch beside the bubble's open panel (hearAnswers)
        if (open != null && event != null) open.heard(event);
        // nothing else is read until a request asks: only phone.open's own wait notes which app's window came up
        if (!watchingFront || event == null || event.getEventType() != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return;
        CharSequence pkg = event.getPackageName();
        if (pkg != null && !getPackageName().contentEquals(pkg)) cameUp = pkg.toString();
    }

    /** The event types this service always hears (res/xml/accessibility_service.xml). */
    private int plainEvents;

    /** What the app below does with a touch beside the bubble's open panel (BubbleAnswer): heard while the panel is open and only
     *  then. An open recording keeps its own types. Main thread. */
    void hearAnswers(boolean on) {
        try {
            android.accessibilityservice.AccessibilityServiceInfo info = getServiceInfo();
            if (info == null || plainEvents == 0) return;
            int types = plainEvents | (on ? BubbleAnswer.TYPES : 0) | (recordWatch != null ? RecordWatch.TYPES : 0);
            if (types == info.eventTypes) return;
            info.eventTypes = types;
            setServiceInfo(info);
        } catch (RuntimeException refused) { Log.w("autark", "panel events not switched: " + refused.getClass().getSimpleName()); }
    }

    @Override public void onConfigurationChanged(android.content.res.Configuration changed) {
        super.onConfigurationChanged(changed);
        TodoButton button = todo;
        if (button != null) button.screenTurned(); // the bubble's own layout listener does not fire on a turn
    }

    @Override public void onInterrupt() { /* Android's feedback interruption: no step of ours speaks */ }

    /** The person's line from the use bubble: it goes to `holder`, the exact run the bubble showed (one phoneUse.line, never a
     *  chat line). A holder that no longer has the bubble (done, ✕, another agent's run) gets nothing: the words go back into
     *  the field. Once the PC has the line, it ends that run's open question (SayChoices.reply, no words of its own), else
     *  that run's phone.wait (UseState.wrote) – no other run's. */
    private void personWrote(UseState.Run holder, String words) {
        TodoButton button = todo;
        Consumer<String> open; // the question open when they wrote: a line that waited out a dead link ends no newer one
        UseState.Run openRun;
        boolean holds;
        synchronized (state) { holds = state.ownsBubble(holder); open = asking; openRun = askRun; }
        Runnable lost = () -> { UseBubble shown = bubble; if (shown != null) shown.notSent(words); };
        if (button == null || !holds || holder.job == null) { lost.run(); return; }
        if (holder.job.startsWith(MoonWay.JOB)) { // the person's own job, whose session is closed: the words go into it
            UseLink pc = UseLink.linked();
            if (pc == null) { lost.run(); return; }
            new BubbleMoon(pc, button.main()).say(holder.job.substring(MoonWay.JOB.length()), words, (now, problem, code) -> { if (problem != null) lost.run(); });
            return;
        }
        Runnable taken = () -> {
            boolean answers;
            synchronized (state) {
                answers = open != null && asking == open && holder.equals(openRun);
                if (!answers) state.wrote(holder);
            }
            if (answers) open.accept(null);
        };
        button.line(holder, words, taken, lost);
    }

    interface Step { Object run() throws UseError; }

    /** Admit a step while UseLink still holds its channel lock. Only short state/UI updates here, never wait on Android. */
    Step beginStep(Object owner, String op, Map<String, Object> args, String job, String by) throws UseError {
        boolean say = "say".equals(op);
        boolean ask = say && Boolean.TRUE.equals(args.get("ask"));
        List<String> buttons = say ? SayChoices.of(args.get("buttons"), ask) : Collections.emptyList();
        boolean question = say && SayChoices.asks(args.get("buttons"), ask);
        String line = say ? sayLine(Json.str(args, "text")) : null;
        UseState.Run step = new UseState.Run(owner, job);

        synchronized (state) {
            // Asked again under halt()'s own lock: a step let in just before the switch went off would begin after halt() and undo it.
            if (!AgentsHere.screen(this)) throw new UseError("off", AgentsHere.refusal(this));
            if ("state".equals(op) || "status".equals(op) || "logcat".equals(op) || "notifications".equals(op) || "shortcuts".equals(op) || ("ui_tree".equals(op) && Boolean.TRUE.equals(args.get("passive")))) {
                UseState.Refusal refused = state.read(step);
                if (refused != null) throw new UseError(refused.code, refused.message);
                // No show(), Awake hold, or new typing target on a passive read. status and logcat (10.12.2026) only read: Android's plain
                // facts and Autark's own log (PhoneReport), nothing on the screen.
                if ("status".equals(op)) return () -> {
                    Map<String, Object> out = PhoneReport.status(this);
                    if (dark()) out.put("covered", true); // its display is on, and black to the person
                    return out;
                };
                if ("logcat".equals(op)) return () -> PhoneReport.logcat(args);
                if ("shortcuts".equals(op)) return () -> Shortcuts.list(this, args.get("actions"));
                if ("notifications".equals(op)) return () -> noticesNow().list(Json.num(args, "since", 0));
                return "state".equals(op) ? () -> readState(step, args, by) : () -> passiveTree();
            }
            UseState.Refusal refused = state.step(step);
            if (refused != null && !question && !(say && "paused".equals(refused.code))) {
                if ("paused".equals(refused.code)) show();
                if (say) throw new UseError("ended", "The person ended my phone use for this task with ✕, so the bubble stays closed for it; I tell them in the chat.");
                throw new UseError(refused.code, refused.message);
            }
            if ("screenshot".equals(op)) target.beginScreenshot(step);
            state.present(step, sameJob -> bubble.stepFrom(by, step, sameJob));
            Awake hold = awake;
            if (hold != null) hold.step();
            Relock lock = relock;
            if (lock != null) lock.step(job);
            if (say) {
                if (question) return beginAsk(step, line, buttons);
                bubble.said(line);
                show();
                return () -> Json.map("ok", true);
            }
            show();
        }
        return () -> {
            boolean locked = locked();
            Object answer = runStep(step, op, args);
            if (locked && "gesture".equals(op)) opened(answer);
            return kept(job, locked, answer);
        };
    }

    /** A pattern or PIN was entered on the lock screen: `dark` in its answer when the phone is open now, under the cover (Relock puts it
     *  up a moment after Android took the lock screen away; after wakeup 1.5 s were too short on an emulator, 23.12.2026). */
    @SuppressWarnings("unchecked") private void opened(Object answer) {
        for (int i = 0; i < 30 && !(dark() && !locked()); i++) SystemClock.sleep(100);
        if (dark() && !locked() && answer instanceof Map) ((Map<String, Object>) answer).put("dark", true);
    }

    /** The step's answer, with `relock` while the phone is held open for `job`, or may be in a moment (the step met the lock
     *  screen): the PC then keeps saying that the run still works (UseLink: alive). */
    @SuppressWarnings("unchecked") private Object kept(String job, boolean locked, Object answer) {
        Relock lock = relock;
        if (lock != null && answer instanceof Map && (locked || lock.holds(job))) ((Map<String, Object>) answer).put("relock", true);
        return answer;
    }

    /** When an agent last touched this phone, typed or opened something, in ms since the phone started; 0: not since the app did.
     *  Now, for as long as such a step runs: one played-back recording holds many touches. */
    public static long acted() { return acting.get() > 0 ? SystemClock.elapsedRealtime() : acted; }
    private static volatile long acted;
    private static final AtomicInteger acting = new AtomicInteger();

    private Object runStep(UseState.Run step, String op, Map<String, Object> args) throws UseError {
        boolean acts = RecordRule.TOUCHING.contains(op) && !("key".equals(op) && forPerson(Json.str(args, "key"))) && !("moon".equals(op) && args.get("act") == null);
        TodoButton button = todo;
        if (button != null) button.clearAgent(); // an open panel moves below the AI's bubble (it would cover its buttons)
        // An unlock while such a step runs is the AI's, also one by the person's face as the display goes on under the cover.
        // wakeup and show are for the person, so there it is theirs.
        boolean touches = acts && !RecordSession.busy()
                || ("screenshot".equals(op) || "moon".equals(op)) && !interactive();
        Relock lock = touches ? relock : null;
        if (lock != null) lock.touches(locked());
        if (acts) acting.incrementAndGet();
        try {
            // The person's own touches go to the phone while a recording is open (21.12.2026): no other link's touch mixes in.
            String recording = RecordRule.whileRecording(RecordSession.busy() && RecordRule.TOUCHING.contains(op), "touching the phone");
            if (recording != null) throw new UseError("conflict", recording);
            switch (op) {
                case "ui_tree": return tree(step, Boolean.TRUE.equals(args.get("bubble")));
                case "screenshot": return screenshot(step, Boolean.TRUE.equals(args.get("bubble")));
                case "tap": { Map<String, Object> on = needsDisplay(step); tap(step, num(args, "x"), num(args, "y"), false); return on; }
                // An op of its own: an app that does not know it touches nothing, where an unknown argument would tap the app below.
                case "bubble_tap": tap(step, num(args, "x"), num(args, "y"), true); return Json.map();
                case "swipe": {
                    Map<String, Object> on = needsDisplay(step);
                    swipe(num(args, "x1"), num(args, "y1"), num(args, "x2"), num(args, "y2"), (long) num(args, "durationMs"), args.get("via"));
                    return on;
                }
                case "moon": return moon(step, args);
                case "type": { String now = type(step, Json.str(args, "text")); return now == null ? Json.map() : Json.map("text", now); }
                case "key": return pressed(step, Json.str(args, "key"));
                case "open": return open(Json.str(args, "url"), Json.str(args, "package"), Json.str(args, "app"), args.get("shortcut"));
                case "record": return record(Json.num(args, "seconds", RECORD_SECONDS));
                case "gesture": { Map<String, Object> on = needsDisplay(step); replay(args); return on; }
                case "let_through": {
                    long ms = Json.num(args, "ms", 0);
                    Map<String, Object> on = ms > 0 ? needsDisplay(step) : Json.map();
                    letThrough(ms);
                    return on;
                }
                case "notification_action": {
                    try { return noticesNow().fire(Json.str(args, "key"), Json.str(args, "action"), Json.str(args, "text")); }
                    catch (NoticeBuffer.Refused refused) { throw new UseError(refused.code, refused.getMessage()); }
                }
                default: throw new UseError("bad_request", "Unknown step " + op + ".");
            }
        } finally {
            if (acts) { acted = SystemClock.elapsedRealtime(); acting.decrementAndGet(); } // in this order: no moment without it
            if (lock != null) lock.touched();
            synchronized (state) { if (state.presenting(step)) show(); }
        }
    }

    /** The keys that show the person their phone. */
    private static boolean forPerson(String key) {
        String name = keyName(key);
        return "wakeup".equals(name) || "show".equals(name);
    }

    private static String keyName(String key) { return key == null ? "" : key.trim().toLowerCase(java.util.Locale.ROOT); }

    /** The notifications heard (Messages); a step that arrives as the service goes off finds none. */
    private Notices noticesNow() throws UseError {
        Notices now = notices;
        if (now == null) throw new UseError("off", "Phone use turned off while this step ran, so the phone's notifications are gone.");
        return now;
    }

    /** The bubble shows who has the phone now: active, held by the person's Pause, or gone after ✕. */
    private void show() {
        switch (state.mode()) {
            case ACTIVE: bubble.active(); break;
            case PAUSED: bubble.held(); break;
            default: bubble.close(); moonShot = null;
        }
    }

    private static String sayLine(String text) throws UseError {
        String line = text == null ? "" : text.replaceAll("\\s+", " ").trim();
        if (line.isEmpty()) throw new UseError("bad_request", "phone.say needs a text.");
        return line.length() > 120 ? line.substring(0, 119) + "…" : line;
    }

    /** Enqueue the question at admission, then wait outside both the channel and the state locks. */
    private Step beginAsk(UseState.Run step, String line, List<String> buttons) {
        AtomicReference<Map<String, Object>> answer = new AtomicReference<>();
        CountDownLatch done = new CountDownLatch(1);
        // a tapped label, or null: they wrote into the bubble instead
        Consumer<String> reply = (label) -> { if (answer.compareAndSet(null, SayChoices.reply(label))) done.countDown(); };
        askRun = step;
        asking = reply;
        bubble.ask(line, buttons, reply);
        return () -> {
            try {
                synchronized (state) { if (asking == reply) AskNotice.show(this, line, buttons); }
                await(done, ASK_MS);
            } finally {
                answer.compareAndSet(null, SayChoices.reply("none"));
                synchronized (state) {
                    if (asking == reply) {
                        asking = null;
                        AskNotice.cancel(this);
                        boolean agreed = "yes".equals(answer.get().get("answer")) && state.presenting(step);
                        bubble.askDone(agreed);
                        if (agreed) { state.agreed(step); show(); }
                    }
                }
            }
            return answer.get();
        };
    }

    /** The label the person tapped on the question's notification (AskNotice), as if tapped in the bubble. */
    void answerAsk(String value) {
        Consumer<String> reply = asking;
        if (reply != null) reply.accept(value);
    }

    /** The person tapped Pause or ✕ while this step ran: it stops part-way. */
    private UseError interrupted() {
        UseState.Refusal why = state.midStep();
        return new UseError(why.code, why.message);
    }

    /** Right before a touch: the step's time is not over, and the person did not tap Pause or ✕. */
    void ready() throws UseError {
        notLate();
        if (!state.acting()) throw interrupted();
    }

    // ------------------------------------------------------------------ steps

    /** The reading the next touch of this run is compared with. Taken away before each step: after one that failed, the run reads first. */
    private volatile MoonScreen.Shot moonShot;
    private UseState.Run moonRun;

    private Map<String, Object> moon(UseState.Run step, Map<String, Object> args) throws UseError {
        long began = SystemClock.elapsedRealtime();
        Map<String, Object> out = needsDisplay(step);
        MoonScreen.Shot last;
        synchronized (state) {
            last = step.equals(moonRun) ? moonShot : null;
            moonShot = null;
        }
        MoonStep.Answer answer = MoonStep.run(args, last, new MoonHands(this, began));
        synchronized (state) {
            if (state.presenting(step) && answer.shot != null) {
                moonRun = step;
                moonShot = answer.shot.kept();
            }
        }
        out.putAll(answer.reply);
        return out;
    }

    private Map<String, Object> tree(UseState.Run step, boolean asSeen) throws UseError {
        String recording = RecordRule.whileRecording(RecordSession.busy(),"reading the screen (phone.ui_tree)");
        if (recording != null) throw new UseError("conflict", recording);
        if (asSeen) SystemClock.sleep(ShotHide.COMMIT_LIMIT_MS); // the bar this very step brought up is a window by now
        // The panel can still expose its marked actions when the app beneath it has no readable root.
        AccessibilityNodeInfo root = asSeen ? front() : root();
        TypeTarget.Field field = focused(root);
        String pkg = root == null ? null : str(root.getPackageName());
        synchronized (state) {
            if (state.presenting(step)) target.looked(step, pkg, field);
        }
        if (!asSeen) return describeTree(root);
        Map<String, Object> out = screenRows(bubbleTree(root));
        out.put("bubble", true); // the PC knows by this that the app understood the question
        return out;
    }

    /** Only the explicit bubble route includes controls from the floating activity. */
    private List<Map<String, Object>> bubbleTree(AccessibilityNodeInfo app) {
        ScreenTree.Node panel = null;
        List<ScreenTree.Node> out = new ArrayList<>();
        for (AccessibilityWindowInfo window : getWindows()) {
            int type = window.getType();
            if (type != AccessibilityWindowInfo.TYPE_ACCESSIBILITY_OVERLAY && type != AccessibilityWindowInfo.TYPE_APPLICATION) continue;
            AccessibilityNodeInfo root = window.getRoot();
            if (root == null || !getPackageName().equals(str(root.getPackageName()))) continue;
            String id = root.getViewIdResourceName(); // a light for a moment and the black cover are no control
            if (getResources().getResourceName(R.id.autark_flash).equals(id) || getResources().getResourceName(R.id.autark_cover).equals(id)) continue;
            Wrapped node = new Wrapped(root);
            if (type == AccessibilityWindowInfo.TYPE_ACCESSIBILITY_OVERLAY) out.add(node);
            else if (panel == null && ScreenTree.isPanel(node, getPackageName(), BubbleTyping.class.getName())) panel = node;
        }
        return ScreenTree.withOverlays(out, app == null ? null : new Wrapped(app), panel);
    }

    private Map<String, Object> passiveTree() throws UseError {
        String recording = RecordRule.whileRecording(RecordSession.busy(),"reading the screen");
        if (recording != null) throw new UseError("timeout", recording); // a wait goes on reading after the recording
        if (!interactive() || locked() || authenticationPrompt()) throw new UseError("timeout", "The screen is not available for a passive read.");
        AccessibilityNodeInfo root = front();
        if (root == null) throw new UseError("timeout", "The phone has no active window to read.");
        return describeTree(root);
    }

    private Map<String, Object> describeTree(AccessibilityNodeInfo root) { return screenRows(ScreenTree.flatten(new Wrapped(root))); }

    private Map<String, Object> screenRows(List<Map<String, Object>> rows) {
        int[] screen = screen();
        return Json.map("nodes", rows, "screen", Json.map("width", screen[0], "height", screen[1]));
    }

    private Map<String, Object> screenshot(UseState.Run step, boolean asSeen) throws UseError {
        String recording = RecordRule.whileRecording(RecordSession.busy(),"screenshots");
        if (recording != null) throw new UseError("conflict", recording);
        if (Build.VERSION.SDK_INT < 30) throw new UseError("unavailable", "Screenshots need Android 11 or newer; phone.ui_tree reads the screen.");
        BubbleCapture.Session session = BubbleTyping.session();
        TypeTarget.Screenshot observation = new TypeTarget.Screenshot(screenshotField(null));
        // dark, or a lock screen after typing in the bubble: a picture of the display would show nothing, or is not allowed
        boolean unseen = !asSeen && (dark() || !interactive() || Build.VERSION.SDK_INT >= 34 && session.exposed && locked());
        boolean woke = false;
        ShotFail missed = null;
        Bitmap full;
        try {
            full = unseen ? coverShot(session, observation) : capture(session, Long.MAX_VALUE, false, asSeen, false, observation);
            if (full == null && !interactive()) {
                woke = needsDisplay(step).containsKey("woke");
                full = coverShot(session, observation);
            }
            if (full == null && dark()) full = clearShot(session, observation);
        }
        catch (InterruptedException error) { Thread.currentThread().interrupt(); throw new UseError("conflict", "The step was interrupted on the phone."); }
        catch (ShotFail none) { android.util.Log.w("autark", "screenshot: " + none.log()); missed = none; full = null; }
        if (full == null) throw new UseError("unavailable", BubbleTyping.session().exposed
                ? "No safe screenshot is available after Bubble editing. Use phone.ui_tree."
                : unseen ? "The phone is dark and the page on it gives no picture. phone.ui_tree reads it as it is."
                : missed != null ? missed.forAi() : "Android did not hand over a screenshot right now. phone.ui_tree reads the screen.");
        int width = Math.min(SHOT_WIDTH, full.getWidth());
        int height = Math.round(full.getHeight() * (width / (float) full.getWidth()));
        Bitmap scaled = unseen ? Bitmap.createScaledBitmap(full, width, height, true) : checkedImage(full, width, height);
        ByteArrayOutputStream jpeg = new ByteArrayOutputStream();
        if (scaled == null || !scaled.compress(Bitmap.CompressFormat.JPEG, 70, jpeg) || jpeg.size() == 0)
            throw new UseError("unavailable", "No usable screenshot is available. Use phone.ui_tree.");
        Map<String, Object> out = Json.map("data", Base64.encodeToString(jpeg.toByteArray(), Base64.NO_WRAP), "mime", "image/jpeg", "width", width, "height", height,
                "screen", Json.map("width", full.getWidth(), "height", full.getHeight()));
        if (asSeen) out.put("bubble", true);
        if (woke) out.put("woke", true);
        TypeTarget.Field after = screenshotField(null);
        synchronized (state) {
            notLate();
            if (session != BubbleTyping.session() || current != this || !state.presenting(step) || !state.acting())
                throw new UseError("unavailable", "The Bubble changed during the screenshot. Use phone.ui_tree.");
            target.captured(step, observation, after);
        }
        return out;
    }

    /** The windows below the cover, or of a display that is off (CoverShot, Android 14+); null: nothing to see. */
    private Bitmap coverShot(BubbleCapture.Session session, TypeTarget.Screenshot observation) throws InterruptedException, ShotFail {
        if (Build.VERSION.SDK_INT < 34) return null;
        if (session.starting || session.editing) throw ShotFail.of(ShotFail.Why.TYPING);
        int[] size = screen();
        synchronized (shooting) {
            observation.dispatch(screenshotField(null));
            Object approval = ApprovalPage.captureTicket();
            try {
                Bitmap shot = CoverShot.take(this, size[0], size[1], session.exposed);
                if (approval != ApprovalPage.captureTicket()) throw ShotFail.of(ShotFail.Why.CHANGED);
                return shot;
            } catch (RuntimeException unavailable) { throw ShotFail.of(ShotFail.Why.REFUSED, unavailable.getClass().getName()); }
        }
    }

    /** Below Android 14, and where newer ones keep the lock screen's window back: the cover is clear for the moment of the picture,
     *  still at the lowest light. */
    private Bitmap clearShot(BubbleCapture.Session session, TypeTarget.Screenshot observation) throws InterruptedException, ShotFail {
        Relock lock = relock;
        if (lock != null) lock.cover().clear(true);
        try { return CoverShot.lit(capture(session, Long.MAX_VALUE, false, false, false, observation)); }
        finally { if (lock != null) lock.cover().clear(false); }
    }

    /** One attempt per attachment, never null: no picture is a ShotFail with its reason. A delayed retry could capture a different page. */
    Bitmap capture(BubbleCapture.Session session, long deadline, boolean waitForKeyboard) throws InterruptedException, ShotFail {
        Bitmap full = capture(session, deadline, waitForKeyboard, false, true, null);
        int[] size = TodoPlace.shotSize(full.getWidth(), full.getHeight());
        Bitmap image = checkedImage(full, size[0], size[1]);
        if (session != BubbleTyping.session() || current != this) throw ShotFail.of(ShotFail.Why.CHANGED);
        if (SystemClock.elapsedRealtime() >= deadline) throw ShotFail.of(ShotFail.Why.TIMEOUT);
        if (image == null) throw ShotFail.of(ShotFail.Why.EMPTY);
        return image;
    }

    /** One gate for both agent modes, manual attachment, Send and hold. Never on the main thread. windowFirst (the person's
     *  own picture, 20.12.2026): on Android 14+ the apps' windows alone, each at its place, so the bubble stays where it is
     *  instead of going off and flashing back; the agents keep the display picture with the keyboard. */
    private Bitmap capture(BubbleCapture.Session session, long deadline, boolean waitForKeyboard, boolean asSeen,
                           boolean windowFirst, TypeTarget.Screenshot observation) throws InterruptedException, ShotFail {
        if (Build.VERSION.SDK_INT < 30) throw session.denied(Build.VERSION.SDK_INT); // Both callers need the platform screenshot API, including attachments.
        Object approval = ApprovalPage.captureTicket();
        BubbleCapture.Route route = session.route(Build.VERSION.SDK_INT, asSeen);
        if (route == BubbleCapture.Route.DENY) throw session.denied(Build.VERSION.SDK_INT);
        synchronized (shooting) {
            if (session != BubbleTyping.session() || current != this) throw ShotFail.of(ShotFail.Why.CHANGED);
            BubbleCapture.Screen apps = windowFirst ? apps(session) : null;
            BubbleCapture.Page page = route == BubbleCapture.Route.WINDOW && apps == null ? capturePage(session) : null;
            if (apps != null) route = BubbleCapture.Route.WINDOW;
            if (waitForKeyboard) {
                boolean waited = false;
                // Give the page room to resize. IME visibility never authorizes display capture.
                while (keyboardVisible() && !ShotWait.keyboardWaitOver(SystemClock.elapsedRealtime(), deadline)) {
                    waited = true;
                    Thread.sleep(16);
                }
                if (waited) Thread.sleep(ShotWait.KEYBOARD_SETTLE_MS); // the page below lays itself out again
            }
            if (SystemClock.elapsedRealtime() >= deadline) throw ShotFail.of(ShotFail.Why.TIMEOUT);
            AtomicReference<Bitmap> shot = new AtomicReference<>();
            AtomicReference<ShotFail> refused = new AtomicReference<>();
            CountDownLatch done = new CountDownLatch(1);
            UseBubble shown = bubble;
            TodoButton button = todo;
            // the person's own window picture leaves the overlays out, so they stay; agents' pictures still hide them
            ShotHide hide = new ShotHide(asSeen, windowFirst && (apps != null || page != null));
            BubbleCapture.Shot request = hide.shot;
            try {
                if (asSeen) Thread.sleep(ShotHide.COMMIT_LIMIT_MS); // let the new bar appear
                getMainExecutor().execute(() -> {
                    if (request.cancelled()) return; // the worker timed out before this main-thread turn
                    if (session != BubbleTyping.session() || shown != bubble || button != todo) { request.cancel(); return; }
                    if (shown == null) request.confirmed(); else shown.prepareShot(hide);
                    if (button == null) request.confirmed(); else button.prepareShot(hide);
                });
                if (!request.await(ShotWait.remaining(SystemClock.elapsedRealtime(), deadline, 1_000))) throw ShotFail.of(ShotFail.Why.CHANGED, "overlays not hidden: " + hide.missing());
                if (observation != null) observation.dispatch(screenshotField(page));
                if (page != null && !page.matches(capturePage(session))) throw ShotFail.of(ShotFail.Why.CHANGED, "before");
                if (apps != null && !apps.matches(apps(session))) throw ShotFail.of(ShotFail.Why.CHANGED, "before");
                if (SystemClock.elapsedRealtime() >= deadline || Thread.currentThread().isInterrupted()) throw ShotFail.of(ShotFail.Why.TIMEOUT);
                if (session != BubbleTyping.session() || current != this || !request.ready()) throw ShotFail.of(ShotFail.Why.CHANGED);
                TakeScreenshotCallback callback = new TakeScreenshotCallback() {
                    @Override public void onSuccess(ScreenshotResult result) {
                        try (android.hardware.HardwareBuffer buffer = result.getHardwareBuffer()) {
                            if (!request.ready() || session != BubbleTyping.session() || shown != bubble || button != todo) return;
                            if (page != null && !page.fits(buffer.getWidth(), buffer.getHeight())) {
                                refused.set(ShotFail.of(ShotFail.Why.TWO_APPS, "picture " + buffer.getWidth() + "x" + buffer.getHeight()
                                        + " of " + page.width + "x" + page.height));
                                return;
                            }
                            Bitmap hardware = Bitmap.wrapHardwareBuffer(buffer, result.getColorSpace());
                            if (hardware != null) shot.set(hardware.copy(Bitmap.Config.ARGB_8888, false));
                        } catch (RuntimeException error) {
                            refused.set(ShotFail.of(ShotFail.Why.REFUSED, error.getClass().getName()));
                        } finally {
                            done.countDown();
                        }
                    }
                    @Override public void onFailure(int code) { refused.set(ShotFail.refused(code)); request.cancel(); done.countDown(); }
                };
                if (route == BubbleCapture.Route.DISPLAY) {
                    takeScreenshot(Display.DEFAULT_DISPLAY, getMainExecutor(), callback);
                } else if (Build.VERSION.SDK_INT >= 34 && apps != null) {
                    Bitmap together = together(apps, deadline);
                    if (!apps.matches(apps(session))) throw ShotFail.of(ShotFail.Why.CHANGED, "after");
                    shot.set(together);
                    done.countDown();
                } else if (Build.VERSION.SDK_INT >= 34 && page != null) {
                    takeScreenshotOfWindow(page.id, getMainExecutor(), callback);
                } else throw session.denied(Build.VERSION.SDK_INT);
                if (!done.await(ShotWait.remaining(SystemClock.elapsedRealtime(), deadline, 5_000), TimeUnit.MILLISECONDS)
                        || SystemClock.elapsedRealtime() >= deadline) throw ShotFail.of(ShotFail.Why.TIMEOUT);
                if (refused.get() != null) throw refused.get();
                if (approval != ApprovalPage.captureTicket()) throw ShotFail.of(ShotFail.Why.CHANGED);
                if (shot.get() == null || (page != null && !page.matches(capturePage(session)))) throw ShotFail.of(ShotFail.Why.CHANGED, "after");
                if (!request.ready() || session != BubbleTyping.session() || current != this || shown != bubble || button != todo)
                    throw ShotFail.of(ShotFail.Why.CHANGED);
                return shot.get();
            } catch (RuntimeException unavailable) {
                throw ShotFail.of(ShotFail.Why.REFUSED, unavailable.getClass().getName());
            } finally {
                request.cancel();
                getMainExecutor().execute(() -> {
                    hide.release();
                    if (shown != null) shown.finishShot(request);
                    if (button != null) button.finishShot(request);
                });
            }
        }
    }

    private static Bitmap checkedImage(Bitmap full, int width, int height) {
        Bitmap image = width == full.getWidth() && height == full.getHeight() ? full : Bitmap.createScaledBitmap(full, width, height, true);
        return BubbleCapture.hasContent(width, height,
                (row, y) -> image.getPixels(row, 0, width, 0, y, width, 1)) ? image : null;
    }

    /** Only for an isolated window capture. The type alone cannot distinguish
     *  system bars from the notification shade or our overlays from another service. */
    private boolean knownCover(AccessibilityWindowInfo window, Rect display) {
        if (Build.VERSION.SDK_INT < 34) return false;
        int type = window.getType();
        if (type != AccessibilityWindowInfo.TYPE_ACCESSIBILITY_OVERLAY && type != AccessibilityWindowInfo.TYPE_INPUT_METHOD
                && type != AccessibilityWindowInfo.TYPE_SYSTEM) return false;
        AccessibilityNodeInfo root = window.getRoot();
        if (root == null || root.getWindowId() != window.getId()) return false;
        String pkg = str(root.getPackageName());
        if (type == AccessibilityWindowInfo.TYPE_ACCESSIBILITY_OVERLAY) {
            String id = root.getViewIdResourceName();
            return getPackageName().equals(pkg) && (getResources().getResourceName(R.id.autark_todo).equals(id)
                    || getResources().getResourceName(R.id.autark_ai_bar).equals(id)
                    || getResources().getResourceName(R.id.autark_flash).equals(id)
                    // our camera preview and the drop target (20.12.2026): own overlays, a window picture leaves them out
                    || getResources().getResourceName(R.id.autark_camera).equals(id)
                    || getResources().getResourceName(R.id.autark_drop_bin).equals(id)
                    || getResources().getResourceName(R.id.autark_cover).equals(id));
        }
        if (type == AccessibilityWindowInfo.TYPE_INPUT_METHOD) {
            android.view.inputmethod.InputMethodInfo ime = getSystemService(android.view.inputmethod.InputMethodManager.class)
                    .getCurrentInputMethodInfo();
            return ime != null && ime.getPackageName().equals(pkg);
        }
        if (!"com.android.systemui".equals(pkg) || getPackageManager().checkSignatures("android", pkg)
                != android.content.pm.PackageManager.SIGNATURE_MATCH) return false;
        Rect bounds = new Rect();
        window.getBoundsInScreen(bounds);
        android.graphics.Insets bars = getSystemService(android.view.WindowManager.class).getCurrentWindowMetrics()
                .getWindowInsets().getInsetsIgnoringVisibility(android.view.WindowInsets.Type.systemBars());
        return !bounds.isEmpty() && display.contains(bounds) && (bounds.bottom <= bars.top || bounds.right <= bars.left
                || bounds.top >= display.bottom - bars.bottom || bounds.left >= display.right - bars.right);
    }

    /** The apps on the screen, each at its place (Android 14+), else null: then the display picture, the bubble off under the
     *  flash – Android 13 and older hand over only the whole screen. */
    private BubbleCapture.Screen apps(BubbleCapture.Session session) {
        if (Build.VERSION.SDK_INT < 34) return null;
        try {
            int[] size = screen();
            return windows(session).screen(session.editing, size[0], size[1], rotation());
        } catch (ShotFail | RuntimeException unclear) { return null; }
    }

    /** API 34+: every app's own window picture, laid where it stands. */
    @android.annotation.TargetApi(34)
    private Bitmap together(BubbleCapture.Screen screen, long deadline) throws ShotFail, InterruptedException {
        Bitmap whole = Bitmap.createBitmap(screen.width, screen.height, Bitmap.Config.ARGB_8888);
        android.graphics.Canvas canvas = new android.graphics.Canvas(whole);
        canvas.drawColor(android.graphics.Color.BLACK);
        android.graphics.Paint smooth = new android.graphics.Paint(android.graphics.Paint.FILTER_BITMAP_FLAG);
        for (BubbleCapture.App app : screen.apps) {
            Bitmap one;
            try { one = alone(app, deadline); }
            catch (ShotFail no) {
                if (no.why == ShotFail.Why.PROTECTED && screen.apps.size() > 1) continue; // that app allows no picture: black, as in Android's own
                if (no.why == ShotFail.Why.PROTECTED || SystemClock.elapsedRealtime() + AGAIN_MS >= deadline) throw no;
                Thread.sleep(AGAIN_MS); // Android has no picture yet of a window that has just come or moved
                one = alone(app, deadline);
            }
            if (!app.shaped(one.getWidth(), one.getHeight())) throw ShotFail.of(ShotFail.Why.TWO_APPS, "picture " + one.getWidth() + "x" + one.getHeight()
                    + " of " + (app.right - app.left) + "x" + (app.bottom - app.top));
            canvas.drawBitmap(one, null, new Rect(app.left, app.top, app.right, app.bottom), smooth);
        }
        return whole;
    }

    private static final long AGAIN_MS = 400; // over the 333 ms Android wants between two pictures

    /** API 34+: the picture of one app's window. Android sometimes stays silent on the first request: then it is asked once more,
     *  and the first one still counts when it comes after all (a slow phone). */
    @android.annotation.TargetApi(34)
    private Bitmap alone(BubbleCapture.App app, long deadline) throws ShotFail, InterruptedException {
        ShotWait.Answer<Bitmap> answer = new ShotWait.Answer<>();
        long from = SystemClock.elapsedRealtime();
        ask(app, answer);
        if (answer.await(ShotWait.remaining(from, deadline, ShotWait.SILENT_MS)) || SystemClock.elapsedRealtime() >= deadline) return answer.get();
        ask(app, answer);
        boolean came = answer.await(ShotWait.remaining(SystemClock.elapsedRealtime(), deadline, 5_000));
        android.util.Log.i("autark", "screenshot: asked twice, " + (came ? "over after " : "silent for ") + (SystemClock.elapsedRealtime() - from) + " ms");
        return answer.get();
    }

    @android.annotation.TargetApi(34)
    private void ask(BubbleCapture.App app, ShotWait.Answer<Bitmap> answer) {
        answer.asked();
        takeScreenshotOfWindow(app.id, getMainExecutor(), new TakeScreenshotCallback() {
            @Override public void onSuccess(ScreenshotResult result) {
                Bitmap one = null;
                ShotFail none = ShotFail.of(ShotFail.Why.EMPTY, "no bitmap");
                try (android.hardware.HardwareBuffer buffer = result.getHardwareBuffer()) {
                    Bitmap hardware = Bitmap.wrapHardwareBuffer(buffer, result.getColorSpace());
                    if (hardware != null) one = hardware.copy(Bitmap.Config.ARGB_8888, false);
                } catch (RuntimeException error) {
                    none = ShotFail.of(ShotFail.Why.REFUSED, error.getClass().getName());
                }
                if (one != null) answer.came(one); else answer.refused(none);
            }
            @Override public void onFailure(int code) { answer.refused(ShotFail.refused(code)); }
        });
    }

    /** API 34+ only. A window image omits other windows, including keyboard, panel and system UI. Never
     *  look through a lock screen, a focused system window, a large cover or another app: that is a ShotFail. */
    private BubbleCapture.Page capturePage(BubbleCapture.Session session) throws ShotFail {
        int[] size = screen();
        BubbleCapture.Windows windows = windows(session);
        BubbleCapture.Page page = windows.page(session.editing, size[0], size[1], rotation());
        if (page != null) return page;
        ShotFail why = windows.why();
        throw why.why == ShotFail.Why.COVERED ? ShotFail.covered(appLabel(why.pkg), why.pkg) : why;
    }

    /** API 34+ only: what stands on the screen now, for page() and screen(). */
    private BubbleCapture.Windows windows(BubbleCapture.Session session) throws ShotFail {
        try {
            if (Build.VERSION.SDK_INT < 34) throw session.denied(Build.VERSION.SDK_INT);
            if (locked() || !interactive()) throw ShotFail.of(ShotFail.Why.LOCKED);
            int[] size = screen();
            Rect display = new Rect(0, 0, size[0], size[1]);
            BubbleCapture.Windows windows = new BubbleCapture.Windows();
            for (AccessibilityWindowInfo window : getWindows()) {
                if (window.getDisplayId() != Display.DEFAULT_DISPLAY) throw ShotFail.of(ShotFail.Why.CHANGED, "another display");
                AccessibilityNodeInfo root = window.getRoot();
                Rect bounds = new Rect();
                window.getBoundsInScreen(bounds);
                String pkg = root == null ? "" : str(root.getPackageName());
                if (window.getType() != AccessibilityWindowInfo.TYPE_APPLICATION) {
                    windows.other(window.getId(), window.getLayer(), window.isFocused(), knownCover(window, display)
                            || BubbleCapture.small(bounds.width(), bounds.height(), size[0], size[1]), pkg);
                    continue;
                }
                if (root == null || root.getWindowId() != window.getId()) throw ShotFail.of(ShotFail.Why.CHANGED, "app without content");
                boolean editor = getPackageName().equals(pkg) && BubbleTyping.class.getName().equals(str(root.getClassName()));
                windows.application(window.getId(), pkg, window.getLayer(), window.isFocused(), editor, display.equals(bounds));
                if (!display.equals(bounds)) { // a window's own rim to resize it by is part of its bounds, not of its picture
                    Rect drawn = new Rect();
                    root.getBoundsInScreen(drawn);
                    if (!drawn.isEmpty()) bounds.set(drawn);
                }
                windows.place(window.getId(), bounds.left, bounds.top, bounds.right, bounds.bottom);
            }
            return windows;
        } catch (RuntimeException unavailable) { throw ShotFail.of(ShotFail.Why.CHANGED, unavailable.getClass().getName()); }
    }

    /** A keyboard window is on the screen (also TodoButton's watch on Android 10 and older, which give no keyboard insets). */
    boolean keyboardVisible() { return keyboardTop() >= 0; }

    /** Where the keyboard starts, in screen px from the top, or -1 without one. */
    int keyboardTop() {
        android.graphics.Rect at = new android.graphics.Rect();
        for (AccessibilityWindowInfo window : getWindows()) {
            if (window.getType() != AccessibilityWindowInfo.TYPE_INPUT_METHOD) continue;
            window.getBoundsInScreen(at);
            return Math.max(0, at.top);
        }
        return -1;
    }


    /** A finger's short press at (x, y) – what the person's own tap does, in every app. `onTodo` (bubble_tap): the to-do
     *  button takes it; the app's field under that point is then no target for typing. */
    private void tap(UseState.Run step, float x, float y, boolean onTodo) throws UseError {
        AccessibilityNodeInfo root = front(); // none on some lock screens: the finger works there too
        if (root != null) {
            List<ScreenTree.Node> visited = new ArrayList<>();
            if (!onTodo) ScreenTree.flatten(new Wrapped(root), visited);
            TypeTarget.Field field = fieldAt(visited, Math.round(x), Math.round(y));
            String pkg = str(root.getPackageName());
            synchronized (state) {
                if (state.presenting(step)) target.tapped(step, pkg, field);
            }
        }
        int[] screen = screen();
        gesture(Gestures.tap(x, y, screen[0], screen[1], random), onTodo);
    }

    /** A swipe, or with `via` (x, y pairs between start and end) one stroke through those points. Needs no readable
     *  window: the lock screen takes it. */
    private void swipe(float x1, float y1, float x2, float y2, long durationMs, Object via) throws UseError {
        int[] screen = screen();
        long ms = durationMs <= 0 ? 400 : durationMs;
        List<?> between = via instanceof List ? (List<?>) via : java.util.Collections.emptyList();
        if (between.isEmpty()) { gesture(Gestures.swipe(x1, y1, x2, y2, ms, screen[0], screen[1], random)); return; }
        if (between.size() % 2 != 0 || between.size() > 32) throw new UseError("bad_request", "via is up to 16 points.");
        float[] through = new float[between.size() + 4];
        through[0] = x1;
        through[1] = y1;
        for (int i = 0; i < between.size(); i++) {
            Object value = between.get(i);
            if (!(value instanceof Number)) throw new UseError("bad_request", "via is up to 16 points.");
            through[i + 2] = ((Number) value).floatValue();
        }
        through[through.length - 2] = x2;
        through[through.length - 1] = y2;
        gesture(Gestures.path(through, ms, screen[0], screen[1], random));
    }

    /**
     * phone.act press wakeup: the screen goes on (WakeActivity) and stays on between the AI's steps; the lock stays. Below
     * Android 14 a screen that stayed dark (27.11.2026, Samsung S9 on Android 10 with Always-on Display: the activity
     * started but the screen stayed dozing) gets a short wake lock that turns it on (wakeByLock); from Android 14 on that
     * flag needs a permission apps do not get, so there the activity is the only way.
     */
    private String wake(UseState.Run step) throws UseError {
        if (!interactive()) {
            RuntimeException blocked = null;
            try { wakeActivity(); }
            catch (RuntimeException error) { blocked = error; }
            if (blocked == null) waitInteractive(3_000);
            if (!interactive() && Build.VERSION.SDK_INT < 34) {
                wakeByLock(getSystemService(android.os.PowerManager.class));
                waitInteractive(3_000);
            }
            if (!interactive()) {
                throw new UseError("conflict", blocked != null
                        ? "Android did not turn the screen on: " + blocked.getClass().getSimpleName()
                        : "Android did not turn the screen on.");
            }
            SystemClock.sleep(1_000); // the activity leaves and the lock screen draws
        }
        synchronized (state) {
            Awake hold = awake;
            Relock lock = relock;
            if (hold != null && state.presenting(step) && !(lock != null && lock.given())) hold.keepLit();
        }
        return "wakeup";
    }

    /** phone.act press wake: the display goes on under the black cover, so the phone still looks dark and locked. Already on: nothing
     *  changes, whoever looks at it keeps seeing it. */
    private void wakeDark(UseState.Run step) throws UseError {
        if (interactive()) return;
        Relock lock = relock;
        if (lock == null || !lock.goDark()) throw new UseError("unavailable", "Android did not take the black cover, so the display stays off; wakeup turns it on for everyone to see.");
        try { wake(step); }
        catch (UseError dark) { lock.bare(); throw dark; }
        stayLit(); // longer than wake() asks for: no display time of the phone may end it before Relock does
    }

    /** Before a step that does nothing on a display that is off: it goes on under the cover. The answer says so (`woke`). */
    private Map<String, Object> needsDisplay(UseState.Run step) throws UseError {
        if (interactive()) return Json.map();
        wakeDark(step);
        return Json.map("woke", true);
    }

    /** phone.act press lock (Android 9+): the display goes off and the phone locks at once, whatever its own delay is. */
    private Map<String, Object> lock() throws UseError {
        if (Build.VERSION.SDK_INT < 28) throw new UseError("unavailable", "Before Android 9 an app cannot lock the phone; its display goes off by itself.");
        Map<String, Object> out = Json.map("key", "lock");
        if (!getSystemService(android.app.KeyguardManager.class).isDeviceSecure()) out.put("noCode", true); // no PIN or pattern: whoever wakes it is in
        if (locked() && !interactive()) { out.put("already", true); return out; }
        notLate();
        if (!state.acting()) throw interrupted();
        Relock held = relock;
        if (held != null) held.end("the AI's lock key");
        if (!performGlobalAction(GLOBAL_ACTION_LOCK_SCREEN)) throw new UseError("conflict", "Android did not lock the phone.");
        for (int i = 0; i < 30 && (interactive() || !locked()); i++) SystemClock.sleep(100);
        if (interactive()) throw new UseError("conflict", "Android did not turn the display off.");
        if (!locked()) out.put("open", true);
        return out;
    }

    private void waitInteractive(long ms) {
        for (long i = 0; i < ms / 100 && !interactive(); i++) SystemClock.sleep(100);
    }

    /** On the phone's own screen, also while a second one is open. */
    private void wakeActivity() {
        startActivity(new Intent(this, WakeActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                android.app.ActivityOptions.makeBasic().setLaunchDisplayId(android.view.Display.DEFAULT_DISPLAY).toBundle());
    }

    /** Below Android 14: the screen goes on through a wake lock that ends by itself (WAKE_ON_MS); Awake keeps it lit afterwards. */
    @SuppressWarnings("deprecation") // SCREEN_BRIGHT_WAKE_LOCK with ACQUIRE_CAUSES_WAKEUP: the one way a service turns the screen on before Android 14
    private static void wakeByLock(android.os.PowerManager power) {
        android.os.PowerManager.WakeLock on = power.newWakeLock(android.os.PowerManager.SCREEN_BRIGHT_WAKE_LOCK
                | android.os.PowerManager.ACQUIRE_CAUSES_WAKEUP | android.os.PowerManager.ON_AFTER_RELEASE, "autark:phone-use-wakeup");
        on.setReferenceCounted(false);
        try { on.acquire(WAKE_ON_MS); }
        catch (RuntimeException refused) { Log.w("autark", "wakeup wake lock refused: " + refused.getClass().getSimpleName()); }
    }

    private static final long WAKE_ON_MS = 3_000;

    /** Types `text`; what the field reads afterwards (TypedText.readback: null for a password field). */
    private String type(UseState.Run step, String text) throws UseError {
        if (text == null) throw new UseError("bad_request", "No text.");
        AccessibilityNodeInfo root = root();
        String app = str(root.getPackageName());
        AccessibilityNodeInfo field = editable(root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT));
        String refused = target.refuse(step, app, field == null ? null : TypeTarget.Field.of(identity(field), new Wrapped(field)));
        if (refused != null) throw new UseError("conflict", refused);
        String[] lines = text.split("\n", -1);
        for (int i = 0; i < lines.length; i++) {
            notLate();
            if (!state.acting()) throw interrupted();
            String moved = moved(app, field);
            if (moved != null) {
                throw new UseError("conflict", i == 0 ? moved + " Nothing was typed." : moved + " The first " + i + " line(s) went in, the rest did not.");
            }
            if (!lines[i].isEmpty()) {
                CharSequence before = existing(field);
                if (!setText(field, before + lines[i])) {
                    if (before.length() > 0) setText(field, before);
                    throw new UseError("conflict", "The field did not take the text.");
                }
            }
            if (i < lines.length - 1) enter(field);
        }
        field.refresh();
        return TypedText.readback(field.getText(), field.isPassword(), field.isShowingHintText());
    }

    // What the field really holds before the words go in. Some apps (WhatsApp) report an empty field's placeholder as
    // its text without isShowingHintText(); typing would then put "Message" in front. A known hint is compared; else the
    // field is cleared once: a placeholder shows the same words again, real text does not (it is put back in front of
    // the new words, as before). No cursor guess: on the Samsung (0.3.11, 10.11.2026) WhatsApp's search – a zero-width
    // space, then "Ask Meta AI or Search", no hint – still got the words behind its placeholder; the cursor check, which
    // kept any field whose cursor was not at 0, is the one path that leaves such a field untouched.
    CharSequence existing(AccessibilityNodeInfo field) {
        CharSequence text = field.getText();
        if (field.isShowingHintText() || text == null || TypedText.placeholder(text, field.getHintText())) return "";
        if (!setText(field, "")) return text;
        CharSequence after = field.getText();
        if (field.isShowingHintText() || after == null || after.length() == 0 || !TypedText.same(after, text)) return text;
        return "";
    }

    static boolean setText(AccessibilityNodeInfo field, CharSequence value) {
        Bundle args = new Bundle();
        args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, TypedText.written(value));
        boolean ok = field.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args);
        field.refresh();
        return ok;
    }

    /** A key and what came of it: `dark` – the phone looks dark, its display is on under the cover. */
    private Map<String, Object> pressed(UseState.Run step, String name) throws UseError {
        String key = keyName(name);
        if ("lock".equals(key)) return lock();
        if ("wake".equals(key)) wakeDark(step);
        else key = key(step, key);
        Map<String, Object> out = Json.map("key", key);
        if (dark()) out.put("dark", true);
        return out;
    }

    private String key(UseState.Run step, String key) throws UseError {
        int action;
        switch (key) {
            case "wakeup": {
                Relock lock = relock;
                if (lock != null) lock.bare(); // for the person: the lock screen shows, a phone the AI opened stays dark
                return wake(step);
            }
            case "show": {
                notLate();
                if (!state.acting()) throw interrupted();
                Relock lock = relock;
                if (lock != null && !lock.give()) SystemClock.sleep(1_000); // it is locked first; its lock screen is lit then
                wake(step);
                return "show";
            }
            case "back": action = GLOBAL_ACTION_BACK; break;
            case "home": action = GLOBAL_ACTION_HOME; break;
            case "recents": case "app_switch": action = GLOBAL_ACTION_RECENTS; break;
            case "notifications": action = GLOBAL_ACTION_NOTIFICATIONS; break;
            case "quick_settings": action = GLOBAL_ACTION_QUICK_SETTINGS; break;
            case "enter": {
                AccessibilityNodeInfo root = root();
                AccessibilityNodeInfo field = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
                if (field == null) throw new UseError("conflict", "No text field has the focus for Enter.");
                notLate(); // p22: a step the deadline gave up on presses nothing afterwards
                if (!state.acting()) throw interrupted();
                enter(field);
                return "enter";
            }
            default: throw new UseError("bad_request", "Through the Autark app the keys are wake, wakeup, show, lock, back, home, recents, notifications, quick_settings and enter.");
        }
        notLate(); // p22: a step the deadline gave up on presses nothing afterwards
        if (!state.acting()) throw interrupted();
        if (!performGlobalAction(action)) throw new UseError("conflict", "Android did not press " + key + ".");
        return key;
    }

    boolean locked() {
        android.app.KeyguardManager manager = getSystemService(android.app.KeyguardManager.class);
        return manager == null || manager.isKeyguardLocked();
    }

    /** The phone's own display is on, whatever a second screen does. */
    boolean interactive() { return PhoneReport.lit(this); }

    /** A UI hint, not an assertion that authentication succeeded when the prompt goes away. Reads IDs, not text. */
    boolean authenticationPrompt() {
        for (android.view.accessibility.AccessibilityWindowInfo window : getWindows()) {
            int type = window.getType();
            if (type != android.view.accessibility.AccessibilityWindowInfo.TYPE_SYSTEM
                    && type != android.view.accessibility.AccessibilityWindowInfo.TYPE_APPLICATION) continue;
            AccessibilityNodeInfo root = window.getRoot();
            if (root == null) continue;
            String pkg = str(root.getPackageName());
            if ("com.samsung.android.biometrics.app.setting".equals(pkg)) return true;
            if ("com.android.systemui".equals(pkg) && authNode(root, 0, new int[] {96})) return true;
        }
        return false;
    }

    private static boolean authNode(AccessibilityNodeInfo node, int depth, int[] remaining) {
        if (node == null || depth > 12 || remaining[0]-- <= 0) return false;
        String id = node.getViewIdResourceName();
        if (id != null && (id.contains("biometric") || id.endsWith(":id/auth_container")) && node.isVisibleToUser()) return true;
        for (int i = 0; i < node.getChildCount() && remaining[0] > 0; i++) {
            if (authNode(node.getChild(i), depth + 1, remaining)) return true;
        }
        return false;
    }

    /** `place` (the PC's permission ask): also whether the front is the home screen and, with `app` or `package`, which
     *  app an open would start; the person's bubble line stays for the next wait. */
    private Map<String, Object> readState(UseState.Run step, Map<String, Object> args, String by) throws UseError {
        boolean aside = Boolean.TRUE.equals(args.get("aside")), place = Boolean.TRUE.equals(args.get("place"));
        boolean on = interactive(), keyguard = locked();
        boolean auth = on && !keyguard && authenticationPrompt();
        AccessibilityNodeInfo root = on && !keyguard && !auth ? front() : null;
        String pkg = root == null ? "" : str(root.getPackageName());
        String label = appLabel(pkg);
        notLate();
        boolean wrote;
        synchronized (state) {
            UseState.Refusal refused = state.read(step);
            if (refused != null) throw new UseError(refused.code, refused.message);
            if (aside && state.ownsBubble(step)) bubble.stepAside(on && (keyguard || auth));
            // A phone.wait is reading (3.4.13): the AI waits for the person, so the bubble they write in stays – each read renews its time,
            // and takes the bubble again when no run holds it (the PC's idle "done" came first).
            if (Boolean.TRUE.equals(args.get("waiting")) && !place && state.holdForWait(step, same -> bubble.stepFrom(by, step, same))) bubble.waiting();
            wrote = !place && state.takeWrote(step);
        }
        Map<String, Object> seen = Json.map("interactive", on, "locked", keyguard, "biometric", auth, "pkg", pkg, "title", label);
        if (wrote) seen.put("wrote", true);
        if (place) {
            if (!pkg.isEmpty() && pkg.equals(homePackage())) seen.put("home", true);
            String named = Json.str(args, "package"), app = Json.str(args, "app");
            if (named == null && app != null) {
                String[] icon = AppNames.match(launcherApps(), app);
                if (icon != null) named = icon[1];
            }
            if (args.get("shortcut") != null) named = Shortcuts.target(this, args.get("shortcut"));
            if (named != null) seen.put("target", Json.map("pkg", named, "title", appLabel(named)));
        }
        return seen;
    }

    /** The app's visible name, or "" (no package, or one not visible to Autark). */
    private String appLabel(String pkg) {
        if (pkg.isEmpty()) return "";
        try {
            android.content.pm.PackageManager pm = getPackageManager();
            return str(pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)));
        } catch (android.content.pm.PackageManager.NameNotFoundException ignored) { return ""; }
    }

    /** The default home screen's package, or null ("android" is Android's chooser: no default). */
    String homePackage() {
        Intent home = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME);
        android.content.pm.ResolveInfo info = getPackageManager().resolveActivity(home, android.content.pm.PackageManager.MATCH_DEFAULT_ONLY);
        String pkg = info == null || info.activityInfo == null ? null : info.activityInfo.packageName;
        return "android".equals(pkg) ? null : pkg;
    }

    Map<String, Object> open(String url, String pkg, String app, Object shortcut) throws UseError {
        Intent intent;
        Shortcuts.Entry entry = shortcut == null ? null : Shortcuts.find(this, shortcut);
        if (entry != null) {
            intent = entry.intent;
            pkg = entry.pkg;
        } else if ((pkg == null || pkg.isEmpty()) && app != null && !app.trim().isEmpty()) {
            List<String[]> apps = launcherApps();
            String[] icon = AppNames.match(apps, app);
            if (icon == null) throw new UseError("not_found", AppNames.missing(apps, app));
            pkg = icon[1];
            intent = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setClassName(icon[1], icon[2]); // exactly the icon that matched
        } else if (pkg != null && !pkg.isEmpty()) {
            intent = getPackageManager().getLaunchIntentForPackage(pkg);
            if (intent == null) throw new UseError("not_found", pkg + " is not installed on this phone; phone.open with app opens an app by the name under its icon.");
        } else if (url != null && (url.startsWith("https://") || url.startsWith("http://"))) {
            intent = OutsideLink.view(this, Uri.parse(url));
            url = intent.getDataString(); // the answer names what really opened
        } else if (url != null && url.startsWith("tel:")) {
            // The dialer only fills the number or code in: the person's tap on Call is the one confirm, so never ACTION_CALL.
            // fromParts keeps a # (in a parsed URI it would cut the code off).
            intent = new Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", Uri.decode(url.substring(4)), null));
        } else {
            throw new UseError("bad_request", "Give an http(s) or tel: link, a package name or an app's name.");
        }
        boolean lockScreen = locked();
        if (!lockScreen && authenticationPrompt()) throw new UseError("conflict", "Nothing was opened. Android is showing an authentication prompt; the person confirms or dismisses it on the phone.");
        String before = "";
        if (pkg != null && !pkg.isEmpty()) {
            AccessibilityNodeInfo root = front();
            if (root != null) before = str(root.getPackageName());
            if (pkg.equals(before) && (entry == null || entry.sole)) return Json.map("opened", pkg, "already", true);
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        notLate();
        if (!state.acting()) throw interrupted();
        if (lockScreen) return openLocked(intent, pkg != null && !pkg.isEmpty() ? pkg : url, pkg);
        cameUp = null;
        watchingFront = pkg != null && !pkg.isEmpty();
        try {
            try { startActivity(intent); } catch (RuntimeException error) { throw new UseError("conflict", "Android did not open it: " + error.getMessage()); }
            if (entry != null) return awaitEntry(entry, before);
            if (watchingFront) awaitFront(pkg, app, before);
        } finally {
            watchingFront = false;
        }
        return Json.map("opened", pkg != null && !pkg.isEmpty() ? pkg : url, "biometric", authenticationPrompt());
    }

    /** On a locked phone an app starts behind the lock screen (`behind`), unless it may show over it, as the camera or a clock may. */
    private Map<String, Object> openLocked(Intent intent, String opened, String pkg) throws UseError {
        try { startActivity(intent); } catch (RuntimeException error) { throw new UseError("conflict", "Android did not open it: " + error.getMessage()); }
        for (int i = 0; i < 20 && pkg != null; i++) {
            AccessibilityNodeInfo root = front();
            if (root != null && pkg.equals(str(root.getPackageName()))) return Json.map("opened", opened);
            SystemClock.sleep(100);
        }
        return Json.map("opened", opened, "behind", true);
    }

    /** How long phone.open waits for its app to come to the front (StepDeadline's 15 s hold this and one tree read). */
    static final long OPEN_WAIT_MS = 6_000;
    /** Of that, how long a window that came up may take until it can be read. A game's may never be. */
    static final long READABLE_MS = 4_000;

    /**
     * 27.11.2026 (SimplySign: "opened", yet the app never showed): the started app has to come to the front – a window of
     * its package came up, or the window in front is its own – else the step fails with which app is there instead.
     * Android tells of a new window one to three seconds before anything in it can be read (emulator, 28.12.2026): it waits for
     * that too, or the agent's next look finds no window, or still the app `before`.
     */
    private void awaitFront(String pkg, String shown, String before) throws UseError {
        long until = SystemClock.elapsedRealtime() + OPEN_WAIT_MS;
        boolean came = false;
        for (int tick = 1; SystemClock.elapsedRealtime() < until; tick++) {
            if (tick % 5 == 0 && authenticationPrompt()) return;
            AccessibilityNodeInfo front = front(); // an app already in front brings no new window
            String now = front == null ? "" : str(front.getPackageName());
            if (pkg.equals(now)) return;
            if (!came && pkg.equals(cameUp)) {
                came = true;
                until = Math.min(until, SystemClock.elapsedRealtime() + READABLE_MS);
            }
            if (came && !now.isEmpty() && !now.equals(before)) return; // it led on to another app at once: a permission, a sign-in
            try { Thread.sleep(100); }
            catch (InterruptedException stop) { Thread.currentThread().interrupt(); throw new UseError("timeout", "The step ran out of time on the phone."); }
        }
        if (came) return;
        AccessibilityNodeInfo front = front(); // an app already in front brings no new window: its own window counts
        String now = front == null ? null : str(front.getPackageName());
        if (pkg.equals(now) || pkg.equals(cameUp)) return;
        throw new UseError("conflict", AppNames.notInFront(shown, pkg, now != null && !now.isEmpty() ? now : cameUp, OPEN_WAIT_MS, Build.VERSION.SDK_INT >= 30));
    }

    /** An entry of the `shortcuts` list came up (ShortcutRule.arrived): its own app, or the one it led on to (`front`); else as awaitFront. */
    private Map<String, Object> awaitEntry(Shortcuts.Entry entry, String before) throws UseError {
        String home = homePackage(), now = "";
        long from = SystemClock.elapsedRealtime();
        for (int looks = 0; ShortcutRule.lookAgain(before, now, home, SystemClock.elapsedRealtime() - from, OPEN_WAIT_MS); ) {
            try { Thread.sleep(300); }
            catch (InterruptedException stop) { Thread.currentThread().interrupt(); throw new UseError("timeout", "The step ran out of time on the phone."); }
            if (authenticationPrompt()) return Json.map("opened", entry.pkg, "biometric", true);
            AccessibilityNodeInfo root = front();
            String seen = root == null ? "" : str(root.getPackageName());
            looks = seen.equals(now) ? looks + 1 : 1;
            now = seen;
            String there = ShortcutRule.arrived(entry.pkg, before, cameUp, now, home, looks, SystemClock.elapsedRealtime() - from);
            if (there == null) continue;
            if (!there.equals(entry.pkg)) return Json.map("opened", entry.pkg, "front", there, "biometric", false);
            return Json.map("opened", entry.pkg, "stateUnknown", ShortcutRule.unsure(entry.pkg, before, entry.sole), "biometric", false);
        }
        throw new UseError("conflict", AppNames.notInFront(entry.label, entry.pkg, !now.isEmpty() ? now : cameUp, OPEN_WAIT_MS, Build.VERSION.SDK_INT >= 30));
    }

    /** StepDeadline gave up on this step (its worker was interrupted): no tap, text or app start may follow late. */
    static void notLate() throws UseError {
        if (Thread.currentThread().isInterrupted()) throw new UseError("timeout", "The step ran out of time on the phone; nothing more was done.");
    }

    /** The icons whose name means one app here, without Autark's own. Reading every name takes a moment: not on the main thread. */
    List<String[]> clearApps() { return AppNames.clear(launcherApps(), getPackageName()); }

    /** Brings an icon's app to the front while the person still says their job. Not behind the lock, over a password or fingerprint question,
     *  while phone use is paused or an agent works here; then the job that follows opens it, or says why not. */
    void openAhead(String[] icon) {
        if (!state.acting() || state.shownRun() != null || locked() || authenticationPrompt()) return;
        AccessibilityNodeInfo root = front();
        if (root != null && icon[1].equals(str(root.getPackageName()))) return;
        Intent intent = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setClassName(icon[1], icon[2]).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try { startActivity(intent); } catch (RuntimeException gone) { /* the job says what is wrong with it */ }
    }

    /** The launcher's icons: {the name under the icon, package, activity} each (the manifest's launcher query makes them
     *  visible on Android 11+). */
    private List<String[]> launcherApps() {
        android.content.pm.PackageManager packages = getPackageManager();
        Intent launcher = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
        List<String[]> apps = new ArrayList<>();
        for (android.content.pm.ResolveInfo info : packages.queryIntentActivities(launcher, 0)) {
            if (info.activityInfo == null) continue;
            apps.add(new String[] { str(info.loadLabel(packages)), info.activityInfo.packageName, info.activityInfo.name });
        }
        return apps;
    }

    // ------------------------------------------------------------------ helpers

    /** Right before each change to the field (also before clearing a placeholder, and again after each Enter): still the
     *  same app in front and still the same field with the input focus? null if so, else what changed. No typing into a
     *  field that went to the background. */
    private String moved(String app, AccessibilityNodeInfo field) {
        AccessibilityNodeInfo front = front();
        if (front == null || !app.equals(str(front.getPackageName()))) return "Another app came to the front.";
        AccessibilityNodeInfo focused = front.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
        if (focused == null || !focused.equals(field)) return "The input focus left the field.";
        return null;
    }

    private static TypeTarget.Field focused(AccessibilityNodeInfo root) {
        AccessibilityNodeInfo field = root == null ? null : editable(root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT));
        return field == null ? null : TypeTarget.Field.of(identity(field), new Wrapped(field));
    }

    /** A display image may still be useful without a readable window, but cannot authorize typing there. */
    private TypeTarget.Field screenshotField(BubbleCapture.Page page) {
        if (locked() || !interactive()) return null;
        AccessibilityNodeInfo root = front();
        if (root == null || root.getWindowId() < 0 || (page != null && page.id != root.getWindowId())) return null;
        AccessibilityNodeInfo field = editable(root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT));
        String pkg = str(root.getPackageName());
        if (field == null || !field.isVisibleToUser() || field.getWindowId() != root.getWindowId()
                || pkg.isEmpty() || !pkg.equals(str(field.getPackageName())) || (page != null && !pkg.equals(page.pkg))) return null;
        return TypeTarget.Field.of(identity(field), new Wrapped(field));
    }

    /** The smallest visible editable field under the point, or null. */
    private static TypeTarget.Field fieldAt(List<ScreenTree.Node> nodes, int x, int y) {
        TypeTarget.Field best = null;
        long bestArea = Long.MAX_VALUE;
        for (ScreenTree.Node node : nodes) {
            AccessibilityNodeInfo info = ((Wrapped) node).info;
            if (!info.isEditable() || !info.isVisibleToUser()) continue;
            int[] b = node.bounds();
            if (x < b[0] || x >= b[2] || y < b[1] || y >= b[3]) continue;
            long area = (long) (b[2] - b[0]) * (b[3] - b[1]);
            if (area < bestArea) { bestArea = area; best = TypeTarget.Field.of(identity(info), node); }
        }
        return best;
    }

    /** Android's identity of the view behind a node: the node snapshot itself, compared by AccessibilityNodeInfo.equals
     *  (full source node id + window id; stays while the keyboard moves the view, differs for a look-alike view). Never
     *  its hashCode alone: that folds the ids into 32 bits (AOSP AccessibilityNodeInfo, Konrad 12.11.2026 21:35). */
    private static Object identity(AccessibilityNodeInfo info) { return info; }

    private static AccessibilityNodeInfo editable(AccessibilityNodeInfo node) { return node != null && node.isEditable() ? node : null; }

    static String str(CharSequence value) { return value == null ? "" : value.toString(); }

    private AccessibilityNodeInfo root() throws UseError {
        AccessibilityNodeInfo root = front();
        if (root == null) throw new UseError("unavailable", "The screen has no readable window right now (locked, or a game drawing itself): phone.screenshot shows it.");
        return root;
    }

    /** The window in front as the person sees it: the active one – unless that is my own typing window (BubbleTyping,
     *  the floating panel); then the topmost app window under it, so the
     *  AI never reads, types into or measures the person's draft. */
    AccessibilityNodeInfo front() {
        AccessibilityNodeInfo active = getRootInActiveWindow();
        if (active == null || !typingWindow(active)) return active;
        AccessibilityNodeInfo best = null;
        int layer = Integer.MIN_VALUE;
        for (android.view.accessibility.AccessibilityWindowInfo window : getWindows()) {
            if (window.getType() != android.view.accessibility.AccessibilityWindowInfo.TYPE_APPLICATION || window.getLayer() <= layer) continue;
            AccessibilityNodeInfo root = window.getRoot();
            if (root == null || typingWindow(root)) continue;
            best = root;
            layer = window.getLayer();
        }
        return best;
    }

    /** My own typing window: the activity decor, or a one-pixel picker/permission window. */
    boolean typingWindow(AccessibilityNodeInfo root) {
        if (!getPackageName().equals(str(root.getPackageName()))) return false;
        if (BubbleTyping.class.getName().equals(str(root.getClassName()))) return true;
        Rect bounds = new Rect();
        root.getBoundsInScreen(bounds);
        return bounds.width() <= BubblePick.SIZE && bounds.height() <= BubblePick.SIZE;
    }

    void enter(AccessibilityNodeInfo field) throws UseError {
        if (Build.VERSION.SDK_INT < 30 || !field.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.getId())) {
            throw new UseError("conflict", "This field did not take Enter.");
        }
    }

    void gesture(Gestures.Stroke stroke) throws UseError { gesture(stroke, false); }

    private void gesture(Gestures.Stroke stroke, boolean onTodo) throws UseError {
        notLate();
        if (!state.acting()) throw interrupted();
        Path path = new Path();
        path.moveTo(stroke.points[0], stroke.points[1]);
        for (int i = 2; i < stroke.points.length; i += 2) path.lineTo(stroke.points[i], stroke.points[i + 1]);
        GestureDescription description = new GestureDescription.Builder().addStroke(new GestureDescription.StrokeDescription(path, 0, stroke.durationMs)).build();
        Went went;
        TodoButton button = onTodo ? null : todo;
        bubble.passThrough(true); // the AI's own finger lands on the app below, never on Pause or ✕ – nor on the to-do dot unless asked (onTodo)
        if (button != null) button.passThrough(true);
        DarkCover cover = coverNow();
        boolean covered = cover != null && cover.up();
        if (cover != null) cover.passThrough(true, new float[] { stroke.points[0], stroke.points[1] });
        BubbleTyping.aiGesture(stroke.durationMs + 1_000, locked()); // its touch is no reason to end the person's typing
        try {
            went = covered && cover.fingered() ? Went.TOUCHED : send(description, stroke.durationMs, cover, covered);
        } finally {
            bubble.passThrough(false);
            if (button != null) button.passThrough(false);
            if (cover != null) cover.passThrough(false, null);
        }
        if (went == Went.TOUCHED) throw state.acting() ? new UseError("conflict", TOUCHED) : interrupted();
        if (went == Went.REFUSED) throw new UseError("conflict", "Android did not take the gesture.");
        if (went == Went.CANCELLED) throw state.acting() ? new UseError("conflict", CANCELLED) : interrupted();
    }

    private enum Went { THROUGH, CANCELLED, REFUSED, TOUCHED }

    /**
     * One gesture of `lengthMs`, while the bubble and the cover let touches pass. When every finger of it landed on the cover
     * (DarkCover: Android lets touches pass a little later than it says), the page below got nothing, so it goes out again.
     * `covered`: the cover was up as the step began to touch; a real finger since then ends it (TOUCHED).
     */
    private Went send(GestureDescription description, long lengthMs, DarkCover cover, boolean covered) throws UseError {
        int fingers = description.getStrokeCount();
        for (int go = 1; ; go++) {
            CountDownLatch done = new CountDownLatch(1);
            AtomicBoolean ok = new AtomicBoolean(false);
            boolean sent = dispatchGesture(description, new GestureResultCallback() {
                @Override public void onCompleted(GestureDescription gesture) { ok.set(true); done.countDown(); }
                // Android cancels an injected gesture when a real finger comes down at the same moment.
                @Override public void onCancelled(GestureDescription gesture) { done.countDown(); }
            }, null);
            if (!sent) return Went.REFUSED;
            await(done, lengthMs + 3_000);
            int landed = cover == null ? 0 : cover.landed();
            if (covered && cover.fingered()) return Went.TOUCHED;
            if (ok.get() && landed == 0) return Went.THROUGH;
            // never how many: for a PIN that is its length, and phone.logcat shows this line to an agent
            if (cover != null) Log.i("AutarkRelock", (ok.get() ? "a gesture ended" : "Android cancelled a gesture") + ", on the cover: " + (landed == 0 ? "none" : landed < fingers ? "some" : "all") + ", go " + go);
            if (landed < fingers || go == GESTURE_GOES || !state.acting()) return Went.CANCELLED;
            cover.slower();
            notLate();
            BubbleTyping.aiGesture(lengthMs + 1_000, locked());
        }
    }

    private static final int GESTURE_GOES = 3;

    private DarkCover coverNow() {
        Relock lock = relock;
        return lock == null ? null : lock.cover();
    }

    // ------------------------------------------------------------------ input secrets (owner 06.12.2026)

    /** How long the person has for each step of a recording – to tap Start, then, from Start, to tap Save (desktop RECORD_SECONDS). */
    static final long RECORD_SECONDS = 90;
    /** The app name a recording on the lock screen carries (the PC compares the lock instead of an app there). */
    static final String KEYGUARD = "keyguard";

    /**
     * phone.record_input (owner 21.12.2026, task 2.1.74): the small bar (RecordOverlay) until the person's Start – the phone
     * works as always meanwhile and nothing is seen –, then the recording until Save. No layer takes a touch (but the pattern pad, below): each one reaches
     * the app or the lock screen live, and the take is read from the events the app sends about it (RecordWatch) – a tap as the
     * element it clicked, a lock pattern as its dots 1-9 – on the lock screen drawn on the pad over the pattern view, which
     * replays it onto the view through the dots' centres (PatternPad). Pause records nothing until Resume; "Try again" goes back to Start. On
     * the lock screen only the last try – a drawing, or a run of taps up to the confirm key – is kept (RecordSession.startsOver),
     * with the screen it was made on. Answers the screen, the app, the strokes with their elements, the clickable boxes of that
     * screen, whether the screen changed and, for a pattern, where its dots were read from (dotsFrom). ✕ answers "cancelled",
     * the time limit "timeout"; neither keeps anything. A take a replay could not repeat (a scroll, a long press, typing no tap
     * explains, a tap in another app, a pattern without readable dots: RecordRule) answers "conflict" and keeps nothing either.
     * One recording per phone: a second call is refused and the first left alone; while one is open no screen read,
     * screenshot or touch of the AI runs. A dark or locked screen does not end it (the bar keeps the screen on, over the lock
     * screen). Never logs a point, a label or a dot.
     */
    private Map<String, Object> record(long askedSeconds) throws UseError {
        RecordSession session = new RecordSession();
        if (!RecordSession.open(session)) throw new UseError("conflict", RecordSession.ALREADY_OPEN);
        Relock lock = relock;
        try {
            if (lock != null && !lock.bare()) throw new UseError("conflict", "The phone looks dark while I work on it, so the person has nothing to touch. Nothing was recorded. Press lock first; then the person opens the phone.");
            return record(session, Math.max(5, Math.min(RECORD_SECONDS, askedSeconds)));
        } finally { RecordSession.release(session); }
    }

    private Map<String, Object> record(RecordSession session, long seconds) throws UseError {
        AtomicReference<RecordWatch.Screen> seen = new AtomicReference<>();
        AtomicReference<UseError> refused = new AtomicReference<>();
        CountDownLatch finish = new CountDownLatch(1);
        AtomicReference<RecordOverlay> layer = new AtomicReference<>();
        AtomicBoolean unbound = new AtomicBoolean();
        RecordWatch watch = new RecordWatch(this, session, this::rows, this::locked, why -> {
            RecordOverlay shownLayer = layer.get();
            if (shownLayer != null) shownLayer.notice(why);
        });
        UseBubble shown = bubble;
        TodoButton button = todo;
        String spoiled = null;
        RecordWatch.Screen start;
        List<Map<String, Object>> elements, strokes;
        String dotsFrom;
        boolean pattern = false, lockedAfter;
        AtomicReference<PatternPad> padLayer = new AtomicReference<>();
        // Review of PR 894, M3: from the watch on, the finally ends the watch, the bar and the pass-through, whatever fails.
        try {
            recordWatch = watch;
            // Task 2.1.74: on the lock screen a pattern is drawn on the pad over the pattern view, and replayed onto it from there.
            PatternPad pad = new PatternPad(this, this::locked, new PatternPad.Listener() {
                @Override public void shown() {
                    RecordOverlay shownLayer = layer.get();
                    if (shownLayer != null) shownLayer.tell("Draw your pattern over the dots now.");
                }
                @Override public void lifted() { watch.padLifted(); }
                @Override public void drawn(List<Integer> dots, float[] grid, String from, long firstNs, long endNs, boolean whole) { watch.padDrawn(dots, grid, from, firstNs, endNs, whole); }
            });
            padLayer.set(pad);
            watch.pad(pad);
            watch.tell(words -> {
                RecordOverlay shownLayer = layer.get();
                if (shownLayer != null) shownLayer.tell(words);
            });
            endRecording = () -> { unbound.set(true); if (session.cancel()) finish.countDown(); };
            RecordOverlay overlay = new RecordOverlay(this, session, new RecordOverlay.Listener() {
                @Override public boolean starting() {
                    RecordWatch.Screen screen = new RecordWatch.Screen();
                    screen.size = screen();
                    screen.rotation = rotation();
                    screen.locked = locked();
                    AccessibilityNodeInfo startRoot = front();
                    String front = startRoot == null ? "" : str(startRoot.getPackageName());
                    if (front.equals(getPackageName())) front = ""; // our own window in front: no app to read
                    screen.app = screen.locked ? KEYGUARD : front;
                    screen.pkg = front; // only its events are read ("" on the lock screen: any but ours)
                    if (screen.app.isEmpty()) return refuse(new UseError("unavailable", "Android names no app in front right now. Nothing was recorded."));
                    screen.clickables = RecordRule.clickables(rows());
                    if (!watch.begin(screen)) return refuse(new UseError("unavailable", "Android did not let the recording read the app's events. Nothing was recorded."));
                    seen.set(screen);
                    session.arm(System.nanoTime(), seconds); // Save gets its own time from here
                    return true;
                }
                private boolean refuse(UseError why) {
                    refused.set(why);
                    session.cancel();
                    finish.countDown();
                    return false;
                }
                @Override public void stop() { if (session.stop(System.nanoTime())) finish.countDown(); }
                @Override public void redo() {
                    // Behind the events already handed to the watch. Screen reads stay refused: the screen may still show the first try.
                    watch.redo(() -> {
                        seen.set(null);
                        session.arm(System.nanoTime(), seconds);
                        RecordOverlay shownLayer = layer.get();
                        if (shownLayer != null) shownLayer.waitAgain();
                    });
                }
                @Override public boolean redoAllowed() { // on the lock screen the first try already reached it: a PIN field keeps the digits, a wrong pattern counts as a failed try
                    RecordWatch.Screen screen = seen.get();
                    return screen != null && !screen.locked;
                }
                @Override public void cancel() { if (session.cancel()) finish.countDown(); }
            });
            layer.set(overlay);
            // The AI's bubble and the to-do dot step out of the way: no touch of the person lands there.
            if (shown != null) shown.passThrough(true);
            if (button != null) button.passThrough(true);
            try {
                if (shown != null) shown.hideForShot();
                if (button != null) button.hideForShot();
                if (!overlay.show()) throw new UseError("unavailable", "Android did not show the recording bar. Nothing was recorded.");
                session.arm(System.nanoTime(), seconds); // Start's time; Start arms it again for Save
                while (!finish.await(Math.max(0, session.leftNanos(System.nanoTime())), TimeUnit.NANOSECONDS)) {
                    if (session.leftNanos(System.nanoTime()) <= 0) { session.timeout(); break; }
                }
                if (session.phase() == RecordSession.Phase.DONE) spoiled = watch.drain(); // the last events after Save, then sealed
            } catch (InterruptedException stop) {
                Thread.currentThread().interrupt();
                session.cancel();
                throw new UseError("cancelled", "The recording was stopped by the task or the link, not by the person. Nothing was recorded.");
            }
            UseError failed = refused.get();
            if (failed != null) { overlay.say(false); throw failed; }
            if (unbound.get()) throw new UseError("cancelled", "Phone use was switched off on the phone during the recording. Nothing was recorded.");
            switch (session.phase()) {
                case CANCELLED: throw new UseError("cancelled", "The person tapped ✕. Nothing was recorded.");
                case TIMEOUT:
                    overlay.say(true);
                    String waited = (seen.get() == null ? "No Start within " : "No Save within ")
                            + (session.capped() ? 2 * seconds + " s in all." : seconds + " s.");
                    throw new UseError("timeout", waited + " Nothing was recorded.");
                default: break;
            }
            if (spoiled != null) {
                overlay.say(false);
                throw new UseError("conflict", RecordRule.NO_DOTS.equals(spoiled)
                        ? "The pattern screen gave no readable dots (dotsFrom: none). Nothing was recorded. Ask the person to record it again and draw slowly, dot by dot."
                        : "The recording cannot be replayed: " + spoiled + " Nothing was recorded.");
            }
            strokes = session.kept();
            start = watch.screen();
            if (strokes.isEmpty()) { overlay.say(false); throw new UseError("conflict", "The person tapped Save without touching the screen. Nothing was recorded."); }
            if (start == null) { overlay.say(false); throw new UseError("conflict", "The recording cannot be replayed: " + RecordRule.UNREAD + " Nothing was recorded."); }
            elements = watch.elements();
            dotsFrom = watch.dotsFrom();
            for (Map<String, Object> stroke : strokes) pattern |= stroke.containsKey("dots");
            // Review of PR 894, S1, S6: a pattern from the lock screen is kept only as the try that unlocked the phone.
            String unlock;
            try { unlock = watch.unlockRefusal(pattern); }
            catch (InterruptedException stop) { Thread.currentThread().interrupt(); throw new UseError("cancelled", "The recording was stopped by the task or the link, not by the person. Nothing was recorded."); }
            if (unlock != null) { overlay.say(false); throw new UseError("conflict", unlock + " Nothing was recorded."); }
            if (unbound.get()) throw new UseError("cancelled", "Phone use was switched off on the phone during the recording. Nothing was recorded.");
            SystemClock.sleep(700); // the app answers the last touch (unlocks, moves on)
            lockedAfter = locked();
            // Review of PR 894, S1: still locked after a pattern of the lock screen – that try failed; kept, it would be replayed
            // again and again. Review 2, F6: judged while the bar still shows, so it never says Saved for a take that is refused.
            String stillLocked = RecordRule.unlockRefusal(start.locked, pattern, true, lockedAfter);
            if (stillLocked != null) { overlay.say(false); throw new UseError("conflict", stillLocked + " Nothing was recorded."); }
            overlay.saved();
        } finally {
            endRecording = null;
            recordWatch = null;
            PatternPad shownPad = padLayer.get(); // the pad first: nothing that fails after it may leave it on the lock screen (PR 910, N2)
            if (shownPad != null) shownPad.close();
            watch.close();
            TodoButton panel = todo; // the recording put back the types from before it; the panel may have opened or closed since
            if (panel != null) panel.hearAgain();
            RecordOverlay shownBar = layer.get();
            if (shownBar != null) shownBar.close();
            if (shown != null) { shown.passThrough(false); shown.showAfterShot(); }
            if (button != null) { button.passThrough(false); button.showAfterShot(); }
        }
        AccessibilityNodeInfo afterRoot = front();
        String appAfter = lockedAfter ? KEYGUARD : afterRoot == null ? "" : str(afterRoot.getPackageName());
        boolean changed = RecordRule.changed(start.app, start.locked, start.clickables, appAfter, lockedAfter, RecordRule.clickables(rows()));
        int density = getResources().getDisplayMetrics().densityDpi;
        Map<String, Object> out = Json.map("screen", Json.map("width", start.size[0], "height", start.size[1], "rotation", start.rotation, "density", density),
                "pkg", start.app, "locked", start.locked, "elements", elements, "strokes", strokes,
                "clickables", start.clickables, "changed", changed);
        if (pattern && dotsFrom != null) out.put("dotsFrom", dotsFrom); // how its dots were read, never how many or which
        return out;
    }

    /**
     * The strokes of a stored recording (placed by the PC on this screen), once. `expect` names what the PC planned them for:
     * the screen's size always, the app in front, the lock and the rotation only from a PC before 22.12.2026 (task 2.1.74:
     * a recording goes in on any screen). Each stroke is its own finger at its own start; more strokes than Android takes
     * in one gesture go in several. The bubble and the to-do dot let them through.
     */
    @SuppressWarnings("unchecked")
    private void replay(Map<String, Object> args) throws UseError {
        Object expectValue = args.get("expect");
        Object strokesValue = args.get("strokes");
        if (!(expectValue instanceof Map) || !(strokesValue instanceof List) || ((List<?>) strokesValue).isEmpty()) {
            throw new UseError("bad_request", "A replay needs its strokes and what to expect. Nothing was touched.");
        }
        Map<String, Object> expect = (Map<String, Object>) expectValue;
        if (!interactive()) throw new UseError("conflict", "The screen is off. Nothing was touched.");
        Object lockedWanted = expect.get("locked");
        boolean keyguard = locked();
        if (lockedWanted instanceof Boolean && (Boolean) lockedWanted != keyguard) {
            throw new UseError("conflict", (keyguard ? "The phone is locked now." : "The phone is unlocked now.") + " Nothing was touched.");
        }
        String pkg = Json.str(expect, "pkg");
        if (pkg != null && !pkg.isEmpty()) {
            AccessibilityNodeInfo root = front();
            String now = root == null ? "" : str(root.getPackageName());
            if (!pkg.equals(now)) throw new UseError("conflict", "Another app is in front now. Nothing was touched.");
        }
        int[] size = screen();
        long width = Json.num(expect, "width", -1), height = Json.num(expect, "height", -1);
        if (Math.abs(size[0] - width) > 2 || Math.abs(size[1] - height) > 2) throw new UseError("conflict", "The screen size changed (the phone turned?). Nothing was touched.");
        long rotationWanted = Json.num(expect, "rotation", -1);
        if (rotationWanted >= 0 && rotationWanted != rotation()) throw new UseError("conflict", "The phone turned. Nothing was touched.");

        List<long[]> times = new ArrayList<>();
        List<Path> paths = new ArrayList<>();
        for (Object item : (List<Object>) strokesValue) {
            if (!(item instanceof Map)) throw new UseError("bad_request", "A stroke is malformed. Nothing was touched.");
            Map<String, Object> stroke = (Map<String, Object>) item;
            Object points = stroke.get("points");
            if (!(points instanceof List) || ((List<?>) points).size() < 2 || ((List<?>) points).size() % 2 != 0) throw new UseError("bad_request", "A stroke is malformed. Nothing was touched.");
            Path path = new Path();
            List<Object> flat = (List<Object>) points;
            for (int i = 0; i < flat.size(); i += 2) {
                if (!(flat.get(i) instanceof Number) || !(flat.get(i + 1) instanceof Number)) throw new UseError("bad_request", "A stroke is malformed. Nothing was touched.");
                float x = ((Number) flat.get(i)).floatValue(), y = ((Number) flat.get(i + 1)).floatValue();
                if (x < 0 || y < 0 || x >= size[0] || y >= size[1]) throw new UseError("bad_request", "A point lies off the screen. Nothing was touched.");
                if (i == 0) path.moveTo(x, y); else path.lineTo(x, y);
            }
            long begins = Math.max(0, Json.num(stroke, "t", 0)), lasts = Math.max(1, Json.num(stroke, "d", 60));
            if (!RecordRule.inReplay(begins, lasts)) throw new UseError("bad_request", "A replay lasts at most " + RecordRule.REPLAY_MS / 1000 + " seconds. Nothing was touched.");
            times.add(new long[] { begins, lasts });
            paths.add(path);
        }
        int most = Math.max(1, GestureDescription.getMaxStrokeCount());
        long end = 0;
        for (long[] time : times) end = Math.max(end, time[0] + time[1]);
        UseBubble shown = bubble;
        TodoButton button = todo;
        DarkCover cover = coverNow();
        boolean covered = cover != null && cover.up();
        passThrough(shown, button, cover, true, null); // no place named: ADB can read a window's openings, and this may be a PIN
        BubbleTyping.aiGesture(end + 1_000, locked());
        long started = SystemClock.uptimeMillis();
        try {
            for (int from = 0; from < paths.size(); from += most) {
                int to = Math.min(paths.size(), from + most);
                long groupStart = times.get(from)[0];
                long wait = groupStart - (SystemClock.uptimeMillis() - started);
                if (wait > 0) SystemClock.sleep(wait);
                notLate();
                if (!state.acting()) throw interrupted();
                GestureDescription.Builder builder = new GestureDescription.Builder();
                long length = 0;
                for (int i = from; i < to; i++) {
                    long start = Math.max(0, times.get(i)[0] - groupStart);
                    builder.addStroke(new GestureDescription.StrokeDescription(paths.get(i), start, times.get(i)[1]));
                    length = Math.max(length, start + times.get(i)[1]);
                }
                if (covered && cover.fingered()) throw new UseError(from == 0 ? "conflict" : "unavailable", TOUCHED);
                long began = SystemClock.uptimeMillis();
                Went went = send(builder.build(), length, cover, covered);
                if (went == Went.TOUCHED) throw state.acting() ? new UseError("unavailable", TOUCHED) : interrupted();
                if (went == Went.REFUSED) throw new UseError(from == 0 ? "conflict" : "unavailable", from == 0 ? "Android did not take the gesture. Nothing was touched." : "Android did not take the rest of the gesture.");
                if (went == Went.CANCELLED) throw state.acting() ? new UseError("unavailable", "Android cancelled the replay part-way (a finger on the glass?).") : interrupted();
                started += Math.max(0, SystemClock.uptimeMillis() - began - length); // a second go moves the rest, so its pauses stay
            }
        } finally {
            passThrough(shown, button, cover, false, null);
        }
    }

    private static void passThrough(UseBubble shown, TodoButton button, DarkCover cover, boolean on, float[] starts) {
        if (shown != null) shown.passThrough(on);
        if (button != null) button.passThrough(on);
        if (cover != null) cover.passThrough(on, starts);
    }

    private static final long LET_THROUGH_MOST_MS = 60_000;
    private final Handler letThroughEnds = new Handler(Looper.getMainLooper());

    /**
     * The next touches are the AI's, but do not come from here: Android 17 keeps its own prompt from this service, so the PC enters a
     * stored input there over the phone's ADB link (desktop: prompt-over-adb.ts, task 2.1.74). The bubble, the to-do dot and the cover
     * let them through for `ms`, then close by themselves; 0 closes them now. Where these touches will land is not known here, so the
     * whole cover opens; a real finger locks the phone then too. As a step it is refused after Pause and ✕ like any other.
     */
    private void letThrough(long ms) throws UseError {
        if (ms > 0) notLate();
        UseBubble shown = bubble;
        TodoButton button = todo;
        DarkCover cover = coverNow();
        letThroughEnds.removeCallbacksAndMessages(null);
        if (ms <= 0) { passThrough(shown, button, cover, false, null); return; }
        long most = Math.min(ms, LET_THROUGH_MOST_MS);
        letThroughEnds.postDelayed(() -> passThrough(shown, button, cover, false, null), most);
        passThrough(shown, button, cover, true, null);
        BubbleTyping.aiGesture(most, locked());
        if (state.acting()) return;
        letThroughEnds.removeCallbacksAndMessages(null); // Pause or ✕ came in between: their buttons take touches again at once
        passThrough(shown, button, cover, false, null);
        throw interrupted();
    }

    /** The window in front as ScreenTree rows (empty when none is readable). */
    private List<Map<String, Object>> rows() {
        AccessibilityNodeInfo root = front();
        return root == null ? new ArrayList<>() : ScreenTree.flatten(new Wrapped(root));
    }

    /** Surface.ROTATION_* of the default display. */
    @SuppressWarnings("deprecation") // getDefaultDisplay: the one way a service reads the rotation before Android 11
    private int rotation() {
        Display display = Build.VERSION.SDK_INT >= 30 ? getSystemService(android.hardware.display.DisplayManager.class).getDisplay(Display.DEFAULT_DISPLAY)
                : ((android.view.WindowManager) getSystemService(WINDOW_SERVICE)).getDefaultDisplay();
        return display == null ? 0 : display.getRotation();
    }

    int[] screen() {
        if (Build.VERSION.SDK_INT >= 30) {
            Rect bounds = ((android.view.WindowManager) getSystemService(WINDOW_SERVICE)).getCurrentWindowMetrics().getBounds();
            return new int[] { bounds.width(), bounds.height() };
        }
        DisplayMetrics metrics = getResources().getDisplayMetrics();
        return new int[] { metrics.widthPixels, metrics.heightPixels };
    }

    private static void await(CountDownLatch latch, long ms) throws UseError {
        try { latch.await(ms, TimeUnit.MILLISECONDS); }
        catch (InterruptedException error) { Thread.currentThread().interrupt(); throw new UseError("conflict", "The step was interrupted on the phone."); }
    }

    private static float num(Map<String, Object> args, String key) throws UseError {
        Object value = args.get(key);
        if (!(value instanceof Number)) throw new UseError("bad_request", key + " is missing.");
        return ((Number) value).floatValue();
    }

    /** An AccessibilityNodeInfo as ScreenTree reads it (RecordWatch reads a tapped element and the pattern view with it). */
    static final class Wrapped implements MoonScreen.Node {
        final AccessibilityNodeInfo info;
        Wrapped(AccessibilityNodeInfo info) { this.info = info; }
        @Override public CharSequence text() { return info.getText(); }
        @Override public CharSequence desc() { return info.getContentDescription(); }
        @Override public String id() { return info.getViewIdResourceName(); }
        @Override public CharSequence cls() { return info.getClassName(); }
        @Override public CharSequence pkg() { return info.getPackageName(); }
        @Override public int[] bounds() { Rect r = new Rect(); info.getBoundsInScreen(r); return new int[] { r.left, r.top, r.right, r.bottom }; }
        @Override public boolean visible() { return info.isVisibleToUser(); }
        @Override public boolean clickable() { return info.isClickable(); }
        @Override public boolean scrollable() { return info.isScrollable(); }
        @Override public boolean checkable() { return info.isCheckable(); }
        @Override public boolean checked() { return info.isChecked(); }
        @Override public boolean enabled() { return info.isEnabled(); }
        @Override public boolean focused() { return info.isFocused(); }
        @Override public boolean selected() { return info.isSelected(); }
        @Override public boolean password() { return info.isPassword(); }
        @Override public int childCount() { return info.getChildCount(); }
        @Override public ScreenTree.Node child(int index) { AccessibilityNodeInfo child = info.getChild(index); return child == null ? null : new Wrapped(child); }
        @Override public boolean editable() { return info.isEditable(); }
        @Override public CharSequence hint() { return info.getHintText(); }
        @Override public boolean showsHint() { return info.isShowingHintText(); }
        @Override public boolean heading() { return Build.VERSION.SDK_INT >= 28 && info.isHeading(); }
        @Override public boolean lines() { return info.isMultiLine(); }
        @Override public boolean goesOn() { return MoonHands.further(info, false) != 0; }
        @Override public boolean goesBack() { return MoonHands.further(info, true) != 0; }
        @Override public boolean refresh() { return info.refresh(); }
        @Override public int itself() { return info.hashCode(); } // made of the ids of its window, its view and its place in the page
    }
}
