// Owns: the person's small to-do button over every app (a window through Overlay: by the permission to show over apps, on the lock screen in the add-on's frame),
// shown while this phone is paired (UseLink.linked()), also while the Autark app is closed. Three looks in one window:
// the dot (40 dp, the Autark mark, see-through; a drag beyond the touch slop moves it, a tap opens the panel, a drop
// with the finger at a side edge – or an accessibility long-click – turns it into the tab), the tab (a 24 × 56 dp touch area
// at the nearest side edge with an opaque strip, task_fcse84jh; a tap brings the dot back) and the panel beside the dot (opaque –
// nothing below shows through). Its head (Stanislaus, 18.12.2026: one tidy window in the app's own look): details, settings, the
// recipient, call and close – close folds this window back to the dot and never hides the dot; it is the dot itself, which stays where it is and only turns (Stanislaus, 28.12.2026): it sits at the end of the head where the dot was (closeAt), the window opens and closes around it (BubbleOver.open / fold), and dragged with the window it stays where it was put (keepPlace). Under it a strip of what goes along
// (shots and photos as small pictures, recordings and files as chips; a tap removes one), then one composer as in the app's chat: the
// text (1 line up to 4) and under it [screenshot: one more shot of the screen, at most TodoPost.MAX; only where Android can, 11+]
// [camera: the bubble's own preview beside the panel (BubbleCamera; Stanislaus 20.12.2026: never the camera app) – the panel stays,
// see-through; this button is the shutter meanwhile and attach beside it the x that closes the camera (22.12.2026): several photos and
// videos, the settings on the preview (CameraBar); only the first time Android asks for the camera through BubblePick] [attach] … [mic: dictate]
// [send] – and one short status line. Attach opens a small menu above the composer: every picture and video of the phone or its
// files right there (BubbleShelf; a tap adds or takes one out), Audio (AudioNote records the sound as a file – sent as audio, never
// transcribed; the paperclip turns into a red stop, which attaches it) and Paste; Android's own picker comes only where Android lets
// this build list nothing (BubblePick). Each picture of the page flashes shortly and weakly (ShotFlash) and the bubble stays
// where it is (Android 14+: the apps' windows alone; else off only under the flash), and Send shows the page it took in the strip
// until the panel folds (SentPage). A shot that does not come says why and what helps (ShotFail, also in phone.log shot.failed). Icons are the
// app's own (Phosphor, res/drawable/ic_todo_*). Opening does not capture the screen;
// Send captures the current screen (UseService.capture hides the overlay) before any task can go out. Paste (task_zz5dc291)
// attaches the clipboard's picture like a photo (BubblePick.clipboard). 28.11.2026 (task_ce8270pp, "Include phone audio": a
// row of its settings switches it, PhoneAudio): the panel's mic then first asks Android for the take (PhoneAudioAsk, the
// panel folds to the dot meanwhile) and records from MixedMic – the microphone with other apps' sound; without the yes the
// microphone alone, with one line why. The dot's hold stays microphone only (a question would break the gesture).
// 19.12.2026 (owner: what is up now, without opening the app): the quick area above the panel lists the due to-dos and the chats with
// unread lines that matter now (BubbleNow, the PC's tasks.now; the AI's order comes after and never moves the list under a finger);
// behind the two words under it is every open to-do and every chat, read ones too (showAll). A tap opens a row
// right there – its newest lines –, and while it is open Send writes into it (the head names it; Outbox kind "chat"); Done ends a
// to-do. Rows open and words show only while the phone is unlocked; where another person reads, no screenshot goes along by itself.
// Dictation (owner 20.11.2026: as good as the app's own – the phone's recognizer heard "We got to steer" for "Wie geht es
// dir?") records the voice and Autark hears it, the same path as the app's composer (Dictation: WAV pieces,
// files.upload, voice.transcribe in the profile's language); the words land at the end of the field once Autark has
// heard them; without the microphone right Android asks for it over the app one is in (withMic). Only a second tap on
// the panel's own mic can act on a closing order (MicDraft, SpokenTurn.Closing); a lock or changed draft cancels that.
// Einfach-Runde 29.11.2026: the bubble sends tasks through tasks.addLine, the Tasks line's own door (owner 29.11.2026: the
// bubble is the command centre for the AI – what is typed or said there and sent is a TASK, exactly what typing it into
// the Tasks page's input line and pressing Send does, its screenshots attached like that line's + files; there is no
// "the PC", the company is a set of equal devices). Einfach-Runde 2 point 26 (30.11.2026): Send, and the dot's hold quick
// send, put the draft into the durable outbox (Outbox: one folder per entry with its client id, the text with the
// no-screenshot note when it applies, the shots, the attach menu's files, the dictated audio nobody heard)
// and the dot shows a clock until Autark took it; one send loop (sendOutbox) uploads each file once (files.uploadChunk)
// and sends one tasks.addLine with the entry's client id (the task stands under it, so a resend answers that task and
// makes nothing twice) and `from: "phone"` (rebuild tasks P7: the task's origin; a PC from before it gets the same send
// once more without it – Outbox.deliver) – again after Again.againIn(tries, Again.SEND) and whenever the link stands
// again; ✓, a toast names the task and who got it – "✓ Task “…” → Mia": its agent owner, else the assistant that sorts
// it (BubbleChat.receiverId, agents.get), else "✓ Task “…” added"; an entry Autark refuses for good (a result with
// every title in `failed` too) comes back into the bubble as his words with their files, with why (giveBack). No chat is looked up for a send: the head
// says "To: Your tasks" (BubbleChat.destination). Call: the panel folds to the dot and opens the same page call as the
// app's call button (PhoneRoutes.call) in the call's own chat (task_244tjyzf, BubbleTarget: the chat last opened in the
// app on this phone or picked with a long press on Call, kept per company; the PC's last chat only seeds it once); the
// page owns the call. Owner 19.11.2026, without the app coming up (DotCall): tapped over another app, the app opens only
// until the call is connected and then steps back; the dot shows the agent's initial in a ring (white while it connects,
// orange once live) and one tap on it ends the call. A call that does not start within 20 s is said in one line and
// reported to the PC (phone.log call.failed). Hide (Stanislaus, 20.12.2026: like other apps' chat heads): while the dot is dragged a
// see-through red x shows at the bottom (DropBin); dropped on it the bubble hides ("hidden" in SharedPreferences "todo_button") – hidden is hidden, no tab – until
// the person pulls it out of the round icon in the Autark app's top row (BubblePull: it comes out under the finger and
// follows it; while it is out there is no second one, and the page's icon hears out() through BubblePull.changed).
// Holding the dot starts recording without hiding it. Lifting the finger takes the screenshot and ends recording;
// after transcription both go into the outbox – words that stop mid-sentence go into the field instead (HoldWords), and so does a failed attempt, which says why. Cancel aborts.
// The dot, the tab and the open panel live in the non-focusable overlay (BubbleOver), so the person works in the app below with the
// bubble open (Stanislaus, 20.12.2026): a button there leaves it open, a tap on empty space folds it (BubbleAnswer). BubbleTyping
// hosts the panel and the native editor only while something needs a window in front (inWindow: a tap on the words, the camera, the
// paperclip) and hands it back when that is over (settle): Android keeps every touch beside it from the app below.
// The screen stays on while the person uses the bubble (owner 29.11.2026: on the lock screen it went off 3 s after a
// touch): ScreenAwake says when – 15 s after the last touch or key, and while the finger holds the dot, a dictation take
// records or an audio recording runs – and the window carries it as FLAG_KEEP_SCREEN_ON (keepAwake). The open panel can be
// dragged (FCMWUW6A); pushed back onto the app's header icon the dot parks (bubble.park); the send button stays where it is
// when the panel grows (keepSend). A long take holds the screen while its last word is at most two minutes old; a send and a call go on with the screen dark.
// A take and a recording stand on the disk while they run (HeldAudio, BubbleSound): after a crash, a close or a hearing that failed they
// come back into the draft (recoverTakes), and they go only with Forget or once the outbox has them. What was said after "Hey Autark" to
// the locked phone while no PC was there becomes words of the draft once one heard it (hearLater, LaterTake).
// The draft is the bubble's alone (29.12.2026): it stays on this phone (BubbleDraft), belongs to one company (DraftHome), and
// reaches Tasks only with a Send. What still stands there from the time of one shared line is settled once per PC (settleDraft).
// A hold works beside a filled draft.
// A hold cut off without a lift (the screen went off anyway, Android took the touch, or the lift never came) sends nothing
// and loses nothing (holdCut): its take goes on as the panel's take and the panel opens, so with the screen back the
// person ends it with the mic (the words land in the field) or sends it.
// The window is laid out in screen coordinates (inScreen: y 0 is the screen's top, under the status bar and a cutout), so the
// finger's raw position, the stored place and the app's pull share one frame.
// The quick area (owner 24.11.2026, task_r0y9wcex: "so ein Pfeil nach oben und dann klappt über dem Fenster … noch ein
// kleiner Bereich auf"): the arrow at the head's left opens a narrow part above the head – the panel grows upwards – with
// the newest important unread lines (BubbleQuick: chats.list and messages.list: the chat's name and the words below it, without a box; a
// tap opens that chat in the app) and Tasks (the app's Tasks page); the gear shows the settings in the same place: the lock-screen
// choice (a tap moves it on), phone audio and "Hey Autark"; it loads on its own thread and
// remembers whether it was open.
// The locked phone (BubbleLock, the owner, 30.12.2026: one choice, Autark works on the lock screen or it doesn't): the bubble
// stays, shows nothing of an agent – no message, name or count – and no picture of the gallery (only an earlier app's Off hides
// it there: the screen and unlock broadcasts and BubbleSettings' change call sync). Works: everything goes from there as
// unlocked. Unlock first: what he says or types is written down, and nothing goes. Send there asks for the unlock. "Hey Autark" asking for
// something, keeps his words in the bubble and asks whether Autark may work on the lock screen too (askLockScreen). There is
// no waiting list: what finally did not go out comes back into the empty field as his words with their files (giveBack).
// "Hey Autark" (task 2.1.29, 16.12.2026; Hotword): with the phone's switch on, a WakeWord listens until the person
// puts the bubble away (WakeWhen, 23.12.2026), unless something else of Autark uses the microphone (followWake); at the words light
// runs out from the bubble (WakeGlow), the panel opens and the listener's own open microphone becomes the mic's take (wakeDictate),
// so what is said right after them is in it. A bubble that is not on the screen then comes out for that alone (`summoned`).
// One recorder at a time: whoever opens another calls stopWake first, which returns once the listener's is released.
// Never: keeps the person's text or shots anywhere but this panel, its outbox entry (the app's own files) and the RPC, or
// shows in the AI's screenshot.
package com.teydralab.autark.android.phoneuse;

import android.app.KeyguardManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioManager;
import android.media.AudioRecordingConfiguration;
import android.media.projection.MediaProjection;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.text.InputType;
import android.util.DisplayMetrics;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.WindowManager;
import android.widget.EditText;
import android.text.TextUtils;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import com.teydralab.autark.android.AgentsHere;
import com.teydralab.autark.android.AutarkLoader;
import com.teydralab.autark.android.KeepAlive;
import com.teydralab.autark.android.MainActivity;
import com.teydralab.autark.android.OutsideLink;
import com.teydralab.autark.android.OwnIntent;
import com.teydralab.autark.android.PhoneRoutes;
import com.teydralab.autark.android.R;
import com.teydralab.autark.android.relay.Json;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;

final class TodoButton {
    private enum Look { DOT, TAB, PANEL }

    private static final int DOT_DP = 40;
    private static final int GLYPH_DP = 20; // the mark on it
    /** The tab's touch area (task_fcse84jh, S9: 10 × 36 dp at 60 % was hard to find and to hit); a transparent area wider
     *  than this at the edge would swallow the app's own taps there. The strip that shows in it: TAB_BAR_…. */
    private static final int TAB_W_DP = 24;
    private static final int TAB_H_DP = 56;
    private static final int TAB_BAR_W_DP = 12;
    private static final int TAB_BAR_H_DP = 48;
    private static final int PANEL_DP = 264;
    private static final int PANEL_LEAST_DP = 200; // five buttons of the row under the text, and its paddings
    private static final int ICON_DP = 36;
    private static final int PAD_DP = 6, PAD_TOP_DP = 4; // the panel's edge around its rows
    /** The panel has this long to open after "Hey Autark"; then the listener's microphone closes. */
    private static final long WAKE_MS = 5_000;
    private static final int THUMB_DP = 34;
    /** A drop with the finger this close to a side edge makes the tab. */
    private static final int EDGE_DP = 14;
    private static final long FRAME_MS = 32;
    private static final long WAIT_MS = 1_000;
    /** How long one upload or call may take before the panel says it failed. */
    private static final long CALL_MS = 60_000;
    private static final long DONE_MS = 900;
    /** A take that comes back (recoverTakes) asks again this much later while something else records or sends. */
    private static final long RECOVER_MS = 2_000;
    private static final int BG = Color.argb(235, 32, 36, 34);
    /** The panel is fully opaque (S9 check 27.11.2026: the home screen's icon showed through behind the buttons and the field). */
    private static final int PANEL_BG = Color.rgb(32, 36, 34);
    /** The composer's surface: the old white veil over PANEL_BG, as a solid colour. */
    private static final int FIELD_BG = Color.rgb(67, 70, 69);
    /** The bubble inside the open panel: its own round, a shade lighter than the panel with a fine light rim, so it never melts into it. */
    private static final int MARK_BG = Color.rgb(60, 66, 63), MARK_RIM = Color.argb(110, 255, 255, 255);
    /** A press this long without moving is the quick task (owner 18.11.2026: ~350 ms). */
    private static final long HOLD_MS = 350;
    private static final int RED = Color.rgb(229, 57, 53);
    /** Autark orange: the call's ring while the bubble listens. */
    private static final int ORANGE = Color.rgb(255, 79, 0);
    /** SharedPreferences "todo_button": the person hid the button (its settings or the app's icon; the app's pull brings it back). */
    static final String HIDDEN = "hidden"; // Hotword reads it, and its switch brings the bubble back

    private final BubbleHost service;
    private final WindowManager windows;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final SharedPreferences place;
    private final float density;
    /** The dot, its mark, and the round it is in the open panel, in px (TodoPlace.even). */
    private final int dotPx, glyphPx, markPx;
    private final TodoPost post = new TodoPost();
    private final ExecutorService work = Executors.newSingleThreadExecutor((job) -> {
        Thread thread = new Thread(job, "autark-todo");
        thread.setDaemon(true);
        return thread;
    });
    /** The draft's writes to the disk (BubbleDraft): their own thread, so a slow upload never holds the person's words back. */
    private final ExecutorService draftWork = Executors.newSingleThreadExecutor(job -> {
        Thread thread = new Thread(job, "autark-todo-draft");
        thread.setDaemon(true);
        return thread;
    });
    private static final String BACK = "Your last recording is back in the draft.";
    private final DraftHome home = new DraftHome(new DraftHome.Line() {
        @Override public String text() { return currentText(); }
        @Override public List<TodoPost.Item> files() { return post.files(); }
        @Override public boolean hasShots() { return !post.shots().isEmpty(); }
        @Override public boolean held() { return closed || busy || !BubbleLock.readable(locked()); }
        @Override public void came(List<TodoPost.Item> files) {
            for (TodoPost.Item item : files) post.keep(item);
            home.edited(home.origin());
            if (strip != null) renderStrip();
        }
        @Override public void left() {
            List<TodoPost.Item> went = post.files();
            for (TodoPost.Item item : went) dropFile(item);
            setText("");
            if (strip != null) renderStrip();
            say("Your draft is in Tasks.");
        }
        @Override public void keep() { keepDraft(); }
    }, this::onMain);
    private final Runnable settleRound = this::settleDraft;
    private UseLink settleLink;
    private boolean settlesDraft;
    private int settleTries;
    private final Runnable outboxTold = () -> { if (!this.closed) { waitsChanged(); sendOutbox(); } };
    // A slow link/upload must never make a send capture a later page.
    private final ExecutorService sendCapture = Executors.newSingleThreadExecutor(job -> {
        Thread thread = new Thread(job, "autark-todo-send-shot");
        thread.setDaemon(true);
        return thread;
    });
    /** The bubble's call (DotCall): its chat and company for a failure's report, the letter on the dot, the dot's look. */
    private String callChat, callCompany, callInitial;
    private boolean callShown;
    private final Runnable callCheck = this::checkCall;
    private final Runnable onCall = () -> main.post(this::callChanged);
    private final Runnable onLink = () -> { main.post(this::sync); main.post(this::cameBack); main.post(this::recoverTakes); };
    private final List<ImageView> buttons = new ArrayList<>();
    /** The finger drags the dot now: nothing else moves or hides it. */
    private boolean dotDragged;
    /** The dragged dot sits on the app's header icon (BubblePull.homeNear): the lift parks it. */
    private boolean onHome;
    /** The red x at the bottom while the dot is dragged (DropBin), and whether the dot is over it: the lift hides the bubble. */
    private final DropBin bin;
    private boolean overBin;
    /** A manual screenshot is on its way. */
    private boolean shooting;
    private final ShotFlash flash;
    /** The light at "Hey Autark". */
    private final WakeGlow glow;
    /** The page the last Send from the panel took, until the panel folds; which Send that was. */
    private final SentPage<Bitmap> sentPage = new SentPage<>();
    private int sendTurn;
    private final Runnable pageOver = this::dropSentPage;
    /** The Autark app is in front (the bubble stays visible there since 20.12.2026); DotDodge: the resting dot or tab is
     *  hidden now under an app's popup (stored place untouched). */
    private boolean appFront;
    private boolean dodging;
    /** An app's popup lies over the resting place (popupsChanged). */
    private boolean popup;
    private final Runnable dodgeStep = this::settleDodge;

    private FrameLayout root;
    private WindowManager.LayoutParams params;
    private Look look = Look.DOT;
    private View dot;
    private View tab;
    /** The tab's visible strip inside its touch area (task_fcse84jh): at the screen's edge on the tab's side. */
    private View tabBar;
    private LinearLayout panel;
    private FrameLayout editorSlot;
    private EditText field;
    private BubbleTyping activity;
    private int imeBottom;
    private LinearLayout strip;
    private HorizontalScrollView stripScroll;
    private TextView line;
    private final SendNotice notice = new SendNotice();
    private TextView withoutScreenshot;
    private ImageView mic;
    /** The composer's paperclip and the menu it opens; the audio recording running now, or null. */
    private ImageView attach;
    private LinearLayout menu;
    private AudioNote recording;
    private PickTarget recordingTarget; // whose open draft started this note
    /** The small pictures of photos, screenshots and picked images. */
    private final Map<TodoPost.Item, Bitmap> fileThumbs = new HashMap<>();
    private int takeShown; // what the dot and the tab show of a take (renderTake)
    /** The panel's dictation take, or null; whether the PC hears it now; whether Send waits for its words. */
    private Dictation dictation;
    private boolean transcribing;
    /** Android's question for a take with the phone's sound is open (PhoneAudioAsk). */
    private boolean asking;
    private TodoPost.Page sendAfter;
    private UseLink sendLink;
    /** The opened row it goes into, and that row's company, as they were at the tap on Send (null: a task). */
    private BubbleNow.Row sendRow;
    private String sendPlace;
    private ImageView sendIcon;
    private GradientDrawable dotRound;
    private ImageView dotMark;
    private TextView dotCheck;
    /** The clock on the dot while the outbox holds something Autark has not taken yet. */
    private TextView dotClock;
    private final TodoHold hold = new TodoHold();
    private Dictation holdTake;
    private String holdWords;
    private String holdProblem;
    private FutureTask<TodoPost.Shot> holdShot;
    /** What nobody heard of the hold's take (its recordings go along, or into the draft with the words), and that take once it
     *  is heard: it goes (taken) when its words are in the outbox or the draft. */
    private List<BubbleSound.Kept> holdHeld = new ArrayList<>();
    /** The sound of the hold's words (2.1.114), or null. */
    private BubbleSound.Kept holdSpoken;
    private Dictation holdEnded;
    /** The draft's recordings on the disk, and where a dictation keeps all that was said while it runs (HeldAudio). */
    private final BubbleSound sound;
    private final File takes;
    private final Runnable recover = this::recoverTakes;
    private final Runnable later = this::hearLater;
    /**
     * Einfach-Runde 2 point 26 (30.11.2026; owner 29.11.: "geht nicht, nicht connected", the recording gone; 20.11.: six
     * recordings arrived after 14 hours): a Send is an entry in the durable outbox (Outbox, the app's own files) and the dot
     * shows a clock until Autark took it; one send loop delivers it as soon as a link stands, again after
     * Again.againIn(tries, Again.SEND) – 5 s doubling up to 60 s – and whenever the link comes back (sync).
     */
    private final Outbox outbox;
    private int outboxTries;
    private Set<String> needsUpdate = new HashSet<>();
    private boolean sending;
    /** The use bubble's lines still in the outbox: what runs once Autark took one (main thread). */
    private final java.util.Map<String, Runnable> lineTaken = new java.util.HashMap<>();
    /** A bubble line Autark refused: its words go back into the bubble's field (UseBubble.notSent). */
    private final java.util.Map<String, Runnable> lineLost = new java.util.HashMap<>();
    /** sendOutbox came while a round ran: one more round right after it. */
    private boolean roundAgain;
    private final Runnable outboxRound = this::sendOutbox;
    /** The entry the panel (or the dot, after a hold) waits for: its ✓ shows when Autark took it. */
    private String awaiting;
    private boolean awaitingHold;
    /** The language the PC hears the person in: the Autark profile's (validated, cached for the PC it came from), else the phone's. */
    private volatile String profileLanguage;
    /** The link whose profile language was asked for; one ask per link (a failed ask lets the next sync ask again). */
    private UseLink languageFor;
    private long languageAt; // when the profile language was last asked (SpeechLang.due)
    private boolean busy;
    /** The text while the editor is closed, and its caret (-1: the end); on the disk too (kept, BubbleDraft). */
    private String draft = "";
    private int draftCaret = -1;
    private int draftStart = -1;
    private final BubbleCapture capture = new BubbleCapture();
    /** Screenshots from the phone's buttons while the panel is open; shotTarget: where one goes that arrives after it closed. */
    private final BubbleShots shots;
    private PickTarget shotTarget;
    /** The draft on the phone's disk as it changes (12.12.2026: a long dictation died with the app); read back at start(). */
    private final BubbleDraft kept;
    private boolean closed;
    private TakeWaves waves;
    /** "Hey Autark" (Hotword): the listener running now, or null. */
    private WakeWord wake;
    /** Whether that listener starts at any voice (Hotword.anyVoice): it is exchanged when the phone is locked or unlocked. */
    private boolean wakeAny;
    /** The words were heard: the panel is opening and takes over the listener's microphone (only with `wake`). */
    private boolean wakeTake;
    /** When the listener may open again after it lost its microphone (main thread). */
    private final WakePace wakePace = new WakePace();
    /** How the bubble looked before the words opened the panel: a wrong reaction folds back to it. */
    private Look wakeFrom = Look.PANEL;
    /** A field already in sight at the hit starts its take synchronously (woke). A late attach cannot claim a draft or chat. */
    private boolean wakeFieldVisible;
    /** The panel is open only because the words opened it, and the call they asked for left it so: until a finger touches it, it is
     *  no panel he writes in, and the next words start from how the bubble looked before (wakeFrom). */
    private boolean wakePanel;
    /** The call that runs was asked for from such a panel: one that opens again because of this call is no panel he writes in either. */
    private boolean callWake;
    /** What was said ahead of that call stands in the line, so the panel comes back with it. */
    private boolean callAhead;
    /** The bubble was not on the screen and "Hey Autark" called it out: it goes again when nothing of that is left (putAway). */
    private boolean summoned;
    /** The unfinished line that stayed when what was said went alone (sendAlone): it was there before, so it keeps no called-out bubble. */
    private String leftDraft;
    /** The take the words began, until its words are there. */
    private Dictation wakeWords;
    private Dictation ranOn; // the words' take that went on behind a fold
    /** What the listener did at the last look, as the phone's log has it. */
    private String wakeLine = "";
    /** Whether Autark's page records, and when another recording ended. */
    private final MicWatch micWatch = new MicWatch();
    private final AudioManager.AudioRecordingCallback recordings = new AudioManager.AudioRecordingCallback() {
        @Override public void onRecordingConfigChanged(List<AudioRecordingConfiguration> all) { recorded(all); }
    };
    /** Looks again: one of them turned out to be ours. */
    void recordings() {
        AudioManager audio = service.getSystemService(AudioManager.class);
        if (audio != null) recorded(audio.getActiveRecordingConfigurations());
    }
    private void recorded(List<AudioRecordingConfiguration> all) {
        Set<Integer> others = new HashSet<>();
        wakeHushed = false;
        for (AudioRecordingConfiguration one : all) {
            if (!Mic.own(one.getClientAudioSessionId())) others.add(one.getClientAudioSessionId());
            else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && one.isClientSilenced()) wakeHushed = true;
        }
        boolean ended = micWatch.records(SystemClock.elapsedRealtime(), others);
        if (ended) wakePace.free();
        renderTake(); // a take another app silences shows grey
        followWake();
    }
    private boolean wakeHushed; // Android gives the app's own recording silence now
    private final Runnable wakeLate = this::stopWake;
    /** When followWake looks again; and the look that comes then. */
    private final WakeLook wakeLook = new WakeLook();
    private final Runnable wakeCheck = () -> { wakeLook.byTime(); followWake(); };
    private final WakeAlarm wakeAlarm;
    /** Its rest while nobody is at the dark phone, and what tells of somebody beside the screen. */
    private final WakeRest wakeRest = new WakeRest(SystemClock.elapsedRealtime(), line -> android.util.Log.i("autark", "Hey Autark: " + line));
    private final WakeSense wakeSense;
    /** Ends the listening for the phone's audio mode, null where Android does not tell it (before 12). */
    private Runnable modeOver;

    /** Main thread: none of these states may disappear in a silent self-update, even with the panel hidden; the draft's
     *  words alone never hold it – they are kept on the disk and come back after it (BubbleDraft.holdsUpdate). */
    boolean updateBusy() {
        return BubbleDraft.holdsUpdate(look == Look.PANEL, shooting || recording != null || dictation != null
                || transcribing || asking || hold.active() || holdTake != null || busy || !joining.isEmpty(), post.unsaved(sound));
    }
    /** The panel's y before the keyboard moved it up (-1: not moved); whether the person types in it now (BubbleTyping). */
    private int yBeforeKeyboard = -1;
    private boolean typing;
    /** watchKeyboard (Android 10 and older): the keyboard showed since typing began; looks without it so far. */
    private boolean keyboardSeen;
    private int keyboardLooks;
    private static final int KEYBOARD_LOOK_MS = 250, KEYBOARD_LOOKS = 12;
    private final Runnable keyboardWatch = this::watchKeyboard;
    /** When the screen stays on (ScreenAwake); the window asks again every CHECK_MS while it does. */
    private final ScreenAwake awake = new ScreenAwake();
    private final Runnable awakeCheck = this::keepAwake;

    /** The lock screen (BubbleLock): the keyguard and the screen, and the one receiver of the broadcasts that say they
     *  changed (main thread). The screen going off first cuts a finger's hold – it cannot go on, its take goes on in the
     *  panel (holdCut) – then the bubble follows the lock (sync). */
    private final KeyguardManager keyguard;
    private boolean watchingLock;
    private volatile Object lockSession = new Object();
    private final BroadcastReceiver lockChanged = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            boolean off = Intent.ACTION_SCREEN_OFF.equals(intent.getAction());
            wakeRest.there(SystemClock.elapsedRealtime(), SystemClock.uptimeMillis(), "the screen was on"); // also a press so short that it is dark again before followWake looks
            if (off) micDraft = null;
            if (moon != null && (off || Intent.ACTION_USER_PRESENT.equals(intent.getAction()))) moon.dark(off);
            if (off || Intent.ACTION_USER_PRESENT.equals(intent.getAction())) lockSession = new Object();
            if (off) { holdCut(); closeCamera(); } // no camera behind a dark screen; a video so far stays in the draft
            BubbleTyping.lockChanged(off);
            if (over != null && access(off) == BubbleLock.Access.CLOSE) collapse(); // as BubbleTyping's window would
            settleSoon(); // unlocked: the panel leaves the lock screen's window
            main.post(() -> { sync(); opened(); });
            // a take behind the folded or typing panel ends with the screen; a lock-screen panel keeps its own (holdCut)
            if (off && talk == null && (look != Look.PANEL || activity != null)) { if (sendAfter == null) leaveCallTake(); finishDictation(); }
        }
    };
    /** The gear strip changed the lock-screen choice: the bubble follows at once. Held here: the
     *  preferences keep only a weak reference to it. */
    private final SharedPreferences.OnSharedPreferenceChangeListener lockChoice = (preferences, key) -> {
        boolean lock = BubbleLock.KEY.equals(key) || BubbleLock.OLD_EAR.equals(key);
        if (lock) {
            BubbleTyping.lockChanged(false);
            main.post(this::lockChoiceChanged);
        }
        if (Hotword.KEY.equals(key) || lock) main.post(this::followWake);
        if (HIDDEN.equals(key) && !preferences.getBoolean(HIDDEN, false)) main.post(() -> { if (root == null) sync(); }); // "Hey Autark" turned on brings it back (Hotword.flip)
        if (key != null && key.startsWith("target.")) main.post(this::refreshHead); // a call chat opened in the app or picked here
    };
    /** task_244tjyzf (BubbleTarget): the recipient the head shows – its chat id, its title (null while unknown), whether the
     *  PC said it is gone – for the company of `headDevice`; the head's words and the chooser that opens under them. */
    private String headId;
    private String headTitle;
    private boolean headGone;
    private String headDevice;
    private int headRound;
    private TextView headLabel;
    private LinearLayout pick;
    private int pickRound;
    private ImageView callIcon;
    /** The dot in the open panel: it stands where the dot was (closeAt), a quarter turned. */
    private BubbleOver.Mark closeIcon;
    private int openWidth, openRoom; // the open panel's width and the screen width it was chosen for (openSide)
    private boolean headBelow, headFirst; // the panel's head stands under the rest, or over all of it (headAt)
    /** The middle (screen px) the mark has when the panel is closed: where the dot was at the opening, where it goes at the closing. */
    private int[] mid;
    /** What the panel is still drawn below its place while it goes there (slide), and where it was drawn last. */
    private float slip;
    private android.animation.ValueAnimator sliding;
    private int drawnX, drawnY;
    private static final int SLIDE_MS = 200;
    /** The open panel in the bubble's own window, where it stands unless something needs its app window (inWindow), else null. */
    private BubbleOver over;
    /** The panel closes into the dot: its touches do nothing any more. */
    private boolean foldingOver;
    /** The draft's words in the editor's place there; a tap on them brings the app window and its editor back. */
    private TextView overWords;
    /** The app window the panel left, until the bubble's own one has drawn. */
    private BubbleTyping left;
    /** What waits for the app window to be back (inWindow), and whether it still has to use it: the window stays until then. */
    private Runnable onAttach;
    private boolean windowWanted;
    /** The keyboard is up for the panel's app window, by the window list (ownKeyboard). */
    private boolean keysUp;
    /** The panel's picture in the bubble's own window, over the app window that comes: it has the focus before Android shows it. */
    private BubbleOver picture;
    private static final int SHOWN_MS = 120;
    private final Runnable settling = this::settle;
    private static final int SETTLE_WINDOW_MS = 250;
    /** While the panel is open: whether the app below answers a touch beside it. */
    private BubbleAnswer answer;
    private final Runnable unanswered = this::unanswered;
    private volatile int draftEpoch; // invalidated by Forget and service close
    /** The quick area above the panel (BubbleNow): its view, its arrow, the first question and what it shows now. It stands open
     *  until the person closes it (its own key: "quick_open" was the choice for the important messages it showed before). */
    /** A new key on 20.12.2026: the area stands open by default again for everyone (Stanislaus), until they close it. */
    private static final String QUICK_OPEN = "now_shown";
    private static final long QUICK_MS = 10_000;
    /** The PC's AI answers in two rounds of 8 s. */
    private static final long RANK_MS = 20_000;
    /** An open row reads its new lines this often. */
    private static final long LINES_MS = 4_000;
    /** A list that just moved takes no tap for this long: the finger meant the row that stood there. */
    private static final long SETTLE_MS = 400;
    private static final int ROW_LINES = 2; // the panel opens small: two lines a row, about two rows, the rest by scrolling
    private static final int QUICK_ROOM_DP = 184; // the quick area as it opens: a short list and the doors under it
    private LinearLayout quick;
    private ImageView quickArrow;
    private boolean showingSettings;
    /** What the quick area shows: its rows (null while it loads), else quickProblem; how many are up; whether the words show
     *  (unlocked); the company the rows came from. */
    private List<BubbleNow.Row> quickRows;
    private String quickProblem;
    private int quickCount;
    private boolean quickReadable;
    private volatile int quickRound;
    private String quickPlace;
    private RowScroll listScroll;
    private long movedAt = -SETTLE_MS;
    /** The row open in it (null: the list), its company, its newest lines (null while they load) and the last one marked read. */
    private BubbleNow.Row openRow;
    private String openPlace;
    private List<BubbleNow.Line> openLines;
    private String openProblem;
    private int openRound;
    private RowScroll openScroll;
    private String seenLine;
    private final Runnable linesAgain = this::loadLines;
    /** The agents' names in opened rows, by id ("": Autark knows none – a colleague). */
    private final Map<String, String> names = new ConcurrentHashMap<>();
    private final ExecutorService rankWork = Executors.newSingleThreadExecutor((job) -> {
        Thread thread = new Thread(job, "autark-todo-rank");
        thread.setDaemon(true);
        return thread;
    });
    private final ExecutorService quickWork = Executors.newSingleThreadExecutor((job) -> {
        Thread thread = new Thread(job, "autark-todo-quick");
        thread.setDaemon(true);
        return thread;
    });

    TodoButton(BubbleHost service) {
        this.service = service;
        this.windows = new Overlay(service);
        this.place = service.getSharedPreferences("todo_button", Context.MODE_PRIVATE);
        this.flash = new ShotFlash(service, windows, main);
        this.bin = new DropBin(service, windows);
        this.glow = new WakeGlow(service, windows, main, ORANGE);
        this.density = service.getResources().getDisplayMetrics().density;
        dotPx = TodoPlace.even(DOT_DP * density);
        glyphPx = TodoPlace.even(GLYPH_DP * density);
        markPx = TodoPlace.even(ICON_DP * density);
        this.profileLanguage = SpeechLang.valid(place.getString("speech_lang", null));
        this.keyguard = (KeyguardManager) service.getSystemService(Context.KEYGUARD_SERVICE);
        this.outbox = new Outbox(new File(service.getFilesDir(), Outbox.FOLDER));
        this.outbox.onChange(this::outboxChanged);
        this.kept = new BubbleDraft(outbox, draftWork);
        this.sound = new BubbleSound(new File(service.getFilesDir(), BubbleSound.FOLDER));
        this.takes = new File(service.getFilesDir(), HeldAudio.FOLDER);
        this.wakeAlarm = new WakeAlarm(service, this::wakeTry); // here and not in start(), which already looks (callChanged) while it sets up
        this.wakeSense = new WakeSense(service, main, () -> wakeRest.activity(SystemClock.elapsedRealtime()));
        shots = new BubbleShots(service, main, new BubbleShots.Host() {
            @Override public Object goes() { return look == Look.PANEL ? new PickTarget() : shotTarget; }
            @Override public boolean take(byte[] jpeg, Object to) { return phoneShot(jpeg, (PickTarget) to); }
            @Override public void denied() { phoneShotDenied(); }
        });
    }

    /** Shows while this phone is paired, from now on (the main thread). */
    void start() {
        UseLink.onLinked(onLink);
        DotCall.PHONE.watch(onCall);
        callChanged(); // a bubble that starts again during a call picks it up
        Outbox.Draft before = kept.restore(); // the words of a bubble the app lost (a crash, an OS kill, an update) come back
        if (before != null && field == null && draft.isEmpty()) {
            draft = before.text;
            draftStart = draftCaret = before.caret;
            for (TodoPost.Item item : home.restore(before.sync)) post.keep(item);
            headDevice = before.device; // a draft keeps its recipient (BubbleTarget) – in its own company only (refreshHead)
            headId = before.recipient;
            home.restored();
        }
        sound.clean();
        recoverTakes(); // and so does its sound: the recordings, and a take that was still running
        IntentFilter filter = new IntentFilter(Intent.ACTION_SCREEN_OFF);
        filter.addAction(Intent.ACTION_SCREEN_ON);
        filter.addAction(Intent.ACTION_USER_PRESENT);
        try {
            // Exported: "unlocked" is sent by Android's System UI, an app of its own, and never reaches a receiver that is not –
            // the bubble stayed away after every unlock (Android 13 and newer). All three are broadcasts only the system may send.
            if (Build.VERSION.SDK_INT >= 33) service.registerReceiver(lockChanged, filter, Context.RECEIVER_EXPORTED);
            else service.registerReceiver(lockChanged, filter);
            watchingLock = true;
        } catch (RuntimeException error) { // a cut hold is still found by its next touch (holdCut)
            android.util.Log.w("autark", "lock screen broadcasts unavailable: " + error.getClass().getName());
        }
        place.registerOnSharedPreferenceChangeListener(lockChoice);
        AudioManager audio = service.getSystemService(AudioManager.class);
        if (audio != null) audio.registerAudioRecordingCallback(recordings, main);
        if (audio != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) { // a phone or internet call begins or ends
            AudioManager.OnModeChangedListener mode = now -> followWake();
            audio.addOnModeChangedListener(main::post, mode);
            modeOver = () -> audio.removeOnModeChangedListener(mode);
        }
        UseLink.onReach(() -> { voiceChanged(); main.post(this::waitsChanged); main.post(this::cameBack); });

        sync();
    }

    /** The queue changed (any thread): the bubble looks once for all of them. */
    private void outboxChanged() {
        main.removeCallbacks(outboxTold);
        main.post(outboxTold);
    }
    /** The service went off: the button goes for good (any thread). */
    void close() {
        UseLink.onLinked(null);
        UseLink.onReach(null);
        DotCall.PHONE.watch(null);
        main.removeCallbacks(callCheck);
        work.shutdownNow();
        sendCapture.shutdownNow();
        shots.quit();
        quickWork.shutdownNow();
        rankWork.shutdownNow();
        draftWork.shutdown(); // a write under way still ends; the draft stays on the disk for the next start
        main.post(() -> {
            closed = true;
            draftEpoch++;
            endMoon();
            if (watchingLock) { try { service.unregisterReceiver(lockChanged); } catch (RuntimeException ignored) { /* gone */ } watchingLock = false; }
            place.unregisterOnSharedPreferenceChangeListener(lockChoice);
            AudioManager audio = service.getSystemService(AudioManager.class);
            if (audio != null) audio.unregisterAudioRecordingCallback(recordings);
            if (modeOver != null) modeOver.run();
            main.removeCallbacks(wakeCheck); stopWake(); letSleep(); wakeAlarm.close(); wakeSense.on(false);
            wakeRest.ends(SystemClock.elapsedRealtime(), SystemClock.uptimeMillis(), "the service went off"); // else the log keeps a rest without an end
            stopAudio(true); main.removeCallbacks(recover); main.removeCallbacks(later); main.removeCallbacks(outboxRound); main.removeCallbacks(settleRound); main.removeCallbacks(awakeCheck); dropDictation(); endStopWord(); dropHold(); remove();
        });
    }

    /** Whether the phone is locked now: the keyguard shows, or the screen is off (it locks soon; the bubble goes first). */
    private boolean locked() {
        boolean keyguardUp = keyguard != null && keyguard.isKeyguardLocked();
        return keyguardUp || !PhoneReport.lit(service);
    }

    /** Whether whoever speaks may be anybody ("Hey Autark"): the phone is locked, or an agent holds it open (Relock). Its unlock under
     *  the black cover says nothing about who stands beside the phone, so the words may do there what they may do on the lock screen. */
    private boolean guarded() { return locked() || service.agentHolds(); }

    Handler main() { return main; }

    /** The person's open Moonwalk session, or null (main thread). */
    private MoonSession moon;

    private void endMoon() { if (moon != null) moon.close(); }

    /** It has the microphone again: the screen stays on for it, and "Hey Autark" rests. */
    void moonListens() { keepAwake(); voiceChanged(); }

    /** The choice changed in the gear strip: the bubble follows, the quick area's row says it. */
    private void lockChoiceChanged() {
        sync();
        renderQuickLater();
    }

    private String lockChoiceNow() { return BubbleSettings.choice(place); }

    // ------------------------------------------------------------------ screenshot frame (a worker thread)

    void prepareShot(ShotHide hide) {
        flash.end();
        glow.end();
        BubbleCapture.Shot shot = hide.shot;
        capture.begin(shot, activity != null || (look == Look.PANEL && over == null));
        if ((look == Look.PANEL) != (activity != null || over != null)) { shot.cancel(); return; }
        hide.confirm(surface(), main, "dot");
    }

    void finishShot(BubbleCapture.Shot shot) { capture.end(shot); }

    /** Invisible until showAfterShot: returns once a frame without it reached the screen, at most WAIT_MS. */
    boolean hideForShot() throws InterruptedException {
        CountDownLatch hidden = new CountDownLatch(1);
        main.post(() -> {
            flash.end();
            glow.end();
            capture.hide(true);
            if (root == null) { hidden.countDown(); return; }
            ShotHide.afterFrame(surface(), main, hidden::countDown); // the frame without it has reached the screen (ShotHide)
        });
        return hidden.await(WAIT_MS, TimeUnit.MILLISECONDS);
    }

    void showAfterShot() { main.post(() -> capture.hide(false)); }

    /** task_244tjyzf (S9 B1): the y, in the panel's room, the open panel stays below – the AI's bubble's end and a small gap – or 0 (main thread). */
    private int agentFloor() {
        int bottom = service.agentBottom();
        return bottom > 0 ? Math.max(0, bottom + dp(4) - room()[1]) : 0;
    }

    /** The AI's bubble (its stack) came, changed or went (main thread): the resting dot lies below it – or hides when there is no
     *  room – and returns to its stored place when the bubble is gone. Its stored place is never changed here. */
    void dodgeAgent() {
        if (closed || root == null || params == null || look != Look.DOT || dotDragged) return;
        int[] at = dotPlace();
        dot.setVisibility(at[2] == 1 && takeShown == 0 ? View.INVISIBLE : View.VISIBLE); // a recording dot never hides
        if (at[2] == 1 || at[0] == params.x && at[1] == params.y) return;
        params.x = at[0];
        params.y = at[1];
        update();
    }

    /** Where the closed bubble stands now: its stored place, or just below the AI's bubble while that lies there – far enough for the
     *  open panel to clear it too (agentFloor). {x, y, 1 when there is no room and it hides: TodoPlace.HIDDEN}. */
    private int[] dotPlace() {
        int[] at = resting();
        int bottom = service.agentBottom();
        int y = TodoPlace.clearOf(at[1], dotPx, service.agentTop(), bottom > 0 ? bottom + dp(4 + 2) : 0, display()[1]);
        return y == TodoPlace.HIDDEN ? new int[] { at[0], at[1], 1 } : new int[] { at[0], y, 0 };
    }

    /** The screen turned (any thread): the dot steps out from under the AI's bubble again, on the new screen size. */
    void screenTurned() {
        main.post(() -> {
            if (params == null) return;
            if (activity != null) resizePanel();
            else if (over != null) { over.turned(windows); resizePanel(); }
            else if (look == Look.DOT) {
                int[] at = resting();
                params.x = at[0];
                params.y = at[1];
                update();
                dodgeAgent();
            } else if (look == Look.TAB) show(Look.TAB);
        });
    }

    /** The AI's bubble came up (any thread): an open panel moves below it once it is laid out, so its buttons stay reachable. */
    void clearAgent() {
        main.postDelayed(() -> {
            if (closed || root == null || params == null || look != Look.PANEL) return;
            int y = TodoPlace.below(params.y, panelHeight(), agentFloor(), screen()[1]);
            if (y == params.y) return;
            params.y = y;
            update();
            spotHeight = panelHeight(); spotBelow = belowSend();
        }, FRAME_MS * 3);
    }

    // ------------------------------------------------------------------ window

    /** The phone does not look dark any more (main thread). */
    void darkened() { sync(); }

    private void sync() {
        if (closed) return;
        if (talk != null) talk.lockedMeanwhile();
        if (stopWord != null) stopWord.hears.lockedMeanwhile(); // the one that still says whom it calls
        if (UseLink.linked() == null && Hotword.on(service)) MainActivity.linkBehind(service); // after a restart or an update nobody opened the app yet
        boolean locked = locked();
        if (micDraft != null && (guarded() || micDraft.link != UseLink.linked() || !micDraft.link.reachable())) micDraft = null;
        boolean fresh = root == null;
        sendOutbox(); // the link stands (again): what waits goes out even with the bubble hidden
        settleDraft();
        // a dot that came while the phone looks dark (DarkCover) would lie on the black; darkened() brings it afterwards
        if (UseLink.linked() != null && (!place.getBoolean(HIDDEN, false) || summoned) && BubbleLock.shows(lockChoiceNow(), locked) && !(fresh && service.dark())) {
            ensure();
            refreshLanguage();
            if (look == Look.PANEL) { if (locked) shots.stop(); else shots.open(); } // nothing from behind the lock: watching starts anew with the unlock
            boolean moved = quickPlace != null && !quickPlace.equals(company())
                    || openRow != null && !company().equals(openPlace);
            if (locked || moved) {
                // Invalidate both the displayed row and any list that might return underneath a shelf.
                quickRound++;
                quickPlace = null;
                quickReadable = false;
                quickRows = allRows = null;
                listing = NOW;
                listScroll = null;
                closeRow();
                if (quick != null && !showingSettings) quick.removeAllViews();
            }
            if (strip != null) renderStrip();
            if (locked && pick != null && pick.getVisibility() == View.VISIBLE) grow(pick, false);
            giveBack(); // unlocked: what did not go out is his again
            renderCall(); // with or without the name
            if (locked && talk == null && stopWord == null && turnLine != null) { // the turn is over: a name it said is not for the lock screen
                if (line != null && turnLine.contentEquals(line.getText())) say(null);
                turnLine = null;
            }
            if (locked && menuOpen()) showMenu(false); // locked while the gallery stood open: none of the phone's pictures stay on the lock screen
            if (!BubbleLock.readable(locked) && cards != null) cards.hideMeetings(); // their names neither
            if (!fresh && (moved || quickReadable != BubbleLock.readable(locked))) loadQuick(); // locked or unlocked meanwhile: words or only the count
        } else {
            languageFor = null;
            // the lock (BubbleLock) or the person (its settings, the app's icon) hides the bubble and the link still stands: a take running
            // now is finished, never dropped – its words land in the draft, what nobody heard stays with it, a Send that waited goes on
            // – except a turn with "Hey Autark" on the locked phone, which never needed the bubble (WakeTalk): it goes on
            if (UseLink.linked() == null || talk == null || !talk.locked()) {
                if (UseLink.linked() != null && dictation != null) finishDictation(); else dropDictation();
            }
            if (locked && stopWord != null && !stopWord.hears.locked()) endStopWord(); // the call goes on; the name is not said on
            remove();
        }
        followWake();
    }

    /**
     * The Autark profile's language from the PC, once per link (the main thread), by the narrow call todos.speechLanguage:
     * its answer holds the language tag or null and nothing else (every supported PC knows it – 0.3.21 or newer). A refusal or
     * no language gives the phone's own language; the broad settings call is never used instead. A temporary failure (no
     * answer, no socket) keeps the language last received from the same PC and asks again at the next sync; a language kept
     * for another PC does not count.
     */
    private void refreshLanguage() {
        UseLink link = UseLink.linked();
        long now = System.currentTimeMillis();
        if (link == null || (link == languageFor && !SpeechLang.due(languageAt, now))) return;
        languageFor = link;
        languageAt = now;
        String origin = link.origin();
        if (!origin.equals(place.getString("speech_lang_origin", null))) profileLanguage = null;
        run(() -> {
            Object answer = null;
            boolean temporary = false;
            try { answer = link.request("todos.speechLanguage", Json.map(), CALL_MS); }
            catch (UseLink.Refused refused) { temporary = refused.late || UseLink.UNLINKED.equals(refused.getMessage()); }
            String found = SpeechLang.profileLanguage(answer);
            boolean again = temporary;
            main.post(() -> {
                // the link changed or went meanwhile: a late answer of the old PC changes nothing
                if (!SpeechLang.isActive(languageFor, link) || !SpeechLang.isActive(UseLink.linked(), link)) return;
                if (again) { languageFor = null; return; }
                profileLanguage = found; // the language speech is heard in; the bubble's words stay English
                if (found == null) place.edit().remove("speech_lang").remove("speech_lang_origin").apply(); // none set (or refused): the phone's own
                else place.edit().putString("speech_lang", found).putString("speech_lang_origin", origin).apply();
            });
        });
    }

    private int dp(int value) { return Math.round(value * density); }

    /** The open panel's room (BubbleTyping.room): its place counts from the corner of it, the dot's and the tab's from the screen's. */
    private int[] room() { return activity != null ? activity.room() : over != null ? over.room() : BubbleTyping.room(service, windows); }

    private int[] screen() {
        if (activity != null || over != null) return new int[] { room()[2], room()[3] };
        return display();
    }

    /** The dot's stored place on today's screen: after a turn still on its side and at its share of the height. */
    private int[] resting() {
        int[] display = display();
        int[] at = TodoPlace.turned(place.getInt("x", display[0] - dotPx - dp(8)), place.getInt("y", display[1] / 3), dotPx,
                place.getInt("sw", display[0]), place.getInt("sh", display[1]), display[0], display[1]);
        return inside(at[0], at[1]);
    }

    /** The dot's place kept where the open panel's mark can lie over it (TodoPlace.rest). */
    private int[] inside(int x, int y) {
        return TodoPlace.rest(x, y, dotPx, dp(PAD_DP) + markPx / 2, dp(PAD_TOP_DP) + markPx / 2, dp(PAD_DP) + markPx / 2, BubbleTyping.room(service, windows));
    }

    /** Stores the dot's place together with the screen it was taken on (resting). */
    private void keepPlace(SharedPreferences.Editor edit, int x, int y) {
        int[] display = display();
        edit.putInt("x", x).putInt("y", y).putInt("sw", display[0]).putInt("sh", display[1]).apply();
    }

    private int[] display() {
        if (Build.VERSION.SDK_INT >= 30) {
            android.graphics.Rect bounds = windows.getCurrentWindowMetrics().getBounds();
            return new int[] { bounds.width(), bounds.height() };
        }
        DisplayMetrics metrics = service.getResources().getDisplayMetrics();
        return new int[] { metrics.widthPixels, metrics.heightPixels };
    }

    private void ensure() {
        if (root != null) return;
        root = new FrameLayout(service) {
            @Override public boolean dispatchTouchEvent(MotionEvent event) {
                if (event.getActionMasked() == MotionEvent.ACTION_OUTSIDE) { // only while the panel stands here (BubbleOver.at)
                    if (over != null && !BubbleTyping.aiTouch()) beside();
                    return true;
                }
                touched(); // any touch on the dot or tab; a finger held still sends nothing – the hold counts itself
                return super.dispatchTouchEvent(event);
            }
        };
        root.setId(R.id.autark_todo); // phone.ui_tree with bubble knows it by this
        dot = makeDot();
        tab = makeTab();
        panel = makePanel();
        LinearLayout shownPanel = panel; // one owner of its alpha: a picture holds it off, else it rests (dimmed under the camera)
        capture.bind(root::setAlpha, alpha -> { shownPanel.animate().cancel(); shownPanel.setAlpha(alpha == 0f ? 0f : panelRest()); });
        root.addView(dot, new FrameLayout.LayoutParams(dotPx, dotPx));
        root.addView(tab, new FrameLayout.LayoutParams(dp(TAB_W_DP), dp(TAB_H_DP)));
        params = new WindowManager.LayoutParams(WindowManager.LayoutParams.WRAP_CONTENT, WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
                        | WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
                PixelFormat.TRANSLUCENT);
        params.gravity = Gravity.TOP | Gravity.START;
        inScreen(params);
        boolean asTab = place.getBoolean("tab", false);
        int[] at = resting();
        params.x = at[0];
        params.y = at[1];
        try { windows.addView(root, params); } catch (RuntimeException error) { capture.bind(); root = null; params = null; return; }
        show(asTab ? Look.TAB : Look.DOT);
        renderCall(); // a window that came back during a call shows it
        keepAwake(); // a window that came back while the screen should stay on carries the flag again
        appFront = UseService.appFront();
        settleDodge();
        showClock();
        BubblePull.changed(service);
    }

    // ------------------------------------------------------------------ the screen stays on while the bubble is used

    /** A touch on the bubble or a key typed into its field (the main thread). */
    private void touched() {
        awake.touched(SystemClock.elapsedRealtime());
        keepAwake();
    }

    /** FLAG_KEEP_SCREEN_ON on the window exactly while ScreenAwake says so (the finger on the dot counts while it holds);
     *  asked again every CHECK_MS while it is on, so a hold that ends without a touch lets the screen go by itself. */
    private void keepAwake() {
        renderTake(); // every start and end of a take comes by here
        main.removeCallbacks(awakeCheck);
        // main 0.3.24: a dictation take that records (not yet transcribing) and an audio recording hold it like a finger on the dot
        // a take from "Hey Autark" only once its first seconds held the words (WakeCheck): a wrong reaction holds nothing
        // the bubble's open camera too (review 20.12.2026): the screen does not time out mid-video
        boolean holding = (hold.active() && !hold.released()) || (dictation != null && !transcribing && dictation.sure()) || recording != null
                || camera != null || moon != null && moon.listens();
        // a long take: its last word holds it on beyond that (ScreenAwake.SPOKE_MS), so the lock does not end it
        if (dictation != null && dictation.sure()) awake.spoke(dictation.spokeAt());
        if (recording != null) awake.spoke(recording.spokeAt());
        boolean on = !closed && awake.on(SystemClock.elapsedRealtime(), holding);
        if (params != null && ((params.flags & WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) != 0) != on) {
            if (on) params.flags |= WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON;
            else params.flags &= ~WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON;
            update();
        }
        if (on || (!closed && holding)) main.postDelayed(awakeCheck, ScreenAwake.CHECK_MS); // the next word turns it on again
    }

    // ------------------------------------------------------------------ the button hides in the open app (DotDodge)

    /** MainActivity came to the front (the resting button hides at once) or left it (the dot returns after DotDodge.LEAVE_MS). Any thread. */
    void appFront(boolean front) {
        main.post(() -> {
            appFront = front;
            main.removeCallbacks(dodgeStep);
            if (front) settleDodge(); else main.postDelayed(dodgeStep, DotDodge.LEAVE_MS);
            followWake();
        });
    }

    /** Something goes on at the dot now (not a resting dot): a drag, a hold, a call, a shot, a send, the AI's bubble or question. */
    private boolean engaged() {
        return dotDragged || hold.active() || shooting || busy || dictation != null || recording != null
                || DotCall.PHONE.active() || dotCheck.getVisibility() == View.VISIBLE || service.agentShows();
    }

    /** Hides the resting dot or tab, or brings it back, as DotDodge says; while the app is in front it looks again every POLL_MS. */
    private void settleDodge() {
        main.removeCallbacks(dodgeStep);
        if (root == null || params == null || closed) return;
        boolean want = DotDodge.docks(dodging || look != Look.PANEL, engaged(), popup);
        if (want == dodging) { if (appFront) main.postDelayed(dodgeStep, DotDodge.POLL_MS); return; }
        dodging = want; // show() hides the window while dodging
        show(want || place.getBoolean("tab", false) ? Look.TAB : Look.DOT);
        BubblePull.changed(service); // the header icon shows the bubble in or out
        if (appFront) main.postDelayed(dodgeStep, DotDodge.POLL_MS);
    }

    /** The windows on the screen changed (main thread): the resting button steps aside while an app's popup (the copy menu,
     *  a dropdown: a child window) lies over its place. Only window frames are looked at, nothing in them. */
    void popupsChanged() {
        appKeyboard();
        boolean now = popupOverPlace();
        if (now == popup) return;
        popup = now;
        settleDodge();
    }

    private boolean popupOverPlace() {
        if (root == null || look == Look.PANEL) return false;
        int[] screen = screen();
        boolean asTab = place.getBoolean("tab", false);
        int w = asTab ? dp(TAB_W_DP) : dotPx, h = asTab ? dp(TAB_H_DP) : dotPx;
        int x = asTab ? TodoPlace.sideX(place.getBoolean("left", false), w, screen[0])
                : TodoPlace.clamp(resting()[0], w, screen[0]);
        int y = TodoPlace.clamp(resting()[1], h, screen[1]);
        android.graphics.Rect at = new android.graphics.Rect();
        for (UiWindow window : service.getWindows()) {
            if (window.getType() != android.view.accessibility.AccessibilityWindowInfo.TYPE_APPLICATION || !window.belongs()) continue;
            window.getBoundsInScreen(at);
            // a popup, not a second full page: that would keep the button away for good
            if (at.height() < screen[1] / 2 && at.intersects(x, y, x + w, y + h)) return true;
        }
        return false;
    }

    /** Android slides a window from its old corner to its new one. The corner of the open panel lies far from the dot's, so the mark
     *  came in from beside at every opening and closing (Stanislaus, 28.12.2026). Without that slide Android also puts the new
     *  place, size and picture on the screen in one frame. Public since Android 14; before, the flag it sets. */
    @android.annotation.SuppressLint({ "DiscouragedPrivateApi", "SoonBlockedPrivateApi" })
    private static void noSlide(WindowManager.LayoutParams at) {
        if (Build.VERSION.SDK_INT >= 34) { at.setCanPlayMoveAnimation(false); return; }
        try {
            java.lang.reflect.Field flags = WindowManager.LayoutParams.class.getField("privateFlags");
            flags.setInt(at, flags.getInt(at) | 0x40); // PRIVATE_FLAG_NO_MOVE_ANIMATION
        } catch (ReflectiveOperationException | RuntimeException unknown) { /* it slides there */ }
    }

    /** A window laid out in screen coordinates: the status bar, the navigation bar and a cutout move nothing. */
    static void inScreen(WindowManager.LayoutParams at) {
        noSlide(at);
        at.flags |= WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS;
        if (Build.VERSION.SDK_INT >= 30) {
            at.setFitInsetsTypes(0);
            at.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;
        } else if (Build.VERSION.SDK_INT >= 28) {
            at.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        }
    }

    private void remove() {
        shots.stop();
        micDraft = null;
        closeCamera();
        cameraOnAttach = false;
        endTyping();
        stopAudio(true); // a recording whose window goes stays in the draft
        dropHold(); // a hold whose window went records nothing more
        dotDragged = false;
        flash.end();
        glow.end();
        bin.end();
        if (root == null) return;
        look = Look.DOT;
        wakePanel = false;
        dropRow();
        quickRound++; // no late list from this window may populate the next one
        dropSentPage();
        BubbleTyping.end(host);
        dropOver();
        try { windows.removeView(root); } catch (RuntimeException ignored) { /* already gone */ }
        capture.bind();
        root = null;
        params = null;
        dodging = false;
        popup = false;
        main.removeCallbacks(dodgeStep);
        BubblePull.changed(service);
    }

    private void update() {
        if (root == null) return;
        WindowManager.LayoutParams now = drawn();
        drawnX = now.x;
        drawnY = now.y;
        if (activity != null) {
            activity.place(now, panelWidth());
            BubbleCamera open = camera;
            if (open != null) open.move(cameraSpot(open)); // the preview follows the panel
            return;
        }
        try { windows.updateViewLayout(root, over == null ? now : over.at(now, panelWidth())); } catch (RuntimeException gone) { /* removed meanwhile */ }
    }

    /** Where the window is drawn now. The panel's place is params; where its mark could not lie over the dot there (too tall for
     *  the room, moved by the keyboard or its own growth), the window carries the mark from the dot to it while it opens and back
     *  while it closes, so the mark never jumps. */
    private WindowManager.LayoutParams drawn() {
        if (look != Look.PANEL) return params;
        float turned = over == null ? 1 : over.turned(), down = foldingOver ? slip * turned : slip, right = 0;
        if (turned < 1 && mid != null) {
            int[] mark = markMiddle();
            right = (mid[0] - mark[0]) * (1 - turned);
            down += (mid[1] - mark[1]) * (1 - turned);
        }
        if (Math.round(right) == 0 && Math.round(down) == 0) return params;
        WindowManager.LayoutParams now = new WindowManager.LayoutParams();
        now.copyFrom(params);
        now.x += Math.round(right);
        now.y += Math.round(down);
        return now;
    }

    /** A step of the panel's opening, closing or slide: the window follows only where it has to. */
    private void step() {
        if (look != Look.PANEL || params == null) return;
        WindowManager.LayoutParams now = drawn();
        if (now.x != drawnX || now.y != drawnY) update();
    }

    /** The middle of the mark (screen px) with the panel at its place, once the panel is measured (panelHeight). */
    private int[] markMiddle() {
        LinearLayout head = (LinearLayout) closeIcon.getParent(), rows = (LinearLayout) head.getParent();
        LinearLayout.LayoutParams in = (LinearLayout.LayoutParams) closeIcon.getLayoutParams();
        int x = head.getChildAt(0) == closeIcon ? rows.getPaddingLeft() + in.leftMargin + markPx / 2
                : panelWidth() - rows.getPaddingRight() - in.rightMargin - markPx / 2;
        int y = rows.getPaddingTop() + (head.getMeasuredHeight() - markPx) / 2 + markPx / 2 - (over == null ? 0 : over.getScrollY());
        for (int i = 0; rows.getChildAt(i) != head; i++) {
            View row = rows.getChildAt(i);
            LinearLayout.LayoutParams at = (LinearLayout.LayoutParams) row.getLayoutParams();
            if (row.getVisibility() != View.GONE) y += row.getMeasuredHeight() + at.topMargin + at.bottomMargin;
        }
        int[] room = room();
        return new int[] { room[0] + params.x + x, room[1] + params.y + y };
    }

    /** The closed bubble as it looks now – a take's ring, a call's letter –, which the turning mark starts from and ends as. */
    private Bitmap closedLook() {
        int size = View.MeasureSpec.makeMeasureSpec(dotPx, View.MeasureSpec.EXACTLY);
        dot.measure(size, size);
        dot.layout(0, 0, dotPx, dotPx);
        return BubbleOver.picture(dot, dot.getAlpha());
    }

    /** The panel got a new place from `y`, for the keyboard: it goes there with it instead of jumping – from where the picture of it
     *  stands, once that is gone (dropPicture). */
    private void slide(int y) {
        slip += y - params.y;
        if (picture == null) slide();
    }

    private void slide() {
        endSlide();
        if (slip == 0) return;
        if (!android.animation.ValueAnimator.areAnimatorsEnabled()) { slip = 0; update(); return; }
        android.animation.ValueAnimator clock = android.animation.ValueAnimator.ofFloat(slip, 0).setDuration(SLIDE_MS);
        clock.setInterpolator(BubbleOver.OUT);
        clock.addUpdateListener(now -> { if (now == sliding) { slip = (float) now.getAnimatedValue(); step(); } });
        sliding = clock;
        clock.start();
    }

    private void endSlide() {
        android.animation.ValueAnimator last = sliding;
        sliding = null;
        if (last != null) last.cancel();
    }

    /** One look at a time; typing ends with the panel. */
    private void show(Look next) {
        if (root == null) return;
        boolean opening = next == Look.PANEL && look != Look.PANEL;
        int[] from = opening && look != Look.DOT ? dotPlace() : new int[] { params.x, params.y }; // the dot's place, where the mark is
        if ((look == Look.PANEL) != (next == Look.PANEL)) capture.changed();
        if (look == Look.PANEL && next != Look.PANEL) shotTarget = new PickTarget(); // before the row is dropped
        look = next;
        if (next == Look.PANEL && !locked()) shots.open();
        else {
            shots.leave();
            clearShotHint();
        }
        if (next != Look.PANEL) {
            micDraft = null;
            wakePanel = false;
            endTyping();
            BubbleTyping.end(host);
            dropOver();
            if (wakeTake) stopWake();
            dropSentPage();
            endCards();
            main.post(() -> putAway());
        }
        if (opening || next != Look.PANEL) { endSlide(); slip = 0; }
        if (opening) {
            mid = new int[] { from[0] + dotPx / 2, from[1] + dotPx / 2 };
            hearApp();
            openedOver = place.getBoolean(HeyHint.SEEN, false) ? "" : frontPackage(); // before a window of the panel's own is there
            over = new BubbleOver(service, windows);
            standIn(over);
        }
        root.setVisibility((next == Look.PANEL && over == null) || (dodging && next == Look.TAB) ? View.GONE : View.VISIBLE); // the dodge: hidden in the open app
        refreshLanguage(); // the speech language may have changed on the PC since the link began (due again after SpeechLang.STALE_MS)
        if (opening) main.post(this::giveBack);
        if (next != Look.TAB) dodging = false; // only the dodge itself calls show(TAB) with dodging set
        dot.setVisibility(next == Look.DOT ? View.VISIBLE : View.GONE);
        tab.setVisibility(next == Look.TAB ? View.VISIBLE : View.GONE);
        panel.setVisibility(next == Look.PANEL ? View.VISIBLE : View.GONE);
        renderTake(); // the dot that comes back shows a take that records on
        // before the panel is measured: the line under Call is part of its height
        spotHeight = -1;
        if (next == Look.PANEL) renderStrip();
        if (next == Look.PANEL) refreshHead(); // task_244tjyzf: update the separate call target
        int[] screen = screen();
        if (next == Look.TAB) {
            boolean left = place.getBoolean("left", false); // the person's own tab's side
            params.x = TodoPlace.sideX(left, dp(TAB_W_DP), screen[0]);
            View bar = tabBar;
            if (bar != null) { // the strip at the screen's edge of its touch area
                FrameLayout.LayoutParams at = (FrameLayout.LayoutParams) bar.getLayoutParams();
                int side = (left ? Gravity.START : Gravity.END) | Gravity.CENTER_VERTICAL;
                if (at.gravity != side) { at.gravity = side; bar.setLayoutParams(at); }
            }
            params.y = TodoPlace.clamp(resting()[1], dp(TAB_H_DP), screen[1]);
        } else if (next == Look.DOT) {
            int[] at = dotPlace();
            params.x = at[0];
            params.y = at[1];
            root.post(this::dodgeAgent); // no room under the AI's bubble stack: it hides
        } else if (opening) { // the mark stays right where the dot is
            int[] room = room();
            int mark = markPx / 2; // from the mark's middle to its edge; the panel's padding comes on top
            int[] side = TodoPlace.openSide(from[0] - room[0], dotPx, dp(PANEL_DP), dp(PANEL_LEAST_DP), panel.getPaddingLeft() + mark, room[2]);
            openWidth = side[1];
            openRoom = room[2];
            closeAt(side[2] == 1, side[3]);
            int under = over == null ? 0 : over.keyboard(service.keyboardTop()); // another app's keyboard takes that room
            int height = panelHeight(); // measures the status line too, which lies under a head at the bottom
            mark += (((View) closeIcon.getParent()).getMeasuredHeight() - markPx) / 2; // large letters make the head taller than the mark
            int keys = under > 0 ? 0 : TodoPlace.keys(place.getInt("keys", 0), place.getInt("keys_room", 0), room[3], room[2]);
            int[] top = TodoPlace.openTop(from[1] - room[1], dotPx, height, panel.getPaddingTop() + mark,
                    panel.getPaddingBottom() + mark + statusHeight(), agentFloor(), room[3] - under, keys, place.getBoolean(QUICK_OPEN, true) ? dp(QUICK_ROOM_DP) : 0);
            headAt(top[1] == 1, top[1] == 0 && top[0] - agentFloor() < dp(QUICK_ROOM_DP));
            params.x = side[0];
            params.y = top[0];
            over.open(closeIcon, closedLook(), this::step);
        } else {
            params.x = TodoPlace.clamp(params.x, panelWidth(), screen[0]);
            params.y = TodoPlace.below(params.y, panelHeight(), agentFloor(), screen[1]);
        }
        if (next != Look.PANEL) showMenu(false);
        if (next != Look.PANEL) { dropRow(); showingSettings = false; quick.setVisibility(View.GONE); pick.setVisibility(View.GONE); }
        if (next != Look.PANEL && strip != null) renderStrip();
        yBeforeKeyboard = -1;
        update();
        spotHeight = -1; // the panel starts standing; keepSend measures it now and every change after that moves its top
        keepSend();
        if (!opening) return;
        loadSoon();
        appKeyboard(); // the app's keyboard may be up
        if (cameraOnAttach) {
            cameraOnAttach = false;
            PickTarget granted = cameraPermission;
            cameraPermission = null;
            inWindow(() -> main.post(() -> { if (granted != null && granted.current()) openCamera(); else { windowWanted = false; settleSoon(); } }));
        } else if (locked()) main.postDelayed(this::overLock, BubbleOver.GROW_MS);
        if (wakeTake) main.post(() -> { if (wakeTake && look == Look.PANEL && words() != null) wakeDictate(); }); // "Hey Autark" opened the panel
    }

    /** Over the lock screen the panel stands in its app window, as soon as it is open. */
    private void overLock() {
        if (look == Look.PANEL && over != null && !foldingOver && !windowWanted && !closed && locked()) BubbleTyping.begin(service, host);
    }

    /** The bubble's mark keeps the dot's place: first in the head when the panel opens to the right of the dot, else last –
     *  `in` px farther from the panel's side where the panel reaches past it (openSide). */
    private void closeAt(boolean left, int in) {
        LinearLayout head = (LinearLayout) closeIcon.getParent();
        head.removeView(closeIcon);
        LinearLayout.LayoutParams at = new LinearLayout.LayoutParams(markPx, markPx);
        if (left) at.leftMargin = in; else at.rightMargin = in;
        head.addView(closeIcon, left ? 0 : head.getChildCount(), at);
    }

    /** The head (the mark with it) stands under the quick area and the chat chooser; near the screen's bottom under all the
     *  rest, just above the status line; near the top, with no room above for the quick area, first – the rest opens under it. */
    private void headAt(boolean bottom, boolean first) {
        View head = (View) closeIcon.getParent();
        LinearLayout view = (LinearLayout) head.getParent();
        view.removeView(head);
        view.addView(head, bottom ? view.indexOfChild(line) : first ? 0 : view.indexOfChild(pick) + 1);
        headBelow = bottom;
        headFirst = first;
        renderArrow();
    }

    private View surface() { return activity == null ? root : panel; }

    /** The width the panel opened with (narrower where the dot stood too far from a side), while the screen is that wide. */
    private int panelWidth() {
        int screen = screen()[0];
        return Math.min(openWidth > 0 && screen == openRoom ? openWidth : dp(PANEL_DP), screen);
    }

    private final BubbleTyping.Panel host = new BubbleTyping.Panel() {
        @Override public TodoButton policy() { return TodoButton.this; }

        @Override public void attach(BubbleTyping window) {
            if (over == null) { window.finish(); return; } // closed meanwhile
            comeBack(window);
        }

        @Override public void resized() { resizePanel(); }

        // A tap beside the panel: the app below gets the same touch, and what it does with it says whether the panel stays
        // (beside). A touch on the camera's preview (its buttons, its pinch) is the camera's own; any other closes the camera.
        @Override public boolean outside(float x, float y) {
            if (look != Look.PANEL) return false;
            if (camera != null && camera.covers(x, y)) return true;
            cameraOff();
            beside();
            return true;
        }

        @Override public void keyboard(boolean visible, int bottom) {
            imeBottom = bottom;
            if (visible) windowWanted = false; // the keyboard holds the window from here on
            if (visible && bottom > 0) keepKeys(bottom);
            if (!visible || bottom == 0) typingEnded();
            typing = visible;
            if (visible && bottom > 0) keepAboveKeyboard();
        }

        @Override public void ended() {
            closeCamera(); // the camera needs the app's window in front
            capture.changed();
            if (field != null) {
                draft = field.getText().toString();
                draftStart = field.getSelectionStart();
                draftCaret = field.getSelectionEnd();
                field = null;
                editorSlot.removeAllViews();
            }
            activity = null;
            onAttach = null;
            windowWanted = keysUp = false;
            if (over != null) return; // the panel goes on over the app (standOver); the keyboard's going moves it (appKeyboard)
            typing = false;
            imeBottom = 0;
            yBeforeKeyboard = -1;
            if (look == Look.PANEL) collapse();
        }
    };

    // ------------------------------------------------------------------ the open panel over the app the person works in

    /** The panel opened: what the app below does with a touch beside it is heard from now on (BubbleAnswer). */
    private void hearApp() {
        String keyboard = android.provider.Settings.Secure.getString(service.getContentResolver(), android.provider.Settings.Secure.DEFAULT_INPUT_METHOD);
        answer = new BubbleAnswer(service.getPackageName(), service.homePackage(), "com.android.systemui", keyboard == null ? null : keyboard.split("/")[0]);
        service.hearAnswers(true);
    }

    /** Another listener put the service's events back (any thread): the panel's are switched as it stands now. */
    void hearAgain() { main.post(() -> service.hearAnswers(answer != null)); }

    /** A touch beside the open panel, which the app below gets too: the panel folds only when nothing there answers it. A touch
     *  beside the panel's app window ends what that was up for (the keyboard); Android keeps it from the app, so it asks nothing. */
    private void beside() {
        if (look != Look.PANEL || foldingOver) return;
        if (answer == null || locked() || (over == null && !standOver())) { fold(); return; }
        if (left != null) return;
        answer.touched(SystemClock.uptimeMillis(), typing || service.keyboardVisible());
        main.removeCallbacks(unanswered);
        main.postDelayed(unanswered, BubbleAnswer.WAIT_MS);
    }

    private void unanswered() {
        if (answer == null || !answer.waiting()) return;
        answer.done();
        if (over != null && service.keyboardVisible()) return; // the person types in the app: a key is a touch beside the panel too
        fold();
    }

    /** The person's touch is settled: it went into the panel, or the app answered it. */
    private void answered() {
        main.removeCallbacks(unanswered);
        if (answer != null) answer.done();
    }

    /** An event of an app while the panel is open (main thread): only whether it answers the touch beside the panel. */
    void heard(android.view.accessibility.AccessibilityEvent event) {
        if (answer == null || event.getPackageName() == null) return;
        int type = event.getEventType();
        boolean click = type == BubbleAnswer.CLICKED || type == BubbleAnswer.LONG_CLICKED;
        if (click && !answer.waiting()) return;
        if (answer.heard(type, event.getPackageName().toString(), event.getEventTime(), click && takesClicks(event), event.getContentChangeTypes())) answered();
    }

    /** A web page reports a click on plain text too: what was clicked, or something around it, must be made for it. */
    private static boolean takesClicks(android.view.accessibility.AccessibilityEvent event) {
        UiNode node = Hands.source(event);
        if (node == null) return true; // gone with the click, as a menu's row is
        for (int up = 0; node != null && up < 6; up++, node = node.getParent()) {
            if (node.isClickable() || node.isLongClickable() || node.isEditable() || node.isCheckable()) return true;
        }
        return false;
    }

    /** From the app window into the bubble's own, at the same place and without a blink. False: it cannot go. */
    private boolean standOver() {
        BubbleTyping window = activity;
        if (window == null || root == null || params == null) return false;
        if (shelf.leaveWindow()) showMenu(false); // Google's picker lives in that window only
        BubbleOver next = new BubbleOver(service, windows);
        android.graphics.Bitmap still = BubbleOver.picture(panel);
        over = next; // from here on ended() keeps the panel
        left = window;
        window.leave(still);
        dropPicture();
        standIn(next);
        root.setVisibility(View.VISIBLE);
        update();
        ShotHide.afterFrame(root, main, this::stoodOver);
        return true;
    }

    /** The bubble's window shows the panel: the app window goes, and a panel that is to close does it now. */
    private void stoodOver() {
        dropLeft();
        if (foldingOver && over != null) foldOver();
    }

    /** The panel into the bubble's own window, the draft's words in the editor's place. */
    private void standIn(BubbleOver next) {
        overWords = new TextView(service);
        dress(overWords);
        overWords.setBreakStrategy(android.graphics.text.LineBreaker.BREAK_STRATEGY_SIMPLE); // as the editor breaks its lines
        overWords.setHyphenationFrequency(android.text.Layout.HYPHENATION_FREQUENCY_NONE);
        overWords.setText(draft);
        overWords.setOnClickListener(v -> openEditor(-1));
        // The finger landed on a stand-in. Its gesture stays with that window, even after the real editor opens.
        android.graphics.PointF down = new android.graphics.PointF();
        overWords.setOnTouchListener((v, event) -> {
            if (event.getActionMasked() == MotionEvent.ACTION_DOWN) down.set(event.getX(), event.getY());
            return false;
        });
        overWords.setOnLongClickListener(v -> {
            openEditor(((TextView) v).getOffsetForPosition(down.x, down.y));
            return true;
        });
        editorSlot.addView(overWords, new FrameLayout.LayoutParams(-1, -2));
        next.hold(panel);
        root.addView(next, new FrameLayout.LayoutParams(-1, -2));
    }

    /** A tap resumes at the saved caret. A hold belongs to the word under the finger, even if the keyboard moves it. */
    private void openEditor(int held) {
        inWindow(() -> {
            if (activity == null || field == null || busy) { windowWanted = false; settleSoon(); return; }
            if (held >= 0) activity.holdOnOpen(field, held);
            activity.focusOnOpen(field);
            if (Build.VERSION.SDK_INT < 30) field.callOnClick(); // no keyboard insets there (addEditor)
        });
    }

    private void dropLeft() {
        BubbleTyping window = left;
        left = null;
        if (window != null) window.left();
    }

    /** What needs the panel's app window (the editor, the clipboard, the camera): at once, or as soon as it is back. */
    private void inWindow(Runnable then) {
        if (over == null) { then.run(); return; }
        if (foldingOver || closed) return;
        answered();
        BubbleTyping.begin(service, host);
        onAttach = then; // after begin: a launch still under way ends first, and with it what waited for it
        windowWanted = true;
    }

    /** What needed the app window may be over (the keyboard went, the camera or the menu closed): a moment later, because one
     *  thing often follows the other, the panel goes back into the bubble's own window. */
    private void settleSoon() {
        main.removeCallbacks(settling);
        if (activity != null) main.postDelayed(settling, SETTLE_WINDOW_MS);
    }

    private void settle() {
        if (activity == null || over != null || look != Look.PANEL || foldingOver || closed || locked()) return;
        if (windowWanted || typing || keysUp || camera != null || cameraOnAttach || shelf.inWindow()) return;
        if (busy || shooting) { settleSoon(); return; } // a picture under way belongs to this window's session
        standOver();
    }

    /** The app window is back (host.attach): the panel moves in, and its picture stands over it until Android shows it. */
    private void comeBack(BubbleTyping window) {
        capture.changed();
        answered();
        activity = window;
        picture = over;
        over = null;
        overWords = null;
        picture.leavePicture();
        editorSlot.removeAllViews();
        BubbleCaret.Edit restored = BubbleCaret.restore(draft, draftStart, draftCaret);
        addEditor(window);
        window.show(panel);
        field.requestFocus();
        field.setSelection(restored.start, restored.end);
        fitPanel();
        keepSend();
        BubbleOver mine = picture;
        window.whenFocused(() -> main.postDelayed(() -> { if (picture == mine) dropPicture(); }, SHOWN_MS));
        Runnable then = onAttach;
        onAttach = null;
        if (then != null) then.run();
    }

    private void dropPicture() {
        if (picture == null || root == null) return;
        root.removeView(picture);
        picture = null;
        if (look == Look.PANEL && over == null) root.setVisibility(View.GONE);
        if (slip != 0 && sliding == null) slide(); // the keyboard came meanwhile
    }

    /** The panel's own keyboard, by the window list: Android 16 tells a small window nothing of a keyboard that does not touch it. */
    private void ownKeyboard() {
        if (look != Look.PANEL) return;
        if (service.keyboardVisible()) { if (activity.hasWindowFocus()) { keysUp = true; windowWanted = false; } } // else the app's, on its way out
        else if (keysUp) { keysUp = false; typingEnded(); }
    }

    /** The app's own keyboard came or went under the panel: the panel stands above it, as above the one it opens itself. */
    private void appKeyboard() {
        if (foldingOver) return; // it closes from where it is
        if (activity != null) { ownKeyboard(); return; }
        if (over == null) return;
        int under = over.keyboard(service.keyboardTop());
        if ((under > 0) != typing || under != imeBottom) host.keyboard(under > 0, under);
    }

    /** The panel closed: its place in the bubble's own window goes with it, and the apps are heard no more. */
    private void dropOver() {
        answered();
        answer = null;
        service.hearAnswers(false);
        onAttach = null;
        foldingOver = false;
        dropLeft();
        if (root == null) return;
        if (over != null) { editorSlot.removeAllViews(); typing = false; imeBottom = 0; }
        over = picture = null;
        overWords = null;
        for (int i = root.getChildCount() - 1; i >= 0; i--) {
            if (!(root.getChildAt(i) instanceof BubbleOver)) continue;
            ((BubbleOver) root.getChildAt(i)).removeAllViews(); // the panel is free for its next window
            root.removeViewAt(i);
        }
    }

    /** The words' place in the open panel: the editor, or its stand-in over the app; null while the panel is closed. */
    private TextView words() { return field != null ? field : overWords; }

    private void resizePanel() {
        yBeforeKeyboard = -1;
        spotHeight = -1;
        fitPanel();
        keepSend();
        if (typing) keepAboveKeyboard();
    }

    private void fitPanel() {
        if (activity == null && over == null) return;
        int[] size = screen();
        params.x = TodoPlace.clamp(params.x, panelWidth(), size[0]);
        params.y = TodoPlace.below(params.y, panelHeight(), agentFloor(), size[1]);
        update();
    }

    private int panelHeight() {
        panel.measure(View.MeasureSpec.makeMeasureSpec(panelWidth(), View.MeasureSpec.EXACTLY), View.MeasureSpec.UNSPECIFIED);
        return panel.getMeasuredHeight();
    }

    /** What lies below the composer, whose last row is the send button's, once the panel is measured (panelHeight): the status line with its margin and the panel's padding. */
    private int belowSend() {
        // a head under the send row (headAt) counts too: keepSend then holds it, and with it the mark, in place
        return panel.getPaddingBottom() + statusHeight() + (headBelow ? ((View) closeIcon.getParent()).getMeasuredHeight() : 0);
    }

    private int statusHeight() {
        if (line == null || line.getVisibility() == View.GONE) return 0;
        return line.getMeasuredHeight() + ((LinearLayout.LayoutParams) line.getLayoutParams()).topMargin;
    }

    /** The panel's height and what lies below the send row, as they were when the panel last stood still (-1: not measured). */
    private int spotHeight = -1;
    private int spotBelow;

    /**
     * The send button stays where it is (Mika, 29.11.2026: "das Layout verschiebt die Sendetaste" – a second text line, the
     * status line or the strip moved it, and a tap aimed at it missed). The panel hangs from its top, so anything that gets
     * taller above or in the send row (text lines, the strip, the attach menu, the quick area) now moves the top up by exactly
     * that much (TodoPlace.keepSend); the status line below it only grows downwards. Called after each such change; the
     * panel stays whole on the screen.
     */
    private void keepSend() {
        if (look != Look.PANEL || params == null || panel == null) { spotHeight = -1; return; }
        int height = panelHeight();
        int below = belowSend();
        if (spotHeight >= 0) {
            int y = TodoPlace.keepSend(params.y, spotHeight, spotBelow, height, below, screen()[1]);
            if (y != params.y) {
                if (yBeforeKeyboard >= 0) yBeforeKeyboard = Math.max(0, yBeforeKeyboard + (y - params.y)); // the place to return to moves along
                params.y = y;
                update();
            }
        }
        boolean resized = spotHeight >= 0 && height - below != spotHeight - spotBelow;
        spotHeight = height;
        spotBelow = below;
        if (typing && resized) keepAboveKeyboard();
    }

    /** The panel above the keyboard while the person types: at typing's start and after each change of its height (S9,
     *  10.12.2026: it was placed once, and after a pick in the chat chooser it lay over the number row and Q–P). The status
     *  line below the send row is not counted: one that comes while typing moves no button. */
    private void keepAboveKeyboard() {
        int height = panelHeight() - statusHeight();
        int y = Build.VERSION.SDK_INT >= 30
                ? TodoPlace.clamp(params.y, height, screen()[1] - imeBottom)
                : TodoPlace.aboveKeyboard(params.y, height, screen()[1]);
        if (y == params.y) return;
        int was = params.y;
        params.y = y;
        if (yBeforeKeyboard < 0) { // the keyboard comes; every later change is the panel's own and keeps its bottom there at once
            yBeforeKeyboard = was;
            slide(was);
        }
        update();
    }

    /** How much of the room the keyboard takes: the panel opens where the next one pushes nothing (TodoPlace.openTop). */
    private void keepKeys(int height) {
        int room = room()[3];
        if (place.getInt("keys", 0) != height || place.getInt("keys_room", 0) != room) place.edit().putInt("keys", height).putInt("keys_room", room).apply();
    }

    private String currentText() { return field != null ? field.getText().toString() : draft; }

    /** Dictation and returned words go directly into the native editor when open. */
    private void setText(String text) { setText(text, text.length()); }

    private void setText(String text, int caret) {
        if (field == null) { draft = text; draftStart = draftCaret = caret; keepDraft(); return; }
        field.setText(text);
        field.setSelection(BubbleCaret.at(caret, field.length()));
        keepDraft();
    }

    /** While the AI's own gesture runs, touches pass through the button (a step's thread; on: returns once applied), so
     *  an AI tap where the dot sits lands on the app below. */
    void passThrough(boolean on) {
        CountDownLatch applied = new CountDownLatch(1);
        main.post(() -> {
            if (root == null || params == null) { applied.countDown(); return; }
            if (on) params.flags |= WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;
            else params.flags &= ~WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;
            update();
            surface().postOnAnimation(() -> main.postDelayed(applied::countDown, FRAME_MS));
        });
        if (!on) return;
        try { applied.await(WAIT_MS, TimeUnit.MILLISECONDS); } catch (InterruptedException stop) { Thread.currentThread().interrupt(); }
    }

    private void endTyping() {
        if (over != null && activity == null) return; // a keyboard there is the app's, not the panel's
        if (activity != null) activity.hideKeyboard();
        typingEnded();
    }

    /** Android 10 and older give the panel no keyboard insets: while the person types, the window list says when the
     *  keyboard went – by Back or by its own close key alike (S9 16.12.2026: after the close key the panel stayed up).
     *  A keyboard never seen within KEYBOARD_LOOKS looks ends the watch. */
    private void watchKeyboard() {
        main.removeCallbacks(keyboardWatch);
        if (Build.VERSION.SDK_INT >= 30 || !typing || look != Look.PANEL) return;
        if (service.keyboardVisible()) keyboardSeen = true;
        else if (keyboardSeen) { typingEnded(); return; }
        else if (++keyboardLooks >= KEYBOARD_LOOKS) return;
        main.postDelayed(keyboardWatch, KEYBOARD_LOOK_MS);
    }

    /** He writes in the panel: the keyboard is up for its own field, not for the app's under it (appKeyboard). */
    private boolean writes() { return typing && (over == null || activity != null); }

    private void typingEnded() {
        main.removeCallbacks(keyboardWatch);
        typing = false;
        if (params != null && yBeforeKeyboard >= 0) {
            int was = params.y;
            // a panel that grew while the keyboard was up still ends on the screen
            params.y = look == Look.PANEL ? TodoPlace.below(yBeforeKeyboard, panelHeight(), agentFloor(), screen()[1]) : yBeforeKeyboard;
            yBeforeKeyboard = -1;
            if (look == Look.PANEL) slide(was);
            update();
        }
        settleSoon();
    }

    // ------------------------------------------------------------------ the dot and the tab

    private View makeDot() {
        takeShown = 0; // a new window's dot starts plain
        FrameLayout view = new FrameLayout(service);
        dotRound = new GradientDrawable();
        dotRound.setShape(GradientDrawable.OVAL);
        dotRound.setColor(BG);
        view.setBackground(dotRound);
        view.setAlpha(0.72f); // see-through: the app below stays readable
        dotMark = new ImageView(service);
        dotMark.setImageResource(R.drawable.ic_stat_autark);
        view.addView(dotMark, new FrameLayout.LayoutParams(glyphPx, glyphPx, Gravity.CENTER));
        dotCheck = new TextView(service);
        dotCheck.setText("✓");
        dotCheck.setTextColor(Color.WHITE);
        dotCheck.setTextSize(18);
        dotCheck.setGravity(Gravity.CENTER);
        dotCheck.setVisibility(View.GONE);
        view.addView(dotCheck, new FrameLayout.LayoutParams(-1, -1));
        dotClock = new TextView(service);
        dotClock.setText("🕓");
        dotClock.setTextSize(10);
        dotClock.setVisibility(View.GONE);
        view.addView(dotClock, new FrameLayout.LayoutParams(-2, -2, Gravity.TOP | Gravity.END));
        view.setContentDescription("Autark to-do");
        view.setOnClickListener((v) -> { if (DotCall.PHONE.active()) endCall(); else open(); });
        // An accessibility service's long-click (no finger to lift) puts the dot at the edge; the finger's hold is the quick task.
        view.setOnLongClickListener((v) -> { toTab(TodoPlace.left(params.x, dotPx, screen()[0])); return true; });
        float slop = ViewConfiguration.get(service).getScaledTouchSlop();
        view.setOnTouchListener(new View.OnTouchListener() {
            private float downX, downY;
            private int startX, startY;
            private boolean dragging, held;
            private final Runnable threshold = () -> { if (view == dot && view.isShown()) held = holdStart(); };

            @Override public boolean onTouch(View v, MotionEvent event) {
                if (params == null) { main.removeCallbacks(threshold); return false; }
                switch (event.getActionMasked()) {
                    case MotionEvent.ACTION_DOWN:
                        downX = event.getRawX(); downY = event.getRawY();
                        startX = params.x; startY = params.y;
                        dragging = false; held = false; onHome = false; overBin = false;
                        if (hold.active() && !hold.released()) { holdCut(); return true; } // the last hold's lift never came: its take goes on in the panel
                        main.postDelayed(threshold, HOLD_MS);
                        return true;
                    case MotionEvent.ACTION_MOVE: {
                        if (look != Look.DOT) return true; // the dot turned into the panel under the finger (holdCut)
                        float dx = event.getRawX() - downX, dy = event.getRawY() - downY;
                        if (!dragging && !held && TodoPlace.dragged(dx, dy, slop)) { dragging = dotDragged = true; main.removeCallbacks(threshold); }
                        if (dragging) {
                            int[] screen = screen();
                            int[] to = inside(startX + Math.round(dx), startY + Math.round(dy));
                            params.x = to[0];
                            params.y = to[1];
                            int[] home = !appFront ? null : BubblePull.homeNear(Math.round(event.getRawX()), Math.round(event.getRawY()),
                                    params.x + dotPx / 2, params.y + dotPx / 2, dotPx * 3 / 4);
                            onHome = home != null;
                            if (onHome) { params.x = home[0] - dotPx / 2; params.y = home[1] - dotPx / 2; } // sits exactly on the app's icon: the lift clicks it in
                            // Stanislaus 20.12.2026: the red x at the bottom – the dot let go over it hides the bubble
                            overBin = !onHome && TodoPlace.overBin(Math.round(event.getRawX()), Math.round(event.getRawY()),
                                    params.x + dotPx / 2, params.y + dotPx / 2, bin.middle(screen[0], screen[1]), bin.reach());
                            bin.show(screen[0], screen[1], overBin);
                            update();
                        }
                        return true;
                    }
                    case MotionEvent.ACTION_UP:
                        main.removeCallbacks(threshold);
                        if (held) { holdRelease(); return true; }
                        dotDragged = false;
                        bin.end();
                        if (dragging && overBin) { overBin = false; hide(); return true; }
                        if (dragging && onHome) { onHome = false; park(); return true; }
                        if (dragging) {
                            int screenWidth = screen()[0];
                            keepPlace(place.edit(), params.x, params.y);
                            if (TodoPlace.droppedAtEdge(event.getRawX(), screenWidth, dp(EDGE_DP))) toTab(event.getRawX() < screenWidth / 2f);
                            else main.post(TodoButton.this::dodgeAgent); // dropped under the AI's bubble: it lies below it while that stands
                        } else {
                            v.performClick();
                        }
                        return true;
                    case MotionEvent.ACTION_CANCEL:
                        main.removeCallbacks(threshold);
                        dotDragged = false;
                        bin.end(); overBin = false;
                        if (held) holdCut(); // the screen went off or Android took the touch: nothing is sent, nothing lost
                        return true;
                    default:
                        return false;
                }
            }
        });
        return view;
    }

    /** The open panel's drag (FCMWUW6A): it follows the finger beyond the touch slop and stays whole on the screen. */
    private View.OnTouchListener panelDrag() {
        float slop = ViewConfiguration.get(service).getScaledTouchSlop();
        return new View.OnTouchListener() {
            private float downX, downY;
            private int startX, startY;
            private boolean dragging;

            @Override public boolean onTouch(View v, MotionEvent event) {
                if (params == null || root == null || look != Look.PANEL) return false;
                switch (event.getActionMasked()) {
                    case MotionEvent.ACTION_DOWN:
                        downX = event.getRawX(); downY = event.getRawY();
                        startX = params.x; startY = params.y;
                        dragging = false;
                        return true;
                    case MotionEvent.ACTION_MOVE: {
                        float dx = event.getRawX() - downX, dy = event.getRawY() - downY;
                        if (!dragging && TodoPlace.dragged(dx, dy, slop)) dragging = true;
                        if (dragging) {
                            int[] screen = screen();
                            int[] at = TodoPlace.movePanel(startX, startY, dx, dy, panelWidth(), panel.getHeight(), screen[0], screen[1]);
                            params.x = at[0];
                            params.y = TodoPlace.below(at[1], panel.getHeight(), agentFloor(), screen[1]);
                            yBeforeKeyboard = -1; // where the person put it is where it stays when the keyboard goes
                            update();
                        }
                        return true;
                    }
                    case MotionEvent.ACTION_UP:
                    case MotionEvent.ACTION_CANCEL:
                        if (dragging) {
                            fitPanel();
                            int[] mark = markMiddle(); // the bubble went with the panel: it stays there when the panel closes
                            keepPlace(place.edit(), mark[0] - dotPx / 2, mark[1] - dotPx / 2);
                        }
                        dragging = false;
                        return true;
                    default:
                        return false;
                }
            }
        };
    }

    /** task_fcse84jh: the tab – a transparent touch area (TAB_W_DP × TAB_H_DP) with an opaque strip at the screen's edge,
     *  dark with a light rim and a light grip, so it shows on a dark home screen and a dark app as on a light one. */
    private View makeTab() {
        FrameLayout view = new FrameLayout(service);
        FrameLayout bar = new FrameLayout(service);
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(PANEL_BG);
        shape.setStroke(Math.max(1, dp(1)), Color.argb(200, 255, 255, 255));
        shape.setCornerRadius(dp(6));
        bar.setBackground(shape);
        View grip = new View(service);
        GradientDrawable gripShape = new GradientDrawable();
        gripShape.setColor(Color.argb(220, 255, 255, 255));
        gripShape.setCornerRadius(dp(1));
        grip.setBackground(gripShape);
        bar.addView(grip, new FrameLayout.LayoutParams(Math.max(2, dp(2)), dp(20), Gravity.CENTER));
        view.addView(bar, new FrameLayout.LayoutParams(dp(TAB_BAR_W_DP), dp(TAB_BAR_H_DP), Gravity.END | Gravity.CENTER_VERTICAL));
        tabBar = bar;
        view.setContentDescription("Show Autark to-do");
        view.setOnClickListener((v) -> {
            place.edit().putBoolean("tab", false).apply();
            show(Look.DOT);
        });
        return view;
    }

    private void toTab(boolean left) {
        // The stored place, not params.y: while the dot steps out from under the AI's bubble, params.y is the dodge, not theirs.
        place.edit().putBoolean("tab", true).putBoolean("left", left).putInt("y", place.getInt("y", params.y)).apply();
        dodging = false;
        show(Look.TAB);
    }

    // ------------------------------------------------------------------ hiding the bubble

    /** The dot dropped on the red x (DropBin): it keeps its place and stays away until the person pulls it out in the app;
     *  one short line says where it is. */
    private void hide() {
        summoned = false;
        wakeWords = null;
        place.edit().putBoolean(HIDDEN, true).apply();
        sync();
        Toast.makeText(service, Hotword.ready(service) ? "Bubble hidden, “Hey Autark” rests – the round icon in the Autark app brings both back."
                : "Bubble hidden – the round icon in the Autark app brings it back.", Toast.LENGTH_SHORT).show();
    }

    /** Pushed back onto the app's icon: the bubble goes where it was before the pull (no toast – the icon is right there). */
    void park() {
        summoned = false;
        wakeWords = null;
        place.edit().putBoolean(HIDDEN, true).apply();
        sync();
    }

    // ------------------------------------------------------------------ the app's pull (BubblePull)

    /** Whether the button is on the screen now (the app's header icon shows it quietly then). */
    boolean out() { return root != null && !dodging; }

    /** The link in Settings → General → "Hey Autark". Never interrupt a recording or a locked screen. */
    void openGear() {
        if (busy || hold.active() || locked()) return;
        if (!out()) comeOut(-1, -1);
        if (!out()) return;
        if (look != Look.PANEL) open();
        if (look == Look.PANEL && !showingSettings) toggleQuick(true);
    }

    /** The app's pull: the dot comes out with its middle under the finger (screen px; x < 0: at its last place). */
    void comeOut(int x, int y) {
        SharedPreferences.Editor edit = place.edit().putBoolean(HIDDEN, false).putBoolean("tab", false);
        if (x >= 0) keepPlace(edit, x - dotPx / 2, y - dotPx / 2);
        else edit.apply();
        summoned = false;
        sync();
        settleDodge();
        if (root == null) Toast.makeText(service, UseLink.UNLINKED, Toast.LENGTH_SHORT).show();
    }

    /** The header icon tapped while the bubble is out: the icon is its one switch, so it parks (hidden until the next pull). */
    void goBack() {
        park();
    }

    /** The finger moves on (screen px): the dot follows; `keep` stores the place (the drop). */
    void follow(int x, int y, boolean keep) {
        if (params == null || look != Look.DOT) return;
        int[] at = inside(x - dotPx / 2, y - dotPx / 2);
        params.x = at[0];
        params.y = at[1];
        update();
        if (keep) keepPlace(place.edit(), params.x, params.y);
    }

    // ------------------------------------------------------------------ the hold: a quick task from the dot

    /** At the hold threshold start the same recorder as the panel, without touching the overlay. */
    private boolean holdStart() {
        // a take whose words are still coming is the panel's: the press opens the panel instead (one take at a time)
        if (busy || dictation != null || look != Look.DOT) return false;
        if (DotCall.PHONE.active()) return false; // the call has the microphone; the lift is the tap that ends it
        if (asking || shooting || recording != null || hold.active()) return false;
        String blocked = TodoHold.blocked(sending);
        if (blocked != null) {
            Toast.makeText(service, blocked, Toast.LENGTH_SHORT).show();
            return false; // the lift remains a normal tap; the panel still works
        }
        return hold.begin(() -> {
            UseLink link = UseLink.linked();
            if (!Mic.allowed(service)) {
                holdProblem = "Microphone not allowed. Tap the mic to enable it.";
            } else if (link == null) {
                holdProblem = UseLink.UNLINKED;
            } else {
                Dictation[] mine = new Dictation[1];
                // its end goes to the hold – or to the panel, once a cut hold handed the take over (holdCut)
                mine[0] = new Dictation(service, link, language(), takes, sound,
                        (text, problem) -> { if (holdTake == mine[0]) holdHeard(text, problem); else dictated(mine[0], text, problem); },
                        () -> { if (holdTake == mine[0]) finishHoldTake(); else if (dictation == mine[0]) finishDictation(); });
                Dictation take = mine[0];
                boolean denied = Build.VERSION.SDK_INT >= 30
                        && BubbleTyping.session().route(Build.VERSION.SDK_INT, false) == BubbleCapture.Route.DENY;
                if (denied) Toast.makeText(service, BubbleTyping.session().denied(Build.VERSION.SDK_INT).what() + " Your words are kept.", Toast.LENGTH_LONG).show();
                stopWake(); // one microphone at a time
                if (take.start()) {
                    holdTake = take;
                    dotRound.setStroke(dp(3), RED);
                    keepAwake(); // the red ring says it listens – no toast (20.12.2026)
                } else {
                    take.cancel();
                    holdProblem = "The microphone did not open.";
                }
            }
        });
    }

    /** Only a real lift takes the picture; if the recorder hit its limit, its words wait for the lift. */
    private void holdRelease() {
        hold.release(() -> {
            if (holdTake != null || (holdWords != null && !holdWords.isEmpty()) || !holdHeld.isEmpty()) holdShot = locked() ? null : captureAtSend(); // a lock screen is no page
            if (holdTake != null) finishHoldTake();
            else holdDone();
        });
    }

    private void finishHoldTake() {
        if (holdTake == null) return;
        dotRound.setStroke(dp(3), Color.WHITE);
        holdTake.finish();
    }

    private void holdHeard(String text, String problem) {
        if (holdTake == null) return;
        holdHeld = holdTake.kept();
        holdSpoken = holdTake.spoken();
        holdEnded = holdTake;
        holdTake = null;
        keepAwake();
        holdWords = text.trim();
        holdProblem = problem;
        if (hold.released()) holdDone();
    }

    /**
     * The hold ended without a lift (owner 29.11.2026: the screen went off while the finger held the dot – it must neither
     * send nor drop the recording): its take goes on as the panel's take and the panel opens, so with the screen back the
     * person ends it with the mic (the words land in the field) or Send; no screenshot was taken. A take that had already
     * ended (its limit, or the microphone went) becomes an entry of its own that waits. Called by the screen's
     * going off, the touch's cancel and – when neither came – the next touch on the dot.
     */
    private void holdCut() {
        if (!hold.active() || hold.released()) return;
        Dictation take = holdTake;
        String words = holdWords == null ? "" : holdWords;
        String problem = holdProblem;
        List<BubbleSound.Kept> voice = holdHeld;
        TodoPost said = new TodoPost();
        said.spoken(holdSpoken, words);
        Dictation ended = holdEnded;
        holdTake = null; // the take goes on: dropHold must not end it
        holdEnded = null;
        dropHold();
        if (take != null && root != null && dictation == null) {
            dictation = take;
            transcribing = take.finished(); // already ended by itself: its words are on their way
            show(Look.PANEL);
            if (transcribing) { mic.clearColorFilter(); mic.setAlpha(0.4f); } else { mic.setColorFilter(ORANGE); showWaves(take); }
            say(null); // the orange mic and its waves, or the dimmed mic, say how far it is
            return;
        }
        if (take != null) take.leave(recover); // no place for it now: it comes back into the draft
        if (!words.isEmpty() || !voice.isEmpty())
            waitAlone(company(), words, voice, said, null, 0, ended == null ? null : ended::taken, ended == null ? null : () -> ended.leave(recover), null);
        else if (ended != null) ended.taken();
        if (problem != null && root != null) say(problem);
    }

    /** The hold is over; a take it still has is left, and what was said comes back into the draft (recoverTakes). */
    private void dropHold() {
        if (holdTake != null) holdTake.leave(recover);
        if (holdEnded != null) holdEnded.leave(recover);
        if (holdShot != null) holdShot.cancel(true);
        holdTake = null;
        holdWords = null;
        holdProblem = null;
        holdShot = null;
        holdHeld = new ArrayList<>();
        holdSpoken = null;
        holdEnded = null;
        hold.reset();
        keepAwake();
        if (dotRound != null && takeShown == 0) dotRound.setStroke(0, Color.TRANSPARENT); // a recording take keeps its ring
    }

    private String language() { return SpeechLang.tag(profileLanguage, Locale.getDefault().toLanguageTag()); }

    /** The hold's take is heard: its words, the page and what nobody heard go into the outbox as one entry (put), and out. */
    private void holdDone() {
        String text = holdWords == null ? "" : holdWords;
        String problem = holdProblem;
        FutureTask<TodoPost.Shot> picture = holdShot;
        List<BubbleSound.Kept> voice = holdHeld; // what nobody heard goes along as a recording
        TodoPost said = new TodoPost(); // and so does the sound of the words
        said.spoken(holdSpoken, text);
        Dictation ended = holdEnded;
        holdShot = null; // the send now owns the image
        holdEnded = null; // and the words
        dropHold();
        if ((text.isEmpty() && voice.isEmpty()) || problem != null) {
            if (picture != null) picture.cancel(true);
            recoverHold(text, voice, ended, problem != null ? problem : "Nothing heard. Try again.", said);
            return;
        }
        if (HoldWords.unfinished(text)) { // audit 20.12.2026: a take cut mid-sentence waits instead of going out
            if (picture != null) picture.cancel(true);
            recoverHold(text, voice, ended, HoldWords.KEPT, said);
            return;
        }
        if (locked() && !BubbleLock.works(lockChoiceNow())) { // "unlock first": his words go into the field, nothing goes out
            if (picture != null) picture.cancel(true);
            recoverHold(text, voice, ended, null, said);
            askLockScreen(null, null);
            return;
        }
        busy = true;
        int epoch = draftEpoch;
        boolean wasLocked = locked(); // as the finger lifted
        String company = company();
        run(() -> {
            try {
                TodoPost.Shot page = picture == null && wasLocked ? null : requiredPicture(picture);
                Outbox.Entry entry;
                synchronized (outbox) {
                    if (closed || epoch != draftEpoch) { if (ended != null) ended.leave(recover); return; }
                    entry = put(company, text, said, page, voice, false, null, 0);
                }
                if (ended != null) ended.taken();
                main.post(() -> {
                    if (closed || epoch != draftEpoch) return;
                    busy = false; joinLater();
                    awaiting = entry.id; awaitingHold = true; waitsChanged(); sendOutbox();
                });
            } catch (Failed error) {
                main.post(() -> {
                    if (closed || epoch != draftEpoch) { if (ended != null) ended.leave(recover); return; }
                    recoverHold(text, voice, ended, error.getMessage(), said);
                });
            } catch (IOException | RuntimeException error) {
                android.util.Log.w("autark", "to-do quick send failed: " + error.getClass().getName());
                main.post(() -> {
                    if (closed || epoch != draftEpoch) { if (ended != null) ended.leave(recover); return; }
                    recoverHold(text, voice, ended, "Not sent. Check phone storage.", said);
                });
            }
        });
    }

    /** A hold that did not go out stands in the draft (waitAlone). Never launch an editor from this callback. */
    private void recoverHold(String text, List<BubbleSound.Kept> voice, Dictation ended, String note, TodoPost said) {
        busy = false;
        joinLater();
        if (!text.isEmpty() || !voice.isEmpty())
            waitAlone(company(), text, voice, said, null, 0, ended == null ? null : ended::taken, ended == null ? null : () -> ended.leave(recover), null);
        else if (ended != null) ended.taken();
        if (note == null) return; // the lock screen's question stands in its place
        if (root != null) say(note);
        Toast.makeText(service, note, Toast.LENGTH_LONG).show();
    }

    private boolean ticking; // the dot shows its tick: a called-out bubble stays for it

    private void holdSent() {
        if (dotMark == null || DotCall.PHONE.active()) return; // a call's letter stays
        dotMark.setVisibility(View.GONE);
        dotCheck.setVisibility(View.VISIBLE);
        ticking = true;
        main.postDelayed(() -> { ticking = false; if (dotMark != null) { dotCheck.setVisibility(View.GONE); dotMark.setVisibility(View.VISIBLE); } }, DONE_MS);
    }

    // ------------------------------------------------------------------ the panel

    private void addEditor(BubbleTyping window) {
        field = window.editor();
        field.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        dress(field);
        if (Build.VERSION.SDK_INT < 30) {
            field.setOnClickListener(v -> { typing = true; keepAboveKeyboard(); keyboardSeen = false; keyboardLooks = 0; watchKeyboard(); });
        }
        field.setText(draft);
        // A disabled editor may still receive an outstanding IME edit. Reject replacements,
        // including deletion, on this buffer. Programmatic setText installs a new buffer.
        field.setFilters(new android.text.InputFilter[] { (src, start, end, dest, first, last) -> {
            if (field == null || dest != field.getText()) return null; // assigning a new buffer is not typing
            if (busy) return dest.subSequence(first, last);
            if (end > start && !mayUseDraft(UseLink.linked())) return dest.subSequence(first, last);
            return null;
        } });
        field.setEnabled(!busy);
        draft = "";
        draftStart = draftCaret = -1;
        // a line more or less of text moves the panel's top, not the send button (keepSend)
        field.addTextChangedListener(new android.text.TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) { }
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) { }
            @Override public void afterTextChanged(android.text.Editable now) {
                if (field == null || field.getText() != now) return;
                touched(); // typing into the field
                keepSend(); keepDraft();
                notBack(java.util.Collections.emptyList());
            }
        });
        editorSlot.addView(field, new FrameLayout.LayoutParams(-1, -2));
    }

    /** The words' look, the same in the editor and in its stand-in over the app: nothing moves when one follows the other. */
    private void dress(TextView words) {
        words.setTextColor(Color.WHITE);
        words.setHintTextColor(Color.argb(150, 255, 255, 255));
        words.setHint(openRow == null ? "Write a task" : "Write a message");
        words.setTextSize(14);
        words.setMinLines(1);
        words.setMaxLines(4);
        words.setPadding(dp(8), dp(6), dp(8), dp(6));
        words.setBackground(null); // the composer around it is the one surface
    }

    /** The finger is on the red hang-up: it ends the call and takes nothing else of the panel. */
    private boolean hangsUp(LinearLayout view, MotionEvent event) {
        if (callIcon == null || !DotCall.PHONE.active()) return false;
        android.graphics.Rect at = new android.graphics.Rect(0, 0, callIcon.getWidth(), callIcon.getHeight());
        view.offsetDescendantRectToMyCoords(callIcon, at);
        return at.contains((int) event.getX(), (int) event.getY());
    }

    private LinearLayout makePanel() {
        LinearLayout view = new LinearLayout(service) {
            @Override public boolean dispatchTouchEvent(MotionEvent event) {
                touched();
                if (event.getActionMasked() == MotionEvent.ACTION_DOWN) { answered(); if (!hangsUp(this, event)) wakePanel = false; } // the person goes on in the panel
                if (foldingOver) return true; // on its way out: no button of it takes a second tap
                return super.dispatchTouchEvent(event);
            }
        };
        view.setOrientation(LinearLayout.VERTICAL);
        view.setPadding(dp(PAD_DP), dp(PAD_TOP_DP), dp(PAD_DP), dp(PAD_DP));
        GradientDrawable background = new GradientDrawable();
        background.setColor(PANEL_BG);
        background.setCornerRadius(dp(16));
        view.setBackground(background); // opaque, and no alpha on the panel: nothing below shows through
        cards = new BubbleCards(service); // the first "Hey Autark" and meetings soon, over everything else
        view.addView(cards, new LinearLayout.LayoutParams(-1, -2));
        // above the head: the quick area the arrow opens
        quick = new LinearLayout(service);
        quick.setOrientation(LinearLayout.VERTICAL);
        quick.setPadding(dp(4), dp(2), dp(4), dp(2));
        quick.setVisibility(View.GONE);
        LinearLayout.LayoutParams quickAt = new LinearLayout.LayoutParams(-1, -2);
        quickAt.topMargin = dp(2);
        view.addView(quick, quickAt);
        pick = new LinearLayout(service) { // the recipient's chooser (task_244tjyzf), one part above the head like the quick area
            @Override public boolean dispatchTouchEvent(android.view.MotionEvent event) {
                callTouched = SystemClock.elapsedRealtime(); // whoever scrolls here picks by hand: no call by silence (callQuiet)
                return super.dispatchTouchEvent(event);
            }
        };
        pick.setOrientation(LinearLayout.VERTICAL);
        pick.setPadding(dp(4), dp(2), dp(4), dp(2));
        pick.setVisibility(View.GONE);
        LinearLayout.LayoutParams pickAt = new LinearLayout.LayoutParams(-1, -2);
        pickAt.topMargin = dp(2);
        view.addView(pick, pickAt);
        // the head: the quick area's arrow, the settings, the recipient, call and close
        LinearLayout head = new LinearLayout(service);
        head.setOrientation(LinearLayout.HORIZONTAL);
        head.setGravity(Gravity.CENTER_VERTICAL);
        quickArrow = icon(R.id.autark_action_show_details, R.drawable.ic_todo_up, "Show details", this::toggleQuick);
        head.addView(quickArrow);
        head.addView(icon(R.id.autark_action_bubble_settings, R.drawable.ic_todo_settings, "Bubble settings", () -> toggleQuick(true)));
        // Send goes to Tasks; the separate call button has its own chat picker.
        headLabel = new TextView(service);
        headLabel.setTextColor(Color.WHITE);
        headLabel.setTextSize(13);
        headLabel.setSingleLine(true);
        headLabel.setEllipsize(TextUtils.TruncateAt.END);
        headLabel.setPadding(dp(4), dp(6), dp(4), dp(6));
        head.addView(headLabel, new LinearLayout.LayoutParams(0, -2, 1));
        callIcon = icon(R.id.autark_action_call, R.drawable.ic_todo_call, "Call", () -> { if (tooSoon()) return; if (DotCall.PHONE.active()) endCall(); else if (!aiTap()) call(); });
        callIcon.setOnLongClickListener((v) -> { if (!busy && !DotCall.PHONE.active()) togglePick(); return true; });
        // Beside Call and like it (Stanislaus, 29.12.2026: "Das ist wie ein Call"): one tap, and a small bubble listens.
        head.addView(icon(R.id.autark_action_moonwalk, R.drawable.ic_todo_moon, "Moonwalk", this::moonwalk));
        head.addView(callIcon);
        // No x (Stanislaus, 20.12.2026): the bubble itself stays in the panel, a round of its own on the panel's ground, and its
        // mark stands turned a quarter while open. It closes this small window only; the dot stays (hiding it: the red drop target).
        closeIcon = icon(new BubbleOver.Mark(service), R.id.autark_action_collapse, R.drawable.ic_stat_autark, "Collapse", () -> fold());
        GradientDrawable round = new GradientDrawable();
        round.setShape(GradientDrawable.OVAL);
        round.setColor(MARK_BG);
        round.setStroke(Math.max(1, dp(1)), MARK_RIM);
        closeIcon.setBackground(round);
        int around = (markPx - glyphPx) / 2; // the mark is as large as on the dot
        closeIcon.setPadding(around, around, around, around);
        closeIcon.setRotation(BubbleOver.TURN);
        head.addView(closeIcon);
        view.addView(head, new LinearLayout.LayoutParams(-1, -2));
        // FCMWUW6A 30.11.2026: the open panel moves too – a finger on its head or any free spot of it drags it (buttons and the field keep their touches)
        View.OnTouchListener drag = panelDrag();
        head.setOnTouchListener(drag);
        view.setOnTouchListener(drag);
        // the question whether Autark may work on the lock screen (askLockScreen)
        questionRows = new LinearLayout(service);
        questionRows.setOrientation(LinearLayout.VERTICAL);
        questionRows.setPadding(dp(4), 0, dp(4), 0);
        view.addView(questionRows, new LinearLayout.LayoutParams(-1, -2));
        renderQuestion();
        // what goes along: shots, photos, recordings, files
        stripScroll = new HorizontalScrollView(service);
        stripScroll.setHorizontalScrollBarEnabled(false);
        strip = new LinearLayout(service);
        strip.setOrientation(LinearLayout.HORIZONTAL);
        strip.setGravity(Gravity.CENTER_VERTICAL);
        stripScroll.addView(strip, new FrameLayout.LayoutParams(-2, -1));
        LinearLayout.LayoutParams stripAt = new LinearLayout.LayoutParams(-1, dp(THUMB_DP + 4));
        stripAt.bottomMargin = dp(4);
        view.addView(stripScroll, stripAt);
        // the attach menu, above the composer
        menu = makeMenu();
        LinearLayout.LayoutParams menuAt = new LinearLayout.LayoutParams(-1, -2);
        menuAt.bottomMargin = dp(4);
        view.addView(menu, menuAt);
        withoutScreenshot = quickRow("Send without screenshot", () -> {
            if (!aiTap() && withoutScreenshot.isShown()) submit(true);
        }, true);
        withoutScreenshot.setGravity(Gravity.CENTER);
        withoutScreenshot.setMinHeight(dp(48));
        withoutScreenshot.setVisibility(post.missingPage() ? View.VISIBLE : View.GONE);
        view.addView(withoutScreenshot);
        // the composer as in the app's chat: the text, and under it what goes along at the left, mic and send at the right
        LinearLayout composer = new LinearLayout(service);
        composer.setOrientation(LinearLayout.VERTICAL);
        composer.setPadding(dp(4), dp(2), dp(4), dp(2));
        GradientDrawable box = new GradientDrawable();
        box.setColor(FIELD_BG);
        box.setCornerRadius(dp(16));
        composer.setBackground(box);
        editorSlot = new FrameLayout(service);
        composer.addView(editorSlot, new LinearLayout.LayoutParams(-1, -2));
        LinearLayout input = new LinearLayout(service);
        input.setOrientation(LinearLayout.HORIZONTAL);
        input.setGravity(Gravity.BOTTOM); // the buttons keep their row under the text whatever its height (keepSend holds that row still)
        ImageView page = icon(R.id.autark_action_screenshot, R.drawable.ic_todo_screen, "Screenshot of this page", () -> { showMenu(false); shoot(); });
        if (Build.VERSION.SDK_INT < 30) page.setImageAlpha(102); // grey for good, whatever setBusy does to the button; a tap says why
        input.addView(page);
        shutter = icon(R.id.autark_action_photo, R.drawable.ic_todo_camera, "Take a photo", this::cameraTapped);
        input.addView(shutter);
        attach = icon(R.id.autark_action_attach, R.drawable.ic_todo_attach, "Attach", this::attachTapped);
        input.addView(attach);
        waves = new TakeWaves(service, ORANGE);
        input.addView(waves, new LinearLayout.LayoutParams(0, dp(ICON_DP), 1));
        mic = icon(R.id.autark_action_dictate, R.drawable.ic_todo_mic, "Dictate", this::dictate);
        input.addView(mic);
        sendIcon = icon(R.id.autark_action_send_task, R.drawable.ic_todo_send, "Send task", () -> { if (!aiTap()) submit(); });
        input.addView(sendIcon);
        composer.addView(input, new LinearLayout.LayoutParams(-1, -2));
        view.addView(composer, new LinearLayout.LayoutParams(-1, -2));
        line = new TextView(service);
        line.setTextColor(Color.argb(220, 255, 255, 255));
        line.setTextSize(11);
        line.setMaxLines(4); // a screenshot's reason with what to do about it
        LinearLayout.LayoutParams lineAt = new LinearLayout.LayoutParams(-1, -2);
        lineAt.topMargin = dp(2);
        view.addView(line, lineAt);
        renderStrip();
        say(callSaid); // a panel opened again during its call says whom it speaks with
        renderHead();
        return view;
    }

    // ------------------------------------------------------------------ the cards: the first "Hey Autark" and meetings soon

    private BubbleCards cards;
    /** The package the panel opened over (the hint is for the home screen), and when the hint showed. */
    private String openedOver = "";
    private long hintShownAt;
    private int soonRound;

    private String frontPackage() {
        UiNode front = service.getRootInActiveWindow();
        return front == null || front.getPackageName() == null ? "" : front.getPackageName().toString();
    }

    /** "Hey Autark" listens: the first time on the home screen a card says what can be said. It only lies above; the take goes on. */
    private void showHint() {
        if (cards == null || look != Look.PANEL || cards.hinting()
                || !HeyHint.due(place.getBoolean(HeyHint.SEEN, false), guarded(), openedOver, service.homePackage())) return;
        int before = panelHeight();
        cards.showHint(HeyHint.german(language()), () -> endHint(true));
        hintShownAt = SystemClock.elapsedRealtime();
        moveBy(before);
    }

    private void endHint(boolean tapped) {
        if (cards == null || !cards.hinting()) return;
        if (HeyHint.read(SystemClock.elapsedRealtime() - hintShownAt, tapped)) place.edit().putBoolean(HeyHint.SEEN, true).apply();
        int before = panelHeight();
        cards.hideHint();
        moveBy(before);
    }

    /** The open panel asks the PC what starts soon. An older PC without any of it, no link or the lock show nothing. */
    private void loadSoon() {
        int round = ++soonRound;
        UseLink link = UseLink.linked();
        if (link == null || !BubbleLock.readable(locked())) return;
        try {
            quickWork.execute(() -> {
                try {
                    List<SoonMeetings.Meeting> found = SoonMeetings.load((method, query) -> link.request(method, query, QUICK_MS), System.currentTimeMillis());
                    main.post(() -> showSoon(round, found));
                } catch (InterruptedException stop) { Thread.currentThread().interrupt(); }
                catch (Exception refused) { /* no card */ }
            });
        } catch (java.util.concurrent.RejectedExecutionException gone) { /* the button is closing */ }
    }

    private void showSoon(int round, List<SoonMeetings.Meeting> found) {
        if (round != soonRound || closed || look != Look.PANEL || cards == null || !BubbleLock.readable(locked())) return;
        int before = panelHeight();
        cards.showMeetings(found, System.currentTimeMillis(), HeyHint.german(language()), this::joinMeeting);
        moveBy(before);
    }

    /** The person's tap, nothing else, joins. */
    private void joinMeeting(SoonMeetings.Meeting meeting) {
        if (aiTap()) return;
        if (meeting.room != null) { joinRoom(meeting); return; }
        if (!UnlockThen.open(service, OutsideLink.view(service, android.net.Uri.parse(meeting.url)))) { say("No app on this phone opens that link."); return; }
        collapse();
    }

    /** An Autark meeting is its chat's call: the Call button's way there, which joins the one that runs. */
    private void joinRoom(SoonMeetings.Meeting meeting) {
        if (busy || locked()) return;
        if (DotCall.PHONE.active()) { say("A call is already running."); return; }
        if (!Mic.allowed(service)) { withMic(() -> joinMeeting(meeting)); return; }
        UseLink link = UseLink.linked();
        if (link == null || !link.reachable()) { say(UseLink.UNLINKED); return; }
        String route = PhoneRoutes.call(meeting.room);
        if (route == null) { say("This meeting cannot be joined from here."); return; }
        spokenCall = false;
        startCall(link, meeting.room, meeting.title, route, look == Look.PANEL);
    }

    /** The panel closes: a hint that was barely there comes again, and the next opening asks anew. */
    private void endCards() {
        soonRound++;
        endHint(false);
        if (cards != null) cards.hideMeetings();
    }

    // ------------------------------------------------------------------ the quick area

    /** Shows or hides one part above the head so the head stays where it was: the panel grows upwards (and stays whole). */
    private void grow(View part, boolean on) {
        if (part == null || (part.getVisibility() == View.VISIBLE) == on) return;
        if (look != Look.PANEL || params == null) { part.setVisibility(on ? View.VISIBLE : View.GONE); return; }
        int before = panelHeight();
        part.setVisibility(on ? View.VISIBLE : View.GONE);
        moveBy(before);
    }

    /** After a part above the head changed its height (it was `before`): the panel's top moves by the difference, then stays
     *  whole. With the head first (headAt) the part lies under it, and the top stays. */
    private void moveBy(int before) {
        if (look != Look.PANEL || params == null) return;
        int after = panelHeight();
        params.y = headFirst ? TodoPlace.below(params.y, after, agentFloor(), screen()[1])
                : TodoPlace.grown(params.y, before, after, agentFloor(), screen()[1]);
        if (!headFirst && yBeforeKeyboard >= 0) yBeforeKeyboard = Math.max(0, yBeforeKeyboard - (after - before));
        update();
        spotHeight = after; spotBelow = belowSend(); // the new standing place (with the head last, the send row did not move)
        if (typing) keepAboveKeyboard(); // a clamp at the top above would else leave the panel over the keyboard
    }

    /** The arrow: up while the area is closed, down while it is open. */
    private void renderArrow() {
        if (quickArrow == null || quick == null) return;
        boolean on = !showingSettings && quick.getVisibility() == View.VISIBLE;
        quickArrow.setRotation(on != headFirst ? 180f : 0f); // it points where the area opens or goes
        quickArrow.setId(on ? R.id.autark_action_hide_details : R.id.autark_action_show_details);
        quickArrow.setContentDescription(on ? "Hide details" : "Show details");
    }

    /** The arrow's tap: the area opens (and loads) or closes; the choice is kept for the next opening. */
    private void toggleQuick() { toggleQuick(false); }

    private void toggleQuick(boolean settings) {
        if (quick == null) return;
        leaveMenu();
        boolean on = quick.getVisibility() != View.VISIBLE || showingSettings != settings;
        showingSettings = on && settings;
        if (!on || settings) closeRow(); // a row is open only while the area shows it
        if (!settings) place.edit().putBoolean(QUICK_OPEN, on).apply();
        if (on) grow(pick, false); // one part at a time above the head
        grow(quick, on);
        renderArrow();
        if (showingSettings) renderQuick();
        else if (on) loadQuick();
    }

    // ------------------------------------------------------------------ the recipient (task_244tjyzf, BubbleTarget)

    /** Whether nothing is in the draft (no words, shots or files): only then does the head follow a newer target. */
    private boolean draftEmpty() {
        return (field != null ? field.length() == 0 : draft.isEmpty()) && post.bare();
    }

    /** The phone's own target for the linked company, or null. */
    private String phoneTarget(String device) {
        String key = BubbleTarget.idKey(device);
        return key == null ? null : place.getString(key, null);
    }

    /**
     * Main thread: what the head shows now (BubbleTarget.head – a draft keeps its recipient, else the phone's target, else
     * the PC's last chat once as a seed that is then kept on the phone) and its title from the PC (its own thread). The PC's
     * last chat is asked for only while the phone has no target; a late answer for another chat changes nothing.
     */
    private void refreshHead() {
        if (closed) return;
        UseLink link = UseLink.linked();
        String device = link == null ? null : link.deviceId();
        if (device != null && !device.equals(headDevice)) { headDevice = device; headId = null; headTitle = null; headGone = false; } // another company: never its recipient
        String idKey = BubbleTarget.idKey(device), nameKey = BubbleTarget.nameKey(device);
        String phone = phoneTarget(device);
        String next = BubbleTarget.head(headId, draftEmpty(), phone, null);
        if (next == null || !next.equals(headId)) { headId = next; headTitle = null; headGone = false; }
        if (headId != null && headTitle == null && headId.equals(phone)) {
            headTitle = place.getString(nameKey, null);
            // Added 2026-12-10: apps before 0.3.48 kept a nameless chat's id as its name. Remove once 0.3.50 ships.
            if (headId.equals(headTitle)) headTitle = null;
        }
        renderHead();
        if (link == null || idKey == null) return;
        boolean seed = headId == null && BubbleTarget.needsSeed(phone);
        String asked = headId;
        if (!seed && asked == null) return;
        int round = ++headRound;
        try {
            quickWork.execute(() -> {
                try {
                    String chat = seed ? BubbleChat.lastChatId(link.request("ui.state", Json.map(), QUICK_MS)) : asked;
                    if (chat == null) return;
                    Object summary = link.request("chats.get", Json.map("id", chat), QUICK_MS);
                    boolean usable = BubbleTarget.callable(chat, summary);
                    String title = BubbleTarget.name(summary);
                    if (seed) { // kept on the phone: the PC's later chats never move it (the listener shows it)
                        if (usable && phoneTarget(device) == null) place.edit().putString(idKey, chat).putString(nameKey, title).apply();
                        return;
                    }
                    main.post(() -> {
                        // kept even when the panel moved on: the app drops the name when a chat is opened, and offline it is all there is
                        if (title != null && !closed && chat.equals(phoneTarget(device))) place.edit().putString(nameKey, title).apply();
                        if (round != headRound || closed || !chat.equals(headId)) return;
                        if (title != null) headTitle = title; // a name already shown stays when none comes
                        headGone = !usable;
                        renderHead();
                    });
                } catch (UseLink.Refused refused) {
                    /* not reached: the head keeps what it knows, a send asks the PC again */
                } catch (InterruptedException stop) {
                    Thread.currentThread().interrupt();
                } catch (RuntimeException error) {
                    android.util.Log.w("autark", "bubble head failed: " + error.getClass().getName());
                }
            });
        } catch (RuntimeException shutDown) { /* the service went off */ }
    }

    private void renderHead() {
        if (headLabel == null) return;
        String to = openRow == null ? BubbleChat.destination() : BubbleChat.destination(BubbleNow.name(openRow));
        headLabel.setText(to);
        headLabel.setContentDescription(to);
        TextView words = words();
        if (words != null) words.setHint(openRow == null ? "Write a task" : "Write a message");
        if (sendIcon != null) sendIcon.setContentDescription(openRow == null ? "Send task" : "Send message");
        renderCallIcon();
    }

    /** Why a call cannot start in the selected chat yet. */
    private String headProblem() {
        return BubbleTarget.callProblem(headId, headGone);
    }

    /** The call button's chat chooser; task sends never use it. */
    private void togglePick() {
        if (pick == null) return;
        leaveMenu();
        boolean on = pick.getVisibility() != View.VISIBLE;
        if (on && !BubbleLock.readable(locked())) { say("Unlock the phone to pick a chat."); return; } // it lists names
        if (on) { closeRow(); grow(quick, false); renderArrow(); }
        grow(pick, on);
        if (on) loadPick();
    }

    private void loadPick() {
        int round = ++pickRound;
        renderPick(null, null);
        UseLink link = UseLink.linked();
        if (link == null) { renderPick(null, UseLink.UNLINKED); return; }
        try {
            quickWork.execute(() -> {
                List<String[]> rows = null;
                String problem = null;
                try {
                    rows = BubbleTarget.pickable(link.request("chats.list", Json.map("includeHidden", true), QUICK_MS)); // the rooms are left out otherwise
                } catch (UseLink.Refused refused) {
                    problem = refused.late ? ("Autark did not answer.") : refused.getMessage();
                } catch (InterruptedException stop) {
                    Thread.currentThread().interrupt();
                    return;
                } catch (RuntimeException error) {
                    problem = "Not available right now.";
                }
                List<String[]> found = rows;
                String line = problem;
                main.post(() -> { if (round == pickRound && !closed) renderPick(found, line); });
            });
        } catch (RuntimeException shutDown) { /* the service went off */ }
    }

    private void renderPick(List<String[]> rows, String problem) {
        if (pick == null) return;
        int before = pick.getVisibility() == View.VISIBLE ? panelHeight() : -1;
        pick.removeAllViews(); // no heading (Stanislaus, 20.12.2026): the rows say what they are
        if (problem != null) pick.addView(quickRow(problem, null, false));
        else if (rows == null) pick.addView(loadingRow());
        else if (rows.isEmpty()) pick.addView(quickRow("No chats yet.", null, false));
        UseLink link = UseLink.linked();
        if (link != null) pick.addView(quickRow((autoOn(link.deviceId()) ? "✓ " : "") + BubbleTarget.AUTO_ROW, this::chooseAuto, true));
        if (rows != null && problem == null && !rows.isEmpty()) pick.addView(longList(rows.size(), (i) -> {
            String id = rows.get(i)[0], title = rows.get(i)[1]; // title null: not known yet – never the id
            return quickRow((id.equals(headId) ? "✓ " : "") + (title == null ? "Chat" : title), () -> choose(id, title), true);
        }, null), new LinearLayout.LayoutParams(-1, -2));
        if (before >= 0) moveBy(before);
    }

    /** The person picked `id`: it is the phone's target from now on (the draft goes with it) and the head says so. */
    private void choose(String id, String title) {
        UseLink link = UseLink.linked();
        String device = link == null ? null : link.deviceId();
        headDevice = device;
        headId = id;
        headTitle = title;
        headGone = false;
        keepDraft(); // the draft keeps this recipient after a restart too
        String idKey = BubbleTarget.idKey(device);
        boolean now = callTake != null; // tapped while Call listens: this call goes there, Auto stays as it was
        if (idKey != null) place.edit().putString(idKey, id).putString(BubbleTarget.nameKey(device), title).putBoolean(BubbleTarget.autoKey(device), now && autoOn(device)).apply(); // a chosen chat: Call always rings it
        grow(pick, false);
        renderHead();
        say(null);
        if (now) { leaveCallTake(); autoOnce = true; call(); }
    }

    /** The chooser's Auto row: Call goes where the spoken words say (BubbleTarget, Auto call). */
    private void chooseAuto() {
        UseLink link = UseLink.linked();
        String key = link == null ? null : BubbleTarget.autoKey(link.deviceId());
        if (key != null) place.edit().putBoolean(key, true).apply();
        if (callTake == null) grow(pick, false); // while Call listens the chooser stays: the words pick
        else loadPick(); // its ✓ moves to Auto
        say(null);
    }

    /**
     * What is up now, from the PC (its own thread, so a slow PC never holds a send). An open row reads its new lines instead.
     * While locked nothing shows and a row closes – whoever holds a locked phone learns nothing from it, not even how much is up.
     */
    private void loadQuick() {
        if (quick == null || showingSettings || quick.getVisibility() != View.VISIBLE) return;
        boolean readable = BubbleLock.readable(locked());
        quickReadable = readable;
        if (readable && openRow != null) { loadLines(); return; }
        closeRow();
        quickRows = null;
        listScroll = null;
        listing = NOW;
        allRows = null;
        loadRows();
    }

    /**
     * The rows: tasks.now, and after it the AI's order (rankRows). A PC from before it and a colleague's phone get the chats with
     * important unread lines (BubbleQuick: chats.list, and while unlocked messages.list of the few). Rows that stand stay until
     * the new ones are there; an older round's late answer changes nothing.
     */
    private void loadRows() {
        if (quick == null) return;
        int round = ++quickRound;
        boolean readable = quickReadable;
        quickProblem = null;
        renderQuick();
        if (!readable) return;
        UseLink link = UseLink.linked();
        if (link == null) { quickProblem = UseLink.UNLINKED; renderQuick(); return; }
        quickPlace = link.origin(); // even a first request in flight has an owner
        try {
            quickWork.execute(() -> {
                List<BubbleNow.Row> rows = new ArrayList<>();
                int count;
                boolean ranks = false, owner = true;
                String problem = null;
                try {
                    try {
                        Object answer = link.request("tasks.now", Json.map(), QUICK_MS);
                        rows.addAll(BubbleNow.rows(answer));
                        count = BubbleNow.up(rows).size();
                        ranks = rows.size() > 1 && !BubbleNow.ranked(answer);
                    } catch (UseLink.Refused refused) {
                        if (refused.late || !BubbleNow.older(refused.code)) throw refused;
                        owner = false;
                        Object list = link.request("chats.list", Json.map(), QUICK_MS);
                        count = BubbleQuick.count(list);
                        if (readable) {
                            for (BubbleQuick.Chat chat : BubbleQuick.chats(list)) {
                                Object messages = null;
                                try { messages = link.request("messages.list", BubbleNow.target(Json.map("conversationId", chat.id, "limit", BubbleQuick.PAGE), chat.chatRef), QUICK_MS); }
                                catch (UseLink.Refused unread) { /* its preview stands in */ }
                                rows.add(BubbleNow.Row.chat(chat.id, chat.title, BubbleQuick.words(chat, BubbleQuick.newest(messages)), chat.important, chat.chatRef, chat.roomPublished));
                            }
                        }
                    }
                } catch (UseLink.Refused refused) {
                    count = 0;
                    problem = refused.late ? ("Autark did not answer.") : refused.getMessage();
                } catch (InterruptedException stop) {
                    Thread.currentThread().interrupt();
                    return;
                } catch (RuntimeException error) {
                    android.util.Log.w("autark", "quick area failed: " + error.getClass().getName());
                    count = 0;
                    problem = "Not available right now.";
                }
                int found = count;
                boolean unranked = ranks, todos = owner;
                String line = problem;
                main.post(() -> {
                    if (round != quickRound || closed) return;
                    if (locked() || !link.origin().equals(company())) return;
                    if (quickRows != null) movedAt = SystemClock.elapsedRealtime();
                    quickCount = found;
                    todosHere = todos;
                    quickProblem = line;
                    quickRows = line != null ? null : readable ? rows : new ArrayList<>();
                    renderQuick();
                    if (readable && unranked && line == null) rankRows(link, round);
                });
            });
        } catch (RuntimeException shutDown) { /* the service went off */ }
    }

    /** The AI's order of the same rows, and which of the news can wait (tasks.now with rank): shown only while nobody touched the list. */
    private void rankRows(UseLink link, int round) {
        try {
            rankWork.execute(() -> {
                if (round != quickRound) return;
                Object answer;
                try { answer = link.request("tasks.now", Json.map("rank", true), RANK_MS); }
                catch (UseLink.Refused | RuntimeException unranked) { return; } // the rule's order stays
                catch (InterruptedException stop) { Thread.currentThread().interrupt(); return; }
                main.post(() -> {
                    if (closed || round != quickRound || !quickReadable || showingSettings || openRow != null || !BubbleNow.ranked(answer)) return;
                    if (locked() || !link.origin().equals(company())) return;
                    if (listScroll != null && (listScroll.touched || listScroll.place() != 0)) return;
                    quickRows = BubbleNow.rows(answer);
                    quickCount = BubbleNow.up(quickRows).size();
                    movedAt = SystemClock.elapsedRealtime();
                    renderQuick();
                });
            });
        } catch (RuntimeException shutDown) { /* the service went off */ }
    }

    /** What the quick area lists: what is up now, or – behind the two words under it – every open to-do or every chat, read ones too. */
    private static final int NOW = 0, TODOS = 1, CHATS = 2;
    private int listing = NOW;
    /** The rows of TODOS or CHATS; null while they load. */
    private List<BubbleNow.Row> allRows;
    /** The to-dos are this phone's to see (tasks.now answered): a colleague's phone has only the chats. */
    private boolean todosHere;

    private void showAll(int which) {
        if (busy || !BubbleLock.readable(locked())) return;
        listing = which;
        allRows = null;
        listScroll = null;
        loadAll();
    }

    private void backToNow() {
        listing = NOW;
        allRows = null;
        listScroll = null;
        loadRows();
    }

    private void reload() { if (listing == NOW) loadRows(); else loadAll(); }

    /** The way to the PC changed: a list that could not be read is read once more. Only the way asks for it, never a failed look. */
    private void cameBack() {
        UseLink link = UseLink.linked();
        boolean open = !closed && quick != null && quick.getVisibility() == View.VISIBLE && !showingSettings && BubbleLock.readable(locked());
        if (BubbleNow.again(quickProblem, link != null && link.reachable(), open, openRow != null)) reload();
    }

    private void loadAll() {
        if (quick == null) return;
        int round = ++quickRound;
        boolean chats = listing == CHATS;
        quickProblem = null;
        renderQuick();
        UseLink link = UseLink.linked();
        if (link == null) { quickProblem = UseLink.UNLINKED; renderQuick(); return; }
        quickPlace = link.origin(); // even a first request in flight has an owner
        try {
            quickWork.execute(() -> {
                List<BubbleNow.Row> rows = null;
                String problem = null;
                try {
                    rows = chats ? BubbleNow.chats(link.request("chats.list", Json.map(), QUICK_MS)) : allTodos(link);
                } catch (UseLink.Refused refused) {
                    problem = refused.late ? ("Autark did not answer.") : refused.getMessage();
                } catch (InterruptedException stop) {
                    Thread.currentThread().interrupt();
                    return;
                } catch (RuntimeException error) {
                    android.util.Log.w("autark", "full list failed: " + error.getClass().getName());
                    problem = "Not available right now.";
                }
                List<BubbleNow.Row> found = rows;
                String line = problem;
                main.post(() -> {
                    if (round != quickRound || closed) return;
                    if (locked() || !link.origin().equals(company())) return;
                    if (allRows != null) movedAt = SystemClock.elapsedRealtime();
                    quickProblem = line;
                    if (found != null) allRows = found;
                    renderQuick();
                });
            });
        } catch (RuntimeException shutDown) { /* the service went off */ }
    }

    /** Every open to-do; a PC from before that list has those that are up. */
    private static List<BubbleNow.Row> allTodos(UseLink link) throws UseLink.Refused, InterruptedException {
        try { return BubbleNow.todos(BubbleNow.rows(link.request("tasks.now", Json.map("all", true), QUICK_MS), BubbleNow.ALL)); }
        catch (UseLink.Refused refused) {
            if (refused.late) throw refused;
            return BubbleNow.todos(BubbleNow.rows(link.request("tasks.now", Json.map(), QUICK_MS)));
        }
    }

    private boolean settled() { return SystemClock.elapsedRealtime() - movedAt >= SETTLE_MS; }

    /** A tap on a row: it opens right here, and from now on Send writes into it. */
    private void enter(BubbleNow.Row row) {
        if (busy || !settled() || !BubbleLock.readable(locked())) return;
        if (!row.needsRoom()) { enter(row, quickPlace); return; }
        String place = quickPlace;
        if (!company().equals(place)) return;
        int choice = ++rowChoice;
        String before = currentText();
        say("Opening the room …");
        run(() -> {
            BubbleNow.Row room = roomFor(row, place);
            main.post(() -> {
                if (closed || choice != rowChoice || busy || locked() || look != Look.PANEL || !place.equals(company())
                        || showingSettings || !before.equals(currentText())) return;
                if (room.needsRoom()) { say("Could not open this room. Refresh the list."); return; }
                say(null);
                enter(room, place);
            });
        });
    }

    /** Resolve a new task room on the worker, before writing the entry. No reference on failure:
     *  a spoken line then stays on the phone as not sent, with its words and original title. */
    private BubbleNow.Row roomFor(BubbleNow.Row row, String place) {
        if (row == null || !row.needsRoom()) return row;
        UseLink link = UseLink.linked();
        if (link == null || !link.origin().equals(place)) return row;
        try {
            UseLink.Pinned pinned = link.pinned();
            Object info = pinned.request("session.info", Json.map(), QUICK_MS);
            if (!(info instanceof Map) || !Boolean.TRUE.equals(((Map<?, ?>) info).get("taskRefs"))) return row;
            BubbleNow.Row room = row.room(pinned.request("chats.thread",
                    Json.map("taskId", row.id, "taskCreatedAt", row.taskCreatedAt), QUICK_MS));
            if (room != null) return room;
        } catch (UseLink.Refused | RuntimeException unavailable) { /* keep the original */ }
        catch (InterruptedException stop) { Thread.currentThread().interrupt(); }
        return row;
    }

    private int rowChoice;

    private void enter(BubbleNow.Row row, String origin) {
        if (locked() || !company().equals(origin)) return;
        micDraft = null;
        rowChoice++;
        quickRound++; // Return to draft and picker resume need not have run loadQuick()
        quickReadable = true;
        quickPlace = origin;
        openRow = row;
        openPlace = origin;
        renderStrip();
        openLines = null;
        openProblem = null;
        openScroll = null;
        seenLine = null;
        names.values().removeIf(String::isEmpty);
        renderQuick();
        renderHead();
        loadLines();
    }

    /** No row is open any more: Send makes tasks again. */
    private void closeRow() {
        if (openRow == null) return;
        rowChoice++;
        dropRow();
        renderStrip();
        renderHead();
    }

    private void dropRow() {
        if (openRow != null) micDraft = null;
        openRow = null;
        openPlace = null;
        openLines = null;
        openProblem = null;
        openScroll = null;
        seenLine = null;
        openRound++;
        main.removeCallbacks(linesAgain);
    }

    private void backToRows() {
        closeRow();
        if (listScroll != null) listScroll.touched = false;
        reload();
    }

    /** The open row's newest lines, again every LINES_MS while it is open. */
    private void loadLines() {
        main.removeCallbacks(linesAgain);
        BubbleNow.Row row = openRow;
        if (closed || row == null) return;
        if (!BubbleLock.readable(locked())) { loadQuick(); return; } // locked meanwhile: it closes
        if (row.chatRef == null) { openProblem = "Chat not verified. Refresh the list."; renderQuick(); return; }
        UseLink link = UseLink.linked();
        if (link == null || !link.origin().equals(openPlace)) { // it goes on once the link stands again
            if (!UseLink.UNLINKED.equals(openProblem)) { openProblem = UseLink.UNLINKED; renderQuick(); }
            main.postDelayed(linesAgain, LINES_MS);
            return;
        }
        int round = ++openRound;
        try {
            quickWork.execute(() -> {
                List<BubbleNow.Line> lines = null;
                String problem = null;
                try {
                    lines = BubbleNow.lines(link.request("messages.list", BubbleNow.target(Json.map("conversationId", row.id, "limit", BubbleNow.PAGE), row.chatRef), QUICK_MS));
                    for (BubbleNow.Line line : lines) {
                        if (line.author == null) continue;
                        String key = link.origin() + "\n" + line.author;
                        if (names.containsKey(key)) continue;
                        String name = agentName(link, line.author);
                        names.put(key, name == null ? "" : name);
                    }
                } catch (UseLink.Refused refused) {
                    if (row.task && "not_found".equals(refused.code)) lines = new ArrayList<>(); // no line yet: the first one makes its room
                    else problem = refused.late ? ("Autark did not answer.") : refused.getMessage();
                } catch (InterruptedException stop) {
                    Thread.currentThread().interrupt();
                    return;
                } catch (RuntimeException error) {
                    android.util.Log.w("autark", "open row failed: " + error.getClass().getName());
                    problem = "Not available right now.";
                }
                List<BubbleNow.Line> found = lines;
                String why = problem;
                main.post(() -> {
                    if (closed || round != openRound || openRow == null) return;
                    if (!link.origin().equals(company())) { sync(); return; }
                    if (!BubbleLock.readable(locked())) { loadQuick(); return; }
                    boolean same = Objects.equals(why, openProblem) && (found == null || BubbleNow.same(found, openLines));
                    openProblem = why;
                    if (found != null) openLines = found; // an answer that did not come leaves the lines standing
                    if (!same) renderQuick();
                    markSeen(link);
                    main.postDelayed(linesAgain, LINES_MS);
                });
            });
        } catch (RuntimeException shutDown) { /* the service went off */ }
    }

    /** The open row's lines count as read, as in the app: shown on an unlocked phone. */
    private void markSeen(UseLink link) {
        if (openLines == null || openLines.isEmpty() || !BubbleLock.readable(locked())) return;
        String ref = openRow.chatRef;
        String chat = openRow.id, last = openLines.get(openLines.size() - 1).id;
        if (last.isEmpty() || last.equals(seenLine)) return;
        seenLine = last;
        try {
            quickWork.execute(() -> {
                try { link.request("chats.markRead", BubbleNow.target(Json.map("id", chat, "messageId", last), ref), QUICK_MS); }
                catch (UseLink.Refused | RuntimeException unread) { /* it stays unread */ }
                catch (InterruptedException stop) { Thread.currentThread().interrupt(); }
            });
        } catch (RuntimeException shutDown) { /* the service went off */ }
    }

    /** Done on a to-do, from the list or from the open row. The person's tap only. */
    private void finish(BubbleNow.Row row) {
        if (busy || !settled() || aiTap() || !BubbleLock.readable(locked())) return;
        UseLink link = UseLink.linked();
        if (link == null || !link.origin().equals(quickPlace)) return;
        try {
            quickWork.execute(() -> {
                String problem = null;
                try { link.request("tasks.finish", Json.map("id", row.id, "status", "done"), QUICK_MS); }
                catch (UseLink.Refused refused) { problem = refused.late ? ("Autark did not answer.") : refused.getMessage(); }
                catch (InterruptedException stop) { Thread.currentThread().interrupt(); return; }
                catch (RuntimeException error) { problem = "Not available right now."; }
                String why = problem;
                main.post(() -> {
                    if (closed || look != Look.PANEL) return;
                    if (why != null) { say("Not done. " + why); return; }
                    brief("✓ Done.");
                    if (openRow == row) closeRow();
                    reload();
                });
            });
        } catch (RuntimeException shutDown) { /* the service went off */ }
    }

    /** The lock-screen choice changed while the area is open: its row says the new one. */
    private void renderQuickLater() { if (quick != null && quick.getVisibility() == View.VISIBLE) renderQuick(); }

    /** The quick area: what is up now (or how much, while locked) and Tasks; an opened row; or the bubble's settings. */
    private void renderQuick() {
        if (quick == null) return;
        int before = quick.getVisibility() == View.VISIBLE ? panelHeight() : -1;
        quick.removeAllViews();
        if (showingSettings) renderSettings();
        else if (openRow != null) renderOpen();
        else if (listing != NOW) renderAll();
        else renderNow();
        if (before >= 0) moveBy(before);
    }

    /** Stanislaus, 20.12.2026: a small overview of what matters now (tasks.now, ranked by the PC's cheap model, its rules
     *  without one) – no heading, no way into the app; a tap opens a row here to read and answer. Only what matters: the rest
     *  is behind the two words under it. */
    private void renderNow() {
        if (!quickReadable) return;
        List<BubbleNow.Row> up = quickRows == null ? null : BubbleNow.up(quickRows);
        if (quickProblem != null) {
            quick.addView(quickRow(quickProblem, null, false));
        } else if (up == null) {
            quick.addView(loadingRow());
        } else if (up.isEmpty()) {
            quick.addView(quickRow(BubbleNow.NOTHING, null, false));
            listScroll = null;
        } else {
            long now = System.currentTimeMillis();
            listScroll = shortList(up.size(), (i) -> nowRow(up.get(i), now), listScroll);
            quick.addView(listScroll, new LinearLayout.LayoutParams(-1, -2));
        }
        if (up == null) return;
        LinearLayout doors = new LinearLayout(service);
        doors.setOrientation(LinearLayout.HORIZONTAL);
        if (todosHere) doors.addView(door("To-dos", TODOS));
        doors.addView(door(BubbleNow.chatsWord(quickRows), CHATS));
        quick.addView(doors, new LinearLayout.LayoutParams(-1, -2));
    }

    private View door(String text, int which) {
        TextView view = quickButton(text, which == CHATS ? "All chats" : "All to-dos", () -> showAll(which));
        view.setPadding(dp(4), dp(8), dp(20), dp(8));
        return view;
    }

    /** Every open to-do or every chat: the way back, then the rows, drawn as the finger comes to them. */
    private void renderAll() {
        TextView back = quickRow(listing == CHATS ? "‹ Chats" : "‹ To-dos", this::backToNow, true);
        back.setContentDescription("Back to the list");
        quick.addView(back);
        List<BubbleNow.Row> all = allRows;
        if (quickProblem != null) { quick.addView(quickRow(quickProblem, null, false)); return; }
        if (all == null) { quick.addView(loadingRow()); return; }
        if (all.isEmpty()) { quick.addView(quickRow(listing == CHATS ? "No chats yet." : "No open to-dos.", null, false)); return; }
        long now = System.currentTimeMillis();
        listScroll = longList(all.size(), (i) -> nowRow(all.get(i), now), listScroll);
        quick.addView(listScroll, new LinearLayout.LayoutParams(-1, -2));
    }

    /** `count` rows in one scroll box, at the place `before` was at. */
    private RowScroll longList(int count, java.util.function.IntFunction<View> row, RowScroll before) {
        return rowList(count, row, before, rowsHeight());
    }

    /** What stands there unasked, the overview and the kept messages, takes less of the screen than a list asked for. */
    private RowScroll shortList(int count, java.util.function.IntFunction<View> row, RowScroll before) {
        return rowList(count, row, before, Math.min(dp(132), screen()[1] / 5));
    }

    private RowScroll rowList(int count, java.util.function.IntFunction<View> row, RowScroll before, int max) {
        RowScroll list = new RowScroll(service, column(), max, before == null ? 0 : before.place());
        list.touched = before != null && before.touched;
        list.fill(count, before == null ? 0 : before.drawn(), row);
        return list;
    }

    /** One thing that is up: a tap opens it here, Done ends a to-do without opening it. */
    private View nowRow(BubbleNow.Row row, long now) {
        ZoneId zone = ZoneId.systemDefault();
        View words = message(listing == NOW ? BubbleNow.top(row, now, zone) : BubbleNow.topInList(row, now, zone), BubbleNow.body(row),
                ROW_LINES, () -> enter(row));
        if (!row.tick) return words;
        LinearLayout line = new LinearLayout(service);
        line.setOrientation(LinearLayout.HORIZONTAL);
        line.setGravity(Gravity.CENTER_VERTICAL);
        line.addView(words, new LinearLayout.LayoutParams(0, -2, 1));
        line.addView(quickButton("Done", "Done: " + BubbleNow.name(row), () -> finish(row)));
        return line;
    }

    /** The opened row: back and Done; then its newest lines, the last one in sight – read and answered here, never in the app. */
    private void renderOpen() {
        BubbleNow.Row row = openRow;
        LinearLayout head = new LinearLayout(service);
        head.setOrientation(LinearLayout.HORIZONTAL);
        head.setGravity(Gravity.CENTER_VERTICAL);
        TextView back = quickRow("‹ " + BubbleNow.name(row), this::backToRows, true);
        back.setContentDescription("Back to the list");
        head.addView(back, new LinearLayout.LayoutParams(0, -2, 1));
        if (row.tick) head.addView(quickButton("Done", "Done: " + BubbleNow.name(row), () -> finish(row)));
        quick.addView(head, new LinearLayout.LayoutParams(-1, -2));
        LinearLayout talk = column();
        boolean lines = openLines != null && !openLines.isEmpty();
        // a chat nobody wrote in yet has nothing below its name: the name again would look like a line
        if (row.task || (openLines != null && !lines && !BubbleNow.body(row).isEmpty())) {
            talk.addView(message(BubbleNow.top(row, System.currentTimeMillis(), ZoneId.systemDefault()), BubbleNow.body(row), Integer.MAX_VALUE, null));
        }
        if (lines) for (BubbleNow.Line line : openLines) talk.addView(message(author(row, line), line.text, Integer.MAX_VALUE, null));
        if (openProblem != null) talk.addView(quickRow(openProblem, null, false));
        else if (openLines == null) talk.addView(loadingRow());
        boolean follow = openScroll == null || !openScroll.lines || !openScroll.canScrollVertically(1);
        openScroll = new RowScroll(service, talk, rowsHeight(), !lines ? 0 : follow ? RowScroll.END : openScroll.place());
        openScroll.lines = lines;
        quick.addView(openScroll, new LinearLayout.LayoutParams(-1, -2));
    }

    private String author(BubbleNow.Row row, BubbleNow.Line line) {
        if (line.author == null) return "You";
        String name = names.get(openPlace + "\n" + line.author);
        return name != null && !name.isEmpty() ? name : row.task ? "Colleague" : BubbleNow.name(row);
    }

    private LinearLayout column() {
        LinearLayout view = new LinearLayout(service);
        view.setOrientation(LinearLayout.VERTICAL);
        return view;
    }

    /** How high the list and an opened row grow before they scroll: the line to write in and the keyboard need the rest. */
    private int rowsHeight() { return Math.min(dp(240), screen()[1] * 3 / 10); }

    /** The quick area's scroll box: at most `max` high, at its place from the first frame on. */
    private static final class RowScroll extends ScrollView {
        /** `at`: at the bottom. */
        static final int END = -1;
        private final int max;
        private final int at;
        private boolean placed;
        /** A finger was on it. */
        boolean touched;
        /** It shows an opened row's lines. */
        boolean lines;
        /** A long list draws PART rows, and PART more each time the finger nears its end. */
        private static final int PART = 30;
        private java.util.function.IntFunction<View> row;
        private int count;
        private boolean growing;

        RowScroll(android.content.Context context, View content, int max, int at) {
            super(context);
            this.max = max;
            this.at = at;
            addView(content, new FrameLayout.LayoutParams(-1, -2));
        }

        int place() { return placed ? getScrollY() : at; }

        void fill(int count, int first, java.util.function.IntFunction<View> row) {
            this.count = count;
            this.row = row;
            draw(Math.max(PART, first));
        }

        int drawn() { return ((LinearLayout) getChildAt(0)).getChildCount(); }

        private void draw(int more) {
            growing = false;
            LinearLayout list = (LinearLayout) getChildAt(0);
            for (int i = drawn(), end = Math.min(count, i + more); i < end; i++) list.addView(row.apply(i));
        }

        @Override protected void onScrollChanged(int left, int top, int oldLeft, int oldTop) {
            super.onScrollChanged(left, top, oldLeft, oldTop);
            if (growing || row == null || drawn() >= count || getChildAt(0).getHeight() - getHeight() - top > getHeight()) return;
            growing = true;
            post(() -> draw(PART));
        }

        @Override protected void onMeasure(int width, int height) {
            super.onMeasure(width, View.MeasureSpec.makeMeasureSpec(max, View.MeasureSpec.AT_MOST));
        }

        @Override protected void onLayout(boolean changed, int left, int top, int right, int bottom) {
            super.onLayout(changed, left, top, right, bottom);
            if (placed) return;
            placed = true;
            scrollTo(0, at == END ? Math.max(0, getChildAt(0).getHeight() - getHeight()) : at);
        }

        @Override public boolean dispatchTouchEvent(MotionEvent event) {
            touched = true;
            return super.dispatchTouchEvent(event);
        }
    }

    /** The settings: no heading, and no "Hide bubble" row – the dot dropped on the red x hides it (the owner, 20.12.2026). */
    private void renderSettings() {
        TextView lockRow = quickRow(BubbleLock.row(lockChoiceNow()), this::cycleLock, true);
        lockRow.setFilterTouchesWhenObscured(true);
        quick.addView(lockRow);
        // 28.11.2026 "Include phone audio": a tap switches it; where Android cannot, the row only says so (greyed)
        if (PhoneAudio.available()) quick.addView(quickRow(PhoneAudioText.row(PhoneAudio.on(service)), this::togglePhoneAudio, true));
        else quick.addView(quickRow(PhoneAudioText.row(false), null, false));
        if (!Hotword.available(service)) return;
        quick.addView(quickRow(Hotword.row(service), this::toggleHotword, true));
        if (!Hotword.ready(service) || !Hotword.locked(service)) return; // it does not listen with the screen off anyway
        quick.addView(quickRow("Sleeps after 30 minutes idle", null, false));
        quick.addView(quickRow("Turn the screen on to resume", null, false));
    }

    /** The "Hey Autark" row: on or off, on the locked phone too (the owner, 24.12.2026: somebody else doing it does no harm). On
     *  without the microphone right, Android asks for it, and it can do that only on the unlocked phone. */
    private void toggleHotword() {
        if (locked() && !Mic.allowed(service)) { say(UNLOCK); return; }
        boolean ask = Hotword.toggle(service);
        switched();
        if (!ask) return; // no explaining sentence (the owner, 20.12.2026)
        withMic(() -> {
            try { Hotword.follow(service); } catch (RuntimeException refused) { /* the app's next front sets it */ }
        });
    }

    private static final String UNLOCK = "Unlock the phone to change this.";

    /** A row of the settings did change: it shows so, and the refusal of a tap before it is not left standing under it. */
    private void switched() {
        renderQuick();
        BubblePull.changed(service); // refresh the link to Hey Autark in Settings
        if (line != null && UNLOCK.contentEquals(line.getText())) say(null);
    }

    /** Does `then` with the microphone. Without the right Android asks for it over the app below, and the bubble goes on where
     *  the tap was (Stanislaus, 20.12.2026: it never opens the Autark app for that). */
    private void withMic(Runnable then) {
        if (Mic.allowed(service)) { then.run(); return; }
        int epoch = draftEpoch;
        collapse();
        BubblePick.microphone(service, dp(THUMB_DP), (none, problem) -> {
            if (closed || root == null) return;
            if (look != Look.PANEL) show(Look.PANEL);
            if (problem != null) say(problem);
            else if (epoch == draftEpoch && Mic.allowed(service)) main.post(then);
        });
    }

    /** The phone-audio row: on or off for the next dictation take (the app's Settings show the same switch), on the locked phone too. */
    private void togglePhoneAudio() {
        boolean on = !PhoneAudio.on(service);
        PhoneAudio.set(service, on);
        switched(); // no explaining sentence (the owner, 20.12.2026); the app's Settings say what it means
    }

    /** One message as the app's chat shows it: the name small above, the words below it in at most `lines` lines, no box around. */
    private View message(String title, String words, int lines, Runnable action) {
        LinearLayout row = new LinearLayout(service);
        row.setOrientation(LinearLayout.VERTICAL);
        row.setPadding(dp(4), dp(6), dp(4), dp(6));
        if (!title.isEmpty()) {
            TextView name = new TextView(service);
            name.setText(title);
            name.setTextColor(Color.argb(170, 255, 255, 255));
            name.setTextSize(11);
            name.setSingleLine(true);
            name.setEllipsize(TextUtils.TruncateAt.END);
            row.addView(name, new LinearLayout.LayoutParams(-1, -2));
        }
        if (!words.isEmpty()) {
            TextView text = new TextView(service);
            text.setText(words);
            text.setTextColor(Color.WHITE);
            text.setTextSize(13);
            text.setMaxLines(lines);
            text.setEllipsize(TextUtils.TruncateAt.END);
            row.addView(text, new LinearLayout.LayoutParams(-1, -2));
        }
        if (action != null) row.setOnClickListener((v) -> action.run());
        return row;
    }

    private TextView quickHeading(String text) {
        TextView view = new TextView(service);
        view.setText(text);
        view.setTextColor(Color.argb(170, 255, 255, 255));
        view.setTextSize(10);
        view.setAllCaps(true);
        view.setPadding(dp(4), dp(2), dp(4), 0);
        return view;
    }

    /** One line of the quick area: single line, cut at the end; a tap does `action` (none: plain text). */
    private TextView quickRow(String text, Runnable action, boolean strong) {
        TextView view = new TextView(service);
        view.setText(text);
        view.setTextColor(action == null ? Color.argb(200, 255, 255, 255) : Color.WHITE);
        view.setTextSize(strong ? 13 : 12);
        view.setSingleLine(true);
        view.setEllipsize(TextUtils.TruncateAt.END);
        view.setPadding(dp(4), dp(6), dp(4), dp(6));
        if (action != null) view.setOnClickListener((v) -> { if (!busy) action.run(); });
        view.setLayoutParams(new LinearLayout.LayoutParams(-1, -2));
        return view;
    }

    /** The place of rows that are still being fetched: Autark's loader where the first row's words begin. */
    private View loadingRow() {
        AutarkLoader mark = new AutarkLoader(service, Color.WHITE);
        LinearLayout.LayoutParams at = new LinearLayout.LayoutParams(dp(20), dp(20)); // with its margins as high as a row of words
        at.setMargins(dp(4), dp(4), 0, dp(4));
        mark.setLayoutParams(at);
        return mark;
    }

    /** A word to tap at the end of a row (Done, Open); `says` for who cannot see it. */
    private TextView quickButton(String text, String says, Runnable action) {
        TextView view = quickRow(text, action, true);
        view.setContentDescription(says);
        view.setPadding(dp(10), dp(8), dp(8), dp(8));
        view.setLayoutParams(new LinearLayout.LayoutParams(-2, -2));
        return view;
    }

    /** A row that leads somewhere (Tasks, the lock-screen choice): its words cut at the end, the › its own view, always shown. */
    private LinearLayout quickLink(String text, Runnable action) {
        LinearLayout row = new LinearLayout(service);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        TextView words = quickRow(text, null, true);
        words.setTextColor(Color.WHITE);
        row.addView(words, new LinearLayout.LayoutParams(0, -2, 1));
        TextView more = quickRow("›", null, true);
        more.setTextColor(Color.WHITE);
        row.addView(more, new LinearLayout.LayoutParams(-2, -2));
        row.setContentDescription(text);
        row.setOnClickListener((v) -> { if (!busy) action.run(); });
        row.setLayoutParams(new LinearLayout.LayoutParams(-1, -2));
        return row;
    }

    /** A place of the app (a chat, Tasks): the panel folds to the dot and the app opens there – on the lock screen after the
     *  person unlocked (UnlockThen, the one way out of the bubble into an app). */
    private void openRoute(String route) {
        boolean wasLocked = locked();
        collapse();
        if (!UnlockThen.open(service, new Intent(service, MainActivity.class).putExtra(PhoneRoutes.EXTRA, route))) {
            say("The app did not open.");
            return;
        }
        if (wasLocked) Toast.makeText(service, "Unlock the phone – Autark is open there then.", Toast.LENGTH_SHORT).show();
    }

    /** The lock-screen row: the other choice in place (Works, Unlock first) – unlocked only; the change listener follows. */
    private void cycleLock() {
        if (locked()) { say(UNLOCK); return; }
        // The same owner check as the former Save button, now on the row itself.
        if (keyguard == null || service.agentHolds() || BubbleTyping.aiTouched(2_000)) return;
        BubbleSettings.choose(place, BubbleLock.next(lockChoiceNow()));
        forgetQuestion(); // the row answered it
        switched(); // the row shows the new choice; no explaining sentence (the owner, 20.12.2026)
    }

    private ImageView icon(int actionId, int drawable, String says, Runnable action) { return icon(new ImageView(service), actionId, drawable, says, action); }

    private <T extends ImageView> T icon(T view, int actionId, int drawable, String says, Runnable action) {
        view.setId(actionId);
        view.setImageResource(drawable);
        view.setContentDescription(says);
        view.setScaleType(ImageView.ScaleType.CENTER_INSIDE);
        view.setPadding(dp(7), dp(7), dp(7), dp(7));
        view.setOnClickListener((v) -> action.run());
        view.setLayoutParams(new LinearLayout.LayoutParams(dp(ICON_DP), dp(ICON_DP)));
        buttons.add(view);
        return view;
    }

    // ------------------------------------------------------------------ the attach menu

    /**
     * Stanislaus, 20./22.12.2026 ("Büroklammer: Bilder aus Zwischenablage und Galerie … oder als Dateien … so muss ich nicht
     * die App wechseln"): on top the shelf (BubbleShelf) with every picture and video, the clipboard's first, or with the
     * phone's files – a tap takes one along where it is, a second tap leaves it; under it Pictures, Files, Audio and Paste as
     * icons, no words. Hidden until the paperclip opens it; what stands open above the head makes room meanwhile.
     */
    private LinearLayout makeMenu() {
        LinearLayout box = new LinearLayout(service);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(2), dp(2), dp(2), dp(2));
        shelf = new BubbleShelf(service, Math.min(dp(230), screen()[1] * 35 / 100), shelfHands());
        box.addView(shelf, new LinearLayout.LayoutParams(-1, -2));
        LinearLayout row = new LinearLayout(service);
        row.setOrientation(LinearLayout.HORIZONTAL);
        pictures = menuItem(R.id.autark_action_pictures, R.drawable.ic_todo_gallery, "Photos and videos", () -> fillShelf(BubbleShelf.PICTURES));
        files = menuItem(R.id.autark_action_file, R.drawable.ic_todo_file, "Attach a file from the phone", this::showFiles);
        row.addView(pictures, new LinearLayout.LayoutParams(0, dp(ICON_DP), 1));
        row.addView(files, new LinearLayout.LayoutParams(0, dp(ICON_DP), 1));
        row.addView(menuItem(R.id.autark_action_audio, R.drawable.ic_todo_audio, "Record audio to send", () -> { showMenu(false); recordAudio(); }), new LinearLayout.LayoutParams(0, dp(ICON_DP), 1));
        paste = menuItem(R.id.autark_action_paste, R.drawable.ic_todo_paste, "Paste picture from clipboard", this::pasteHere);
        row.addView(paste, new LinearLayout.LayoutParams(0, dp(ICON_DP), 1));
        box.addView(row, new LinearLayout.LayoutParams(-1, -2));
        box.setVisibility(View.GONE);
        return box;
    }

    private ImageView paste;

    private ImageView menuItem(int actionId, int drawable, String says, Runnable action) {
        ImageView item = new ImageView(service);
        item.setImageResource(drawable);
        item.setScaleType(ImageView.ScaleType.CENTER_INSIDE);
        item.setPadding(dp(6), dp(6), dp(6), dp(6));
        item.setId(actionId);
        item.setContentDescription(says);
        item.setOnClickListener((v) -> { if (!busy) action.run(); });
        buttons.add(item);
        return item;
    }

    /** The paperclip: opens or closes the menu; while audio records it is the red stop, which attaches the recording. */
    private void attachTapped() {
        if (camera != null) { cameraOff(); return; } // its x now
        if (busy) return;
        if (recording != null) { stopAudio(true); return; }
        if (menuOpen()) showMenu(false); else openMenu();
    }

    /** The clipboard and Google's picker are only for the window in front. */
    private void openMenu() {
        inWindow(() -> { if (activity != null) activity.whenFocused(() -> { windowWanted = false; showMenu(true); settleSoon(); }); });
    }

    private boolean menuOpen() { return menu != null && menu.getVisibility() == View.VISIBLE; }

    private void showMenu(boolean on) {
        if (menu == null || menuOpen() == on) return;
        if (on) { endTyping(); stepAside(); } // the pictures take the keyboard's room, as in every messenger
        menu.setVisibility(on ? View.VISIBLE : View.GONE);
        if (attach != null && recording == null) {
            attach.setId(on ? R.id.autark_action_close_menu : R.id.autark_action_attach);
            attach.setContentDescription(on ? "Close menu" : "Attach");
        }
        if (on) fillShelf(shelfNext); else shelf.close();
        shelfNext = BubbleShelf.PICTURES;
        keepWhole();
        if (!on) stepBack();
        settleSoon();
    }

    // ------------------------------------------------------------------ the menu's pictures and files (BubbleShelf)

    private BubbleShelf shelf;
    private ImageView pictures, files;
    /** What the menu opens with: the pictures, after Android's question for the files those. */
    private int shelfNext = BubbleShelf.PICTURES;
    /** What joined the draft from the shelf, so a second tap takes it out and the shelf marks it; and what is on its way there. */
    private final Map<android.net.Uri, TodoPost.Item> fromShelf = new HashMap<>();
    private final java.util.Set<android.net.Uri> joining = new java.util.HashSet<>();
    /** What stood open above the head when the camera or the menu came: it makes room and comes back after it. */
    private final List<View> aside = new ArrayList<>();

    private void stepAside() {
        aside.clear();
        for (View part : new View[] { quick, pick }) {
            if (part == null || part.getVisibility() != View.VISIBLE) continue;
            aside.add(part);
            grow(part, false);
        }
        renderArrow();
    }

    private void stepBack() {
        boolean other = quick.getVisibility() == View.VISIBLE || pick.getVisibility() == View.VISIBLE;
        if (!other && look == Look.PANEL) for (View part : aside) grow(part, true); // one part at a time above the head
        aside.clear();
        renderArrow();
    }

    /** The menu closes for a part above the head the person opens: that one stands there then, not what was there before. */
    private void leaveMenu() {
        if (!menuOpen()) return;
        aside.clear();
        showMenu(false);
    }

    /** On a locked phone nothing of the phone's pictures or files shows, nor what its owner copied: only sound is left (and the camera). */
    private void fillShelf(int what) {
        boolean readable = BubbleLock.readable(locked());
        pictures.setVisibility(readable ? View.VISIBLE : View.GONE);
        files.setVisibility(readable ? View.VISIBLE : View.GONE);
        paste.setVisibility(readable ? View.VISIBLE : View.GONE);
        pictures.setAlpha(what == BubbleShelf.PICTURES ? 1f : 0.6f);
        files.setAlpha(what == BubbleShelf.FILES ? 1f : 0.6f);
        if (readable) shelf.show(what, activity, clipHasPicture()); else shelf.close();
        keepWhole();
    }

    /** The files stand in the panel where the build may list them; else Android's own picker comes up at once. */
    private void showFiles() {
        if (BubbleMedia.SHEET.equals(BubbleFiles.access(service))) { showMenu(false); pickFiles(); }
        else fillShelf(BubbleShelf.FILES);
    }

    private BubbleShelf.Hands shelfHands() {
        return new BubbleShelf.Hands() {
            @Override public boolean in(android.net.Uri uri) { return inDraft(uri); }
            @Override public void take(android.net.Uri uri) { taken(uri); }
            @Override public void system(List<android.net.Uri> uris, boolean in) { for (android.net.Uri uri : uris) if (inDraft(uri) != in) taken(uri); }
            @Override public List<android.net.Uri> systemBefore() {
                List<android.net.Uri> before = new ArrayList<>();
                for (android.net.Uri uri : fromShelf.keySet()) if (uri.toString().contains("/picker") && inDraft(uri)) before.add(uri);
                return before;
            }
            @Override public int room() { return TodoPost.FILES_MAX - post.files().size() - joining.size() + systemBefore().size(); }
            @Override public void paste() { pasteHere(); }
            @Override public void allow(int what) {
                if (busy) return;
                reopenMenu = true;
                shelfNext = what;
                if (what == BubbleShelf.FILES) pick(BubblePick::allowFiles); else pick(BubblePick::allowPhotos);
                if (!busy) reopenMenu = false; // it did not go
            }
            @Override public void elsewhere(int what) { if (what == BubbleShelf.FILES) pickFiles(); else pick(BubblePick::sheet); }
            @Override public void done() { showMenu(false); }
        };
    }

    /** Whether the clipboard holds a picture – its description only, nothing of it is read (Android allows it only to the focused window). */
    private boolean clipHasPicture() {
        BubbleTyping window = activity;
        if (window == null) return false;
        try {
            android.content.ClipboardManager clipboard = (android.content.ClipboardManager) window.getSystemService(Context.CLIPBOARD_SERVICE);
            android.content.ClipDescription what = clipboard == null ? null : clipboard.getPrimaryClipDescription();
            return what != null && what.hasMimeType("image/*");
        } catch (RuntimeException unknown) {
            return false;
        }
    }

    private boolean inDraft(android.net.Uri uri) {
        TodoPost.Item item = fromShelf.get(uri);
        return joining.contains(uri) || (item != null && visiblePick(item) && post.files().contains(item));
    }

    /** A picture, video or file of the shelf joins the draft where it is (copied like a picked file); tapped again it leaves it. */
    private void taken(android.net.Uri uri) {
        if (busy || locked() || joining.contains(uri)) { shelf.refresh(); return; }
        if (inDraft(uri)) {
            dropFile(fromShelf.remove(uri));
            renderStrip();
            keepDraft();
            return;
        }
        if (post.files().size() + joining.size() >= TodoPost.FILES_MAX) { say(refusedLine(TodoPost.TOO_MANY)); shelf.refresh(); return; }
        PickTarget target = new PickTarget();
        joining.add(uri);
        shelf.refresh();
        int epoch = draftEpoch;
        Context app = service.getApplicationContext();
        int thumb = dp(THUMB_DP);
        Thread copy = new Thread(() -> {
            String[] problem = new String[1];
            BubblePick.Got got = BubblePick.gallery(app, uri, thumb, problem);
            main.post(() -> {
                joining.remove(uri);
                if (closed || epoch != draftEpoch) { if (got != null) got.file.delete(); return; }
                TodoPost.Item item = got == null ? null : join(got, target);
                if (item == null) { say(got == null ? problem[0] : joinRefused); shelf.refresh(); return; }
                fromShelf.put(uri, item);
                renderStrip();
                keepDraft();
            });
        }, "autark-bubble-shelf-copy");
        copy.setDaemon(true);
        copy.start();
    }

    /** The clipboard's picture into the draft without leaving the panel; without its focused window, through BubblePick. */
    private void pasteHere() {
        if (!BubbleLock.readable(locked())) return;
        showMenu(false);
        inWindow(() -> { if (activity != null) activity.whenFocused(() -> { windowWanted = false; pasteNow(); settleSoon(); }); });
    }

    private void pasteNow() {
        if (busy || locked()) return;
        BubbleTyping window = activity;
        if (window == null || !window.hasWindowFocus()) { pastePicture(); return; }
        if (post.files().size() >= TodoPost.FILES_MAX) { say(refusedLine(TodoPost.TOO_MANY)); return; }
        int epoch = draftEpoch;
        Context app = service.getApplicationContext();
        PickTarget target = new PickTarget();
        setBusy(true); // Send must not clear a picture while it is still coming from the clipboard
        com.teydralab.autark.android.ClipPicture.readBytes(window, (name, mime, bytes, problem) -> {
            BubblePick.Got got = BubblePick.pasted(app, name, mime, bytes);
            main.post(() -> {
                if (closed || epoch != draftEpoch) { if (got != null) got.file.delete(); return; }
                setBusy(false);
                picked(got == null ? new ArrayList<>() : java.util.Collections.singletonList(got), got == null ? BubblePick.clipLine(problem) : null, target);
            });
        });
    }

    /** After Android's question the menu opens again (pickResult). */
    private boolean reopenMenu;

    /** A taller panel stays whole on the screen, and its send button where it was (keepSend). */
    private void keepWhole() { keepSend(); }

    /** Android's camera question, File (Android's picker, several at once) or Paste (the clipboard, an explicit action):
     *  the panel folds to the dot and comes back with them; a result from before Forget never attaches to a new company. */
    private interface Picker { void pick(android.content.Context context, int thumb, BubblePick.Done done); }

    /** The bubble's own camera beside the open panel (Stanislaus, 20.12.2026: "nie die Kamera-App"); null while closed. */
    private BubbleCamera camera;
    /** Android is asked for the camera (BubblePick): it opens when the panel is back. */
    private boolean cameraAgain, cameraOnAttach;
    private PickTarget cameraPermission;
    private static final float PANEL_UNDER_CAMERA = 0.6f;
    /** The camera button; while the camera is open it is the shutter, so the finger stays where it opened it. */
    private ImageView shutter;
    private static final int SHUTTER_RED = Color.rgb(229, 57, 53);
    /** Shots that came while a Send read the draft; they join when it is done, in the draft they were taken for. */
    private final List<BubblePick.Got> cameraLater = new ArrayList<>();
    private int cameraLaterEpoch;

    private PickTarget cameraLaterTarget;

    private void joinTaken(BubblePick.Got got, PickTarget target) {
        if (join(got, target) == null && joinRefused != null && root != null) say(joinRefused);
        if (root != null) renderStrip();
        keepDraft();
    }

    private void joinLater() {
        if (cameraLater.isEmpty()) return;
        List<BubblePick.Got> later = new ArrayList<>(cameraLater);
        cameraLater.clear();
        boolean same = !closed && cameraLaterEpoch == draftEpoch;
        for (BubblePick.Got got : later) { if (same) joinTaken(got, cameraLaterTarget); else got.file.delete(); }
    }

    /** The camera button: opens the camera, and is its shutter while it is open. */
    private void cameraTapped() {
        if (camera != null) { camera.press(); return; }
        if (busy || recording != null) return;
        showMenu(false);
        takePhoto();
    }

    /** The bubble's own preview opens beside the panel; the first time Android asks for the camera. */
    private void takePhoto() {
        if (camera != null || busy) return; // like every other way to attach
        if (!BubbleCamera.allowed(service) || BubblePick.micToAsk(service)) { // the microphone once too: a video's sound
            cameraAgain = true;
            pick(BubblePick::photo);
            if (!busy) cameraAgain = false; // the pick did not start (the draft is full)
            return;
        }
        inWindow(this::openCamera); // Android gives the camera only to an app in front
    }

    private void openCamera() {
        windowWanted = false;
        settleSoon(); // stays while the camera is open
        if (camera != null || activity == null || look != Look.PANEL || root == null || closed) return;
        if (post.files().size() >= TodoPost.FILES_MAX) { say(refusedLine(TodoPost.TOO_MANY)); return; }
        endTyping();
        stepAside();
        BubbleCamera opened = new BubbleCamera(service, windows, dp(THUMB_DP), cameraListener());
        camera = opened;
        if (!opened.open(cameraSpot(opened))) { camera = null; cameraGone(); say("No camera opened."); return; }
        attach.setId(R.id.autark_action_close_camera);
        attach.setImageResource(R.drawable.ic_todo_close);
        attach.setContentDescription("Close camera");
        restPanel();
        keepAwake();
    }

    private float panelRest() { return camera != null ? PANEL_UNDER_CAMERA : 1f; }

    /** The panel fades to its rest, unless a picture holds it off now (BubbleCapture sets it back when the picture ends). */
    private void restPanel() {
        if (panel == null) return;
        panel.animate().cancel();
        if (!capture.off(1)) panel.animate().alpha(panelRest()).setDuration(BubbleOver.FOLD_MS);
    }

    /** The preview's place for the panel where it stands now, clear of the phone's own bars. */
    private int[] cameraSpot(BubbleCamera at) {
        int[] room = room();
        return at.beside(room[0] + params.x, room[1] + params.y, panelWidth(), panelHeight(), room[0] + room[2], room[1] + room[3], room[1], room[1] + room[3]);
    }

    /** The camera goes, its two buttons are the draft's again and the panel is whole. */
    private void closeCamera() {
        BubbleCamera open = camera;
        if (open == null) return;
        camera = null;
        open.close();
        restoreButtons();
        keepAwake();
    }

    /** The camera goes and the panel stays: what made room for it is back. */
    private void cameraOff() {
        if (camera == null) return;
        closeCamera();
        cameraGone();
    }

    private void cameraGone() {
        restoreButtons();
        stepBack();
        settleSoon();
    }

    private void restoreButtons() {
        if (shutter != null) {
            shutter.setId(R.id.autark_action_photo);
            shutter.setImageResource(R.drawable.ic_todo_camera);
            shutter.setContentDescription("Take a photo");
            shutter.setBackground(null);
        }
        if (attach != null && recording == null) {
            attach.setId(R.id.autark_action_attach);
            attach.setImageResource(R.drawable.ic_todo_attach);
            attach.setContentDescription("Attach");
        }
        restPanel();
    }

    private GradientDrawable markRound(int fill, int rim, int rimDp) {
        GradientDrawable round = new GradientDrawable();
        round.setShape(GradientDrawable.OVAL);
        round.setColor(fill);
        round.setStroke(Math.max(1, dp(rimDp)), rim);
        return round;
    }

    /** While the camera is open its button is the shutter: a white disc (photo), a red one (video), a red one with a stop (recording). */
    private void dressShutter(int next) {
        if (shutter == null) return;
        if (next == BubbleCamera.RECORDING) shutter.setImageResource(R.drawable.ic_todo_stop);
        else shutter.setImageDrawable(null);
        shutter.setBackground(markRound(next == BubbleCamera.PHOTO ? Color.WHITE : SHUTTER_RED, next == BubbleCamera.PHOTO ? MARK_BG : Color.WHITE, 3));
        shutter.setId(R.id.autark_action_shutter);
        shutter.setContentDescription(next == BubbleCamera.PHOTO ? "Take a photo" : next == BubbleCamera.VIDEO ? "Record a video" : "Stop the video");
    }

    private BubbleCamera.Listener cameraListener() {
        PickTarget target = new PickTarget(true);
        int epoch = draftEpoch;
        return new BubbleCamera.Listener() {
            @Override public void took(BubblePick.Got got, String problem) {
                // review 20.12.2026: a video stopped because the bubble went (drop on the X, lock, link) stays in the draft
                if (closed || epoch != draftEpoch) { if (got != null) got.file.delete(); return; }
                if (got == null) { if (root != null) say(problem); return; }
                // a Send reads the draft on its worker now: the shot joins once it is done (setBusy(false))
                cameraLaterTarget = target;
                if (busy) { cameraLater.add(got); cameraLaterEpoch = epoch; return; }
                joinTaken(got, target);
            }

            @Override public void mode(int next) { if (camera != null) dressShutter(next); }

            @Override public void moved() { if (camera != null) camera.move(cameraSpot(camera)); }

            @Override public void closed(String problem) {
                camera = null;
                cameraGone();
                keepAwake();
                if (problem != null) say(problem);
            }

            @Override public boolean room() {
                if (post.files().size() < TodoPost.FILES_MAX) return true;
                say(refusedLine(TodoPost.TOO_MANY));
                return false;
            }
        };
    }

    private void pickFiles() { pick(BubblePick::files); }
    private void pastePicture() { pick(BubblePick::clipboard); }

    private void pick(Picker picker) {
        if (busy || locked() && !cameraAgain) return;
        if (post.files().size() >= TodoPost.FILES_MAX) { say(refusedLine(TodoPost.TOO_MANY)); return; }
        BubblePick.Done done = pickResult();
        if (talk != null || dictation != null && dictation == wakeWords) finishDictation(); // a spoken send must not leave without the file
        collapse();
        picker.pick(service, dp(THUMB_DP), done);
    }

    private BubblePick.Done pickResult() {
        PickTarget target = new PickTarget();
        setBusy(true);
        int epoch = draftEpoch;
        return (got, problem) -> {
            boolean menuAgain = reopenMenu;
            reopenMenu = false;
            boolean cameraNext = cameraAgain;
            cameraAgain = false;
            if (closed || epoch != draftEpoch) { for (BubblePick.Got one : got) one.file.delete(); return; }
            setBusy(false);
            boolean resume = target.resume();
            if (resume && cameraNext && BubbleCamera.allowed(service)) { cameraPermission = target; cameraOnAttach = true; } // the panel opens with the preview
            picked(got, problem, target);
            if (resume && menuAgain && look == Look.PANEL) main.post(() -> {
                if (target.current()) openMenu();
            });
        };
    }

    /** BubblePick came back (main thread): its files join the draft, named for the agent; the panel opens with them. */
    private void picked(List<BubblePick.Got> got, String problem, PickTarget target) {
        String note = problem;
        for (BubblePick.Got one : got) if (join(one, target) == null && joinRefused != null) note = joinRefused;
        if (!got.isEmpty()) keepDraft();
        if (root == null || closed) return;
        if (!target.current()) { renderStrip(); return; }
        if (look != Look.PANEL) show(Look.PANEL);
        renderStrip();
        say(note);
    }

    /** Why the last join refused a file (its line), or null. */
    private String joinRefused;

    /** Capture before a picker folds the panel or a long copy finishes under a different row. */
    private final class PickTarget {
        final BubbleNow.Row row = openRow;
        final String place = row == null ? company() : openPlace;
        final String chat = row == null ? "" : row.id;
        final int choice = rowChoice;
        final int epoch = draftEpoch;
        final Object session = lockSession;
        final Object cameraSession;

        PickTarget() { this(false); }
        PickTarget(boolean camera) { cameraSession = camera && locked() ? session : null; }

        boolean current() {
            return !closed && epoch == draftEpoch && row == openRow && company().equals(place) && !locked() && session == lockSession;
        }

        /** The system picker folded the panel, not the user's choice of recipient. */
        boolean resume() {
            if (root == null || locked() || session != lockSession || !company().equals(place) || rowChoice != choice) return false;
            if (row != null && openRow == null && look != Look.PANEL) {
                showingSettings = false;
                grow(quick, true);
                enter(row, place);
                renderArrow();
            }
            return current();
        }
    }

    /** One picked file joins the draft, named for the agent (photo, video or by its own name); null when the draft is full. */
    private TodoPost.Item join(BubblePick.Got one, PickTarget target) {
        joinRefused = null;
        boolean photo = TodoPost.Item.PHOTO.equals(one.kind);
        boolean video = !photo && one.mime != null && one.mime.startsWith("video/") && one.name == null;
        int next = post.count(one.kind) + 1;
        String name = photo ? BubbleChat.photoName(next) : video ? BubbleMedia.videoName(videosIn() + 1) : BubbleChat.fileName(one.name, next);
        for (TodoPost.Item prior : post.files()) {
            if (prior.fits(target.row, false, null)) continue;
            one.file.delete();
            joinRefused = "Send or remove the other destination’s files first.";
            return null;
        }
        if (!home.bindPick(target.place)) {
            one.file.delete();
            joinRefused = "Switch back to the draft’s company before adding a file.";
            return null;
        }
        File file;
        try { file = outbox.pick(one.file); }
        catch (IOException failed) {
            one.file.delete();
            joinRefused = "Could not keep the file. Check phone storage.";
            return null;
        }
        TodoPost.Item item = new TodoPost.Item(one.kind, file.getPath(), name, one.mime, one.bytes, 0, target.chat,
                target.row != null && target.row.task, target.row == null ? "" : BubbleNow.title(target.row), target.cameraSession,
                target.row == null ? null : target.row.chatRef, target.row == null ? null : target.row.roomPublished);
        String refused = post.attach(item);
        if (refused != null) { file.delete(); joinRefused = refusedLine(refused); return null; }
        if (!kept.commitPick(currentText(), field == null ? draftCaret : field.getSelectionEnd(), headDevice, headId, home.state())) {
            post.detach(item);
            file.delete();
            joinRefused = "Could not keep the file. Check phone storage.";
            return null;
        }
        home.edited(target.place); // the durable pick above saved the same origin before returning
        if (one.thumb != null) fileThumbs.put(item, one.thumb);
        return item;
    }

    /** The bubble's own videos in the draft (their names count on). */
    private int videosIn() {
        int n = 0;
        for (TodoPost.Item item : post.files()) if (item.name != null && item.name.startsWith(BubbleMedia.VIDEO)) n++;
        return n;
    }

    private String refusedLine(String why) {
        if (TodoPost.TOO_BIG.equals(why)) return "A file can be at most 50 MB.";
        if (TodoPost.TOO_MUCH.equals(why)) return "At most 100 MB of files per message.";
        return "At most " + TodoPost.FILES_MAX + " files per message.";
    }

    // ------------------------------------------------------------------ audio: a recording sent as sound (AudioNote)

    /** Audio: the microphone records into a file until the red stop (in the paperclip's place) – sent as audio, never transcribed. */
    private void recordAudio() {
        if (busy || recording != null) return;
        if (DotCall.PHONE.active()) { say("The call has the microphone."); return; }
        if (!Mic.allowed(service)) { withMic(this::recordAudio); return; }
        if (dictation != null) finishDictation(); // one microphone at a time: the dictated words still come
        endTyping();
        stopWake();
        AudioNote note = new AudioNote(service, sound, () -> stopAudio(true));
        if (!note.start()) { say("The microphone did not open."); return; }
        recording = note;
        recordingTarget = new PickTarget();
        keepAwake();
        showMenu(false);
        attach.setImageResource(R.drawable.ic_todo_stop);
        attach.setColorFilter(RED);
        attach.setId(R.id.autark_action_stop_and_attach);
        attach.setContentDescription("Stop and attach");
        main.post(recordTick);
    }

    /** While audio records: its time in the status line (and the level, which tells a silent take). */
    private final Runnable recordTick = new Runnable() {
        @Override public void run() {
            AudioNote note = recording;
            if (note == null) return;
            note.level();
            if (recording != note) return; // it ended by itself
            say("● " + BubbleChat.clock(note.elapsed())); // only the time: ■ says the rest (Stanislaus, 20.12.2026)
            main.postDelayed(this, 250);
        }
    };

    /** Ends the recording: `keep` attaches it to the draft (a chip), else it is dropped. True when a recording was attached. */
    private boolean stopAudio(boolean keep) {
        AudioNote note = recording;
        if (note == null) return false;
        recording = null;
        recordingTarget = null;
        keepAwake();
        main.removeCallbacks(recordTick);
        if (attach != null) {
            attach.setImageResource(R.drawable.ic_todo_attach);
            attach.clearColorFilter();
            attach.setId(R.id.autark_action_attach);
            attach.setContentDescription("Attach");
        }
        if (!keep) { note.cancel(); say(null); return false; }
        AudioNote.Take take = note.stop();
        if (take == null) { say("Nothing recorded."); return false; }
        if (take.silent) {
            for (BubbleSound.Kept part : take.parts) part.file.delete();
            say("Android gives the bubble no microphone right now – the recording was silent.");
            return false;
        }
        attach(take.parts);
        say(null);
        return true;
    }

    /** Open the draft without capturing a page the person has not sent. */
    private void open() {
        // behind a file picker the panel cannot open: the red dot's tap ends the take, its words kept
        if (busy && dictation != null && !transcribing) { finishDictation(); return; }
        if (busy || hold.active() || look == Look.PANEL) return;
        show(Look.PANEL);
        if (!outbox.waiting(company()).isEmpty() && !locked()) { renderArrow(); return; } // what waits for him goes first
        if (place.getBoolean(QUICK_OPEN, true)) {
            grow(quick, true);
            loadQuick();
        }
        renderArrow();
    }

    /** The mark, and a task that was sent: the panel closes into the mark, which turns back and is the dot. It does so in the bubble's
     *  own window, where the dot stands (BubbleOver); from its app window it goes there first. Whatever needs the page under it at
     *  once calls collapse(). */
    private void fold() {
        if (foldingOver) return;
        closeCamera(); // a running video is kept
        shelf.leaveWindow(); // its surface would not fold along
        if (over == null && !standOver()) { collapse(); return; }
        foldingOver = true;
        if (left == null) foldOver(); // else as soon as this window shows the panel (stoodOver)
    }

    private void foldOver() {
        BubbleOver window = over;
        int[] at = dotPlace();
        mid = new int[] { at[0] + dotPx / 2, at[1] + dotPx / 2 };
        endSlide();
        Runnable closed = () -> { if (over == window) collapse(); };
        if (!window.fold(closeIcon, closedLook(), this::step, closed)) { collapse(); return; }
        main.postDelayed(closed, BubbleOver.lateMs()); // without frames the clock closes it
    }

    /** Back to the dot; the text, the shots and the files stay for the next opening;
     *  a running audio recording is attached. 26.12.2026 (Stanislaus): a dictation records on – the dot shows it
     *  (renderTake), the panel's mic ends it. Only a take "Hey Autark" began ends with the panel. */
    private void collapse() {
        closeCamera(); // a running video is kept
        cameraOnAttach = false;
        if (sendAfter == null) leaveCallTake(); // closed while it listened for whom: no call, the words wait in the draft; a waiting Send goes on
        // "Hey Autark" may be a false start: folding ends its take, unless more than those words was heard (not on a locked phone)
        if ((talk != null || dictation != null && dictation == wakeWords) && (guarded() || dictation == null || !dictation.wentOn())) finishDictation();
        // it goes on out of sight: its silent end is told (dictated), and the turn's end shuts no panel he opens again
        if (dictation != null && !transcribing && (talk != null || dictation == wakeWords)) { ranOn = dictation; wakeFrom = Look.PANEL; }
        stopAudio(true);
        forgetQuestion(); // folded away without an answer: nothing changes, his words stay in the field
        show(Look.DOT);
    }

    private void say(String text) { sayFor(null, text); }

    private void clearNotice(String id) {
        if (notice.owns(id)) say(null);
    }

    /** It arrived while the panel is folded or says something newer: only its own line and its page go. */
    private void settled(String id) {
        clearNotice(id);
        if (!busy && look == Look.PANEL) main.postDelayed(pageOver, sentPage.rest(SystemClock.elapsedRealtime()));
    }

    private void sayFor(String id, String text) {
        notice.changed(id);
        if (line == null) return;
        line.setText(text == null ? "" : text);
        line.setVisibility(text == null || text.isEmpty() ? View.GONE : View.VISIBLE);
        keepSend(); // the line lies below the send row: it grows downwards and the button stays
    }

    /** Files left the line, or words did: once what came back is deleted, the panel no longer says that it is back. */
    private void notBack(List<TodoPost.Item> went) {
        if (line != null && BACK.contentEquals(line.getText()) && (DraftHome.silent(post.files(), went) || draftEmpty())) say("");
    }

    /** The choice belongs to the draft, never to the transient message in say(). */
    private void offerWithoutScreenshot(boolean show) {
        post.missingPage(show);
        if (withoutScreenshot == null) return;
        withoutScreenshot.setVisibility(show ? View.VISIBLE : View.GONE);
        keepSend();
    }

    private void setBusy(boolean on) {
        busy = on;
        if (field != null) field.setEnabled(!busy);
        for (ImageView button : buttons) button.setAlpha(on ? 0.4f : 1f);
        if (!on && strip != null && root != null) renderStrip();
        if (!on) { joinLater(); settleDraft(); } // they waited for the send
    }

    // ------------------------------------------------------------------ screenshots

    private void shoot() {
        if (Build.VERSION.SDK_INT < 30) { say(ShotFail.of(ShotFail.Why.OLD_ANDROID).say()); return; }
        if (busy || shooting || locked()) return;
        if (post.files().size() + joining.size() >= TodoPost.FILES_MAX) { say(refusedLine(TodoPost.TOO_MANY)); return; }
        String name = freeShotName();
        if (name == null) { say("One slot is reserved for the Send screenshot."); return; }
        PickTarget target = new PickTarget();
        endTyping();
        BubbleCapture.Session session = BubbleTyping.session();
        shooting = true;
        say(null);
        sendCapture.execute(() -> {
            BubblePick.Got got = null;
            ShotFail none = null;
            try { got = shot(session, name); }
            catch (ShotFail error) { none = error; }
            catch (InterruptedException stopped) { Thread.currentThread().interrupt(); none = ShotFail.of(ShotFail.Why.CHANGED); }
            catch (RuntimeException error) { none = ShotFail.of(ShotFail.Why.REFUSED, error.getClass().getSimpleName()); }
            BubblePick.Got file = got;
            ShotFail fail = none;
            main.post(() -> {
                if (closed || target.epoch != draftEpoch) { if (file != null) file.file.delete(); return; }
                shooting = false;
                ShotFail why = fail != null || session == BubbleTyping.session() && target.session == lockSession && !locked()
                        ? fail : ShotFail.of(ShotFail.Why.CHANGED);
                if (why != null) {
                    if (file != null) file.file.delete();
                    shotFailed(why); say(why.say()); return;
                }
                if (file == null) { say("Could not keep the screenshot. Check phone storage."); return; }
                joinTaken(file, target);
            });
        });
    }

    /** The next free screenshot name in the draft, or null. The automatic Send page keeps shotName(1). */
    private String freeShotName() {
        java.util.Set<String> used = new java.util.HashSet<>();
        for (TodoPost.Item item : post.files()) used.add(item.name);
        for (int index = 2; index <= TodoPost.MAX; index++) if (!used.contains(BubbleChat.shotName(index))) return BubbleChat.shotName(index);
        return null;
    }

    /** A screenshot from the phone's buttons joins the draft like a picked file; it is never sent by itself (BubbleShots). */
    private boolean phoneShot(byte[] jpeg, PickTarget target) {
        if (closed || locked()) return true; // dropped: nothing joins behind the lock
        if (busy || shooting) return false;
        if (target == null || target.epoch != draftEpoch || target.session != lockSession) return true;
        clearShotHint();
        String name = freeShotName();
        if (post.files().size() + joining.size() >= TodoPost.FILES_MAX) say(refusedLine(TodoPost.TOO_MANY));
        else if (name == null) say("One slot is reserved for the Send screenshot.");
        else {
            BubblePick.Got got = BubblePick.pasted(service, name, "image/jpeg", jpeg);
            if (got == null) say("Could not keep the screenshot. Check phone storage.");
            else joinTaken(got, target);
        }
        return true;
    }

    private static final String SHOT_HINT = "For phone screenshots to land here, allow photos: tap the paperclip.";

    /** This one-time hint belongs to the open panel, and only until a phone screenshot comes through. */
    private void clearShotHint() {
        if (line != null && SHOT_HINT.contentEquals(line.getText())) say("");
    }

    /** Said once: without the photo permission the phone's screenshots cannot be read. */
    private void phoneShotDenied() {
        if (closed || look != Look.PANEL || place.getBoolean("shot_hint", false)) return;
        place.edit().putBoolean("shot_hint", true).apply();
        say(SHOT_HINT);
    }

    /** The service validates the actual attachment size. A later editor session invalidates this exact request. */
    private BubblePick.Got shot(BubbleCapture.Session session, String name) throws InterruptedException, ShotFail {
        Bitmap full = service.capture(session, Long.MAX_VALUE, false);
        pageTaken();
        byte[] jpeg = shotJpeg(full);
        if (jpeg == null) throw ShotFail.of(ShotFail.Why.EMPTY, "jpeg");
        if (session != BubbleTyping.session()) throw ShotFail.of(ShotFail.Why.CHANGED);
        return BubblePick.pasted(service, name, "image/jpeg", jpeg);
    }

    /** A page's picture as the strip shows it. */
    private Bitmap small(Bitmap full) {
        int thumbHeight = dp(THUMB_DP);
        return Bitmap.createScaledBitmap(full, Math.max(1, Math.round(full.getWidth() * thumbHeight / (float) full.getHeight())), thumbHeight, true);
    }

    static byte[] shotJpeg(Bitmap scaled) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        return scaled.compress(Bitmap.CompressFormat.JPEG, 85, out) ? out.toByteArray() : null;
    }

    /** Queue before dictation finishes or the link is probed. No delayed retry on a later page. */
    private FutureTask<TodoPost.Shot> captureAtSend() {
        // The keyboard of the person's typing closes first (it is not part of the page); the deadline gives it ShotWait.KEYBOARD_MS.
        // 650 ms for everything were too short for that: the first Send tap with the keyboard open said "no screenshot" (29.11.2026).
        boolean keyboardWasOurs = typing && over == null;
        long deadline = ShotWait.deadline(SystemClock.elapsedRealtime(), keyboardWasOurs);
        endTyping();
        BubbleCapture.Session session = BubbleTyping.session();
        boolean fromPanel = look == Look.PANEL;
        int turn = ++sendTurn;
        FutureTask<TodoPost.Shot> picture = new FutureTask<>(() -> {
            Bitmap full = service.capture(session, deadline, keyboardWasOurs);
            pageTaken();
            byte[] jpeg = shotJpeg(full);
            if (jpeg == null) throw ShotFail.of(ShotFail.Why.EMPTY, "jpeg");
            if (session != BubbleTyping.session()) throw ShotFail.of(ShotFail.Why.CHANGED);
            if (SystemClock.elapsedRealtime() >= deadline) throw ShotFail.of(ShotFail.Why.TIMEOUT);
            if (fromPanel) showPage(turn, full);
            return new TodoPost.Shot(jpeg);
        });
        sendCapture.execute(picture);
        return picture;
    }

    /** After the words for the agent when the phone cannot take a screenshot (Android 10 or older), on their line
     *  (BubbleChat.withNote: tasks.addLine makes one to-do per line). English: the agent's line. */
    static final String NO_SHOT_NOTE = "(Sent from the bubble on Android 10 or older: no screenshot of the page is possible there.)";

    private TodoPost.Shot requiredPicture(FutureTask<TodoPost.Shot> picture) throws Failed, InterruptedException {
        ShotFail none = ShotFail.of(ShotFail.Why.CHANGED, "no request");
        if (picture != null) {
            try { return picture.get(); }
            catch (ExecutionException error) {
                Throwable cause = error.getCause();
                none = cause instanceof ShotFail ? (ShotFail) cause : ShotFail.of(ShotFail.Why.REFUSED, cause.getClass().getSimpleName());
            }
        }
        // Android 8–10 (minSdk 26) cannot take a screenshot at all: the words go out without one and say so (deliver),
        // instead of a bubble that never sends there (Felix, S9 on Android 10, 27.11.2026).
        if (!service.takesPictures()) return null;
        shotFailed(none);
        throw new NoPicture(none);
    }

    /** The page for words said hands free: one that cannot be taken (a protected app, two apps at once, Android 11 to 13 once the panel
     *  was open) holds no note back, for there is nobody at the phone to tap; the agent reads that it is missing (spokenBody). */
    private TodoPost.Shot pictureIfAny(FutureTask<TodoPost.Shot> picture) throws Failed, InterruptedException {
        try { return requiredPicture(picture); }
        catch (NoPicture none) { return null; }
    }

    private static String spokenBody(String text, TodoPost.Shot page) {
        return page != null || Build.VERSION.SDK_INT < 30 ? text : BubbleChat.withNote(text, NO_PAGE_NOTE); // before Android 11 put() says it
    }

    /** English: the agent's line. */
    static final String NO_PAGE_NOTE = "(Said to the phone. It could take no picture of its screen.)";

    private static final class NoPicture extends Failed {
        NoPicture(ShotFail why) { super(why.atSend()); }
    }

    /** A picture of the page was taken for the person (a worker thread): after finishShot, so the bubble is back when it flashes. */
    private void pageTaken() { main.post(() -> { if (!closed && root != null) flash.show(); }); }

    /** The page the panel's Send took, beside what goes along (a worker thread). Posted before the picture is handed on, so it
     *  shows before the draft is cleared; a picture that cannot be made small only goes unseen. */
    private void showPage(int turn, Bitmap full) {
        Bitmap small;
        try { small = small(full); } catch (RuntimeException error) { return; }
        main.post(() -> {
            if (closed || turn != sendTurn || !busy || look != Look.PANEL) return; // that Send ended meanwhile
            sentPage.take(small, SystemClock.elapsedRealtime());
            renderStrip();
        });
    }

    private void dropSentPage() {
        main.removeCallbacks(pageOver);
        if (sentPage.drop() && strip != null) renderStrip();
    }

    private boolean visiblePick(TodoPost.Item item) {
        return item.pickChat == null || home.isFor(company()) && (openRow == null || company().equals(openPlace))
                && item.fits(openRow, locked(), lockSession);
    }

    /** Hidden picks stay in draft.json, not in the active Send. Never mutate the list under a worker. */
    private void scopePicks() {
        if (busy) return;
        for (TodoPost.Item item : post.files()) {
            if (visiblePick(item)) continue;
            home.park(item);
            post.detach(item);
            fileThumbs.remove(item);
            fromShelf.values().remove(item);
        }
        if (openRow != null && !company().equals(openPlace)) return;
        List<TodoPost.Item> resumed = home.picks(outbox, company(), openRow, locked());
        for (TodoPost.Item item : resumed) post.keep(item);
    }

    /** A neutral route back to the original destination, even without a network or tasks.now. */
    private void offerPicks() {
        if (!home.offers(company(), locked())) return;
        strip.addView(quickButton("Return to draft", "Return to draft", () -> {
            String active = company();
            if (busy || !home.offers(active, locked())) return;
            BubbleNow.Row row = home.destination(active, false);
            if (row == null) { backToRows(); return; }
            showingSettings = false;
            grow(quick, true);
            enter(row, active);
            renderArrow();
        }));
    }

    private void renderStrip() {
        scopePicks();
        if (!busy && !draftEmpty()) sentPage.drop(); // a new draft began: the sent page is not part of it
        shelf.refresh(); // what is in the draft is marked there
        strip.removeAllViews();
        for (TodoPost.Item item : post.files()) {
            if (!visiblePick(item)) continue;
            Bitmap thumb = fileThumbs.get(item);
            boolean audio = TodoPost.Item.AUDIO.equals(item.kind);
            View view;
            LinearLayout.LayoutParams at;
            if (thumb != null) {
                ImageView picture = new ImageView(service);
                picture.setImageBitmap(thumb);
                picture.setScaleType(ImageView.ScaleType.CENTER_CROP);
                view = picture;
                at = new LinearLayout.LayoutParams(dp(THUMB_DP), dp(THUMB_DP));
            } else {
                TextView chip = new TextView(service);
                boolean timed = audio && item.durationMs > 0; // one from the PC may have no length
                chip.setText(timed ? "♪ " + BubbleChat.clock(item.durationMs) : audio ? "♪ " + item.name : item.name);
                chip.setTextColor(Color.WHITE);
                chip.setTextSize(11);
                chip.setSingleLine(true);
                chip.setEllipsize(TextUtils.TruncateAt.MIDDLE);
                chip.setMaxWidth(dp(120));
                chip.setGravity(Gravity.CENTER_VERTICAL);
                chip.setPadding(dp(8), 0, dp(8), 0);
                GradientDrawable round = new GradientDrawable();
                round.setColor(Color.argb(60, 255, 255, 255));
                round.setCornerRadius(dp(8));
                chip.setBackground(round);
                view = chip;
                at = new LinearLayout.LayoutParams(-2, dp(THUMB_DP));
            }
            String what = audio ? ("Audio recording ") + BubbleChat.clock(item.durationMs)
                    : TodoPost.Item.PHOTO.equals(item.kind) ? ("Photo") : item.name;
            view.setContentDescription(what + (", remove"));
            view.setOnClickListener((v) -> {
                if (busy || !visiblePick(item) || !post.files().contains(item)) return;
                dropFile(item);
                renderStrip();
                notBack(java.util.Collections.singletonList(item));
                keepDraft();
            });
            at.setMarginEnd(dp(4));
            strip.addView(view, at);
        }
        offerPicks();
        Bitmap page = sentPage.shown();
        if (page != null) { // the last of what goes along, as in the entry (put); it went already, so a tap does nothing
            ImageView seen = new ImageView(service);
            seen.setImageBitmap(page);
            seen.setScaleType(ImageView.ScaleType.CENTER_CROP);
            seen.setContentDescription("Screenshot of this page, sent along");
            strip.addView(seen, new LinearLayout.LayoutParams(dp(THUMB_DP * 2 / 3), dp(THUMB_DP)));
            stripScroll.post(() -> stripScroll.scrollTo(strip.getWidth(), 0)); // in sight also after several shots
        }
        if (post.missingPage() && draftEmpty()) offerWithoutScreenshot(false);
        stripScroll.setVisibility(strip.getChildCount() == 0 ? View.GONE : View.VISIBLE);
        keepWhole();
    }

    // ------------------------------------------------------------------ "Hey Autark"

    /** Hotword: the listener runs while the switch is on and the person has not put the bubble away (HIDDEN – not whether it is
     *  drawn just now), whatever is on the screen, and while the phone is locked or dark if the person switched that on too – also with no
     *  PC in reach: what is said then is kept and becomes words of the draft once one is there (hearLater; WakeWhen names what keeps it
     *  from listening). On a dark phone nobody is at it rests (WakeRest): none of the events that come by here opens a microphone or holds the
     *  processor then, and only screen-on ends it. Each state it reads calls it when it changes; between those
     *  events WakeLook says when to look again: every 2 s while the phone is in use or something goes on, hardly
     *  ever on a dark phone where nothing happens. A state added here needs its event, or that phone stays deaf until the rare look. Each
     *  change is one line in the phone's log, and the notice says it too. */
    private void followWake() {
        main.removeCallbacks(wakeCheck);
        if (putAway()) return; // sync came by here
        boolean dark = guarded(), on = !closed && Hotword.on(service);
        UseLink pc = UseLink.linked();
        boolean darkToo = dark && Hotword.locked(service), reached = pc != null && pc.reachable();
        boolean proving = wake != null && !wakeTake && wake.proving(); // it says so itself when that is over
        if (wake != null && !wakeTake && !proving && (wakeDark != dark || wakeAny != Hotword.anyVoice(service, dark))) stopWake(); // locked or unlocked meanwhile: the other ear
        AudioManager audio = service.getSystemService(AudioManager.class);
        boolean calling = audio != null && audio.getMode() != AudioManager.MODE_NORMAL;
        if (micWatch.call(calling)) wakePace.free(); // a call is over: the microphone is there again
        WakeWhen state = WakeWhen.now(on, Mic.allowed(service), pc != null, place.getBoolean(HIDDEN, false), dark, darkToo, reached, micBusy());
        long seen = SystemClock.elapsedRealtime();
        boolean interactive = inUse();
        if (interactive) wakeRest.there(seen, SystemClock.uptimeMillis(), "the screen is on");
        else if (calling || wakeTake || micBusy()) wakeRest.activity(seen);
        boolean left = state.may() && !interactive;
        if (left && !proving && wakeRest.rests(seen, SystemClock.uptimeMillis())) state = WakeWhen.RESTS;
        if (!left) wakeRest.ends(seen, SystemClock.uptimeMillis(), "no rest is due any more");
        wakeSense.on(left && state != WakeWhen.RESTS);
        // the switch off, a new screen-on or Autark coming to the front start the pause anew: it tries at once
        if (wakeSeenDark && !dark) wakePace.free();
        wakeSeenDark = dark;
        // open and deaf, and nobody else has the sound: it stays open, as the sound may come back, and is opened anew when the pace says so
        boolean mute = wake != null && !wakeTake && wake.mute(), deaf = mute && !micWatch.others();
        if (deaf) wakeDeaf = true;
        boolean may = wakePace.may(SystemClock.elapsedRealtime(), on, state.may(), appFront);
        if (deaf && may) wakeLost(wake);
        if (!state.may()) stopWake();
        else if (!wakeTake) { // else its microphone waits for the panel, at most WAKE_MS
            if (state == WakeWhen.BUSY) stopWake();
            else if (wake == null && may) listen();
        }
        boolean gives = wake != null && wake.sounds();
        if (gives) wakeDeaf = false;
        wakePace.gives(SystemClock.elapsedRealtime(), gives);
        boolean taken = wake != null && !wakeTake && (mute || wakeHushed) && micWatch.others();
        boolean news = wakeNow(taken ? WakeWhen.TAKEN : state.heard(wake != null && !wakeDeaf), dark);
        if (wakeLook.rare() && wake != null) wakeTally(wake, "still listening");
        long now = SystemClock.elapsedRealtime();
        boolean opening = wake != null && !wake.sounds() && !wake.mute(); // it gives sound soon, turns mute or is lost
        boolean would = on && darkToo && pc != null && state != WakeWhen.HIDDEN && state != WakeWhen.RESTS;
        boolean gap = opening || state == WakeWhen.BUSY || wake == null && wakePace.soon(now); // from a take's microphone to the listener's no other one is open, nor from a lost one to its next try
        boolean hold = wakePace.holds(now, reached, gap) && would;
        wakeAlarm.at(wakePace.rings(now, would && !gives)); // the listener's own microphone keeps the processor on, and the link tries by itself; without it the alarm is the way back, also during a take
        long next = wakeLook.next(now, on || summoned && root != null, inUse() || news || calling || opening || proving || wakeTake || micBusy(), Math.min(wakePace.due(now), left ? wakeRest.due(now) : Long.MAX_VALUE));
        main.removeCallbacks(wakeCheck); // a listener that ended above asked for a look of its own
        if (next != WakeLook.NONE) main.postDelayed(wakeCheck, next);
        if (hold) stayAwake(next + 2 * WakeLook.CHECK_MS); else letSleep();
        hearLater(); // the PC is back, or the phone unlocked
    }

    /** The PC of the locked phone has been away for long and the alarm rang (main thread): one try to reach it, the processor on until it is
     *  through (WakePace.rang). It takes nothing else up: the PC being there again is an event of its own. */
    private void wakeTry() {
        if (closed) return;
        wakePace.rang(SystemClock.elapsedRealtime());
        UseLink pc = UseLink.linked();
        android.util.Log.i("autark", "Hey Autark: out of reach for long, one try now");
        if (pc != null) pc.reconnect();
        followWake();
    }

    /** What the listener did, for the phone's log: words nobody heard leave no other trace. */
    private void wakeTally(WakeWord listener, String when) {
        String tally = listener.tally();
        if (!tally.isEmpty()) android.util.Log.i("autark", "Hey Autark: " + when + "; " + tally + "; " + wakeLook.looks() + " looks so far");
    }

    /** Somebody may be at the phone: what changes there need not be told. Exactly what the screen broadcasts tell of – PhoneReport.lit
     *  is another matter, its display may follow later; without those broadcasts no phone counts as left alone. */
    private boolean inUse() {
        PowerManager power = service.getSystemService(PowerManager.class);
        return !watchingLock || power == null || power.isInteractive();
    }

    /** Something of "Hey Autark" ended or begins: a look soon, also where none was due for minutes. */
    private void lookSoon() {
        if (closed) return;
        wakeLook.stir();
        main.removeCallbacks(wakeCheck);
        main.postDelayed(wakeCheck, WakeLook.CHECK_MS);
    }

    /** What the listener does now, for the phone's log (once per change) and the notice; whether it changed. */
    private boolean wakeNow(WakeWhen state, boolean dark) {
        String line = state == WakeWhen.OFF ? "" : state.line(dark, appFront, root != null);
        if (line.equals(wakeLine)) return false;
        wakeLine = line;
        if (state == WakeWhen.OFF) return true;
        android.util.Log.i("autark", "Hey Autark: " + line);
        if (wakeLook.rare()) android.util.Log.w("autark", "Hey Autark: only the rare look found that, no event told of it");
        KeepAlive.hears(state.notice());
        return true;
    }

    /** A bubble the words called out goes again once nothing of that is left: no take, no call, nothing on its way, no draft. */
    private boolean putAway() {
        if (!summoned || closed || wakeTake || ticking || root == null || look == Look.PANEL || engaged() || transcribing || asking
                || awaiting != null || !draftEmpty() && !currentText().equals(leftDraft) || !outbox.waiting(company()).isEmpty()) return false;
        summoned = false;
        sync();
        return true;
    }

    /** The dark phone's processor stays on from one look to the next: while it listens, during a turn, and in the moment between the
     *  turn's microphone and the call's, when nothing else holds it. By its time limit it ends by itself. An open microphone keeps the
     *  processor on anyway (Android's audio server holds "AudioIn" for it, RecordThread in audioflinger/Threads.cpp), so this one costs
     *  nothing beside it – it is there for the moments without one: a microphone that opens, is opened anew or is tried again later,
     *  and a PC that went for a moment. With the PC away for long it is there while a take runs, until the listener's microphone gives
     *  sound again, and through the two short pauses after a lost one (WakePace.holds, soon). */
    private void stayAwake(long limit) {
        if (wakeAwake == null) {
            PowerManager power = (PowerManager) service.getSystemService(Context.POWER_SERVICE);
            wakeAwake = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "autark:hotword");
            wakeAwake.setReferenceCounted(false); // each look starts the limit anew
        }
        wakeAwake.acquire(limit);
    }

    private void letSleep() {
        if (wakeAwake != null && wakeAwake.isHeld()) wakeAwake.release();
    }

    private PowerManager.WakeLock wakeAwake;
    private boolean wakeSeenDark; // at the last look
    private boolean wakeDeaf; // its microphone went: the notice says "Listening" again only once a new one gives sound
    private boolean wakeDark; // the running listener was started for the locked phone (its limit is another: Hotword.listener)

    private void listen() {
        Hotword.follow(service); // the service may have lost the microphone type meanwhile (a new process)
        boolean dark = guarded();
        WakeWord listener = Hotword.listener(service, dark, language());
        wakeDark = dark;
        wakeAny = Hotword.anyVoice(service, dark);
        // both come from the microphone's thread: a listener that was stopped meanwhile has nothing to say any more
        if (listener.start(() -> main.post(() -> { if (wake == listener) woke(); }), () -> main.post(() -> { if (wake == listener) { wakeLost(listener); followWake(); } }),
                () -> main.post(() -> { if (wake == listener) followWake(); }))) wake = listener; // it gives sound now, or fell silent
        else wakeLost(listener);
    }

    /** The microphone went, could not be had or gives only silence: one line in the phone's log says which (review of PR 837:
     *  a deaf listener said nothing), and it is asked for again later, each time after a longer pause, so its green dot does
     *  not go on and off. A silent one is opened anew right now (followWake) and stays open through that pause. */
    private void wakeLost(WakeWord listener) {
        String why = listener.why();
        boolean anew = listener.mute();
        wakeDeaf = true;
        stopWake();
        long pause = wakePace.lost(SystemClock.elapsedRealtime());
        android.util.Log.w("autark", "Hey Autark: the microphone " + (why != null ? why : "went") + " (service holds microphone: " + KeepAlive.micTypeHeld()
                + "); " + (anew ? "opened anew, if it stays silent again in " : "again in ") + pause / 1000 + " s");
    }

    /** Something of the bubble or the page uses the microphone, or is about to. */
    private boolean micBusy() { return moon != null && moon.listens() || micTaken(); }

    /** Something other than Moonwalk's session does (MoonSession listens again by itself only without it). */
    boolean micTaken() {
        return dictation != null || stopWord != null || transcribing || asking || holdTake != null || hold.active() || recording != null || busy
                || DotCall.PHONE.active() || KeepAlive.voiceLive() || micWatch.page(SystemClock.elapsedRealtime()) || UseService.pageTakes();
    }

    /** Autark's page is given the microphone now (main thread): it goes first, and the listener comes back after it. */
    void microphone() {
        if (talk == null) { if (sendAfter == null) leaveCallTake(); finishDictation(); } // words kept, a waiting Send goes on; no call from half a take
        micWatch.given(SystemClock.elapsedRealtime());
        endMoon();
        stopWake();
        voiceChanged();
    }

    /** One of the things followWake reads changed (any thread): it looks once this is through. */
    void voiceChanged() { main.post(this::followWake); }

    /** The listener ends; its microphone is released when this returns (WakeEar.stop). One a take took over stays the take's. */
    private void stopWake() {
        main.removeCallbacks(wakeLate);
        wakeTake = false;
        WakeWord listener = wake;
        wake = null;
        if (listener == null) return;
        listener.stop();
        wakeTally(listener, "the listener ends");
        lookSoon(); // whoever stopped it need not think of starting it again
    }

    /** The words were heard and the listener keeps what is said since: the light, the panel, then wakeDictate. */
    private void woke() {
        if (wakeTake) return;
        wakeTally(wake, "the words were heard");
        lookSoon(); // the take has the microphone from here on: the listener comes back after it
        boolean dark = guarded();
        if (closed || micBusy()) { stopWake(); return; }
        if (!wakeAny) WakeLine.woke(service); // before anything is drawn; any voice only once the take proved to be for me (startDictation)
        wakeFieldVisible = !dark && look == Look.PANEL && words() != null && words().isShown();
        if (!dark && root == null) { // not drawn yet (it lay under the dark cover): it comes out for what is said now
            summoned = true;
            ensure();
            if (root == null) { summoned = false; stopWake(); return; }
        }
        if (root != null && !service.dark()) wakeLight(); // under the cover the phone lies there dark
        wakeTake = true;
        wakePace.heard();
        wakeRest.there(SystemClock.elapsedRealtime(), SystemClock.uptimeMillis(), "the words were heard"); // not activity(): the look at them may have outlasted the time
        if (dark) { wakeDictate(); return; } // by voice alone: no panel on a locked phone
        if (look != Look.PANEL || !wakePanel || writes()) wakeFrom = dodging && !place.getBoolean("tab", false) ? Look.DOT : look;
        main.postDelayed(wakeLate, WAKE_MS);
        if (look != Look.PANEL) open(); // its window says when the field is there (attach)
        else if (words() != null) wakeDictate();
    }

    /** The light from the bubble – or, while it hides in the open app or only comes out now, from its place. */
    private void wakeLight() {
        View from = look == Look.PANEL ? mic : look == Look.TAB ? tab : dot;
        if (from.isShown() && from.getWidth() > 0) { glow.show(from); return; }
        int[] screen = screen();
        glow.show(TodoPlace.clamp(resting()[0], dotPx, screen[0]) + dotPx / 2f,
                TodoPlace.clamp(resting()[1], dotPx, screen[1]) + dotPx / 2f);
    }

    /** The panel is there: the listener's running microphone becomes the take, with all that was said since the words. */
    private void wakeDictate() {
        if (micBusy()) { stopWake(); return; }
        MicSource said = wake == null ? null : wake.take();
        if (said != null) wake = null; // the take's from now on; without one the mic opens its own
        stopWake();
        UseLink link = UseLink.linked();
        if (!guarded()) dictate(said);
        // with no PC only for the words: any voice needs its check of the first seconds
        else if (said != null && link != null && (!wakeAny || link.reachable())) startDictation(link, null, null, said);
        if (said != null && dictation == null) said.stop(); // no take came of it (no link, no microphone)
        if (dictation == null) wakeGone();
    }

    /** A take without the words (Hotword.always) whose first seconds were not spoken to me (WakeCheck): a wrong reaction. The take goes with all it holds, the
     *  bubble looks as before the words – unless the person took the panel meanwhile – and the listener goes on (followWake). */
    private void wakeWrong(Dictation take) {
        if (dictation != take || transcribing) return; // finished or replaced meanwhile: the person's
        take.cancel();
        android.util.Log.i("autark", "Hey Autark: no words in the take's first seconds, folded away");
        wakeGone();
        wakeOver();
    }

    /** The phone vibrated for the words, and nothing is taken down any more. */
    private void wakeGone() { if (!wakeAny) WakeLine.gone(service); }

    /** Nothing of the words' take (cancelled) stays: the bubble looks as before it, unless the person took the panel meanwhile. */
    private void wakeOver() {
        wakeEnded();
        dropSend();
        say(null);
        if (look == Look.PANEL && wakeFrom != Look.PANEL && !writes()) show(wakeFrom);
    }

    private void wakeEnded() {
        endTalk();
        dictation = null;
        keepAwake();
        if (mic != null) { mic.clearColorFilter(); mic.setAlpha(1f); }
    }

    /** The turn that hears what is said after "Hey Autark" (WakeTalk), while its take runs. */
    private WakeTalk talk;

    private void endTalk() {
        WakeTalk ends = talk;
        talk = null;
        if (ends != null) ends.leave();
    }

    /** The turn that started the running call: it listens on beside it for "Stopp", a few seconds, and is not the bubble's take. */
    private WakeHost stopWord;
    private boolean callOff; // "Stopp" came before that call began

    private void endStopWord() {
        WakeHost ends = stopWord;
        stopWord = null;
        if (ends != null) ends.end();
    }

    /** What a turn with "Hey Autark" leads to (task 2.1.99, Stanislaus 22.12.2026: "Hey Autark, call Thomas … Join Meeting so und so",
     *  or a dictation up to the end word). On the locked phone, or once it locked meanwhile (dark), it may not be the owner until it ends (BubbleLock). */
    private final class WakeHost implements WakeTalk.Host {
        private final UseLink link;
        private final Dictation take;
        private WakeTalk hears;
        private boolean went; // a request of the locked phone was taken, to go out

        private final MicDraft visibleDraft;

        WakeHost(UseLink link, Dictation take) {
            this.link = link;
            this.take = take;
            visibleDraft = wakeFieldVisible && wakeFrom == Look.PANEL ? new MicDraft(link) : null;
        }

        private boolean dark() { return talk != null && talk.locked(); }

        @Override public void moonwalk(String words) { main.post(() -> moonSoon(link, words, 0)); }

        @Override public boolean locked() { return guarded() && BubbleLock.shows(lockChoiceNow(), true); } // in Off the lock ends the take (sync)

        @Override public boolean goes() {
            if (!TodoButton.this.locked() || BubbleLock.shows(lockChoiceNow(), true)) return false;
            main.post(TodoButton.this::sync); // it may be asked before the lock's own news is here
            return true;
        }

        @Override public void shows(String line) {
            turnLine = guarded() ? null : line;
            say(line);
            if (turnLine != null && look != Look.PANEL && !WakeLine.aloud(service)) Toast.makeText(service, line, Toast.LENGTH_LONG).show(); // neither heard nor seen
        }

        @Override public void replaces(String before, String now) {
            TextView shown = TodoButton.this.line;
            turnLine = null;
            if (before != null && shown != null && before.contentEquals(shown.getText())) say(now);
        }

        @Override public void call(String chat, String chatRef, String name, String before) {
            if (dictation != take) return;
            if (link != UseLink.linked()) { say(draftCompanyLine(link.origin())); return; }
            boolean dark = dark();
            hears = talk;
            talk = null; // wakeEnded and the call itself end the bubble's take: this one listens on for "Stopp"
            stopWord = this;
            wakeEnded();
            if (before != null) keepSpoken(link.origin(), before);
            callAhead = before != null && canAppend(link.origin());
            if (dark && place.getBoolean(HIDDEN, false)) summoned = true; // unlocked, he sees the call and can end it
            callByVoice(link, chat, chatRef, name, dark);
        }

        @Override public boolean works() { return BubbleLock.works(lockChoiceNow()); }

        @Override public void ask(String words) {
            keepSpoken(link.origin(), words);
            askLockScreen(null, null);
        }

        @Override public void hangUp() {
            if (stopWord != this) return;
            callOff = true;
            opened = null;
            forgetQuestion();
            if (DotCall.PHONE.active()) TodoButton.this.hangUp();
        }

        void end() {
            hears.leave();
            take.cancel();
        }

        @Override public boolean drafted() { return !dark() && visibleDraft != null && visibleDraft.filled() && visibleDraft.current(); }

        @Override public void send(SpokenTurn.Request request, java.util.function.Consumer<SpokenTurn.Delivery> sent) {
            if (dictation != take) return;
            if (request.text.isEmpty()) { sendDraft(request); return; }
            if (!home.maySubmit(link.origin()) && visibleDraft != null && !dark()) {
                take.cancel();
                wakeEnded();
                mayUseDraft(link);
                waitAlone(link.origin(), request.text, new ArrayList<>(), new TodoPost(), request.to, request.at, null, null,
                        () -> say("Not sent. Check phone storage."));
                return;
            }
            if (dark()) {
                boolean may = BubbleLock.works(lockChoiceNow());
                if (may && !request.hold) sendLocked(request, link.origin(), (result) -> { went = result != SpokenTurn.Delivery.DRAFT; sent.accept(result); });
                else { // nothing goes from here: not yet allowed (the question), or not heard clearly
                    holdFor(request, link.origin(), null, null);
                    if (!may) askLockScreen(null, null, request.to == null ? null : request.text);
                    sent.accept(may ? SpokenTurn.Delivery.HELD : SpokenTurn.Delivery.ASK);
                }
                return;
            }
            // Even an empty field can change destination, or lose its words to Tasks (DraftHandover), while
            // the PC reads the order or the quiet timer runs. Check before wakeEnded releases the take.
            BubbleNow.Row before = visibleDraft == null ? null : visibleDraft.row;
            boolean sameLink = link == UseLink.linked() && (openRow == null || link.origin().equals(openPlace));
            boolean current = visibleDraft == null ? draftEmpty() && joining.isEmpty() : visibleDraft.current();
            boolean mayUseField = home.maySubmit(link.origin()) && words() != null && current && (draftEmpty() || !request.separate(visibleDraft != null, before)); // folded: no field to send from
            SpokenTurn.Request apart = request.apart(before, openRow, sameLink, mayUseField);
            take.cancel(); // PC and phone have the words: they go out without the end word
            WakeLine.done(service);
            wakeEnded();
            if (apart != null) { sendAlone(apart, link.origin()); return; }
            putWords(request.text);
            handsFree = true;
            submit(false, request);
            handsFree = false;
        }

        /** "Send to Tasks" alone: the draft he sees goes there, and only as he saw it. */
        private void sendDraft(SpokenTurn.Request order) {
            boolean goes = drafted() && link == UseLink.linked();
            take.cancel();
            if (goes) WakeLine.done(service); else WakeLine.gone(service);
            wakeEnded();
            if (!goes) { if (mayUseDraft(link)) say("Not sent. The draft changed."); return; } // it stays where it is
            handsFree = true;
            submit(false, order);
            handsFree = false;
        }

        @Override public void over(boolean keep) {
            if (stopWord == this) { endStopWord(); return; }
            if (dictation != take) return;
            if (keep) { finishDictation(); return; }
            take.cancel();
            if (went) WakeLine.done(service); else wakeGone();
            wakeOver();
        }
    }

    private String turnLine; // what a turn said on the unlocked phone last: it may hold a name (sync)

    /** The Send that runs now came from the voice: nobody is there to tap "Send without screenshot". */
    private boolean handsFree;

    /** Said while an unfinished line lay in the closed panel – begun on the phone, or in the PC's Tasks field, which is the same
     *  draft: only what was said goes, with the page's picture, and that line stays as it was. With the panel open he was writing
     *  there, and the words go on with it – unless they say themselves where they go ("tell Clara …", put).
     *  If the destination changed under a plain Send, only the words wait for review, in the original company. */
    private void sendAlone(SpokenTurn.Request request, String company) {
        sendAlone(request, company, null);
    }

    private void sendAlone(SpokenTurn.Request request, String company, Dictation take) {
        int epoch = draftEpoch;
        boolean dark = locked();
        if (request.hold || dark && !BubbleLock.works(lockChoiceNow())) { // it may have locked meanwhile: nothing goes from there then
            holdFor(request, company, take == null ? null : take::taken, take == null ? null : () -> take.leave(recover));
            if (!request.hold) askLockScreen(null, null, request.to == null ? null : request.text);
            return;
        }
        boolean people = request.to != null && (request.to.people || request.to.needsRoom()); // another person reads the words alone, and a lock screen is no page (submit)
        FutureTask<TodoPost.Shot> picture = people || dark ? null : captureAtSend();
        say("Sending …");
        run(() -> {
            String[] problem = { null };
            try {
                TodoPost.Shot page = picture == null ? null : pictureIfAny(picture);
                String body = picture == null ? request.text : spokenBody(request.text, page);
                BubbleNow.Row recipient = roomFor(request.to, company);
                synchronized (outbox) {
                    if (closed || epoch != draftEpoch) { if (take != null) take.leave(recover); return; }
                    put(company, body, new TodoPost(), page, new ArrayList<>(), false, recipient, request.at);
                }
                if (take != null) take.taken();
            } catch (Failed error) {
                problem[0] = error.getMessage();
            } catch (IOException | RuntimeException error) {
                android.util.Log.w("autark", "Hey Autark: not kept for sending: " + error.getClass().getName());
                problem[0] = "Not sent. Check phone storage.";
            }
            main.post(() -> {
                if (closed || epoch != draftEpoch) {
                    if (take != null && problem[0] != null) take.leave(recover);
                    return;
                }
                say(problem[0]);
                if (problem[0] != null) { // what was said is not lost: it waits as an entry of its own
                    waitAlone(company, request.text, new ArrayList<>(), new TodoPost(), request.to, request.at, take == null ? null : take::taken, take == null ? null : () -> take.leave(recover), null);
                    return;
                }
                if (take == null) {
                    leftDraft = currentText();
                    if (look == Look.PANEL && wakeFrom != Look.PANEL && !writes()) show(wakeFrom);
                }
                if (look != Look.PANEL) holdSent(); // noted: the tick at once, the task's name once the PC took it (roundEnded)
                UseLink pc = UseLink.linked();
                if (pc == null || !pc.reachable()) Toast.makeText(service, clockLine(), Toast.LENGTH_LONG).show();
                waitsChanged();
                sendOutbox();
            });
        });
    }

    /** A request that does not go now – said to a phone that may not act while locked, or not heard clearly: his words stand in
     *  the field. Where they name a chat, they are a held entry instead, which comes back with that chat open (giveBack). */
    private void holdFor(SpokenTurn.Request request, String company, Runnable taken, Runnable left) {
        Runnable draft = () -> waitAlone(company, request.text, new ArrayList<>(), new TodoPost(), request.to, request.at, taken, left,
                () -> say("Not sent. Check phone storage."));
        if (request.to == null) { draft.run(); return; }
        int epoch = draftEpoch;
        run(() -> {
            try {
                BubbleNow.Row recipient = roomFor(request.to, company);
                synchronized (outbox) {
                    if (closed || epoch != draftEpoch) { if (left != null) left.run(); return; }
                    put(company, request.text, new TodoPost(), null, new ArrayList<>(), true, recipient, request.at);
                }
                if (taken != null) taken.run();
                main.post(this::waitsChanged);
            } catch (Failed | IOException | RuntimeException error) {
                android.util.Log.w("autark", "not kept as an entry: " + error.getClass().getName());
                main.post(draft);
            }
        });
    }

    /** A request said to a locked phone that may act: words alone – no picture of a screen, nothing of the draft. Wait briefly
     *  for a receipt, never for a reconnect. */
    private void sendLocked(SpokenTurn.Request request, String company, java.util.function.Consumer<SpokenTurn.Delivery> sent) {
        run(() -> {
            Outbox.Entry entry;
            try {
                BubbleNow.Row recipient = roomFor(request.to, company);
                synchronized (outbox) {
                    entry = put(company, request.text, new TodoPost(), null, new ArrayList<>(), false, recipient, request.at);
                    // A round might already be running. Register before it can see the new entry.
                    outbox.watch(entry, result -> main.post(() -> { if (!closed) sent.accept(result); }));
                }
            } catch (Failed | IOException | RuntimeException error) {
                android.util.Log.w("autark", "Hey Autark: not kept for sending: " + error.getClass().getName());
                main.post(() -> { if (!closed) sent.accept(SpokenTurn.Delivery.DRAFT); });
                return;
            }
            main.post(() -> {
                if (closed) return;
                main.postDelayed(() -> outbox.report(entry, SpokenTurn.Delivery.QUEUED), 3_000);
                waitsChanged();
                sendOutbox();
            });
        });
    }

    // ------------------------------------------------------------------ dictation

    /** What was in plain sight at the first tap or wake word. Never send a line that changed while the person
     *  spoke or the PC was thinking (the same line can be edited on another device). */
    private MicDraft micDraft;

    private final class MicDraft {
        final UseLink link;
        final Dictation take = dictation;
        final String text = currentText();
        final List<TodoPost.Item> files = post.files();
        final List<TodoPost.Shot> shots = post.shots();
        final BubbleNow.Row row = openRow;

        MicDraft(UseLink link) { this.link = link; }

        boolean filled() { return !text.trim().isEmpty() || !files.isEmpty() || !shots.isEmpty(); }

        boolean current() {
            if (dictation != take || closed || busy || seeking || shooting || asking || !joining.isEmpty() || recording != null
                    || DotCall.PHONE.active() || guarded() || look != Look.PANEL || foldingOver
                    || words() == null || !words().isShown() || link != UseLink.linked() || !link.reachable()
                    || !home.maySubmit(link.origin()) || row != openRow || row != null && !link.origin().equals(openPlace)) return false;
            // Editing a selection or the middle of a sentence is dictation, never an order to send the line.
            int start = field != null ? field.getSelectionStart() : draftStart;
            int end = field != null ? field.getSelectionEnd() : draftCaret;
            return matches(currentText()) && BubbleCaret.at(start, text.length()) == text.length()
                    && BubbleCaret.at(end, text.length()) == text.length();
        }

        boolean matches(String now) {
            return text.equals(now) && files.equals(post.files()) && shots.equals(post.shots());
        }
    }

    /** Only this second tap asks for an order: not a fold, Send, loss of the mic or the automatic end of a take. */
    private void dictate() {
        if (!transcribing && micDraft != null && micDraft.current() && !BubbleTyping.aiTouch()) dictation.checkClosing(micDraft.filled());
        dictate(null);
    }

    /** `said`: the microphone "Hey Autark" left open, which is the take's then, at once and alone – Android's question for the
     *  phone's sound would come between the words and the take. */
    private void dictate(MicSource said) {
        if (busy || asking || words() == null) return;
        if (dictation != null) { // a second tap ends the take, and its words stand in the line
            if (talk != null) talk.meant();
            finishDictation();
            return;
        }
        if (DotCall.PHONE.active()) { say("The call has the microphone."); return; } // the panel stays open during it
        stopAudio(true); // one microphone at a time: a running recording is attached first
        if (!Mic.allowed(service)) { withMic(() -> dictate(null)); return; }
        UseLink link = UseLink.linked();
        if (link == null) { say(UseLink.UNLINKED); return; }
        if (said == null && !mayUseDraft(link)) return;
        // Detaching a native editor can end selection action mode. Snapshot before hiding the IME.
        int start = field != null ? field.getSelectionStart() : draftStart, end = field != null ? field.getSelectionEnd() : draftCaret;
        endTyping();
        if (said != null || !PhoneAudio.on(service)) {
            startDictation(link, null, null, said);
            if (said == null && dictation != null && !BubbleTyping.aiTouch()) {
                MicDraft began = new MicDraft(link);
                if (began.current()) micDraft = began;
            }
            return;
        }
        // on the locked phone Android's question would wait behind the lock screen and the take with it: without a kept yes, the microphone alone
        if (locked() && !ProjectionKeep.parked()) { startDictation(link, null, PhoneAudioText.LOCKED, null); return; }
        // 28.11.2026 "Include phone audio": Android asks for this take first (the panel folds to the dot meanwhile, as for a photo)
        collapse();
        draftStart = start;
        draftCaret = end;
        asking = true;
        int epoch = draftEpoch;
        PhoneAudioAsk.ask(service, this::finishDictation, (projection, why) -> {
            if (epoch != draftEpoch) { PhoneAudio.release(service, projection); return; }
            asking = false;
            if (root == null || closed || dictation != null || UseLink.linked() != link) { PhoneAudio.release(service, projection); return; }
            if (look != Look.PANEL) show(Look.PANEL);
            startDictation(link, projection, why, null);
        });
    }

    /** Records a take: the microphone alone, or with the phone's sound over `projection`; `why`: why it is alone although wanted;
     *  `said`: the microphone of "Hey Autark", still open. */
    private void startDictation(UseLink link, MediaProjection projection, String why, MicSource said) {
        if (link != UseLink.linked() || said == null && !mayUseDraft(link)) {
            PhoneAudio.release(service, projection);
            if (said != null) said.stop();
            return;
        }
        stopWake(); // one microphone at a time: released before the next one opens
        dropSentPage();
        Dictation[] mine = new Dictation[1];
        MicSource source = said != null ? said : projection == null ? new Mic(service)
                : new MixedMic(service, projection, (reason) -> main.post(() -> { if (dictation == mine[0] && dictation != null) say(PhoneAudioText.line(reason)); }));
        mine[0] = new Dictation(service, link, language(), takes, sound, (text, problem) -> dictated(mine[0], text, problem), this::finishDictation, source);
        boolean dark = guarded(), talks = said != null && !Hotword.anyVoice(service, dark); // a voice without the words only dictates
        if (said != null) mine[0].called(talks ? this::keepAwake : () -> { WakeLine.woke(service); keepAwake(); }, () -> wakeWrong(mine[0]), !talks);
        if (talks) mine[0].patient();
        if (talks && dark && !wakeAny) mine[0].later(link.origin());
        if (!mine[0].start()) { source.stop(); say("The microphone did not open."); return; }
        dictation = mine[0];
        wakeWords = said != null ? mine[0] : null;
        transcribing = false;
        keepAwake();
        if (mic != null) mic.setColorFilter(ORANGE); // Autark orange while it records
        if (talks) {
            talk = new WakeTalk(service, link, mine[0], language(), dark, new WakeHost(link, mine[0]));
            talk.begin();
        }
        showWaves(mine[0]);
        say(PhoneAudioText.line(why)); // the orange mic and the waves say it listens (Stanislaus, 20.12.2026: no hint under it)
        if (talks && !dark) showHint();
    }

    private void showWaves(Dictation take) {
        if (waves != null) waves.follow(() -> dictation == take && !transcribing ? take.level() : -1);
    }

    /** The take goes to the PC (a second mic tap, Collapse, Send); the mic is dimmed until the words are there. */
    private void finishDictation() {
        if (dictation == null || transcribing) return;
        if (unmeant()) { dictation.cancel(); wakeGone(); wakeOver(); return; }
        if (talk != null) WakeLine.done(service);
        endTalk(); // by the turn itself, or the person ended the take: then nothing is called or sent by voice
        transcribing = true;
        keepAwake();
        if (mic != null) { mic.clearColorFilter(); mic.setAlpha(0.4f); }
        say(null); // the dimmed mic says it writes
        dictation.finish();
    }

    /** A take on the locked phone in which nobody could hear "Hey Autark" yet (Dictation.sure) and nobody spoke: a wrong reaction, and
     *  nothing of it is kept. When somebody spoke and it ends in the middle – the microphone went, the link went, its limit – the
     *  words wait (SpokenTurn.waits); the room's talk, once the PC knows it as that, ends by WakeHost.over. */
    private boolean unmeant() { return talk != null && dictation != null && !talk.waits(); }


    /** Heard words go at the visible or saved selection. */
    private void putWords(String text) {
        BubbleCaret.Edit put = field != null ? BubbleCaret.insert(field.getText().toString(), field.getSelectionStart(), field.getSelectionEnd(), text)
                : BubbleCaret.insert(draft, draftStart, draftCaret, text);
        setText(put.text, put.start);
    }

    private boolean canAppend(String origin) {
        return !origin.isEmpty() && origin.equals(company()) && home.maySubmit(origin);
    }

    private void keepSpoken(String origin, String text) {
        if (canAppend(origin)) putWords(text);
        else waitAlone(origin, text, new ArrayList<>(), new TodoPost(), null, 0, null, null,
                () -> say("Not sent. Check phone storage."));
    }

    /** The take's words, inserted (putWords). Send may be waiting for this take. */
    private void dictated(Dictation take, String text, String problem) {
        if (dictation != take) return;
        MicDraft began = micDraft;
        micDraft = null;
        SpokenTurn.Closing order = take.closing();
        if (order != null && sendAfter != null) {
            // Send was tapped while the order was being read. Never send its raw words to a competing destination.
            dropSend();
            order = null;
        }
        if (order != null && (began == null || !began.current() || order.chat != null && PhoneRoutes.spoken(order.chat, order.chatRef) == null)) order = null;
        boolean refused = order != null && !mayActNow(); // nothing goes from there: what was heard stands in the field, and the display asks
        if (refused) order = null;
        dictation = null;
        transcribing = false;
        keepAwake();
        if (mic != null) { mic.clearColorFilter(); mic.setAlpha(1f); }
        if (take.waits()) { // said to the locked phone with no PC there: nothing of it acts any more, its words wait as an entry later
            wakeWords = null;
            dropSend();
            UseLink link = UseLink.linked();
            say(link != null && link.reachable() ? "Autark could not hear it yet. Your words are kept." : "No connection to Autark. Your words are kept.");
            oneMoreLater();
            voiceChanged(); // it listens again now, not at the next look
            return;
        }
        if (!canAppend(take.origin())) {
            wakeWords = null;
            if (take == callTake) endCallTake();
            dropSend();
            say(draftCompanyLine(take.origin()));
            if (!text.isEmpty() || !take.kept().isEmpty()) waitAlone(take, text);
            else take.leave(() -> { });
            voiceChanged();
            return;
        }
        if (order != null) {
            if (order.ownTask(began.row != null, began.filled())) {
                sendAlone(new SpokenTurn.Request(order.text, null, 0, false, true), began.link.origin(), take);
                return;
            }
            if (!order.text.isEmpty()) putWords(order.text);
            afterDraft(take::taken);
            if (order.chat != null) {
                // This panel was opened by hand. Keep it and the preceding words, also when the app has to open.
                wakePanel = false;
                spokenCall = false;
                callOff = false;
                startCall(began.link, order.chat, order.name, PhoneRoutes.spoken(order.chat, order.chatRef), true);
            } else {
                handsFree = true;
                try { submit(false, new SpokenTurn.Request(order.text, null, 0, false, order.tasks)); }
                finally { handsFree = false; }
            }
            return;
        }
        if (!text.isEmpty()) putWords(text);
        attach(take.kept());
        post.spoken(take.spoken(), text);
        afterDraft(take::taken);
        if (refused) askLockScreen(null, null);
        boolean spokenTurn = take == wakeWords && take != ranOn;
        if (take == wakeWords) { // said to a phone whose bubble is put away: what stays as a draft is seen, now or once it is unlocked
            wakeWords = null;
            if (place.getBoolean(HIDDEN, false) && !draftEmpty()) summoned = true;
            if (summoned && root == null) sync();
        }
        if (take == callTake) { // the words for the call: they say whom (Auto), or the head's chat when none came
            endCallTake();
            if (sendAfter == null) { // Send tapped meanwhile: they are a task after all (below)
                say(problem);
                if (problem == null) {
                    long touched = callTouched;
                    callWords = currentText().trim();
                    autoOnce = callWords.isEmpty() && touched == 0; // a noise while someone looks through the chats calls nobody: it listens on
                    call();
                    if (callTake != null) callTouched = touched;
                }
                return;
            }
        }
        say(problem != null ? problem : !take.kept().isEmpty() ? heldLine() : text.isEmpty() ? "Didn't catch that." : null);
        if (look != Look.PANEL && !spokenTurn && sendAfter == null && (problem != null || !text.isEmpty() || !take.kept().isEmpty()))
            Toast.makeText(service, problem != null ? problem : "Dictation ended – your words are kept in the bubble.", Toast.LENGTH_LONG).show();
        TodoPost.Page picture = sendAfter;
        UseLink pc = sendLink;
        BubbleNow.Row to = sendRow;
        String toPlace = sendPlace;
        sendAfter = null;
        sendLink = null;
        sendRow = null;
        sendPlace = null;
        if (picture == null) return;
        String words = currentText().trim();
        // D1 (6D1): a take that came back without words and left no recording must not send the draft's pictures alone – the
        // agent read a bare screenshot as unclear. The draft stays; the person hears that nothing went.
        boolean unheard = words.isEmpty() && take.kept().isEmpty();
        if (problem != null || (words.isEmpty() && post.bare()) || unheard) {
            if (unheard && problem == null) say("Didn't catch that – nothing was sent. Say it again or type it.");
            picture.cancel();
            setBusy(false);
            dropSentPage();
            return;
        }
        submit(pc, words, picture, to, toPlace, 0);
    }

    /**
     * Recordings of the draft (BubbleSound: they stand on the disk) become chips in the strip and go along with the next Send
     * as sound Autark hears: the attach menu's audio and what nobody heard of a dictation (no plan login, no link; Einfach-Runde
     * 2 point 26: no second hearing loop; only what the locked phone took down alone is heard later, hearLater). They are the person's words, so no limit of the attach menu refuses one. True when
     * one is new.
     */
    private boolean attach(List<BubbleSound.Kept> recordings) {
        boolean added = false;
        for (BubbleSound.Kept one : recordings) {
            String path = one.file.getPath();
            boolean there = false;
            for (TodoPost.Item item : post.files()) there |= item.path.equals(path);
            if (there) continue;
            int number = post.count(TodoPost.Item.AUDIO) + 1;
            TodoPost.Item item = new TodoPost.Item(TodoPost.Item.AUDIO, path, one.dictated ? BubbleChat.dictationName(one.ms, number) : BubbleChat.audioName(one.ms, number),
                    one.mime(), one.file.length(), one.ms);
            item.pc = home.known(one.file.getName());
            post.keep(item);
            added = true;
        }
        if (added && strip != null) renderStrip();
        if (added) keepDraft();
        return added;
    }

    /** A file leaves the line, and the phone when it is here: a recording is marked first (BubbleSound.drop), so that it does not come back
     *  when the app ends before the changed draft is written. */
    private void dropFile(TodoPost.Item item) {
        post.detach(item);
        fileThumbs.remove(item);
        if (!item.here()) return;
        File file = new File(item.path);
        if (!sound.holds(file)) { file.delete(); return; }
        sound.drop(file);
        List<String> name = java.util.Collections.singletonList(file.getName());
        main.post(() -> { keepDraft(); afterDraft(() -> sound.forgotten(name)); });
    }

    /** Runs once the draft as it is now is on the disk (BubbleDraft.onDisk: a write that failed is not that). */
    private void afterDraft(Runnable job) {
        try { kept.onDisk(job); } catch (RuntimeException shutDown) { /* the service went off: the take stays as it is */ }
    }

    /** Something of the bubble records, hears or sends: a take that comes back waits for it. */
    private boolean takeRuns() {
        return busy || asking || dictation != null || recording != null || hold.active() || holdTake != null || holdEnded != null;
    }

    /**
     * 19.12.2026 (owner: after a crash, a close or a failed transcription the recording is still there): a take that lost its
     * app, its window or its link comes back into the draft – its words at the caret, what nobody heard as a recording – and
     * with it every recording of the draft from before. At the start, and after each take that was left (Dictation.leave).
     */
    private void recoverTakes() {
        main.removeCallbacks(recover);
        if (closed) return;
        if (takeRuns()) { main.postDelayed(recover, RECOVER_MS); return; }
        int epoch = draftEpoch;
        String origin = company();
        boolean readable = canAppend(origin);
        Runnable find = () -> {
            List<HeldAudio> left = readable ? sound.recover(takes, System.currentTimeMillis(), origin) : java.util.Collections.emptyList();
            main.post(() -> {
                if (closed || epoch != draftEpoch || takeRuns()) { // later; of a forgotten one nothing is left
                    for (HeldAudio take : left) take.leave();
                    recoverTakes();
                    return;
                }
                boolean here = canAppend(origin);
                if (!here) for (HeldAudio take : left) take.leave();
                String words = "";
                if (here) for (HeldAudio take : left)
                    if (take.words().isEmpty() || !outbox.waits(company(), take.words())) words = SpokenAudio.join(words, take.words()); // the app ended after its entry stood
                if (!words.isEmpty()) {
                    int at = field != null ? field.getSelectionEnd() : draftCaret; // a selection stays
                    BubbleCaret.Edit put = BubbleCaret.insert(currentText(), at, at, words);
                    setText(put.text, put.start);
                }
                List<String> gone = sound.gone(); // deleted by hand as the app ended: the PC's copy does not bring them back
                for (String name : gone) home.known(name);
                List<BubbleSound.Kept> recordings = sound.list();
                recordings.removeIf(one -> one.dictated && (!here || !origin.equals(one.origin())));
                boolean sounds = attach(recordings);
                home.back();
                settleDraft();
                if (!gone.isEmpty()) { keepDraft(); afterDraft(() -> sound.forgotten(gone)); }
                if (here) for (HeldAudio take : left) afterDraft(take::taken);
                if (!words.isEmpty() || sounds && post.count(TodoPost.Item.AUDIO) > 0) say(BACK);
            });
        };
        try { draftWork.execute(find); } catch (RuntimeException shutDown) { /* the service went off: the next start finds them */ }
    }

    private final LaterTake.Due laterDue = new LaterTake.Due();
    private boolean laterRuns; // a round runs
    private int laterTries;
    private long laterAt;
    private String laterFor = "";

    /** One more take waits for the PC. */
    private void oneMoreLater() {
        laterDue.more();
        hearLater();
    }

    /** What was said to the locked phone while no PC was there (LaterTake): once it is, the words are heard, also while the phone is still
     *  locked, and each take becomes words of the draft (waitAlone). It only stands there: no turn reads it, so nothing is called, sent or stopped by what was asked hours ago. Every look comes by
     *  (followWake), so an unlock, a link and a start each find them. */
    private void hearLater() {
        main.removeCallbacks(later);
        UseLink link = UseLink.linked();
        if (closed || link == null || !link.reachable()) return;
        String company = link.origin();
        if (!company.equals(laterFor)) { laterFor = company; laterDue.more(); laterTries = 0; laterAt = 0; }
        if (!laterDue.waits() || laterRuns) return;
        long wait = laterAt - SystemClock.elapsedRealtime();
        if (wait > 0) { main.postDelayed(later, wait); return; }
        laterRuns = true;
        laterDue.begins();
        int epoch = draftEpoch;
        HeldAudio.Hearer hearer = Dictation.hearer(link, language(), small -> { });
        LaterTake.Pack give = laterTries < LaterTake.TRIES ? null : (take) -> sound.pack(take, System.currentTimeMillis());
        Thread hears = new Thread(() -> {
            LaterTake.Round round = LaterTake.hear(takes, company, hearer, give);
            main.post(() -> laterRound(round, company, epoch));
        }, "autark-later-take");
        hears.setDaemon(true);
        hears.start();
    }

    private void laterRound(LaterTake.Round round, String company, int epoch) {
        laterRuns = false;
        UseLink link = UseLink.linked();
        if (closed || epoch != draftEpoch || link == null || !company.equals(link.origin())) { round.leave(); laterDue.more(); hearLater(); return; }
        if (!round.waits) { laterTries = 0; laterAt = 0; }
        else if (link.reachable()) laterAt = SystemClock.elapsedRealtime() + LaterTake.pause(laterTries++); // it was there and did not hear
        laterDue.ended(round.waits);
        for (LaterTake.Said one : round.said)
            waitAlone(company, one.words, one.voice, new TodoPost(), null, 0, one.take::taken, one.take::leave, () -> {
                if (canAppend(company)) attach(one.voice); // no room for an entry: a recording stands in the draft, the words wait on the phone
                one.take.leave();
                laterAt = SystemClock.elapsedRealtime() + LaterTake.pause(1);
                oneMoreLater();
            });
        if (!round.said.isEmpty() && !guarded()) say("What you said without a connection is here.");
        if (!round.said.isEmpty() || round.waits) android.util.Log.i("autark", "Hey Autark: " + round.said.size() + " kept without a connection heard" + (round.waits ? ", more waits" : ""));
        hearLater();
    }

    /** A kept recording needs no line: its chip stands in the strip (the owner, 20.12.2026: no explaining texts). */
    private String heldLine() {
        return null;
    }

    /** The take is left (the window goes, the link went): nothing more is sent, and what was said comes back into the draft. */
    private void dropDictation() {
        micDraft = null;
        boolean unmeant = unmeant();
        endCallTake();
        endTalk();
        boolean waits = dictation != null && dictation.later(); // a tap on the mic took it over: it still waits for its PC
        Runnable left = waits ? () -> { recoverTakes(); oneMoreLater(); } : recover;
        if (dictation != null) { if (unmeant) dictation.cancel(); else dictation.leave(left); }
        dictation = null;
        transcribing = false;
        keepAwake();
        dropSend();
        if (mic != null) { mic.clearColorFilter(); mic.setAlpha(1f); }
    }

    /** A Send that waited for the take's words: they do not come, and the line is free again. */
    private void dropSend() {
        if (sendAfter != null) { sendAfter.cancel(); setBusy(false); dropSentPage(); }
        sendAfter = null;
        sendLink = null;
        sendRow = null;
        sendPlace = null;
    }

    // ------------------------------------------------------------------ send and call

    /** A step that did not happen, with the line the panel says (no screenshot, the lock screen, a call's failure). */
    private static class Failed extends Exception { Failed(String message) { super(message); } }

    /** The call did not reach Autark (no answer, or no socket): the call's draft stays for the next try. */
    private static final class Unreachable extends Failed { Unreachable(String message) { super(message); } }

    private interface Job { void run() throws Exception; }

    private void run(Job job) {
        try {
            work.execute(() -> {
                try { job.run(); }
                catch (InterruptedException stop) { Thread.currentThread().interrupt(); }
                catch (Exception error) { android.util.Log.w("autark", "to-do step failed: " + error.getClass().getName()); }
            });
        } catch (RuntimeException shutDown) { /* the service went off */ }
    }

    /** The panel's moon: one tap, and the small bubble listens (MoonSession). The draft has no part in it – its words and files stay
     *  where they are, unsent (Stanislaus, 29.12.2026). Tapped again the session ends, and its job with it. An AI's finger never
     *  starts a person's job. */
    private void moonwalk() {
        if (aiTap()) return;
        if (moon != null) { endMoon(); return; }
        moonLive(null, 0);
    }

    /** The app's ways in (BubblePull.moon): its header's moon and Show on its line, also while the dot was never brought out. `there`
     *  runs once the session is open: the app steps back then, not before. One that runs is shown, not ended: his job may be in it. */
    void moonwalk(Runnable there) {
        if (closed) return;
        if (moon != null) { there.run(); return; }
        moonLive(there, 0);
    }

    /** What it needed is on now (BubblePull.moonGoes). */
    void moonOn(Runnable there) { moonLive(there, 0); }

    /** What stands between the tap and the listening bubble is asked for right here, and then it goes on by itself. */
    private void moonLive(Runnable there, int tries) {
        if (closed || moon != null) return;
        if (DotCall.PHONE.active()) { moonSays("The call has the microphone."); return; }
        if (locked()) {
            moonSays("Unlock the phone, then Moonwalk starts.");
            whenOpen(() -> moonLive(there, 0));
            return;
        }
        if (service.agentHolds()) { moonSays("An agent is working on this phone. Try again when it is done."); return; }
        if (!AgentsHere.screen(service)) { if (look == Look.PANEL) collapse(); BubblePull.askMoon(service); return; }
        UseLink pc = UseLink.linked();
        if (pc == null || !pc.moonReach()) { moonSays(UseLink.noMoon(service)); return; }
        if (!Mic.allowed(service)) {
            if (look == Look.PANEL) collapse(); // Android's question stands under the panel else
            BubblePick.microphone(service, dp(THUMB_DP), (none, problem) -> {
                if (closed) return;
                if (problem != null) moonSays(problem);
                else if (Mic.allowed(service)) main.post(() -> moonLive(there, 0));
            });
            return;
        }
        // One microphone: a take he began goes into the draft, a recording is attached, a Call that listened for whom is off.
        leaveCallTake();
        if (dictation != null && !transcribing) finishDictation();
        stopAudio(true);
        String problem = openMoon(pc, "");
        if (problem != null) {
            if (tries < MOON_TRIES) main.postDelayed(() -> moonLive(there, tries + 1), MOON_AGAIN_MS); // the last take lets go of the microphone
            else moonSays(problem);
            return;
        }
        if (look == Look.PANEL) fold();
        if (there != null) there.run();
    }

    /** Beside an open panel its own line, else a short word at the screen's edge. */
    private void moonSays(String text) {
        if (look == Look.PANEL && line != null) say(text);
        else Toast.makeText(service, text, Toast.LENGTH_LONG).show();
    }

    /** Opens the session; what went wrong, or null. */
    private String openMoon(UseLink pc, String first) {
        UseBubble bubble = service.agentBubble();
        if (bubble == null) return "Moonwalk did not start. Try again.";
        stopWake(); // its microphone is the session's now
        MoonSession next = new MoonSession(service, pc, language(), bubble, main, ended -> {
            if (moon == ended) moon = null;
            keepAwake();
            voiceChanged();
        });
        moon = next;
        pc.moonOpens(); // the model gets ready while they say the job
        if (next.start(first)) { keepAwake(); return null; }
        moon = null;
        voiceChanged();
        return "The microphone did not open. Try again.";
    }

    private static final int MOON_TRIES = 5;
    private static final long MOON_AGAIN_MS = 200;

    /** "Hey Autark, Moonwalk …": the session opens as soon as the turn that heard it has let go of the microphone. */
    private void moonSoon(UseLink pc, String first, int tries) {
        if (closed || moon != null || service.agentHolds() || pc != UseLink.linked()) return;
        if (locked()) { // Moonwalk works the screen: Android's unlock comes first
            if (!mayActNow()) return;
            whenOpen(() -> moonSoon(pc, first, 0));
            WakeLine.show(service, "Unlock the phone, then Moonwalk starts.");
            return;
        }
        if (dictation != null && tries < MOON_TRIES) { main.postDelayed(() -> moonSoon(pc, first, tries + 1), MOON_AGAIN_MS); return; }
        String problem = dictation != null || DotCall.PHONE.active() ? "The microphone is in use. Try again." : openMoon(pc, first);
        if (problem != null) WakeLine.show(service, problem);
    }

    private void submit() { submit(false); }

    private void submit(boolean omitPage) { submit(omitPage, null); }

    /** `said`: a request spoken after "Hey Autark" that stands in the field now; where and when it says itself goes before the open row. */
    private void submit(boolean omitPage, SpokenTurn.Request said) {
        if (busy || asking || words() == null) return;
        if (!mayActNow()) { // "unlock first": nothing goes from the locked phone; Send leads to the unlock, then he taps it again
            if (dictation != null) { if (talk != null) talk.meant(); finishDictation(); }
            stopAudio(true); // what records goes along
            if (dictation == null && draftEmpty()) say("Type or say something.");
            else UnlockThen.ask(service);
            return;
        }
        UseLink pc = UseLink.linked();
        if (!mayUseDraft(pc)) return;
        if (pc == null) { say(UseLink.UNLINKED); return; }
        // Never replay a tap against a later draft: the copy can fail or the destination change.
        if (!joining.isEmpty() || shooting || shots.coming()) {
            say("Not sent. When copying finishes, check the attachments and tap Send again.");
            return;
        }
        boolean dark = locked(); // asked once: a second look may already see the phone unlocked
        boolean attached = false;
        for (TodoPost.Item item : post.files()) {
            if (item.pickChat == null) continue;
            if (!visiblePick(item) || !item.fits(openRow, dark, lockSession)) {
                say("Return to the original draft to send."); return;
            }
            attached = true;
        }
        if (!attached && said == null && home.offers(company(), dark)) { say("Return to the original draft to send."); return; }
        TodoPost.Page explicit = omitPage ? post.withoutScreenshot() : null;
        if (omitPage && explicit == null) return;
        boolean wasRecording = recording != null;
        stopAudio(true); // Send while audio records: the recording goes along
        showMenu(false);
        String text = currentText().trim();
        if (dictation == null && text.isEmpty() && post.bare()) {
            if (!wasRecording) say("Type or say something.");
            return;
        }
        if (!omitPage) offerWithoutScreenshot(false);
        setBusy(true);
        dropSentPage(); // an earlier Send's
        boolean placed = said != null && said.placed();
        BubbleNow.Row to = placed ? said.to : openRow; // where the head said it goes, also when the row closes before the words are there
        String toPlace = placed ? pc.origin() : openPlace;
        // his word is a picture of the page with every Send; where another person reads, only what he attached himself
        TodoPost.Page picture = omitPage ? explicit : to != null && to.people || dark ? TodoPost.Page.none() : TodoPost.Page.required(captureAtSend()); // a lock screen is no page
        if (dictation != null) {
            sendLink = pc;
            sendRow = to;
            sendPlace = toPlace;
            sendAfter = picture;
            if (talk != null) talk.meant();
            dictation.later(null); // sent by hand now: what nobody can hear goes along as a recording
            finishDictation();
        } else {
            submit(pc, text, picture, to, toPlace, placed ? said.at : 0);
        }
    }

    /** Send (the main thread): the draft becomes an outbox entry on the worker – kept on the phone from then on – and goes out:
     *  as a task (`at`: at that time, 0: none said), or into the chat of the row `to` of the company at `toPlace`. */
    private void submit(UseLink pc, String text, TodoPost.Page picture, BubbleNow.Row to, String toPlace, long at) {
        if (pc == null || pc != UseLink.linked() || to != null && !pc.origin().equals(toPlace) || !home.maySubmit(pc.origin())) {
            picture.cancel();
            setBusy(false);
            dropSentPage();
            say(draftCompanyLine(home.origin() != null ? home.origin() : pc == null ? null : pc.origin()));
            return;
        }
        // A line that also still stands in Tasks is one task, whichever side sends it (DraftHandover.agreed).
        boolean line = to == null && at <= 0 && text.equals(currentText().trim());
        submit(pc, text, picture, to, at, line ? home.agreed(pc.origin()) : null, true);
    }

    /** `state`: the state of the line both sides agreed on that goes with it, or null; `same`: `text` is that line word for word. */
    private void submit(UseLink pc, String text, TodoPost.Page picture, BubbleNow.Row to, long at, Map<String, Object> state, boolean same) {
        int epoch = draftEpoch;
        say("Sending …");
        long progress = notice.turn();
        String company = pc.origin();
        boolean spoken = handsFree;
        run(() -> {
            try {
                TodoPost.Shot page = picture.omitted() ? null : requiredPicture(picture.capture);
                Outbox.Entry entry;
                synchronized (outbox) {
                    if (closed || epoch != draftEpoch) return;
                    if (pc != UseLink.linked()) throw new Failed(draftCompanyLine(company));
                    entry = put(company, text, post, page, new ArrayList<>(), false, to, at, state, same);
                }
                main.post(() -> {
                    if (closed || epoch != draftEpoch) return;
                    if (entry.line != null) home.sent(state);
                    draftSent(); setBusy(false);
                    notice.stored(progress, entry.id);
                    awaiting = entry.id; awaitingHold = false; waitsChanged(); sendOutbox();
                });
            } catch (Failed error) {
                main.post(() -> {
                    if (closed || epoch != draftEpoch) return;
                    if (spoken && error instanceof NoPicture) { submit(pc, BubbleChat.withNote(text, NO_PAGE_NOTE), TodoPost.Page.none(), to, at, state, false); return; }
                    setBusy(false);
                    dropSentPage();
                    say(error.getMessage());
                    if (error instanceof NoPicture) offerWithoutScreenshot(true);
                });
            } catch (IOException | RuntimeException error) {
                android.util.Log.w("autark", "to-do send failed: " + error.getClass().getName());
                main.post(() -> {
                    if (closed || epoch != draftEpoch) return;
                    setBusy(false);
                    dropSentPage();
                    say("Not sent. Check phone storage.");
                });
            }
        });
    }

    /**
     * The worker thread (Einfach-Runde 29.11.2026: the bubble sends tasks through tasks.addLine, the Tasks line's own door;
     * Einfach-Runde 2 point 26: through the durable outbox): one Outbox entry with the words, every shot of `from` (the page
     * at Send last), every file of the attach menu (moved in) and the dictated audio nobody heard (`voice`, recordings Autark
     * hears). Words too long for one line go whole as a file (BubbleChat.tooLong), files too many for one in entries behind it
     * (Outbox.putAll). `held`: it does not go out and comes back into the bubble instead (Outbox.WAIT, giveBack);
     * without a screenshot (Android 8–10) the words say so (NO_SHOT_NOTE) – both on the words' line, never a to-do of their own.
     * `to`: the opened row it was written into, or the chat or task it was said for (BubbleNow), else null; where another person
     * reads nothing is said about a picture. `at`: when the task is due, as it was said (epoch ms), or 0. `state`: the state of the line
     * both sides agreed on that goes with it, or null; `same`: `text` is that line word for word (only so, and with nothing added, it has the line's one client id).
     */
    private Outbox.Entry put(String company, String text, TodoPost from, TodoPost.Shot currentPage, List<BubbleSound.Kept> voice, boolean held, BubbleNow.Row to, long at, Map<String, Object> state, boolean same) throws Failed, IOException {
        if (!held && !mayActNow()) throw new Failed("Unlock the phone and tap Send again.");
        boolean whole = BubbleChat.tooLong(text);
        String body = whole ? BubbleChat.beginning(text) : text;
        if (currentPage == null && Build.VERSION.SDK_INT < 30 && (to == null || !to.people)) body = BubbleChat.withNote(body, NO_SHOT_NOTE);
        List<Outbox.Part> parts = new ArrayList<>();
        for (TodoPost.Shot shot : from.shotsWith(currentPage)) parts.add(new Outbox.Part(BubbleChat.shotName(parts.size() + 1), "image/jpeg", shot.jpeg));
        if (whole) parts.add(new Outbox.Part(BubbleChat.WHOLE, "text/plain", text.getBytes(StandardCharsets.UTF_8)));
        boolean shares = home.isFor(company);
        for (TodoPost.Item item : from.files()) {
            Map<String, Object> pc = item.pc;
            if (item.pickChat != null && (!shares || !company.equals(company())
                    || !item.fits(to, locked(), lockSession)))
                throw new Failed("Not sent. Return to the original draft.");
            if (!item.here() && !shares) throw new Failed("“" + item.name + "” belongs to your other company. Remove it, or switch back.");
            parts.add(new Outbox.Part(item.name, item.mime, item.here() ? new File(item.path) : null, pc != null && shares ? item.onPc() : null));
        }
        int number = 0;
        for (BubbleSound.Kept one : voice) parts.add(new Outbox.Part(BubbleChat.dictationName(one.ms, ++number), one.mime(), one.file));
        // 2.1.114: the sound of the spoken words goes along for the model that hears; another person reads the words alone
        List<Object> spoken = new ArrayList<>();
        for (TodoPost.Spoken one : whole || (to != null && to.people) ? new ArrayList<TodoPost.Spoken>() : from.spokenIn(text)) {
            if (parts.size() >= BubbleChat.FILES_MAX) break;
            String name = BubbleChat.dictationName(one.sound.ms, ++number);
            parts.add(new Outbox.Part(name, one.sound.mime(), one.sound.file));
            Map<String, Object> where = BubbleChat.spokenAt(body, one.words, name);
            if (where != null) spoken.add(where);
        }
        boolean exact = same && body.equals(text) && parts.size() == from.files().size();
        Map<String, Object> chat = to == null ? null : BubbleNow.to(to);
        if (!spoken.isEmpty()) { if (chat == null) chat = Json.map("spoken", spoken); else chat.put("spoken", spoken); }
        if (to == null && at > 0) { if (chat == null) chat = Json.map("slotAt", at); else chat.put("slotAt", at); }
        if (held) { if (chat == null) chat = Json.map(Outbox.WAIT, true); else chat.put(Outbox.WAIT, true); }
        return outbox.putAll(company, body, parts, System.currentTimeMillis(), chat, state, exact).get(0);
    }

    private Outbox.Entry put(String company, String text, TodoPost from, TodoPost.Shot currentPage, List<BubbleSound.Kept> voice, boolean held, BubbleNow.Row to, long at) throws Failed, IOException {
        return put(company, text, from, currentPage, voice, held, to, at, null, false);
    }

    /** Whether words may go from the lock screen now (the person's choice, BubbleLock): the use bubble asks before its field. */
    BubbleLock.Access access(boolean screenOff) { return BubbleLock.access(lockChoiceNow(), screenOff || locked()); }

    boolean mayWrite() { return access(false) != BubbleLock.Access.CLOSE; }

    /**
     * The line written into the use bubble (UseBubble, main thread): through this same outbox, so a dead link loses nothing,
     * but as one phoneUse.line for the run `job` that holds the phone, never a task (`chat`: for a PC from before phoneUse.line). `taken` runs on the main
     * thread once the PC has it; `lost` when the PC says that run no longer holds the phone (or refuses it for good).
     */
    void line(UseState.Run holder, String words, Runnable taken, Runnable lost) {
        boolean wasLocked = locked(); // as the person sent it
        String choice = lockChoiceNow();
        String reply = BubbleLock.reply(choice, wasLocked, words);
        if (reply == null) { lost.run(); UnlockThen.ask(service); return; } // his words stay in the field; he sends them unlocked
        String company = company();
        run(() -> {
            Outbox.Entry entry;
            try {
                if (!mayWrite()) { main.post(lost); return; }
                if (UseLink.lineHere(holder, reply, () -> main.post(taken), () -> main.post(lost))) return;
                entry = outbox.putLine(company, holder.job, reply, System.currentTimeMillis());
            } catch (IOException | RuntimeException error) {
                android.util.Log.w("autark", "bubble line failed: " + error.getClass().getName());
                main.post(() -> {
                    Toast.makeText(service, "Sending failed – no room on the phone?", Toast.LENGTH_LONG).show();
                    lost.run();
                });
                return;
            }
            main.post(() -> {
                lineTaken.put(entry.id, taken);
                lineLost.put(entry.id, lost);
                UseLink link = UseLink.linked();
                if (link == null || !link.reachable()) Toast.makeText(service, clockLine(), Toast.LENGTH_LONG).show();
                showClock();
                sendOutbox();
            });
        });
    }

    /** The company the bubble sends to now (its link's place; an entry waits for that company's link, never another's). */
    private static String company() {
        UseLink link = UseLink.linked();
        return link == null ? "" : link.origin();
    }

    private String draftCompanyLine(String origin) {
        String name = origin == null || origin.isEmpty() ? null : MainActivity.draftCompanyName(service, origin);
        return name != null ? "This draft belongs to " + name + "." : "This draft belongs to another company.";
    }

    private boolean mayUseDraft(UseLink link) {
        if (home.maySubmit(link == null ? null : link.origin())) return true;
        say(draftCompanyLine(home.origin()));
        return false;
    }

    /**
     * The one send loop (the main thread): a round on the worker now – oldest entry first, one at a time, the first that
     * waits ends it – unless one runs; after a round that ended waiting the next comes after Again.againIn(tries,
     * Again.SEND), and sync() starts one whenever the link stands again. No link: the next link starts it.
     */
    private void sendOutbox() {
        main.removeCallbacks(outboxRound);
        if (sending) { roundAgain = true; return; } // a round runs: one more right after it (an entry put meanwhile)
        UseLink link = UseLink.linked();
        if (closed || link == null || !outbox.has(link.origin())) return;
        sending = true;
        roundAgain = false;
        run(() -> {
            Outbox.Round round = outbox.round(wire(link), link.origin());
            List<String[]> taken = new ArrayList<>(); // per entry Autark took: {who got it or null, its name or null, the task's title or null}
            for (int i = 0; i < round.results.size(); i++) {
                Object result = round.results.get(i);
                if (!"task".equals(round.sent.get(i).kind)) { taken.add(null); continue; } // a log entry or a bubble line is no task: no toast
                String receiver = BubbleChat.receiverId(result); // the door's own default receiver (rebuild tasks P5/P7): its owner, else the assistant
                taken.add(new String[] { receiver, receiver == null ? null : agentName(link, receiver), BubbleChat.taskTitle(result) });
            }
            main.post(() -> roundEnded(round, taken));
        });
    }

    /** A round ended (the main thread): for what Autark took a toast naming the task and who got it (sentTo); what it
     *  refused, or the app before held, comes back into the bubble (waitsChanged); the clock. */
    private void roundEnded(Outbox.Round round, List<String[]> taken) {
        sending = false;
        if (closed) return;
        for (int i = 0; i < round.sent.size(); i++) {
            lineLost.remove(round.sent.get(i).id);
            Runnable then = lineTaken.remove(round.sent.get(i).id);
            if (then != null) then.run();
            if ("chat".equals(round.sent.get(i).kind)) { lineSent(round.sent.get(i)); continue; }
            if (!"task".equals(round.sent.get(i).kind)) continue;
            sentTo(taken.get(i));
            if (!round.sent.get(i).id.equals(awaiting)) { clearNotice(round.sent.get(i).id); continue; } // one that waited and went later
            awaiting = null;
            if (awaitingHold) holdSent();
            else if (!busy && notice.owns(round.sent.get(i).id) && look == Look.PANEL && words() != null && draftEmpty()) sent();
            else settled(round.sent.get(i).id); // the receipt can come behind the dot
        }
        for (Outbox.Entry held : round.held) { // waitsChanged, below, brings it back into the bubble
            if (held.id.equals(awaiting)) { awaiting = null; dropSentPage(); }
            clearNotice(held.id);
            if (look != Look.PANEL || guarded() || !draftEmpty()) Toast.makeText(service, "Not sent. Your words wait in the bubble.", Toast.LENGTH_LONG).show();
        }
        for (int i = 0; i < round.refused.size(); i++) {
            if (!"line".equals(round.refused.get(i).kind)) continue; // a refused log entry is nobody's words
            lineTaken.remove(round.refused.get(i).id);
            Runnable lost = lineLost.remove(round.refused.get(i).id);
            Toast.makeText(service, ("Not sent – ") + round.why.get(i), Toast.LENGTH_LONG).show();
            if (lost != null) lost.run();
        }
        needsUpdate = round.update;
        if (round.retry()) {
            outboxTries++;
            main.postDelayed(outboxRound, Again.againIn(outboxTries, Again.SEND));
            if (notice.owns(awaiting) && !awaitingHold && look == Look.PANEL && words() != null && currentText().isEmpty()) {
                if (needsUpdate.contains(awaiting)) sayFor(awaiting, UPDATE_PC);
                else sayFor(awaiting, clockLine());
                main.postDelayed(pageOver, sentPage.rest(SystemClock.elapsedRealtime())); // the panel stays open here: seen, then gone
            }
        } else outboxTries = 0;
        // A PC awaiting its update can still take a task added during this round.
        if (roundAgain && !round.waiting) sendOutbox();
        waitsChanged();
    }

    /** A line that goes by itself, unless another took its place. */
    private void brief(String text) {
        say(text);
        long tick = notice.turn();
        main.postDelayed(() -> { if (notice.current(tick)) say(null); }, DONE_MS);
    }

    /** A line into an opened row went out: the panel stays for the next one and shows it; a toast only when the person is elsewhere.
     *  One that said itself where it goes ("tell Builder …") has no row open: the toast names the place, and the panel folds as after a task. */
    private void lineSent(Outbox.Entry entry) {
        boolean here = entry.id.equals(awaiting);
        if (here) awaiting = null;
        if (!here || look != Look.PANEL || openRow == null) {
            Toast.makeText(service, locked() ? "✓ Sent." : "✓ Sent to “" + Json.str(entry.fields, "name") + "”", Toast.LENGTH_SHORT).show();
            if (here && !busy && notice.owns(entry.id) && look == Look.PANEL && draftEmpty()) sent();
            else if (here) settled(entry.id);
            else clearNotice(entry.id);
            return;
        }
        if (notice.owns(entry.id)) brief("✓ Sent.");
        main.postDelayed(pageOver, sentPage.rest(SystemClock.elapsedRealtime()));
        loadLines();
    }

    /** The link's calls for the outbox: Autark's refusal for good (a bad request, not allowed; for phoneUse.line also that its run
     *  no longer holds the phone) ends the tries – what the person wrote then waits for them (Outbox) –; no socket, no
     *  answer or a passing refusal waits – a socket that answered nothing in time is dropped and connects anew (20.11.: six
     *  recordings arrived after 14 hours on a dead socket), instead of a ping before every send. */
    private Outbox.Wire wire(UseLink link) {
        UseLink.Pinned pinned = link.pinned();
        return (method, params) -> {
            if (UseLink.linked() != link) throw new Outbox.Waiting();
            try { return pinned.request(method, params, CALL_MS); }
            catch (UseLink.Refused refused) {
                if (refused.late) link.reconnect();
                if (!refused.late && (Outbox.forGood(method, refused.code)
                        || params.containsKey("chatRef") && "unavailable".equals(refused.code))) throw new Outbox.Refused(refused.getMessage(), refused.code);
                throw new Outbox.Waiting();
            }
        };
    }

    // ------------------------------------------------------------------ what is left of the line shared with the Tasks page (DraftHandover)

    private void onMain(Runnable job) throws InterruptedException {
        FutureTask<Void> done = new FutureTask<>(job, null);
        main.post(done);
        try { done.get(); }
        catch (ExecutionException failed) { throw new IllegalStateException(failed.getCause()); }
    }

    /** A draft from the time of the shared line meets this PC once (the main thread; one round at a time). */
    private void settleDraft() {
        main.removeCallbacks(settleRound);
        UseLink link = UseLink.linked();
        if (closed || link == null) return; // the next link starts one (sync)
        if (link != settleLink) { settleLink = link; home.linked(); }
        if (settlesDraft || !home.unsettled(link.origin())) return;
        settlesDraft = true;
        run(() -> {
            boolean later = true;
            try { later = home.settle(wire(link), link.origin()); }
            finally {
                boolean again = later;
                main.post(() -> {
                    settlesDraft = false;
                    settleTries = again ? settleTries + 1 : 0;
                    if (!closed && again) main.postDelayed(settleRound, Again.againIn(settleTries, Again.SEND));
                });
            }
        });
    }

    private LinearLayout questionRows; // where the open panel asks (renderQuestion)
    private Runnable onYes, onNo; // set while the question stands
    private String asked;
    private boolean returning; // giveBack is reading an entry
    private boolean filling; // do not persist a half-restored draft

    /** Whether what he says or sends may act now: unlocked, or the one setting says Autark works on the lock screen. */
    private boolean mayActNow() { return !locked() || BubbleLock.works(lockChoiceNow()); }

    /** The locked phone may not do this: his words stay in the bubble, and the display asks whether Autark may work on the lock
     *  screen too. Yes: Android's unlock, then the setting, then `then`. No: the setting stays, and `no` runs. */
    private void askLockScreen(Runnable then, Runnable no) { askLockScreen(then, no, null); }

    /** words: shown with the question where they are not in the field (holdFor). */
    private void askLockScreen(Runnable then, Runnable no, String words) {
        if (closed) return;
        asked = words;
        onYes = then == null ? () -> { } : then;
        onNo = no;
        if (root == null) {
            if (place.getBoolean(HIDDEN, false)) summoned = true;
            sync();
        }
        if (root != null && look != Look.PANEL) show(Look.PANEL);
        renderQuestion();
    }

    private void renderQuestion() {
        if (questionRows == null || onYes == null && questionRows.getChildCount() == 0) return;
        boolean stands = root != null && look == Look.PANEL;
        int before = stands ? panelHeight() : 0;
        questionRows.removeAllViews();
        if (onYes != null) {
            if (asked != null) questionRows.addView(message("", asked, 3, null), new LinearLayout.LayoutParams(-1, -2));
            questionRows.addView(message("", BubbleLock.QUESTION + " " + BubbleLock.WARNING, 5, null), new LinearLayout.LayoutParams(-1, -2));
            LinearLayout answers = new LinearLayout(service);
            answers.setOrientation(LinearLayout.HORIZONTAL);
            answers.setGravity(Gravity.END);
            answers.addView(quickButton("No", "No: leave the lock screen as it is", () -> answer(false)));
            answers.addView(quickButton("Yes", "Yes: let Autark work on the lock screen", () -> answer(true)));
            questionRows.addView(answers, new LinearLayout.LayoutParams(-1, -2));
        }
        if (stands) moveBy(before);
    }

    private void forgetQuestion() {
        onYes = onNo = null;
        asked = null;
        renderQuestion();
    }

    /** Only his own finger answers: no voice, and no agent. */
    private void answer(boolean yes) {
        Runnable then = onYes, no = onNo;
        if (then == null || aiTap() || service.agentHolds()) return;
        forgetQuestion();
        if (!yes) { if (no != null) no.run(); return; }
        Runnable allow = () -> { BubbleSettings.choose(place, BubbleLock.WORKS); switched(); then.run(); };
        if (!locked()) allow.run();
        else whenOpen(allow);
    }

    /** What did not go out – held by the app before, refused, or never taken by the PC – comes back into the bubble as his words
     *  with their files, one at a time and only into an empty field of its company; nothing of it is sent by itself. The entry
     *  stays until the draft stands on the disk (Outbox.giveBack). */
    private void giveBack() {
        if (closed || returning || guarded()) return;
        List<Outbox.Entry> held = outbox.waiting(company());
        if (held.isEmpty()) return;
        Outbox.Entry first = held.get(0);
        Map<String, Object> to = first.fields == null ? new java.util.HashMap<>() : first.fields;
        String chat = Json.str(to, "chat"), ref = Json.str(to, "chatRef"), name = Json.str(to, "name");
        BubbleNow.Row row = chat == null || ref == null ? null : new BubbleNow.Row(Boolean.TRUE.equals(to.get("task")), chat,
                name == null ? "" : name, "", 0, false, 0, false, false, true, false, ref, 0, Json.str(to, "roomPublished"));
        boolean panel = root != null && look == Look.PANEL;
        if (!draftEmpty() || takeRuns() || !canAppend(first.place) || openRow != null && (row == null || !openRow.id.equals(row.id) || !java.util.Objects.equals(openRow.chatRef, ref)
                || !java.util.Objects.equals(openRow.roomPublished, row.roomPublished))) {
            if (panel && !draftEmpty() && (line == null || line.length() == 0)) say("Words that did not go out come back when the field is empty.");
            return;
        }
        if (row != null && !panel) return; // its chat opens with the panel
        returning = true;
        int epoch = draftEpoch, choice = rowChoice;
        run(() -> {
            Outbox.Back back = null;
            try { back = outbox.giveBack(first.id); }
            catch (IOException | RuntimeException error) { android.util.Log.w("autark", "words not given back: " + error.getClass().getName()); }
            Outbox.Back got = back;
            main.post(() -> {
                returning = false;
                if (closed || got == null || epoch != draftEpoch || choice != rowChoice || !draftEmpty() || takeRuns() || guarded() || !canAppend(first.place)) return;
                if (row != null) {
                    if (root == null || look != Look.PANEL) return;
                    if (openRow == null) { showingSettings = false; grow(quick, true); enter(row, first.place); renderArrow(); }
                }
                if (row != null && openRow == null) return;
                filling = true;
                try {
                    if (!got.text.isEmpty()) putWords(got.text);
                    for (Outbox.BackFile one : got.files) keepBack(one);
                    if (strip != null) renderStrip();
                } finally { filling = false; }
                synchronized (outbox) {
                    outbox.returning(first.id);
                    keepDraft();
                }
                String note = first.why() == null ? "Not sent. Your words are back here."
                        : "Not sent" + (name == null ? ". " : " to “" + name + "”. ") + first.why();
                if (root != null && look == Look.PANEL) say(note);
                else Toast.makeText(service, note, Toast.LENGTH_LONG).show();
            });
        });
    }

    private void keepBack(Outbox.BackFile one) {
        if (one.file == null) { post.keep(TodoPost.Item.onPc(Json.map("fileId", one.fileId, "name", one.name, "mime", one.mime))); return; }
        String mime = one.mime == null ? "" : one.mime;
        String kind = one.recording || mime.startsWith("audio/") ? TodoPost.Item.AUDIO : mime.startsWith("image/") ? TodoPost.Item.PHOTO : TodoPost.Item.FILE;
        BubbleNow.Row row = openRow;
        TodoPost.Item item = one.recording ? new TodoPost.Item(kind, one.file.getPath(), one.name, one.mime, one.file.length(), 0)
                : new TodoPost.Item(kind, one.file.getPath(), one.name, one.mime, one.file.length(), 0,
                        row == null ? "" : row.id, row != null && row.task, row == null ? "" : BubbleNow.title(row), null,
                        row == null ? null : row.chatRef, row == null ? null : row.roomPublished);
        if (one.recording) item.pc = home.known(one.file.getName());
        post.keep(item);
    }

    private void waitsChanged() {
        giveBack();
        showClock();
    }

    /** What did not go out from a take – said without the end word, unclear, or nobody sent it – stays his draft. */
    private void waitAlone(Dictation take, String text) {
        waitAlone(take.origin(), text, take.kept(), new TodoPost(), null, 0, take::taken, () -> take.leave(() -> { }),
                () -> { take.leave(() -> { }); say("Not sent. Check phone storage."); });
    }

    /** Words and recordings that did not go out stand in the draft. Where the field is not theirs – the bubble stands for the other
     *  company – they become a held entry that comes back there (giveBack); when the phone takes no file for it, or stands linked
     *  to nothing, `stays` says what else becomes of them. `taken`: they stand on the disk elsewhere, so their take can go;
     *  `left`: nothing became of them here, their take comes back later. */
    private void waitAlone(String company, String text, List<BubbleSound.Kept> voice, TodoPost said, BubbleNow.Row to, long at, Runnable taken, Runnable left, Runnable stays) {
        int epoch = draftEpoch;
        if (canAppend(company)) {
            if (!text.isEmpty()) putWords(text);
            attach(voice);
            for (TodoPost.Spoken one : said.spokenIn(text)) post.spoken(one.sound, one.words);
            if (taken != null) afterDraft(taken);
            if (place.getBoolean(HIDDEN, false)) summoned = true; // seen once the phone is unlocked
            if (summoned && root == null) sync();
            return;
        }
        run(() -> {
            boolean done = false;
            try {
                synchronized (outbox) {
                    if (closed || epoch != draftEpoch) { if (left != null) left.run(); return; }
                    if (!company.isEmpty()) { put(company, text, said, null, voice, true, to, at); done = true; }
                }
            } catch (Failed | IOException | RuntimeException error) { android.util.Log.w("autark", "not kept as an entry: " + error.getClass().getName()); }
            if (done && taken != null) taken.run();
            boolean stands = done;
            main.post(() -> {
                if (closed || epoch != draftEpoch) { if (!stands && left != null) left.run(); return; }
                if (stands) showClock();
                else if (stays != null) stays.run();
                else if (left != null) left.run();
            });
        });
    }

    /** The dot's clock: shown while the outbox holds an entry for this company that Autark has not taken, or one that waits for him. */
    private void showClock() {
        if (dotClock != null) dotClock.setVisibility(outbox.has(company()) || !outbox.waiting(company()).isEmpty() ? View.VISIBLE : View.GONE);
    }

    private static final String UPDATE_PC = "Sends after you update Autark on your computer.";

    private String clockLine() {
        return "🕓 Kept on the phone – it goes out by itself as soon as Autark is reachable.";
    }

    /** task_244tjyzf: for the call in the bubble only (a send is a task, no chat is looked up for it) – the chat the head
     *  showed when the call began (`to`) and its agent {chatId, agentId}, never ui.state's last chat or any newer target;
     *  null in a room of people; gone or archived: Failed (no other chat is guessed). */
    private String[] chatTarget(UseLink link, String to) throws Failed, InterruptedException {
        if (link == null) throw new Unreachable(UseLink.UNLINKED);
        if (to == null) throw new Failed("No chat for the call – hold Call and pick the chat.");
        Object summary = answer(link, "chats.get", Json.map("id", to));
        if (!BubbleTarget.callable(to, summary)) {
            main.post(() -> { if (to.equals(headId)) { headGone = true; renderHead(); } });
            throw new Failed("The chat for the call is gone. Hold Call and pick another.");
        }
        return BubbleTarget.sendTo(to, summary);
    }

    /** The assistant's name for the line that says who took it; null when Autark does not say. */
    private String agentName(UseLink link, String agentId) throws InterruptedException {
        try { return BubbleChat.agentName(link.request("agents.get", Json.map("id", agentId), CALL_MS)); }
        catch (UseLink.Refused unnamed) { return null; }
    }

    /** Which task and who took it, in one short line (a toast over the app the person is in): "✓ Aufgabe „…“ → Mia" (BubbleChat.sentLine). */
    private void sentTo(String[] taken) {
        String line = locked() ? "✓ Sent." : BubbleChat.sentLine(taken == null ? null : taken[2], taken == null ? null : taken[1]);
        Toast.makeText(service, line, Toast.LENGTH_SHORT).show();
    }

    /** One call of the call's path to Autark, waited for on this worker thread (at most CALL_MS): no socket or no answer is
     *  Unreachable – a socket that answered nothing in time is dropped and connects anew –, Autark's refusal is Failed. */
    private Object answer(UseLink link, String method, Map<String, Object> params) throws Failed, InterruptedException {
        try { return link.request(method, params, CALL_MS); }
        catch (UseLink.Refused refused) {
            if (refused.late) { link.reconnect(); throw new Unreachable("Autark did not answer."); }
            if (UseLink.UNLINKED.equals(refused.getMessage())) throw new Unreachable(UseLink.UNLINKED);
            throw new Failed(refused.getMessage());
        }
    }

    /** The task is there: ✓, the draft empty, back to the dot. */
    private void sent() {
        if (busy) return; // a prior receipt never unlocks a newer Send
        say("✓");
        long tick = notice.turn();
        main.postDelayed(() -> {
            if (busy) return;
            if (!notice.current(tick)) { if (awaiting == null) dropSentPage(); return; } // a newer line stays to be read, a newer Send keeps its page
            if (dictation != null || recording != null || camera != null || !draftEmpty()) { dropSentPage(); return; } // an open camera stays for the next shots
            say(null);
            if (look == Look.PANEL) fold();
        }, DONE_MS);
    }

    /** task_7h78g0xj (main thread): the phone forgot the company at `origin` this draft was for – a running take or
     *  recording ends unkept, the words, shots, files and everything recorded go (their copies too) and so do its outbox entries not taken yet,
     *  so nothing of it reaches a company paired later on that origin. */
    void forgetDraft(String origin) {
        synchronized (outbox) { draftEpoch++; }
        shooting = asking = false;
        outbox.forget(origin);
        showClock();
        for (Dictation take : new Dictation[] { dictation, holdTake, holdEnded }) if (take != null) take.cancel();
        stopAudio(false);
        dropDictation();
        dropHold();
        HeldAudio.wipe(takes);
        sound.wipe();
        headId = null; // task_244tjyzf: that company's recipient goes with its draft
        headTitle = null;
        headDevice = null;
        home.forget();
        setBusy(false);
        dropSentPage();
        draftSent();
    }

    /** The draft went out: no text, no shots, no files (their copies on the phone go too) – the next opening starts a new draft. */
    private void draftSent() {
        for (TodoPost.Item item : post.files()) if (item.here()) new File(item.path).delete();
        fileThumbs.clear();
        post.clear();
        offerWithoutScreenshot(false);
        draft = "";
        draftStart = draftCaret = -1;
        if (field != null) setText("");
        if (strip != null) renderStrip();
        refreshHead(); // no draft now: the head follows the phone's call target again
        keepDraft(); // empty: its file goes
    }

    /** The draft as it is now goes to the phone's disk (BubbleDraft, off this thread): the field's text and caret, else the
     *  text kept while the window is gone; with the recipient it keeps and its company (DraftHome). Nothing of all that: the file
     *  goes. Not once the bubble closed – its teardown must not overwrite the words kept for the next start. */
    private void keepDraft() {
        if (closed || filling) return;
        String text = field != null ? field.getText().toString() : draft;
        int caret = field != null ? field.getSelectionEnd() : draftCaret;
        if (micDraft != null && !micDraft.matches(text)) micDraft = null;
        if (overWords != null && !text.contentEquals(overWords.getText())) { overWords.setText(text); keepSend(); }
        if (post.missingPage() && text.isEmpty() && post.bare()) offerWithoutScreenshot(false);
        if (!busy && !draftEmpty()) dropSentPage(); // the next words are a new draft
        home.edited(company());
        kept.changed(text, caret, headDevice, headId, home.state());
    }

    /** An AI tap on Send or Call stays the person's. */
    private boolean aiTap() {
        if (!BubbleTyping.aiTouch()) return false;
        say("Send and Call stay yours – the AI doesn't tap them.");
        return true;
    }

    /**
     * The same page and outgoing-call path as the in-app call. The call runs in the page, and until 22.12.2026 the bubble always
     * closed and the app came up for it, only to step back once connected (Stanislaus: "da geht es in die Autark-App rein, dann
     * geht's wieder raus … und die Bubble geht zu"). A page that is alive behind the panel now takes the call where it is
     * (MainActivity.callBehind); the app comes up only without one (callInApp). The draft stays in the bubble.
     */
    private void call() {
        boolean skipAuto = autoOnce;
        autoOnce = false;
        spokenCall = false;
        if (busy) return;
        micDraft = null; // Call tapped while the mic's answer was on its way: no second order
        if (callTake != null && callTake == dictation) { callTouched = 0; finishDictation(); return; } // the second tap: these were the words
        if (DotCall.PHONE.active()) { say("A call is already running."); return; }
        if (!mayActNow()) { askThenCall(() -> { autoOnce = skipAuto; if (root != null) call(); }); return; }
        if (!Mic.allowed(service)) { withMic(() -> { autoOnce = skipAuto; call(); }); return; }
        UseLink link = UseLink.linked();
        if (link == null || !link.reachable()) {
            String line = UseLink.UNLINKED;
            say(line);
            if (link != null) callFailure(link.origin(), headId, "device unreachable");
            return;
        }
        if (!mayUseDraft(link)) return;
        if (!skipAuto && words() != null && Mic.allowed(service)
                && BubbleTarget.listensFirst(autoOn(link.deviceId()), currentText(), dictation != null || recording != null || asking)) { listenForCall(link); return; }
        if (!skipAuto && BubbleTarget.asksAuto(autoOn(link.deviceId()), currentText())) { callAuto(link, currentText().trim()); return; } // Auto: the words say whom
        if (BubbleTarget.seekFirst(headId, headGone)) { callWhenChat(link); return; } // no chat yet: the PC's last chat is asked for and the call goes on with it
        String problem = headProblem();
        if (problem != null) { say(problem); if (pick.getVisibility() != View.VISIBLE) togglePick(); return; }
        String route = PhoneRoutes.call(headId);
        if (route == null) { say("This chat cannot be called."); callFailure(link.origin(), headId, "route-refused"); return; }
        // Behind the panel the page may open the microphone: the panel's window is this app's, so the app counts as in use.
        startCall(link, headId, headTitle, route, look == Look.PANEL);
    }

    /** Call tapped on a locked phone that may not act (mayActNow): the question; after Yes and after No alike the call he tapped
     *  starts once the phone is unlocked. */
    private void askThenCall(Runnable call) {
        askLockScreen(call, () -> { say("Unlock the phone, then the call starts."); whenOpen(call); });
    }

    /** The call in this chat. `behind`: the page behind the bubble may take it, when one is alive there. */
    private void startCall(UseLink link, String chat, String title, String route, boolean behind) {
        callWake = wakePanel;
        dropDictation();
        // Keep the red stop in the same open draft. If the page cannot take the call behind it,
        // callInApp() collapses the panel and attaches the note as usual.
        if (recording != null && (!behind || look != Look.PANEL || link != UseLink.linked()
                || !recordingTarget.current() || !home.maySubmit(link.origin()))) stopAudio(true);
        stopWake(); // the call needs the microphone now, not at the next followWake
        callChat = chat;
        callCompany = link.origin();
        callName = title;
        callInitial = DotCall.initial(locked() ? null : title); // a locked phone shows no name, not even its first letter
        callRoute = route;
        if (!locked()) agentInitial(link, chat);
        if (behind && MainActivity.callBehind(route)) {
            if (look == Look.PANEL) {
                endTyping();
                if (pick.getVisibility() == View.VISIBLE) togglePick();
            }
            DotCall.PHONE.askQuiet(callChat, SystemClock.elapsedRealtime());
        } else callInApp();
    }

    /** "Hey Autark, call …" or "join …". On the locked phone it starts at once where Autark works on the lock screen; else the
     *  question (the turn has said it, SpokenTurn): Yes unlocks, switches and calls, No leaves it. A phone an agent holds open
     *  is not unlocked by him. */
    private void callByVoice(UseLink link, String chat, String chatRef, String name, boolean dark) {
        String route = PhoneRoutes.spoken(chat, chatRef);
        spokenCall = dark;
        wakePanel = !dark && look == Look.PANEL && wakeFrom != Look.PANEL && !writes();
        callOff = false;
        if (route == null) { callUnheard("This chat cannot be called.", "Diesen Chat kann ich nicht anrufen."); return; }
        if (!guarded()) { spokenCall = false; startCall(link, chat, name, route, true); return; }
        if (!locked()) { callUnheard("An agent is working on this phone. Try the call again when it is done.", "Gerade arbeitet ein Agent am Handy. Versuch den Anruf danach noch einmal."); return; }
        // A page behind the lock takes it; without one the app would have to open, and Android asks for the unlock first (callInApp).
        if (BubbleLock.works(lockChoiceNow())) { startCall(link, chat, name, route, true); return; }
        askLockScreen(() -> {
            spokenCall = false;
            UseLink now = UseLink.linked();
            if (callOff || DotCall.PHONE.active() || now == null || !now.origin().equals(link.origin())) return;
            endStopWord();
            startCall(now, chat, name, route, true);
        }, this::endStopWord);
    }

    private boolean spokenCall; // the call that was asked for by voice on the locked phone: what becomes of it is said, not shown

    private Runnable opened; // waits for the unlocked phone
    private long openedUntil;

    /** Asks for the unlock and does `then` once the owner unlocked the phone – not when an agent did (guarded). When that takes longer
     *  than UnlockThen.GIVE_UP_MS it is dropped: nobody expects it any more. The newest takes the place of one before it. */
    private void whenOpen(Runnable then) {
        opened = then;
        openedUntil = SystemClock.elapsedRealtime() + UnlockThen.GIVE_UP_MS;
        if (!UnlockThen.ask(service)) android.util.Log.w("autark", "Android did not show the unlock"); // unlocked by hand it goes on, too
    }

    /** The lock or the screen changed: what waited for the unlock goes on, or is over. */
    private void opened() {
        if (opened == null || closed) return;
        if (SystemClock.elapsedRealtime() > openedUntil) { opened = null; return; }
        if (guarded()) return;
        Runnable then = opened;
        opened = null;
        then.run();
    }

    private void callUnheard(String english, String german) {
        endStopWord(); // it no longer says whom it calls
        say(english);
        if (spokenCall) WakeTalk.tell(service, language(), english, german);
    }

    /** The call's way through the app: no page is alive behind the bubble, or it did not take the call in time (DotCall.Over.APP). */
    private void callInApp() {
        callPanel = look == Look.PANEL && (!wakePanel || callAhead); // one the words opened does not come back: nobody had it open
        if (look == Look.PANEL) callWake = wakePanel;
        collapse();
        Intent intent = OwnIntent.mark(service, new Intent(service, MainActivity.class).putExtra(PhoneRoutes.EXTRA, callRoute));
        DotCall.PHONE.ask(callChat, !appFront, SystemClock.elapsedRealtime());
        if (!UnlockThen.open(service, intent)) {
            DotCall.PHONE.drop();
            MainActivity.callLeft();
            callOpens();
            say("The app did not open.");
            callFailure(callCompany, callChat, "route-refused");
        }
    }

    private String callRoute, callName; // the call that was tapped: its place in the page, and the chat's name for the line
    private String callSaid; // what the panel's line says of the call, so only a change of it replaces another line
    private boolean callPanel; // the panel was open when the app had to come up: it is there again when the app steps back

    /** The app stepped back behind the bubble's connected call: the panel the person called from is open again. */
    void callBack() {
        if (callPanel && root != null && look != Look.PANEL && !locked()) callOpens();
        callPanel = false;
    }

    /** The panel opens again because of the call, not by a finger: it is whose it was when the call began. */
    private void callOpens() {
        boolean opening = look != Look.PANEL;
        show(Look.PANEL);
        if (opening) wakePanel = callWake;
    }

    private boolean seeking;
    private boolean autoOnce; // the call() right after the Auto pick goes on without asking again
    private String callWords; // the words last said to Call: while the draft still holds them they name whom

    /** The take that says whom to call (Stanislaus, 20.12.2026), and when it began; null while Call does not listen. */
    private Dictation callTake;
    private long callSince;
    private long callTouched; // the chooser's last touch while Call listens (elapsedRealtime), 0 without one

    /** A tap on Call with nothing written: it listens at once (microphone only – Android's question for the phone's sound
     *  would stand between), the panel turns small with the chooser under its head, and quiet after the words ends it. */
    private void listenForCall(UseLink link) {
        stopAudio(true);
        endTyping();
        startDictation(link, null, null, null);
        if (dictation == null) return; // the microphone did not open: its line says so
        callTake = dictation;
        callSince = SystemClock.elapsedRealtime();
        callTouched = 0;
        if (pick.getVisibility() != View.VISIBLE) togglePick();
        callCompact(true);
        main.postDelayed(callQuiet, 200);
    }

    private final Runnable callQuiet = new Runnable() {
        @Override public void run() {
            Dictation take = callTake;
            if (take == null || take != dictation || transcribing) return;
            long now = SystemClock.elapsedRealtime();
            if (BubbleTarget.callLeft(callTouched, take.spokeAt(), now)) { // looked through the chats and took none: no call
                leaveCallTake();
                if (pick != null && pick.getVisibility() == View.VISIBLE) togglePick();
                return;
            }
            if (BubbleTarget.callHeard(callSince, callTouched, take.spokeAt(), now)) { finishDictation(); return; }
            main.postDelayed(this, 200);
        }
    };

    /** The call's small panel: the chooser, the head and one line of words – no line at all while there are none. */
    private void callCompact(boolean on) {
        if (editorSlot == null) return;
        int before = look == Look.PANEL && params != null ? panelHeight() : -1;
        TextView words = words();
        if (words != null) words.setMaxLines(on ? 1 : 4);
        editorSlot.setVisibility(on && currentText().trim().isEmpty() ? View.GONE : View.VISIBLE);
        if (before >= 0) moveBy(before);
    }

    /** The call's take is over without a call (the panel closed, a row was tapped): what was said comes back into the draft. */
    private void leaveCallTake() {
        if (callTake != null && callTake == dictation) dropDictation(); else endCallTake();
    }

    /** Call listens no more: the panel takes its usual size again. */
    private void endCallTake() {
        if (callTake == null) return;
        callTake = null;
        main.removeCallbacks(callQuiet);
        callCompact(false);
    }

    /** Whether Call is in Auto for the company paired as `device` (BubbleTarget.autoKey; on unless turned off). */
    private boolean autoOn(String device) {
        String key = BubbleTarget.autoKey(device);
        return key == null || place.getBoolean(key, true);
    }

    /**
     * Auto (CEO 15.12.2026, chat #83): the PC picks the chat from the words in the draft (calls.auto) and posts them there;
     * the call then opens in that chat and the words leave the draft. An explicit no-pick: the head's chat, as before – except
     * for words that were said to Call (Stanislaus, 22.12.2026: "da will ich lieber sagen können, wen ich anrufen will"):
     * someone was named, so another chat would be the wrong person. Then the chooser asks back and Call listens again.
     */
    private void callAuto(UseLink link, String words) {
        if (seeking) return;
        seeking = true;
        boolean spoken = words.equals(callWords);
        say(null); // no line while the PC picks (20.12.2026: no explanations)
        try {
            quickWork.execute(() -> {
                BubbleTarget.AutoPick picked = BubbleTarget.REFUSED;
                try {
                    picked = BubbleTarget.autoPick(link.request("calls.auto", Json.map("words", words), QUICK_MS));
                } catch (UseLink.Refused refused) {
                    // A stale destination can refuse the post. Never call the head in its place.
                } catch (InterruptedException stop) {
                    Thread.currentThread().interrupt();
                } catch (RuntimeException error) {
                    android.util.Log.w("autark", "bubble auto call failed: " + error.getClass().getName());
                }
                BubbleTarget.AutoPick chat = picked;
                main.post(() -> {
                    seeking = false;
                    if (closed || link != UseLink.linked()) return;
                    if (chat == BubbleTarget.REFUSED) {
                        say("This chat cannot be called.");
                        if (pick != null && pick.getVisibility() != View.VISIBLE && !locked()) togglePick();
                        return;
                    }
                    if (BubbleTarget.asksBack(spoken, chat)) {
                        if (words() != null && words.equals(currentText().trim())) setText(""); // else the next tap would not listen
                        say(BubbleTarget.whom(words));
                        if (pick != null && pick.getVisibility() != View.VISIBLE) togglePick();
                        return;
                    }
                    if (chat != null) {
                        if (words() != null && words.equals(currentText().trim())) setText(""); // they are in that chat now
                        callPicked(link, chat);
                        return;
                    }
                    autoOnce = true;
                    call();
                });
            });
        } catch (RuntimeException shutDown) { seeking = false; }
    }

    /** A later head selection may never replace the PC's pick, even if the phone locked during the lookup. */
    private void callPicked(UseLink link, BubbleTarget.AutoPick chat) {
        if (closed || busy || link != UseLink.linked() || chat.route == null) return;
        spokenCall = false;
        if (DotCall.PHONE.active()) { say("A call is already running."); return; }
        if (!mayActNow()) { askThenCall(() -> { if (root != null) callPicked(link, chat); }); return; }
        if (!Mic.allowed(service)) { withMic(() -> callPicked(link, chat)); return; }
        if (!link.reachable()) { say(UseLink.UNLINKED); callFailure(link.origin(), chat.id, "device unreachable"); return; }
        startCall(link, chat.id, chat.name, chat.route, look == Look.PANEL);
    }

    /**
     * The first tap on Call while the head has no chat yet (the PC's last chat has not come as the seed): it asks for that chat
     * now (the same two asks as the head's seed, kept on the phone as its target) and the call goes on with it – no second tap.
     * Only when there is no chat at all or the PC does not answer does the chooser open with one plain line.
     */
    private void callWhenChat(UseLink link) {
        if (seeking) return;
        seeking = true;
        say(null);
        String device = link.deviceId();
        try {
            quickWork.execute(() -> {
                String last = null, lastName = null;
                try {
                    last = BubbleChat.lastChatId(link.request("ui.state", Json.map(), QUICK_MS));
                    if (last != null) {
                        Object summary = link.request("chats.get", Json.map("id", last), QUICK_MS);
                        if (!BubbleTarget.callable(last, summary)) last = null; else lastName = BubbleTarget.name(summary);
                    }
                } catch (UseLink.Refused refused) {
                    last = null;
                } catch (InterruptedException stop) {
                    Thread.currentThread().interrupt();
                    last = null;
                } catch (RuntimeException error) {
                    android.util.Log.w("autark", "bubble call seed failed: " + error.getClass().getName());
                    last = null;
                }
                String id = last, title = lastName;
                main.post(() -> {
                    seeking = false;
                    if (closed) return;
                    String idKey = BubbleTarget.idKey(device);
                    if (headId == null && id != null) {
                        headId = id; headTitle = title; headGone = false;
                        if (idKey != null && phoneTarget(device) == null) place.edit().putString(idKey, id).putString(BubbleTarget.nameKey(device), title).apply();
                        renderHead();
                    }
                    if (headId != null) { call(); return; }
                    say(BubbleTarget.callProblem(null, false));
                    if (pick.getVisibility() != View.VISIBLE) togglePick();
                });
            });
        } catch (RuntimeException shutDown) { seeking = false; }
    }

    /** The agent's initial for the dot (the chat's own first letter stands until it is known). */
    private void agentInitial(UseLink link, String chat) {
        run(() -> {
            String[] target = chatTarget(link, chat);
            String name = target == null ? null : agentName(link, target[1]);
            if (name != null) main.post(() -> {
                if (!chat.equals(callChat)) return;
                callInitial = DotCall.initial(name);
                renderCall();
            });
        });
    }

    /** DotCall changed: the dot follows, and a call whose voice is off is looked at again when it would be over. */
    private void callChanged() {
        main.removeCallbacks(callCheck);
        if (closed) return;
        renderCall();
        long wait = DotCall.PHONE.overIn(SystemClock.elapsedRealtime());
        if (wait >= 0) main.postDelayed(callCheck, wait);
        voiceChanged();
    }

    private void checkCall() {
        DotCall.Over over = DotCall.PHONE.due(SystemClock.elapsedRealtime());
        if (over == DotCall.Over.NO) { callChanged(); return; }
        if (over == DotCall.Over.ENDED) { callEnded(); return; }
        if (over == DotCall.Over.APP) { // Android put the page to sleep, or it got no microphone there
            android.util.Log.w("AutarkCall", "the page behind the bubble did not take the call: the app comes up");
            callInApp();
            return;
        }
        callFailure(callCompany, callChat, "call-not-started");
        if (root != null) { callOpens(); say("The call could not start."); }
    }

    /** The panel stays open during its own call (22.12.2026), so the same icon ends it meanwhile: a red hang-up. */
    private void renderCallIcon() {
        if (callIcon == null) return;
        boolean on = DotCall.PHONE.active();
        callIcon.setImageResource(on ? R.drawable.ic_todo_hangup : R.drawable.ic_todo_call);
        callIcon.setContentDescription(on ? "End call" : BubbleTarget.calls(headId, headGone, guarded() ? null : headTitle)); // no name on the lock screen; no line under it (Stanislaus, 20.12.2026: no explaining texts)
    }

    /** The dot during the bubble's call: fully visible, a ring (white while it connects, orange once live) and the agent's
     *  initial. Without a call it only takes back its own look (a hold's ring and a send's tick are theirs). */
    private void renderCall() {
        DotCall.Dot state = DotCall.PHONE.dot();
        boolean on = state != DotCall.Dot.NONE;
        renderCallIcon();
        String says = BubbleTarget.callSays(state, guarded() ? null : callName); // "Calling…" alone on the lock screen
        if (!java.util.Objects.equals(says, callSaid)) { callSaid = says; say(says); }
        if (dot == null || root == null) return;
        if (!on && !callShown) return;
        callShown = on;
        dot.setAlpha(on ? 1f : 0.72f);
        dot.setContentDescription(on ? "End call" : ("Autark to-do"));
        dotRound.setStroke(on ? dp(3) : 0, !on ? Color.TRANSPARENT : state == DotCall.Dot.LIVE ? ORANGE : Color.WHITE);
        dotCheck.setText(!on ? "✓" : callInitial != null && !guarded() ? callInitial : DotCall.initial(null));
        dotCheck.setVisibility(on ? View.VISIBLE : View.GONE);
        dotMark.setVisibility(on ? View.GONE : View.VISIBLE);
        settleDodge(); // in the open app the dot comes out for the call
    }

    /** A dictation that records is seen on the folded bubble at once: a red ring and a red microphone on the dot, a red
     *  edge tab; grey while Android gives it silence because another app has the microphone (it records on, and goes on
     *  hearing when that app is done). The dot's tap opens the panel, whose mic ends it. */
    private void renderTake() {
        int take = dictation == null || transcribing ? 0 : wakeHushed ? 2 : 1;
        if (take == takeShown || dot == null || tabBar == null) return;
        takeShown = take;
        if (root != null) root.post(this::dodgeAgent); // under the AI's bubble a recording dot shows, an idle one steps away
        int color = take == 2 ? Color.GRAY : RED;
        dotRound.setStroke(take > 0 ? dp(3) : 0, take > 0 ? color : Color.TRANSPARENT);
        dotMark.setImageResource(take > 0 ? R.drawable.ic_todo_mic : R.drawable.ic_stat_autark);
        if (take > 0) dotMark.setColorFilter(color); else dotMark.clearColorFilter();
        dot.setAlpha(take > 0 ? 1f : 0.72f);
        dot.setContentDescription(take == 0 ? "Autark to-do" : take == 1 ? "Autark to-do, recording"
                : "Autark to-do, recording paused: another app has the microphone");
        ((GradientDrawable) tabBar.getBackground()).setColor(take > 0 ? color : PANEL_BG);
    }
    /** The dot's tap during the call: the person's, never the AI's. */
    private void endCall() {
        if (aiTap()) return;
        endStopWord();
        hangUp();
    }

    private void hangUp() {
        if (DotCall.PHONE.end()) { KeepAlive.end(service); MainActivity.callHome(); }
        MainActivity.callLeft(); // hung up before the voice stood: the page woken for it sleeps again
        callEnded(); // end() clears the call, so due() never reports this one
    }

    /** Said over another app only: in Autark the page shows it. */
    private void callEnded() {
        DotCall.PHONE.ended(SystemClock.elapsedRealtime());
        if (!appFront) Toast.makeText(service, "Call ended.", Toast.LENGTH_SHORT).show();
    }

    /** End became Call under the finger: this tap starts nothing and says so. */
    private boolean tooSoon() {
        if (!DotCall.PHONE.justEnded(SystemClock.elapsedRealtime())) return false;
        say("Call ended. Tap Call again to start a new one.");
        return true;
    }

    private void callFailure(String company, String target, String reason) {
        android.util.Log.w("AutarkCall", "bubble call failed: " + reason + " at " + System.currentTimeMillis());
        Map<String, Object> fields = Json.map("reason", reason);
        if (target != null) fields.put("chatId", target);
        report(company, "call.failed", fields);
    }

    /** Why there was no picture of the page: Android's own code or our rule (ShotFail.log), so the next report of it names the cause. */
    private void shotFailed(ShotFail fail) {
        android.util.Log.w("autark", "bubble screenshot: " + fail.log());
        String company = company();
        if (!company.isEmpty()) report(company, "shot.failed", Json.map("reason", fail.log(), "android", Build.VERSION.SDK_INT));
    }

    /** Keep a non-chat diagnostic for the next outbox retry; never include the draft. */
    private void report(String company, String event, Map<String, Object> fields) {
        long at = System.currentTimeMillis();
        run(() -> {
            try {
                outbox.putLog(company, at, event, fields);
                main.post(this::sendOutbox);
            } catch (IOException error) {
                android.util.Log.w("autark", "could not retain " + event, error);
            }
        });
    }

    /** The app on screen where it was (the microphone right is asked there); on the lock screen after the person unlocked. */
    private void openApp() {
        if (!UnlockThen.open(service, new Intent(service, MainActivity.class))) say("The app did not open.");
    }
}
