// Owns: the person's small to-do button over every app (an accessibility overlay of UseService: no extra permission),
// shown while this phone is paired (UseLink.linked()), also while the Autark app is closed. Three looks in one window:
// the dot (40 dp, the Autark mark, see-through; a drag beyond the touch slop moves it, a tap opens the panel, a drop
// with the finger at a side edge – or an accessibility long-click – turns it into the tab), the tab (a 24 × 56 dp touch area
// at the nearest side edge with an opaque strip, task_fcse84jh; a tap brings the dot back) and the panel beside the dot (opaque – nothing below shows through): call and close (back to the dot) at its top, a strip of what
// goes along (shots and photos as small pictures, recordings and files as chips; a tap removes one), the input line as
// in a chat (owner 24.11.2026, task_r0y9wcex: "hinter einem Plus-Symbol … in eine Eingabezeile … Rechts … den
// Senden-Button") – [+] [text field, 1 line up to 4] [mic: dictate] [send] – and one short status line. The plus opens a
// small menu above the line: Screenshot (the camera icon as before: one more shot of the screen, at most TodoPost.MAX),
// Photo (the camera app through BubblePick; the panel folds to the dot meanwhile and comes back with the photo), Audio
// (AudioNote records the sound as a file – sent as audio, never transcribed; the plus turns into a red stop, which
// attaches it) and File (Android's picker through BubblePick, several at once). Opening does not capture the screen;
// Send captures the current screen (UseService.capture hides both overlays) before any task can go out. Paste (task_zz5dc291)
// attaches the clipboard's picture like a photo (BubblePick.clipboard). 28.11.2026 (task_ce8270pp, "Include phone audio": a
// row of the quick area switches it, PhoneAudio): the panel's mic then first asks Android for the take (PhoneAudioAsk, the
// panel folds to the dot meanwhile) and records from MixedMic – the microphone with other apps' sound; without the yes the
// microphone alone, with one line why. The dot's hold stays microphone only (a question would break the gesture).
// Dictation (owner 20.11.2026: as good as the app's own – the phone's recognizer heard "We got to steer" for "Wie geht es
// dir?") records the voice and Autark hears it, the same path as the app's composer (Dictation: WAV pieces,
// files.upload, voice.transcribe in the profile's language); the words land at the end of the field once Autark has
// heard them; without the microphone right the mic opens the app instead.
// Einfach-Runde 29.11.2026: the bubble sends tasks through tasks.addLine, the Tasks line's own door (owner 29.11.2026: the
// bubble is the command centre for the AI – what is typed or said there and sent is a TASK, exactly what typing it into
// the Tasks page's input line and pressing Send does, its screenshots attached like that line's + files; there is no
// "the PC", the company is a set of equal devices). Einfach-Runde 2 point 26 (30.11.2026): Send, and the dot's hold quick
// send, put the draft into the durable outbox (Outbox: one folder per entry with its client id, the text with the
// lock-screen and no-screenshot notes when they apply, the shots, the plus menu's files, the dictated audio nobody heard)
// and the dot shows a clock until Autark took it; one send loop (sendOutbox) uploads each file once (files.uploadChunk)
// and sends one tasks.addLine with the entry's client id (the task stands under it, so a resend answers that task and
// makes nothing twice) and `from: "phone"` (rebuild tasks P7: the task's origin; a PC from before it gets the same send
// once more without it – Outbox.deliver) – again after Again.againIn(tries, Again.SEND) and whenever the link stands
// again; ✓, a toast names the task and who got it – "✓ Task “…” → Mia": its agent owner, else the assistant that sorts
// it (BubbleChat.receiverId, agents.get), else "✓ Task “…” added"; an entry Autark refuses for good (a result with
// every title in `failed` too) comes back into the panel with its words and why. No chat is looked up for a send: the head
// says "To: Your tasks" (BubbleChat.destination). Call: the panel folds to the dot and opens the same page call as the
// app's call button (PhoneRoutes.call) in the call's own chat (task_244tjyzf, BubbleTarget: the chat last opened in the
// app on this phone or picked with a long press on Call, kept per company; the PC's last chat only seeds it once); the
// page owns the call. Owner 19.11.2026, without the app coming up (DotCall): tapped over another app, the app opens only
// until the call is connected and then steps back; the dot shows the agent's initial in a ring (white while it connects,
// orange once live) and one tap on it ends the call. A call that does not start within 20 s is said in one line and
// reported to the PC (phone.log call.failed). Hide (owner 19.11.2026): dragging the dot shows a ✕ at the bottom centre;
// dropped there, the button is hidden ("hidden" in SharedPreferences "todo_button") – hidden is hidden, no tab – until
// the person pulls it out of the round icon in the Autark app's top row (BubblePull: it comes out under the finger and
// follows it; while it is out there is no second one, and the page's icon hears out() through BubblePull.changed).
// Holding the dot starts recording without hiding it. Lifting the finger takes the screenshot and ends recording;
// after transcription both go into the outbox. Cancel aborts. A failed attempt keeps any words and says why.
// The window never takes key focus: a tap into the field types through BubbleTyping, a tiny app window below the
// navigation bar (owner 20.11.2026: the keyboard of an overlay covered Home and Back – Android layers the keyboard right
// above the window it types into, and an accessibility overlay sits above the navigation bar); the field shows the
// words as they come. Every touch outside the dot, the tab or the panel reaches the app.
// The screen stays on while the person uses the bubble (owner 29.11.2026: on the lock screen it went off 3 s after a
// touch): ScreenAwake says when – 15 s after the last touch or key, and while the finger holds the dot, a dictation take
// records or an audio recording runs – and the window carries it as FLAG_KEEP_SCREEN_ON (keepAwake). The open panel can be
// dragged (FCMWUW6A); pushed back onto the app's header icon the dot parks (bubble.park); the send button stays where it is
// when the panel grows (keepSend). The panel's mic, a send and a call go on with the screen dark.
// A hold cut off without a lift (the screen went off anyway, Android took the touch, or the lift never came) sends nothing
// and loses nothing (holdCut): its take goes on as the panel's take and the panel opens, so with the screen back the
// person ends it with the mic (the words land in the field) or sends it.
// Both windows (the button and the ✕) are laid out in screen coordinates (inScreen: y 0 is the screen's top, under the
// status bar and a cutout), so the finger's raw position, the ✕, the stored place and the app's pull share one frame.
// The quick area (owner 24.11.2026, task_r0y9wcex: "so ein Pfeil nach oben und dann klappt über dem Fenster … noch ein
// kleiner Bereich auf"): the arrow at the head's left opens a narrow part above the head – the panel grows upwards – with
// the newest important unread lines (BubbleQuick: chats.list and messages.list, one line each; a tap opens that chat in
// the app), Tasks (the app's Tasks page) and the lock-screen choice (BubbleSettings; both rows keep their › whatever
// the words' length); it loads on its own thread and
// remembers whether it was open. The lock screen (BubbleLock): until the person chose, and in Off, the bubble goes while
// the keyguard shows or the screen is off (the screen and unlock broadcasts and BubbleSettings' change call sync); in On
// it stays; in On with a note every line sent while locked carries the note for the agent, and calls need On. The first
// opening asks once in the panel, never while locked; while locked the quick area shows only how many important lines
// wait, and nothing changes the choice.
// Never: keeps the person's text or shots anywhere but this panel, its outbox entry (the app's own files) and the RPC, or
// shows in the AI's screenshot.
package com.teydralab.autark.android.phoneuse;

import android.accessibilityservice.AccessibilityService;
import android.app.KeyguardManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.os.PowerManager;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.drawable.GradientDrawable;
import android.media.projection.MediaProjection;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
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
import android.widget.TextView;
import android.widget.Toast;
import com.teydralab.autark.android.KeepAlive;
import com.teydralab.autark.android.MainActivity;
import com.teydralab.autark.android.PhoneRoutes;
import com.teydralab.autark.android.R;
import com.teydralab.autark.android.relay.Json;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;

final class TodoButton {
    private enum Look { DOT, TAB, PANEL }

    private static final int DOT_DP = 40;
    /** The tab's touch area (task_fcse84jh, S9: 10 × 36 dp at 60 % was hard to find and to hit); a transparent area wider
     *  than this at the edge would swallow the app's own taps there. The strip that shows in it: TAB_BAR_…. */
    private static final int TAB_W_DP = 24;
    private static final int TAB_H_DP = 56;
    private static final int TAB_BAR_W_DP = 12;
    private static final int TAB_BAR_H_DP = 48;
    private static final int PANEL_DP = 264;
    private static final int ICON_DP = 36;
    private static final int THUMB_DP = 34;
    /** A drop with the finger this close to a side edge makes the tab. */
    private static final int EDGE_DP = 14;
    private static final long FRAME_MS = 32;
    private static final long WAIT_MS = 1_000;
    /** How long one upload or call may take before the panel says it failed. */
    private static final long CALL_MS = 60_000;
    private static final long DONE_MS = 900;
    private static final int BG = Color.argb(235, 32, 36, 34);
    /** The panel is fully opaque (S9 check 27.11.2026: the home screen's icon showed through behind + and the field). */
    private static final int PANEL_BG = Color.rgb(32, 36, 34);
    /** The input field's box: the old white veil over PANEL_BG, as a solid colour. */
    private static final int FIELD_BG = Color.rgb(67, 70, 69);
    /** A press this long without moving is the quick task (owner 18.11.2026: ~350 ms). */
    private static final long HOLD_MS = 350;
    private static final int RED = Color.rgb(229, 57, 53);
    /** Autark orange: the call's ring while the bubble listens. */
    private static final int ORANGE = Color.rgb(255, 79, 0);
    /** The hide target: its size and its gap above the bottom edge; a finger this near its middle drops onto it. */
    private static final int BIN_DP = 56;
    private static final int BIN_GAP_DP = 72;
    private static final int BIN_NEAR_DP = 64;
    /** SharedPreferences "todo_button": the person hid the button (the drag onto ✕; the app's pull brings it back). */
    private static final String HIDDEN = "hidden";

    private final UseService service;
    private final WindowManager windows;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final SharedPreferences place;
    private final float density;
    private volatile boolean german; // the app's own words (UiLang): English, like the rest of the app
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
    private final Runnable onLink = () -> main.post(this::sync);
    private final List<ImageView> buttons = new ArrayList<>();
    /** The hide target while the dot is dragged, and whether the finger is over it. */
    private TextView bin;
    private boolean overBin;
    /** The dragged dot sits on the app's header icon (BubblePull.homeNear): the lift parks it. */
    private boolean onHome;
    /** A manual screenshot is on its way. */
    private boolean shooting;
    /** DotDodge: the app is in front; the resting dot lies at the side as the tab now (stored place untouched); the person
     *  touched that tab, so the dot stays out until the app has been left. */
    private boolean appFront;
    private boolean dodging;
    private boolean dodgeTouched;
    private final Runnable dodgeStep = this::settleDodge;

    private FrameLayout root;
    private WindowManager.LayoutParams params;
    private Look look = Look.DOT;
    private View dot;
    private View tab;
    /** The tab's visible strip inside its touch area (task_fcse84jh): at the screen's edge on the tab's side. */
    private View tabBar;
    private LinearLayout panel;
    private EditText field;
    private LinearLayout strip;
    private HorizontalScrollView stripScroll;
    private TextView line;
    private ImageView mic;
    /** The input line's plus and the menu it opens; the audio recording running now, or null. */
    private ImageView plus;
    private LinearLayout menu;
    private AudioNote recording;
    /** The small pictures of photos and picked images (shots keep theirs in `thumbs`). */
    private final Map<TodoPost.Item, Bitmap> fileThumbs = new HashMap<>();
    /** The panel's dictation take, or null; whether the PC hears it now; whether Send waits for its words. */
    private Dictation dictation;
    private boolean transcribing;
    /** Android's question for a take with the phone's sound is open (PhoneAudioAsk). */
    private boolean asking;
    private FutureTask<TodoPost.Shot> sendAfter;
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
    /** The hold take's pieces nobody heard (they go along as one recording, or into the draft with the words). */
    private HeldAudio holdHeld;
    /**
     * Einfach-Runde 2 point 26 (30.11.2026; owner 29.11.: "geht nicht, nicht connected", the recording gone; 20.11.: six
     * recordings arrived after 14 hours): a Send is an entry in the durable outbox (Outbox, the app's own files) and the dot
     * shows a clock until Autark took it; one send loop delivers it as soon as a link stands, again after
     * Again.againIn(tries, Again.SEND) – 5 s doubling up to 60 s – and whenever the link comes back (sync).
     */
    private final Outbox outbox;
    private int outboxTries;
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
    /** The text while the window is gone (the link paused), and its caret (-1: the end); on the disk too (kept, BubbleDraft). */
    private String draft = "";
    private int draftCaret = -1;
    /** The draft as the task line it becomes, in the outbox as it changes (12.12.2026: a long dictation died with the app; Vera's
     *  design B): its words, every dictation piece, its client id – read back at start(). The PC's line is the truth, the outbox
     *  only its transport (DraftLines): the text loop and the upload loop below send it. */
    private final BubbleDraft kept;
    private boolean closed;
    /** The draft line's sync (main thread's flags): the small writes (draftNet) and the audio uploads (draftUp) are two loops, so words never wait behind sound. */
    private final ExecutorService draftNet = Executors.newSingleThreadExecutor(job -> {
        Thread thread = new Thread(job, "autark-todo-draft-net");
        thread.setDaemon(true);
        return thread;
    });
    private final ExecutorService draftUp = Executors.newSingleThreadExecutor(job -> {
        Thread thread = new Thread(job, "autark-todo-draft-up");
        thread.setDaemon(true);
        return thread;
    });
    private boolean draftDue, draftWriting, draftWriteAgain, draftUploading, draftUploadAgain;
    private int draftTries, uploadTries;
    private static final long DRAFT_SYNC_MS = 1500;
    private final Runnable draftRound = this::sendDrafts;
    /** The client ids whose line was joined with the PC's once (a reopened bubble, Continue) – main thread. */
    private final java.util.Set<String> reconciled = new java.util.HashSet<>();

    /** Main thread: none of these states may disappear in a silent self-update, even with the panel hidden; the draft's
     *  words alone never hold it – they are kept on the disk and come back after it (BubbleDraft.holdsUpdate). */
    boolean updateBusy() {
        return BubbleDraft.holdsUpdate(look == Look.PANEL, shooting || recording != null || dictation != null
                || transcribing || asking || hold.active() || holdTake != null || busy, !post.bare());
    }
    /** The panel's y before the keyboard moved it up (-1: not moved); whether the person types in it now (BubbleTyping). */
    private int yBeforeKeyboard = -1;
    private boolean typing;
    /** When the screen stays on (ScreenAwake); the window asks again every CHECK_MS while it does. */
    private final ScreenAwake awake = new ScreenAwake();
    private final Runnable awakeCheck = this::keepAwake;

    /** The lock screen (BubbleLock): the keyguard and the screen, and the one receiver of the broadcasts that say they
     *  changed (main thread). The screen going off first cuts a finger's hold – it cannot go on, its take goes on in the
     *  panel (holdCut) – then the bubble follows the lock (sync). */
    private final KeyguardManager keyguard;
    private final PowerManager power;
    private boolean watchingLock;
    private final BroadcastReceiver lockChanged = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            if (Intent.ACTION_SCREEN_OFF.equals(intent.getAction())) holdCut();
            main.post(TodoButton.this::sync);
        }
    };
    /** BubbleSettings (or the panel's question) changed the lock-screen choice: the bubble follows at once. Held here: the
     *  preferences keep only a weak reference to it. */
    private final SharedPreferences.OnSharedPreferenceChangeListener lockChoice = (preferences, key) -> {
        if (BubbleLock.KEY.equals(key)) main.post(this::lockChoiceChanged);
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
    private View callIcon;
    /** The line under the call button that says whom it rings; gone while no name is known. */
    private TextView callLine;
    private volatile int draftEpoch; // invalidated by Forget and service close
    /** The quick area above the panel (BubbleQuick): its view, its arrow, the first question and what it shows now. */
    private static final String QUICK_OPEN = "quick_open";
    private static final long QUICK_MS = 10_000;
    private LinearLayout quick;
    private ImageView quickArrow;
    private LinearLayout ask;
    /** What the quick area shows: rows {chatId, text} (null while it loads), else quickProblem; the important count; whether the words show (unlocked). */
    private List<String[]> quickRows;
    private String quickProblem;
    private int quickCount;
    private boolean quickReadable;
    private int quickRound;
    private final ExecutorService quickWork = Executors.newSingleThreadExecutor((job) -> {
        Thread thread = new Thread(job, "autark-todo-quick");
        thread.setDaemon(true);
        return thread;
    });

    TodoButton(UseService service) {
        this.service = service;
        this.windows = (WindowManager) service.getSystemService(AccessibilityService.WINDOW_SERVICE);
        this.place = service.getSharedPreferences("todo_button", Context.MODE_PRIVATE);
        this.density = service.getResources().getDisplayMetrics().density;
        this.profileLanguage = SpeechLang.valid(place.getString("speech_lang", null));
        this.german = UiLang.german();
        this.keyguard = (KeyguardManager) service.getSystemService(Context.KEYGUARD_SERVICE);
        this.power = (PowerManager) service.getSystemService(Context.POWER_SERVICE);
        this.outbox = new Outbox(new File(service.getFilesDir(), Outbox.FOLDER));
        this.kept = new BubbleDraft(outbox, draftWork, this::draftSoon);
    }

    /** Shows while this phone is paired, from now on (the main thread). */
    void start() {
        UseLink.onLinked(onLink);
        DotCall.PHONE.watch(onCall);
        callChanged(); // a bubble that starts again during a call picks it up
        DraftLines.Line before = kept.restore(company(), System.currentTimeMillis()); // the line of a bubble the app lost (a crash, an OS kill, an update) comes back
        if (before != null && field == null && draft.isEmpty()) {
            draft = before.text;
            draftCaret = before.caret;
            headDevice = before.device; // a draft keeps its recipient (BubbleTarget) – in its own company only (refreshHead)
            headId = before.recipient;
            kept.open(false, System.currentTimeMillis()); // the bubble is not open yet: the PC's card says "Recording interrupted" at once
        }
        IntentFilter filter = new IntentFilter(Intent.ACTION_SCREEN_OFF);
        filter.addAction(Intent.ACTION_SCREEN_ON);
        filter.addAction(Intent.ACTION_USER_PRESENT);
        try {
            if (Build.VERSION.SDK_INT >= 33) service.registerReceiver(lockChanged, filter, Context.RECEIVER_NOT_EXPORTED);
            else service.registerReceiver(lockChanged, filter);
            watchingLock = true;
        } catch (RuntimeException error) { // a cut hold is still found by its next touch (holdCut)
            android.util.Log.w("autark", "lock screen broadcasts unavailable: " + error.getClass().getName());
        }
        place.registerOnSharedPreferenceChangeListener(lockChoice);
        sync();
    }

    /** The service went off: the button goes for good (any thread). */
    void close() {
        UseLink.onLinked(null);
        DotCall.PHONE.watch(null);
        main.removeCallbacks(callCheck);
        work.shutdownNow();
        sendCapture.shutdownNow();
        quickWork.shutdownNow();
        draftWork.shutdown(); // a write under way still ends; the draft stays on the disk for the next start
        draftNet.shutdownNow(); // the sync is the outbox's: what it did not send waits on the disk for the next start
        draftUp.shutdownNow();
        main.post(() -> {
            closed = true;
            draftEpoch++;
            if (watchingLock) { try { service.unregisterReceiver(lockChanged); } catch (RuntimeException ignored) { /* gone */ } watchingLock = false; }
            place.unregisterOnSharedPreferenceChangeListener(lockChoice);
            stopAudio(false); main.removeCallbacks(outboxRound); main.removeCallbacks(draftRound); main.removeCallbacks(awakeCheck); dropDictation(); dropHold(); remove();
        });
    }

    /** Whether the phone is locked now: the keyguard shows, or the screen is off (it locks soon; the bubble goes first). */
    private boolean locked() {
        boolean keyguardUp = keyguard != null && keyguard.isKeyguardLocked();
        boolean screenOff = power != null && !power.isInteractive();
        return keyguardUp || screenOff;
    }

    /** The choice changed (BubbleSettings or the panel's question): the bubble follows, the question goes, the quick area's row says it. */
    private void lockChoiceChanged() {
        sync();
        if (BubbleLock.chosen(lockChoiceNow())) grow(ask, false);
        renderQuickLater();
    }

    /** The lock-screen choice as stored (null until the person chose). */
    private String lockChoiceNow() { return place.getString(BubbleLock.KEY, null); }

    // ------------------------------------------------------------------ screenshot frame (a worker thread)

    /** Invisible until showAfterShot: returns once a frame without it reached the screen, at most WAIT_MS. */
    boolean hideForShot() throws InterruptedException {
        CountDownLatch hidden = new CountDownLatch(1);
        main.post(() -> {
            if (root == null) { hidden.countDown(); return; }
            root.setAlpha(0f); // keep the live touch target attached during a PC screenshot
            ShotHide.afterFrame(root, main, hidden::countDown); // the frame without it has reached the screen (ShotHide)
        });
        return hidden.await(WAIT_MS, TimeUnit.MILLISECONDS);
    }

    void showAfterShot() { main.post(() -> { if (root != null) root.setAlpha(1f); }); }

    /** task_244tjyzf (S9 B1): the screen y the open panel stays below – the AI's bubble's end and a small gap – or 0 (main thread). */
    private int agentFloor() {
        int bottom = service.agentBottom();
        return bottom > 0 ? bottom + dp(4) : 0;
    }

    /** The AI's bubble (its stack) came, changed or went (main thread): the resting dot lies below it – or hides when there is no
     *  room – and returns to its stored place when the bubble is gone. Its stored place is never changed here. */
    void dodgeAgent() {
        if (closed || root == null || params == null || look != Look.DOT || bin != null) return;
        int[] screen = screen();
        int stored = TodoPlace.clamp(place.getInt("y", screen[1] / 3), dp(DOT_DP), screen[1]);
        int bottom = service.agentBottom();
        int y = TodoPlace.clearOf(stored, dp(DOT_DP), service.agentTop(), bottom > 0 ? bottom + dp(4) : 0, screen[1]);
        dot.setVisibility(y == TodoPlace.HIDDEN ? View.INVISIBLE : View.VISIBLE);
        if (y == TodoPlace.HIDDEN || y == params.y) return;
        params.y = y;
        update();
    }

    /** The screen turned (any thread): the dot steps out from under the AI's bubble again, on the new screen size. */
    void screenTurned() { main.post(this::dodgeAgent); }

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

    private void sync() {
        if (closed) return;
        boolean locked = locked();
        if (UseLink.linked() != null && !place.getBoolean(HIDDEN, false) && BubbleLock.shows(lockChoiceNow(), locked)) {
            boolean fresh = root == null;
            ensure();
            refreshLanguage();
            sendOutbox(); // the link stands (again): what waits goes out now
            syncDraft(UseLink.linked()); // and the draft line: joined with the PC's once, its writes and its sound up
            if (!fresh && quickReadable != BubbleLock.readable(locked)) loadQuick(); // locked or unlocked meanwhile: words or only the count
        } else {
            languageFor = null;
            // only the lock hides the bubble (BubbleLock; the link and the person's choice still stand): a take running now is
            // finished, never dropped – its words land in the draft, what nobody heard stays with it, a Send that waited goes on
            boolean lockOnly = UseLink.linked() != null && !place.getBoolean(HIDDEN, false);
            if (lockOnly && dictation != null) finishDictation(); else dropDictation();
            remove();
        }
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
                profileLanguage = found; // the language speech is heard in; the bubble's words stay the app's own (UiLang)
                if (found == null) place.edit().remove("speech_lang").remove("speech_lang_origin").apply(); // none set (or refused): the phone's own
                else place.edit().putString("speech_lang", found).putString("speech_lang_origin", origin).apply();
            });
        });
    }

    private int dp(int value) { return Math.round(value * density); }

    private int[] screen() {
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
                touched(); // any touch on the dot, the tab or the panel; a finger held still sends nothing – the hold counts itself
                return super.dispatchTouchEvent(event);
            }
        };
        root.setId(R.id.autark_todo); // phone.ui_tree with bubble knows it by this
        dot = makeDot();
        tab = makeTab();
        panel = makePanel();
        root.addView(dot, new FrameLayout.LayoutParams(dp(DOT_DP), dp(DOT_DP)));
        root.addView(tab, new FrameLayout.LayoutParams(dp(TAB_W_DP), dp(TAB_H_DP)));
        root.addView(panel, new FrameLayout.LayoutParams(dp(PANEL_DP), FrameLayout.LayoutParams.WRAP_CONTENT));
        params = new WindowManager.LayoutParams(WindowManager.LayoutParams.WRAP_CONTENT, WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,
                PixelFormat.TRANSLUCENT);
        params.gravity = Gravity.TOP | Gravity.START;
        inScreen(params);
        boolean asTab = place.getBoolean("tab", false);
        int[] screen = screen();
        params.x = TodoPlace.clamp(place.getInt("x", screen[0] - dp(DOT_DP) - dp(8)), dp(DOT_DP), screen[0]);
        params.y = TodoPlace.clamp(place.getInt("y", screen[1] / 3), dp(DOT_DP), screen[1]);
        try { windows.addView(root, params); } catch (RuntimeException error) { root = null; params = null; return; }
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
        main.removeCallbacks(awakeCheck);
        // main 0.3.24: a dictation take that records (not yet transcribing) and an audio recording hold it like a finger on the dot
        boolean holding = (hold.active() && !hold.released()) || (dictation != null && !transcribing) || recording != null;
        boolean on = !closed && awake.on(SystemClock.elapsedRealtime(), holding);
        if (params != null && ((params.flags & WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) != 0) != on) {
            if (on) params.flags |= WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON;
            else params.flags &= ~WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON;
            update();
        }
        if (on) main.postDelayed(awakeCheck, ScreenAwake.CHECK_MS);
    }

    // ------------------------------------------------------------------ the dot steps aside in the open app (DotDodge)

    /** MainActivity came to the front (the dot goes to the side at once) or left it (the dot returns after DotDodge.LEAVE_MS). Any thread. */
    void appFront(boolean front) {
        main.post(() -> {
            appFront = front;
            if (!front) dodgeTouched = false; // the next visit of the app starts again
            main.removeCallbacks(dodgeStep);
            if (front) settleDodge(); else main.postDelayed(dodgeStep, DotDodge.LEAVE_MS);
        });
    }

    /** Something goes on at the dot now (not a resting dot): a drag, a hold, a call, a shot, a send, the AI's bubble or question. */
    private boolean engaged() {
        return bin != null || hold.active() || shooting || busy || dictation != null || recording != null
                || DotCall.PHONE.active() || dotCheck.getVisibility() == View.VISIBLE || service.agentShows();
    }

    /** Puts the dot to the side or back as DotDodge says; while the app is in front it looks again every POLL_MS. */
    private void settleDodge() {
        main.removeCallbacks(dodgeStep);
        if (root == null || params == null || closed) return;
        boolean atRest = dodging || look == Look.DOT;
        boolean want = DotDodge.docks(appFront, atRest, place.getBoolean("tab", false), engaged(), dodgeTouched);
        if (want && !dodging) { dodging = true; show(Look.TAB); }
        else if (!want && dodging) show(Look.DOT); // show() ends the dodge
        if (appFront) main.postDelayed(dodgeStep, DotDodge.POLL_MS);
    }

    /** The tab's side: the person's own tab's, else (the dodge) the side the dot's stored place is nearer to. */
    private boolean tabLeft(int[] screen) {
        if (dodging) return TodoPlace.left(place.getInt("x", screen[0] - dp(DOT_DP) - dp(8)), dp(DOT_DP), screen[0]);
        return place.getBoolean("left", false);
    }

    /** A window laid out in screen coordinates: the status bar, the navigation bar and a cutout move nothing. */
    private static void inScreen(WindowManager.LayoutParams at) {
        at.flags |= WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS;
        if (Build.VERSION.SDK_INT >= 30) {
            at.setFitInsetsTypes(0);
            at.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;
        } else if (Build.VERSION.SDK_INT >= 28) {
            at.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        }
    }

    private void remove() {
        endTyping();
        stopAudio(true); // a recording whose window goes stays in the draft
        dropHold(); // a hold whose window went records nothing more
        removeBin();
        if (root == null) return;
        draft = field == null ? "" : field.getText().toString(); // a pause of the link (or hiding) keeps what the person typed
        draftCaret = field == null ? -1 : field.getSelectionEnd();
        try { windows.removeView(root); } catch (RuntimeException ignored) { /* already gone */ }
        root = null;
        params = null;
        look = Look.DOT;
        kept.open(false, System.currentTimeMillis()); // the window is gone: the line stays, its bubble is not open
        dodging = false;
        main.removeCallbacks(dodgeStep);
        BubblePull.changed(service);
    }

    private void update() {
        if (root == null) return;
        try { windows.updateViewLayout(root, params); } catch (RuntimeException gone) { /* removed meanwhile */ }
    }

    /** One look at a time; typing ends with the panel. */
    private void show(Look next) {
        if (root == null) return;
        look = next;
        refreshLanguage(); // the speech language may have changed on the PC since the link began (due again after SpeechLang.STALE_MS)
        kept.open(next == Look.PANEL, System.currentTimeMillis()); // the draft line says whether its bubble is open (the PC's "Recording interrupted" card)
        if (next != Look.TAB) dodging = false; // only the dodge itself calls show(TAB) with dodging set
        dot.setVisibility(next == Look.DOT ? View.VISIBLE : View.GONE);
        tab.setVisibility(next == Look.TAB ? View.VISIBLE : View.GONE);
        panel.setVisibility(next == Look.PANEL ? View.VISIBLE : View.GONE);
        // before the panel is measured: the line under Call is part of its height
        spotHeight = -1;
        if (next == Look.PANEL) refreshHead(); // task_244tjyzf: update the separate call target
        int[] screen = screen();
        if (next == Look.TAB) {
            boolean left = tabLeft(screen);
            params.x = TodoPlace.sideX(left, dp(TAB_W_DP), screen[0]);
            View bar = tabBar;
            if (bar != null) { // the strip at the screen's edge of its touch area
                FrameLayout.LayoutParams at = (FrameLayout.LayoutParams) bar.getLayoutParams();
                int side = (left ? Gravity.START : Gravity.END) | Gravity.CENTER_VERTICAL;
                if (at.gravity != side) { at.gravity = side; bar.setLayoutParams(at); }
            }
            params.y = TodoPlace.clamp(place.getInt("y", screen[1] / 3), dp(TAB_H_DP), screen[1]);
        } else if (next == Look.DOT) {
            params.x = TodoPlace.clamp(place.getInt("x", screen[0] - dp(DOT_DP + 8)), dp(DOT_DP), screen[0]);
            params.y = TodoPlace.clamp(place.getInt("y", screen[1] / 3), dp(DOT_DP), screen[1]);
            root.post(this::dodgeAgent); // under the AI's bubble stack: below it
        } else {
            int[] at = TodoPlace.panel(params.x, params.y, dp(DOT_DP), dp(PANEL_DP), panelHeight(), screen[0], screen[1]);
            params.x = at[0];
            params.y = TodoPlace.below(at[1], panelHeight(), agentFloor(), screen[1]);
        }
        if (next != Look.PANEL) endTyping();
        if (next != Look.PANEL) showMenu(false);
        if (next != Look.PANEL) { quick.setVisibility(View.GONE); ask.setVisibility(View.GONE); pick.setVisibility(View.GONE); }
        yBeforeKeyboard = -1;
        update();
        spotHeight = -1; // the panel starts standing; keepSend measures it now and every change after that moves its top
        keepSend();
        if (next == Look.PANEL) root.post(this::fitPanel);
    }

    /** The panel as it really sits (the lock screen laid the window out further right than asked): left until it is whole on the screen. */
    private void fitPanel() {
        if (root == null || params == null || look != Look.PANEL || root.getWidth() <= 0) return;
        int[] at = new int[2];
        root.getLocationOnScreen(at);
        // The panel's own width, not root.getWidth(): a window that sticks out past the right edge is measured only as wide as
        // the room left, so its width then looks as if nothing overflowed (the home screen's cut-off panel).
        int want = SpeechLang.shiftInto(at[0], Math.max(root.getWidth(), dp(PANEL_DP)), screen()[0]);
        if (want != at[0]) {
            params.x = Math.max(0, params.x + want - at[0]);
            update();
        }
    }

    private int panelHeight() {
        panel.measure(View.MeasureSpec.makeMeasureSpec(dp(PANEL_DP), View.MeasureSpec.EXACTLY), View.MeasureSpec.UNSPECIFIED);
        return panel.getMeasuredHeight();
    }

    /** What lies below the send button's row once the panel is measured (panelHeight): the status line with its margin and the panel's padding. */
    private int belowSend() {
        int below = panel.getPaddingBottom();
        if (line != null && line.getVisibility() != View.GONE) {
            below += line.getMeasuredHeight() + ((LinearLayout.LayoutParams) line.getLayoutParams()).topMargin;
        }
        return below;
    }

    /** The panel's height and what lies below the send row, as they were when the panel last stood still (-1: not measured). */
    private int spotHeight = -1;
    private int spotBelow;

    /**
     * The send button stays where it is (Mika, 29.11.2026: "das Layout verschiebt die Sendetaste" – a second text line, the
     * status line or the strip moved it, and a tap aimed at it missed). The panel hangs from its top, so anything that gets
     * taller above or in the send row (text lines, the strip, the plus menu, the quick area) now moves the top up by exactly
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
        int y = TodoPlace.aboveKeyboard(params.y, panelHeight() - belowSend() + panel.getPaddingBottom(), screen()[1]);
        if (y == params.y) return;
        if (yBeforeKeyboard < 0) yBeforeKeyboard = params.y;
        params.y = y;
        update();
    }

    /** The person tapped into the field at text offset `at`: the panel moves above the keyboard and the words come through
     *  BubbleTyping (an app window, so the keyboard stays below the navigation bar), whose caret starts there – or, while
     *  typing runs, goes there; the field shows text and caret as they come. Owner 08.12.2026, FCMXDOZB: typing began at
     *  the end and a tap while typing did not reach BubbleTyping, so a delete in the middle deleted at the end. */
    private void typeHere(int at) {
        if (look != Look.PANEL || params == null) return;
        if (typing) { BubbleTyping.caret(at); return; }
        keepAboveKeyboard();
        typing = true;
        String now = field.getText().toString();
        BubbleTyping.begin(service, now, BubbleCaret.at(at, now.length()), new BubbleTyping.Field() {
            @Override public void typed(String text, int start, int end) {
                if (field == null || !typing) return;
                touched(); // typing into the field is using the bubble too
                if (!text.contentEquals(field.getText())) field.setText(text);
                int length = field.length();
                field.setSelection(BubbleCaret.at(start, length), BubbleCaret.at(end, length)); // the caret BubbleTyping holds
            }
            @Override public boolean inside(float x, float y) { return insidePanel(x, y); }
            @Override public void ended() { typingEnded(); }
        });
    }

    /** Text of the bubble's own in the field (dictated words, a call's unsent line, a sent draft): while the person types,
     *  their typing goes on from it (BubbleTyping.set), so the next key never brings the old text back. The caret goes to
     *  the end, or to `caret` (dictated words at the caret). */
    private void setText(String text) { setText(text, text.length()); }

    private void setText(String text, int caret) {
        field.setText(text);
        field.setSelection(BubbleCaret.at(caret, field.length()));
        if (typing) BubbleTyping.set(text, caret);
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
            root.postOnAnimation(() -> main.postDelayed(applied::countDown, FRAME_MS));
        });
        if (!on) return;
        try { applied.await(WAIT_MS, TimeUnit.MILLISECONDS); } catch (InterruptedException stop) { Thread.currentThread().interrupt(); }
    }

    /** The keyboard goes (any panel step that needs the screen or sends): BubbleTyping closes, ended() follows. */
    private void endTyping() { if (typing) BubbleTyping.end(); }

    private void typingEnded() {
        typing = false;
        if (params != null && yBeforeKeyboard >= 0) { params.y = yBeforeKeyboard; yBeforeKeyboard = -1; update(); }
    }

    /** Whether a point (screen px) lies on the panel: a tap there keeps the keyboard. */
    private boolean insidePanel(float x, float y) {
        if (root == null || look != Look.PANEL) return false;
        int[] at = new int[2];
        root.getLocationOnScreen(at);
        return x >= at[0] && x < at[0] + root.getWidth() && y >= at[1] && y < at[1] + root.getHeight();
    }

    // ------------------------------------------------------------------ the dot and the tab

    private View makeDot() {
        FrameLayout view = new FrameLayout(service);
        dotRound = new GradientDrawable();
        dotRound.setShape(GradientDrawable.OVAL);
        dotRound.setColor(BG);
        view.setBackground(dotRound);
        view.setAlpha(0.72f); // see-through: the app below stays readable
        dotMark = new ImageView(service);
        dotMark.setImageResource(R.drawable.ic_stat_autark);
        view.addView(dotMark, new FrameLayout.LayoutParams(dp(20), dp(20), Gravity.CENTER));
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
        view.setContentDescription(german ? "Autark-Aufgabe" : "Autark to-do");
        view.setOnClickListener((v) -> { if (DotCall.PHONE.active()) endCall(); else open(); });
        // An accessibility service's long-click (no finger to lift) puts the dot at the edge; the finger's hold is the quick task.
        view.setOnLongClickListener((v) -> { toTab(TodoPlace.left(params.x, dp(DOT_DP), screen()[0])); return true; });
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
                        dragging = false; held = false; onHome = false;
                        if (hold.active() && !hold.released()) { holdCut(); return true; } // the last hold's lift never came: its take goes on in the panel
                        main.postDelayed(threshold, HOLD_MS);
                        return true;
                    case MotionEvent.ACTION_MOVE: {
                        if (look != Look.DOT) return true; // the dot turned into the panel under the finger (holdCut)
                        float dx = event.getRawX() - downX, dy = event.getRawY() - downY;
                        if (!dragging && !held && TodoPlace.dragged(dx, dy, slop)) { dragging = true; main.removeCallbacks(threshold); showBin(); }
                        if (dragging) {
                            int[] screen = screen();
                            params.x = TodoPlace.clamp(startX + Math.round(dx), dp(DOT_DP), screen[0]);
                            params.y = TodoPlace.clamp(startY + Math.round(dy), dp(DOT_DP), screen[1]);
                            int[] home = !appFront ? null : BubblePull.homeNear(Math.round(event.getRawX()), Math.round(event.getRawY()), dp(DOT_DP) * 3 / 4);
                            onHome = home != null;
                            if (onHome) { params.x = home[0] - dp(DOT_DP) / 2; params.y = home[1] - dp(DOT_DP) / 2; } // sits exactly on the app's icon: the lift clicks it in
                            update();
                            nearBin(event.getRawX(), event.getRawY());
                        }
                        return true;
                    }
                    case MotionEvent.ACTION_UP:
                        main.removeCallbacks(threshold);
                        if (held) { holdRelease(); return true; }
                        boolean hide = dragging && overBin;
                        removeBin();
                        if (hide) { hide(startX, startY); return true; }
                        if (dragging && onHome) { onHome = false; park(); return true; }
                        if (dragging) {
                            int screenWidth = screen()[0];
                            place.edit().putInt("x", params.x).putInt("y", params.y).apply();
                            if (TodoPlace.droppedAtEdge(event.getRawX(), screenWidth, dp(EDGE_DP))) toTab(event.getRawX() < screenWidth / 2f);
                            else main.post(TodoButton.this::dodgeAgent); // dropped under the AI's bubble: it lies below it while that stands
                        } else {
                            v.performClick();
                        }
                        return true;
                    case MotionEvent.ACTION_CANCEL:
                        main.removeCallbacks(threshold);
                        removeBin();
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
                            int[] at = TodoPlace.movePanel(startX, startY, dx, dy, Math.max(root.getWidth(), dp(PANEL_DP)), root.getHeight(), screen[0], screen[1]);
                            params.x = at[0];
                            params.y = TodoPlace.below(at[1], root.getHeight(), agentFloor(), screen[1]);
                            yBeforeKeyboard = -1; // where the person put it is where it stays when the keyboard goes
                            update();
                        }
                        return true;
                    }
                    case MotionEvent.ACTION_UP:
                    case MotionEvent.ACTION_CANCEL:
                        if (dragging) fitPanel();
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
        view.setContentDescription(german ? "Autark-Aufgabe zeigen" : "Show Autark to-do");
        view.setOnClickListener((v) -> {
            if (dodging) { dodgeTouched = true; show(Look.DOT); return; } // the app's dodge: the dot comes back and stays this visit, nothing stored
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

    // ------------------------------------------------------------------ hiding: the ✕ target while the dot is dragged

    /** The ✕ at the bottom centre, its own window that never takes a touch (the dot's drag goes on above it). */
    private void showBin() {
        if (bin != null) return;
        bin = new TextView(service);
        bin.setText("✕");
        bin.setTextColor(Color.WHITE);
        bin.setTextSize(22);
        bin.setGravity(Gravity.CENTER);
        GradientDrawable round = new GradientDrawable();
        round.setShape(GradientDrawable.OVAL);
        round.setColor(BG);
        bin.setBackground(round);
        bin.setAlpha(0.85f);
        bin.setContentDescription(german ? "Hierher ziehen zum Ausblenden" : "Drop here to hide");
        int[] screen = screen();
        int[] at = TodoPlace.binCorner(screen[0], screen[1], dp(BIN_DP), dp(BIN_GAP_DP));
        WindowManager.LayoutParams binAt = new WindowManager.LayoutParams(dp(BIN_DP), dp(BIN_DP),
                WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE,
                PixelFormat.TRANSLUCENT);
        binAt.gravity = Gravity.TOP | Gravity.START;
        inScreen(binAt);
        binAt.x = at[0];
        binAt.y = at[1];
        overBin = false;
        try { windows.addView(bin, binAt); } catch (RuntimeException error) { bin = null; }
    }

    /** The finger over the ✕: it turns red and a little bigger (in place – nothing else moves). */
    private void nearBin(float fingerX, float fingerY) {
        if (bin == null) return;
        int[] screen = screen();
        int[] at = TodoPlace.binCorner(screen[0], screen[1], dp(BIN_DP), dp(BIN_GAP_DP));
        boolean near = TodoPlace.near(fingerX, fingerY, at[0] + dp(BIN_DP) / 2f, at[1] + dp(BIN_DP) / 2f, dp(BIN_NEAR_DP));
        if (near == overBin) return;
        overBin = near;
        ((GradientDrawable) bin.getBackground()).setColor(near ? RED : BG);
        bin.setScaleX(near ? 1.2f : 1f);
        bin.setScaleY(near ? 1.2f : 1f);
    }

    private void removeBin() {
        if (bin != null) { try { windows.removeView(bin); } catch (RuntimeException ignored) { /* already gone */ } }
        bin = null;
        overBin = false;
    }

    /** Dropped onto ✕: the dot keeps the place it had before the drag and goes until the person pulls it out in the app. */
    private void hide(int x, int y) {
        place.edit().putInt("x", x).putInt("y", y).putBoolean(HIDDEN, true).apply();
        sync();
        Toast.makeText(service, german ? "Blase aus – zieh sie in der Autark-App aus dem runden Symbol oben wieder heraus." : "Bubble hidden – pull it out again from the round icon at the top of the Autark app.", Toast.LENGTH_LONG).show();
    }

    /** Pushed back onto the app's icon: the bubble goes where it was before the pull (no toast – the icon is right there). */
    void park() {
        place.edit().putBoolean(HIDDEN, true).apply();
        sync();
    }

    // ------------------------------------------------------------------ the app's pull (BubblePull)

    /** Whether the button is on the screen now (the app's header icon shows it quietly then). */
    boolean out() { return root != null; }

    /** The app's pull: the dot comes out with its middle under the finger (screen px; x < 0: at its last place). */
    void comeOut(int x, int y) {
        dodgeTouched = true; // pulled out of the open app on purpose: it stays under the finger, not at the side
        SharedPreferences.Editor edit = place.edit().putBoolean(HIDDEN, false).putBoolean("tab", false);
        if (x >= 0) edit.putInt("x", x - dp(DOT_DP) / 2).putInt("y", y - dp(DOT_DP) / 2);
        edit.apply();
        sync();
        if (root == null) Toast.makeText(service, german ? "Gerade nicht mit Autark verbunden." : UseLink.UNLINKED, Toast.LENGTH_SHORT).show();
    }

    /** The finger moves on (screen px): the dot follows; `keep` stores the place (the drop). */
    void follow(int x, int y, boolean keep) {
        if (params == null || look != Look.DOT) return;
        int[] screen = screen();
        params.x = TodoPlace.clamp(x - dp(DOT_DP) / 2, dp(DOT_DP), screen[0]);
        params.y = TodoPlace.clamp(y - dp(DOT_DP) / 2, dp(DOT_DP), screen[1]);
        update();
        if (keep) place.edit().putInt("x", params.x).putInt("y", params.y).apply();
    }

    // ------------------------------------------------------------------ the hold: a quick task from the dot

    /** At the hold threshold start the same recorder as the panel, without touching the overlay. */
    private boolean holdStart() {
        // a take whose words are still coming is the panel's: the press opens the panel instead (one take at a time)
        if (busy || dictation != null || look != Look.DOT) return false;
        if (DotCall.PHONE.active()) return false; // the call has the microphone; the lift is the tap that ends it
        return hold.begin(() -> {
            UseLink link = UseLink.linked();
            if (!Mic.allowed(service)) {
                holdProblem = german ? "Mikrofon nicht freigegeben – tippe auf das Mikrofon." : "Microphone not allowed – tap the mic to enable it.";
            } else if (link == null) {
                holdProblem = german ? "Gerade nicht mit Autark verbunden." : UseLink.UNLINKED;
            } else {
                Dictation[] mine = new Dictation[1];
                // its end goes to the hold – or to the panel, once a cut hold handed the take over (holdCut)
                mine[0] = new Dictation(service, link, language(),
                        (text, problem) -> { if (holdTake == mine[0]) holdHeard(text, problem); else dictated(mine[0], text, problem); },
                        () -> { if (holdTake == mine[0]) finishHoldTake(); else if (dictation == mine[0]) finishDictation(); });
                Dictation take = mine[0];
                if (take.start()) {
                    holdTake = take;
                    dotRound.setStroke(dp(3), RED);
                    keepAwake();
                    Toast.makeText(service, BubbleChat.destination(german), Toast.LENGTH_SHORT).show();
                } else {
                    take.cancel();
                    holdProblem = german ? "Das Mikrofon ging nicht auf." : "The microphone did not open.";
                }
            }
        });
    }

    /** Only a real lift takes the picture; if the recorder hit its limit, its words wait for the lift. */
    private void holdRelease() {
        hold.release(() -> {
            if (holdTake != null || (holdWords != null && !holdWords.isEmpty())) holdShot = captureAtSend();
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
        holdHeld = holdTake.held();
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
     * ended (its limit, or the microphone went) leaves its words and any unheard audio in the panel. Called by the screen's
     * going off, the touch's cancel and – when neither came – the next touch on the dot.
     */
    private void holdCut() {
        if (!hold.active() || hold.released()) return;
        Dictation take = holdTake;
        String words = holdWords == null ? "" : holdWords;
        String problem = holdProblem;
        HeldAudio voice = holdHeld;
        holdTake = null; // the take goes on: dropHold must not cancel it
        dropHold();
        if (take != null && root != null && dictation == null) {
            dictation = take;
            transcribing = take.finished(); // already ended by itself: its words are on their way
            show(Look.PANEL);
            if (transcribing) { mic.clearColorFilter(); mic.setAlpha(0.4f); } else mic.setColorFilter(ORANGE);
            say(transcribing ? (german ? "Wird geschrieben …" : "Transcribing …")
                    : german ? "Aufnahme läuft weiter – tippe aufs Mikrofon zum Beenden oder sende sie." : "Still recording – tap the mic to finish, or send it.");
            return;
        }
        if (take != null) { keepAudio(take.held()); take.cancel(); return; } // the window went: what nobody heard stays with the draft
        boolean kept = keepAudio(voice);
        if (!words.isEmpty() || problem != null || kept) holdToPanel(words, problem != null ? problem : kept ? heldLine() : null);
    }

    private void dropHold() {
        if (holdTake != null) holdTake.cancel();
        if (holdShot != null) holdShot.cancel(true);
        holdTake = null;
        holdWords = null;
        holdProblem = null;
        holdShot = null;
        holdHeld = null;
        hold.reset();
        keepAwake();
        if (dotRound != null) dotRound.setStroke(0, Color.TRANSPARENT);
    }

    private String language() { return SpeechLang.tag(profileLanguage, Locale.getDefault().toLanguageTag()); }

    /** The hold's take is heard: its words, the page and what nobody heard go into the outbox as one entry (put), and out. */
    private void holdDone() {
        String text = holdWords == null ? "" : holdWords;
        String problem = holdProblem;
        FutureTask<TodoPost.Shot> picture = holdShot;
        HeldAudio voice = holdHeld;
        holdShot = null; // the send now owns the image
        dropHold();
        boolean waits = voice != null && !voice.isEmpty(); // nobody heard part of it: it goes along as one recording
        if ((text.isEmpty() && !waits) || problem != null) {
            if (picture != null) picture.cancel(true);
            keepAudio(voice);
            holdToPanel(text, problem != null ? problem : german ? "Nichts gehört – schreib es hier." : "Nothing heard – type it here.");
            return;
        }
        List<byte[]> audio = waits ? voice.wavs() : new ArrayList<>();
        busy = true;
        boolean wasLocked = locked(); // as the finger lifted
        String choice = lockChoiceNow();
        String company = company();
        run(() -> {
            String note;
            try {
                Outbox.Entry entry = put(company, text, new TodoPost(), requiredPicture(picture), audio, choice, wasLocked, false);
                main.post(() -> { busy = false; awaiting = entry.id; awaitingHold = true; showClock(); sendOutbox(); });
                return;
            } catch (Failed error) {
                note = error.getMessage();
            } catch (IOException | RuntimeException error) {
                android.util.Log.w("autark", "to-do quick send failed: " + error.getClass().getName());
                note = german ? "Senden ging nicht." : "Sending failed.";
            }
            String line = note;
            main.post(() -> { busy = false; keepAudio(voice); holdToPanel(text, line); });
        });
    }

    private void holdSent() {
        busy = false;
        if (dotMark == null || DotCall.PHONE.active()) return; // a call's letter stays
        dotMark.setVisibility(View.GONE);
        dotCheck.setVisibility(View.VISIBLE);
        main.postDelayed(() -> { if (dotMark != null) { dotCheck.setVisibility(View.GONE); dotMark.setVisibility(View.VISIBLE); } }, DONE_MS);
    }

    /** Keep the words and the line in the panel (a hold that did not go out, an entry Autark refused); Send captures the page again. */
    private void holdToPanel(String words, String note) {
        if (root == null) { draft = SpokenAudio.join(draft, words); keepDraft(); return; } // the window is gone (the lock): the draft keeps the words
        if (!words.isEmpty() && field != null) {
            String now = field.getText().toString().trim();
            setText(now.isEmpty() ? words : now + " " + words);
        }
        if (look != Look.PANEL) show(Look.PANEL);
        renderStrip();
        say(note);
    }

    /** A Send Autark refused is a draft line again (Outbox.takeBack): the bubble goes on with it, or takes its words and files
     *  into the draft it holds by now. */
    private void takenBack(Outbox.Entry entry, String why) {
        if (kept.id() == null && currentText().trim().isEmpty() && post.bare()) kept.adopt(entry.clientId);
        String note = entry.files.isEmpty() ? why : why + (german ? " Deine Dateien bleiben beim Entwurf und gehen beim nächsten Senden mit." : " Your files stay with the draft and go with the next Send.");
        holdToPanel(entry.text, note);
        String into = kept.id();
        if (into == null) { kept.adopt(entry.clientId); return; }
        try { outbox.lines().join(entry.clientId, into, System.currentTimeMillis()); }
        catch (IOException | RuntimeException stays) { /* both lines stand */ }
    }

    // ------------------------------------------------------------------ the panel

    private LinearLayout makePanel() {
        LinearLayout view = new LinearLayout(service);
        view.setOrientation(LinearLayout.VERTICAL);
        view.setPadding(dp(6), dp(4), dp(6), dp(6));
        GradientDrawable background = new GradientDrawable();
        background.setColor(PANEL_BG);
        background.setCornerRadius(dp(16));
        view.setBackground(background); // opaque, and no alpha on the panel: nothing below shows through
        // above the head: the first question (the lock screen, once) and the quick area the arrow opens
        ask = makeAsk();
        LinearLayout.LayoutParams askAt = new LinearLayout.LayoutParams(-1, -2);
        askAt.topMargin = dp(2);
        view.addView(ask, askAt);
        quick = new LinearLayout(service);
        quick.setOrientation(LinearLayout.VERTICAL);
        quick.setPadding(dp(4), dp(2), dp(4), dp(2));
        GradientDrawable quickBox = new GradientDrawable();
        quickBox.setColor(Color.argb(40, 255, 255, 255));
        quickBox.setCornerRadius(dp(10));
        quick.setBackground(quickBox);
        quick.setVisibility(View.GONE);
        LinearLayout.LayoutParams quickAt = new LinearLayout.LayoutParams(-1, -2);
        quickAt.topMargin = dp(2);
        view.addView(quick, quickAt);
        pick = new LinearLayout(service); // the recipient's chooser (task_244tjyzf), one part above the head like the quick area
        pick.setOrientation(LinearLayout.VERTICAL);
        pick.setPadding(dp(4), dp(2), dp(4), dp(2));
        GradientDrawable pickBox = new GradientDrawable();
        pickBox.setColor(Color.argb(40, 255, 255, 255));
        pickBox.setCornerRadius(dp(10));
        pick.setBackground(pickBox);
        pick.setVisibility(View.GONE);
        LinearLayout.LayoutParams pickAt = new LinearLayout.LayoutParams(-1, -2);
        pickAt.topMargin = dp(2);
        view.addView(pick, pickAt);
        // the head: the quick area's arrow, the recipient, call and collapse
        LinearLayout head = new LinearLayout(service);
        head.setOrientation(LinearLayout.HORIZONTAL);
        head.setGravity(Gravity.CENTER_VERTICAL);
        quickArrow = icon(R.drawable.ic_todo_up, german ? "Wichtiges und Aufgaben zeigen" : "Show what matters and tasks", this::toggleQuick);
        head.addView(quickArrow);
        // Send goes to Tasks; the separate call button has its own chat picker.
        headLabel = new TextView(service);
        headLabel.setTextColor(Color.WHITE);
        headLabel.setTextSize(13);
        headLabel.setSingleLine(true);
        headLabel.setEllipsize(TextUtils.TruncateAt.END);
        headLabel.setPadding(dp(4), dp(6), dp(4), dp(6));
        head.addView(headLabel, new LinearLayout.LayoutParams(0, -2, 1));
        callIcon = icon(R.drawable.ic_todo_call, german ? "Anrufen" : "Call", () -> { if (!aiTap()) call(); });
        callIcon.setOnLongClickListener((v) -> { if (!busy) togglePick(); return true; });
        head.addView(callIcon);
        head.addView(icon(R.drawable.ic_todo_close, german ? "Zuklappen" : "Collapse", this::collapse));
        view.addView(head, new LinearLayout.LayoutParams(-1, -2));
        // under it, ending below the call button: whom a tap on it rings (the head's "To:" is for what is typed)
        callLine = new TextView(service);
        callLine.setTextColor(Color.argb(200, 255, 255, 255));
        callLine.setTextSize(12);
        callLine.setSingleLine(true);
        callLine.setEllipsize(TextUtils.TruncateAt.END);
        callLine.setGravity(Gravity.END);
        callLine.setPadding(dp(4), 0, dp(ICON_DP), dp(4));
        view.addView(callLine, new LinearLayout.LayoutParams(-1, -2));
        // FCMWUW6A 30.11.2026: the open panel moves too – a finger on its head or any free spot of it drags it (buttons and the field keep their touches)
        View.OnTouchListener drag = panelDrag();
        head.setOnTouchListener(drag);
        view.setOnTouchListener(drag);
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
        // the plus menu, above the input line
        menu = makeMenu();
        LinearLayout.LayoutParams menuAt = new LinearLayout.LayoutParams(-1, -2);
        menuAt.bottomMargin = dp(4);
        view.addView(menu, menuAt);
        // the input line as in a chat: [+] [text] [mic] [send]
        LinearLayout input = new LinearLayout(service);
        input.setOrientation(LinearLayout.HORIZONTAL);
        input.setGravity(Gravity.BOTTOM); // plus, mic and send sit on the row's last line whatever the text's height (keepSend holds that line still)
        plus = icon(R.drawable.ic_todo_plus, german ? "Anhängen" : "Attach", this::plusTapped);
        input.addView(plus);
        field = new EditText(service);
        field.setTextColor(Color.WHITE);
        field.setHintTextColor(Color.argb(150, 255, 255, 255));
        field.setHint(german ? "Schreib eine Aufgabe" : "Write a task");
        field.setTextSize(14);
        field.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        field.setMinLines(1);
        field.setMaxLines(4);
        field.setPadding(dp(8), dp(6), dp(8), dp(6));
        GradientDrawable box = new GradientDrawable();
        box.setColor(FIELD_BG);
        box.setCornerRadius(dp(8));
        field.setBackground(box);
        field.setOnTouchListener((v, event) -> {
            if (event.getActionMasked() == MotionEvent.ACTION_DOWN) typeHere(field.getOffsetForPosition(event.getX(), event.getY()));
            return false;
        });
        field.setText(draft);
        if (draftCaret >= 0) field.setSelection(BubbleCaret.at(draftCaret, field.length()));
        draft = "";
        draftCaret = -1;
        // a line more or less of text moves the panel's top, not the send button (keepSend)
        field.addTextChangedListener(new android.text.TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) { }
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) { }
            @Override public void afterTextChanged(android.text.Editable now) { keepSend(); keepDraft(); }
        });
        input.addView(field, new LinearLayout.LayoutParams(0, -2, 1));
        mic = icon(R.drawable.ic_todo_mic, german ? "Diktieren" : "Dictate", this::dictate);
        input.addView(mic);
        input.addView(icon(R.drawable.ic_todo_send, german ? "Als Aufgabe senden" : "Send as a task", () -> { if (!aiTap()) submit(); }));
        view.addView(input, new LinearLayout.LayoutParams(-1, -2));
        line = new TextView(service);
        line.setTextColor(Color.argb(220, 255, 255, 255));
        line.setTextSize(11);
        line.setMaxLines(2);
        LinearLayout.LayoutParams lineAt = new LinearLayout.LayoutParams(-1, -2);
        lineAt.topMargin = dp(2);
        view.addView(line, lineAt);
        renderStrip();
        say(null);
        renderHead();
        return view;
    }

    // ------------------------------------------------------------------ the quick area and the lock-screen question

    /** The first question (BubbleLock): its title, one line, and a button per choice; GONE until the first opening. */
    private LinearLayout makeAsk() {
        LinearLayout box = new LinearLayout(service);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(8), dp(6), dp(8), dp(6));
        GradientDrawable round = new GradientDrawable();
        round.setColor(Color.argb(40, 255, 255, 255));
        round.setCornerRadius(dp(10));
        box.setBackground(round);
        TextView title = new TextView(service);
        title.setText(BubbleLock.title(german) + "?");
        title.setTextColor(Color.WHITE);
        title.setTextSize(13);
        box.addView(title, new LinearLayout.LayoutParams(-1, -2));
        TextView why = new TextView(service);
        why.setText(german ? "Darf die Blase auch bei gesperrtem Handy da sein? Ändern kannst du das jederzeit über den Pfeil oben in der Blase."
                : "May the bubble be there while the phone is locked? You can change this any time with the arrow at the top of the bubble.");
        why.setTextColor(Color.argb(200, 255, 255, 255));
        why.setTextSize(11);
        box.addView(why, new LinearLayout.LayoutParams(-1, -2));
        for (String value : BubbleLock.ORDER) {
            TextView choice = new TextView(service);
            choice.setText(BubbleLock.label(value, german));
            choice.setTextColor(Color.WHITE);
            choice.setTextSize(13);
            choice.setGravity(Gravity.CENTER_VERTICAL);
            choice.setPadding(dp(10), dp(7), dp(10), dp(7));
            GradientDrawable pill = new GradientDrawable();
            pill.setColor(Color.argb(60, 255, 255, 255));
            pill.setCornerRadius(dp(8));
            choice.setBackground(pill);
            choice.setContentDescription(BubbleLock.label(value, german) + ". " + BubbleLock.explain(value, german));
            choice.setOnClickListener((v) -> chooseLock(value));
            LinearLayout.LayoutParams at = new LinearLayout.LayoutParams(-1, -2);
            at.topMargin = dp(4);
            box.addView(choice, at);
        }
        box.setVisibility(View.GONE);
        return box;
    }

    /** The person's choice in the panel's question: stored, the question goes, the line says what it means. */
    private void chooseLock(String value) {
        if (locked()) return; // only an unlocked phone chooses
        place.edit().putString(BubbleLock.KEY, value).putBoolean(BubbleLock.ASKED, true).apply();
        grow(ask, false);
        say(BubbleLock.explain(value, german));
    }

    /** Shows or hides one part above the head so the head stays where it was: the panel grows upwards (and stays whole). */
    private void grow(View part, boolean on) {
        if (part == null || (part.getVisibility() == View.VISIBLE) == on) return;
        if (look != Look.PANEL || params == null) { part.setVisibility(on ? View.VISIBLE : View.GONE); return; }
        int before = panelHeight();
        part.setVisibility(on ? View.VISIBLE : View.GONE);
        moveBy(before);
    }

    /** After a part above the head changed its height (it was `before`): the panel's top moves by the difference, then stays whole. */
    private void moveBy(int before) {
        if (look != Look.PANEL || params == null) return;
        int after = panelHeight();
        params.y = TodoPlace.grown(params.y, before, after, agentFloor(), screen()[1]);
        if (yBeforeKeyboard >= 0) yBeforeKeyboard = Math.max(0, yBeforeKeyboard - (after - before));
        update();
        spotHeight = after; spotBelow = belowSend(); // the send row did not move: this is the new standing place
        if (typing) keepAboveKeyboard(); // a clamp at the top above would else leave the panel over the keyboard
    }

    /** The arrow: up while the area is closed, down while it is open. */
    private void renderArrow() {
        if (quickArrow == null || quick == null) return;
        boolean on = quick.getVisibility() == View.VISIBLE;
        quickArrow.setRotation(on ? 180f : 0f);
        quickArrow.setContentDescription(on ? (german ? "Wichtiges zuklappen" : "Close what matters")
                : (german ? "Wichtiges und Aufgaben zeigen" : "Show what matters and tasks"));
    }

    /** The arrow's tap: the area opens (and loads) or closes; the choice is kept for the next opening. */
    private void toggleQuick() {
        if (quick == null) return;
        boolean on = quick.getVisibility() != View.VISIBLE;
        place.edit().putBoolean(QUICK_OPEN, on).apply();
        if (on) { grow(ask, false); grow(pick, false); } // one part at a time above the head
        grow(quick, on);
        renderArrow();
        if (on) loadQuick();
    }

    // ------------------------------------------------------------------ the recipient (task_244tjyzf, BubbleTarget)

    /** Whether nothing is in the draft (no words, shots or files): only then does the head follow a newer target. */
    private boolean draftEmpty() {
        return (field != null ? field.length() == 0 : draft.isEmpty()) && draftBare();
    }

    /** Whether the draft holds no shot, no file and no dictation piece (words aside). */
    private boolean draftBare() { return post.bare() && kept.files() == 0; }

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
                    boolean usable = BubbleTarget.sendTo(chat, summary) != null;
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
        headLabel.setText(BubbleChat.destination(german));
        headLabel.setContentDescription(BubbleChat.destination(german));
        String calls = BubbleTarget.calls(headId, headGone, headTitle);
        if (callIcon != null) callIcon.setContentDescription(calls);
        if (callLine != null) {
            String rings = BubbleTarget.callLine(headId, headGone, headTitle);
            callLine.setText(rings);
            callLine.setVisibility(rings == null ? View.GONE : View.VISIBLE);
            keepSend(); // the line comes and goes above the send row
        }
    }

    /** Why a call cannot start in the selected chat yet. */
    private String headProblem() {
        return BubbleTarget.callProblem(headId, headGone, german);
    }

    /** The call button's chat chooser; task sends never use it. */
    private void togglePick() {
        if (pick == null) return;
        boolean on = pick.getVisibility() != View.VISIBLE;
        if (on) { grow(ask, false); grow(quick, false); renderArrow(); }
        grow(pick, on);
        if (on) loadPick();
    }

    private void loadPick() {
        int round = ++pickRound;
        renderPick(null, null);
        UseLink link = UseLink.linked();
        if (link == null) { renderPick(null, german ? "Autark ist gerade nicht verbunden." : UseLink.UNLINKED); return; }
        try {
            quickWork.execute(() -> {
                List<String[]> rows = null;
                String problem = null;
                try {
                    rows = BubbleTarget.pickable(link.request("chats.list", Json.map(), QUICK_MS), BubbleTarget.PICK_MAX);
                } catch (UseLink.Refused refused) {
                    problem = refused.late ? (german ? "Autark hat nicht geantwortet." : "Autark did not answer.") : refused.getMessage();
                } catch (InterruptedException stop) {
                    Thread.currentThread().interrupt();
                    return;
                } catch (RuntimeException error) {
                    problem = german ? "Ging gerade nicht." : "Not available right now.";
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
        pick.removeAllViews();
        pick.addView(quickHeading(german ? "Chat für Anruf" : "Chat for call"));
        if (problem != null) pick.addView(quickRow(problem, null, false));
        else if (rows == null) pick.addView(quickRow(german ? "Lädt …" : "Loading …", null, false));
        else if (rows.isEmpty()) pick.addView(quickRow(german ? "Kein Chat mit einem Agenten." : "No chat with an agent.", null, false));
        else for (String[] row : rows) {
            String id = row[0], title = row[1]; // title null: not known yet – never the id
            pick.addView(quickRow((id.equals(headId) ? "✓ " : "") + (title == null ? "Chat" : title), () -> choose(id, title), true));
        }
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
        if (idKey != null) place.edit().putString(idKey, id).putString(BubbleTarget.nameKey(device), title).apply();
        grow(pick, false);
        renderHead();
        say(null);
    }

    /**
     * The quick area's news from the PC (its own thread, so a slow PC never holds a send): chats.list, and while unlocked
     * messages.list of the few chats with important unread lines (BubbleQuick). While locked only the count – nobody
     * holding a locked phone reads the words. An older round's late answer changes nothing.
     */
    private void loadQuick() {
        if (quick == null || quick.getVisibility() != View.VISIBLE) return;
        int round = ++quickRound;
        boolean readable = BubbleLock.readable(locked());
        quickReadable = readable;
        quickRows = null;
        quickProblem = null;
        renderQuick();
        UseLink link = UseLink.linked();
        if (link == null) { quickProblem = german ? "Gerade nicht mit Autark verbunden." : UseLink.UNLINKED; renderQuick(); return; }
        try {
            quickWork.execute(() -> {
                List<String[]> rows = new ArrayList<>();
                int count;
                String problem = null;
                try {
                    Object list = link.request("chats.list", Json.map(), QUICK_MS);
                    count = BubbleQuick.count(list);
                    if (readable) {
                        for (BubbleQuick.Chat chat : BubbleQuick.chats(list)) {
                            Object messages = null;
                            try { messages = link.request("messages.list", Json.map("conversationId", chat.id, "limit", BubbleQuick.PAGE), QUICK_MS); }
                            catch (UseLink.Refused unread) { /* its preview stands in */ }
                            rows.add(new String[] { chat.id, BubbleQuick.row(chat, BubbleQuick.newest(messages)) });
                        }
                    }
                } catch (UseLink.Refused refused) {
                    count = 0;
                    problem = refused.late ? (german ? "Autark hat nicht geantwortet." : "Autark did not answer.") : refused.getMessage();
                } catch (InterruptedException stop) {
                    Thread.currentThread().interrupt();
                    return;
                } catch (RuntimeException error) {
                    android.util.Log.w("autark", "quick area failed: " + error.getClass().getName());
                    count = 0;
                    problem = german ? "Ging gerade nicht." : "Not available right now.";
                }
                int found = count;
                String line = problem;
                main.post(() -> {
                    if (round != quickRound || closed) return;
                    quickCount = found;
                    quickProblem = line;
                    quickRows = line == null ? rows : null;
                    renderQuick();
                });
            });
        } catch (RuntimeException shutDown) { /* the service went off */ }
    }

    /** The lock-screen choice changed while the area is open: its row says the new one. */
    private void renderQuickLater() { if (quick != null && quick.getVisibility() == View.VISIBLE) renderQuick(); }

    /** The quick area's rows: the important lines (or how many, while locked), Tasks, and the lock-screen choice. */
    private void renderQuick() {
        if (quick == null) return;
        int before = quick.getVisibility() == View.VISIBLE ? panelHeight() : -1;
        quick.removeAllViews();
        quick.addView(quickHeading(german ? "Wichtig" : "Important"));
        if (quickProblem != null) {
            quick.addView(quickRow(quickProblem, null, false));
        } else if (quickRows == null) {
            quick.addView(quickRow(german ? "Lädt …" : "Loading …", null, false));
        } else if (!quickReadable || quickRows.isEmpty()) {
            quick.addView(quickRow(BubbleQuick.waiting(quickReadable ? 0 : quickCount, german), null, false));
        } else {
            for (String[] row : quickRows) {
                String route = PhoneRoutes.chat(row[0]);
                quick.addView(quickRow("● " + row[1], route == null ? null : () -> openRoute(route), false));
            }
            int more = quickCount - quickRows.size();
            if (more > 0) quick.addView(quickRow(german ? "… und " + more + " weitere in den Chats" : "… and " + more + " more in the chats", () -> openRoute("#/chats"), false));
        }
        quick.addView(quickLink(german ? "Aufgaben" : "Tasks", () -> openRoute("#/tasks")));
        quick.addView(quickLink(BubbleLock.row(lockChoiceNow(), german), this::lockSettings));
        // 28.11.2026 "Include phone audio": a tap switches it; where Android cannot, the row only says so (greyed)
        if (PhoneAudio.available()) quick.addView(quickRow(PhoneAudioText.row(PhoneAudio.on(service), german), this::togglePhoneAudio, true));
        else quick.addView(quickRow(PhoneAudioText.row(false, german) + " · " + PhoneAudioText.unavailable(german), null, false));
        if (before >= 0) moveBy(before);
    }

    /** The phone-audio row: on or off for the next dictation take (the app's Settings show the same switch); on says what it means. */
    private void togglePhoneAudio() {
        boolean on = !PhoneAudio.on(service);
        PhoneAudio.set(service, on);
        renderQuick();
        say(on ? PhoneAudioText.sentence(german) : null); // the panel's line: a toast would cut the calls' half-sentence after two lines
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
            say(german ? "Die App ging nicht auf." : "The app did not open.");
            return;
        }
        if (wasLocked) Toast.makeText(service, german ? "Entsperre das Handy – Autark ist dann dort offen." : "Unlock the phone – Autark is open there then.", Toast.LENGTH_SHORT).show();
    }

    /** The lock-screen row: the settings dialog (BubbleSettings) – unlocked only. */
    private void lockSettings() {
        if (locked()) { say(german ? "Entsperre das Handy, um das zu ändern." : "Unlock the phone to change this."); return; }
        collapse();
        try { BubbleSettings.open(service); } catch (RuntimeException error) { say(german ? "Die Einstellung ging nicht auf." : "The setting did not open."); }
    }

    private ImageView icon(int drawable, String says, Runnable action) {
        ImageView view = new ImageView(service);
        view.setImageResource(drawable);
        view.setContentDescription(says);
        view.setScaleType(ImageView.ScaleType.CENTER_INSIDE);
        view.setPadding(dp(7), dp(7), dp(7), dp(7));
        view.setOnClickListener((v) -> action.run());
        view.setLayoutParams(new LinearLayout.LayoutParams(dp(ICON_DP), dp(ICON_DP)));
        buttons.add(view);
        return view;
    }

    // ------------------------------------------------------------------ the plus menu

    /** Screenshot (Android 11+), Photo, Audio, File – an icon with its word each; hidden until the plus opens it. */
    private LinearLayout makeMenu() {
        LinearLayout row = new LinearLayout(service);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setPadding(dp(2), dp(2), dp(2), dp(2));
        GradientDrawable box = new GradientDrawable();
        box.setColor(Color.argb(40, 255, 255, 255));
        box.setCornerRadius(dp(10));
        row.setBackground(box);
        // screenshots need Android 11
        if (Build.VERSION.SDK_INT >= 30) row.addView(menuItem(R.drawable.ic_todo_camera, "Screenshot", german ? "Screenshot der Seite" : "Screenshot of this page", this::shoot), new LinearLayout.LayoutParams(0, -2, 1));
        row.addView(menuItem(R.drawable.ic_todo_photo, german ? "Foto" : "Photo", german ? "Foto mit der Kamera" : "Take a photo", this::takePhoto), new LinearLayout.LayoutParams(0, -2, 1));
        row.addView(menuItem(R.drawable.ic_todo_audio, "Audio", german ? "Audio aufnehmen und mitschicken" : "Record audio to send", this::recordAudio), new LinearLayout.LayoutParams(0, -2, 1));
        row.addView(menuItem(R.drawable.ic_todo_file, german ? "Datei" : "File", german ? "Datei vom Handy anhängen" : "Attach a file from the phone", this::pickFiles), new LinearLayout.LayoutParams(0, -2, 1));
        row.addView(menuItem(R.drawable.ic_todo_paste, german ? "Einfügen" : "Paste", german ? "Bild aus der Zwischenablage einfügen" : "Paste picture from clipboard", this::pastePicture), new LinearLayout.LayoutParams(0, -2, 1));
        row.setVisibility(View.GONE);
        return row;
    }

    private View menuItem(int drawable, String word, String says, Runnable action) {
        LinearLayout item = new LinearLayout(service);
        item.setOrientation(LinearLayout.VERTICAL);
        item.setGravity(Gravity.CENTER);
        item.setPadding(dp(2), dp(5), dp(2), dp(4));
        ImageView picture = new ImageView(service);
        picture.setImageResource(drawable);
        picture.setScaleType(ImageView.ScaleType.CENTER_INSIDE);
        item.addView(picture, new LinearLayout.LayoutParams(dp(24), dp(24)));
        TextView text = new TextView(service);
        text.setText(word);
        text.setTextColor(Color.WHITE);
        text.setTextSize(10);
        text.setSingleLine(true);
        text.setGravity(Gravity.CENTER);
        item.addView(text, new LinearLayout.LayoutParams(-2, -2));
        item.setContentDescription(says);
        item.setOnClickListener((v) -> {
            if (busy) return;
            showMenu(false);
            action.run();
        });
        buttons.add(picture);
        return item;
    }

    /** The plus: opens or closes the menu; while audio records it is the red stop, which attaches the recording. */
    private void plusTapped() {
        if (busy) return;
        if (recording != null) { stopAudio(true); return; }
        showMenu(menu != null && menu.getVisibility() != View.VISIBLE);
    }

    private void showMenu(boolean on) {
        if (menu == null || (menu.getVisibility() == View.VISIBLE) == on) return;
        menu.setVisibility(on ? View.VISIBLE : View.GONE);
        if (plus != null && recording == null) {
            plus.setRotation(on ? 45f : 0f); // the plus turns into a ✕ while the menu is open
            plus.setContentDescription(on ? (german ? "Menü schließen" : "Close the menu") : (german ? "Anhängen" : "Attach"));
        }
        keepWhole();
    }

    /** A taller panel stays whole on the screen, and its send button where it was (keepSend). */
    private void keepWhole() { keepSend(); }

    /** Photo: the camera app gets the screen (the panel folds to the dot) and the panel comes back with the photo. */
    private void takePhoto() {
        if (busy) return;
        if (post.files().size() >= TodoPost.FILES_MAX) { say(refusedLine(TodoPost.TOO_MANY)); return; }
        collapse();
        BubblePick.photo(service, dp(THUMB_DP), this::picked);
    }

    /** File: Android's picker (several at once); the panel comes back with them. */
    private void pickFiles() {
        if (busy) return;
        if (post.files().size() >= TodoPost.FILES_MAX) { say(refusedLine(TodoPost.TOO_MANY)); return; }
        collapse();
        BubblePick.files(service, dp(THUMB_DP), this::picked);
    }

    /** Paste is an explicit action. Do not let a result from before Forget attach to a new company. */
    private void pastePicture() {
        if (busy) return;
        if (post.files().size() >= TodoPost.FILES_MAX) { say(refusedLine(TodoPost.TOO_MANY)); return; }
        collapse();
        setBusy(true);
        int epoch = draftEpoch;
        BubblePick.clipboard(service, dp(THUMB_DP), (got, problem) -> {
            if (closed || epoch != draftEpoch) { for (BubblePick.Got one : got) one.file.delete(); return; }
            setBusy(false);
            picked(got, problem);
        });
    }

    /** BubblePick came back (main thread): its files join the draft, named for the agent; the panel opens with them. */
    private void picked(List<BubblePick.Got> got, String problem) {
        String note = problem;
        for (BubblePick.Got one : got) {
            boolean photo = TodoPost.Item.PHOTO.equals(one.kind);
            int next = post.count(one.kind) + 1;
            String name = photo ? BubbleChat.photoName(next) : BubbleChat.fileName(one.name, next);
            TodoPost.Item item = new TodoPost.Item(one.kind, one.file.getPath(), name, one.mime, one.bytes, 0);
            String refused = post.attach(item);
            if (refused != null) { one.file.delete(); note = refusedLine(refused); continue; }
            if (one.thumb != null) fileThumbs.put(item, one.thumb);
        }
        if (root == null || closed) return;
        if (look != Look.PANEL) show(Look.PANEL);
        renderStrip();
        say(note);
    }

    private String refusedLine(String why) {
        if (TodoPost.TOO_BIG.equals(why)) return german ? "Eine Datei darf höchstens 50 MB groß sein." : "A file can be at most 50 MB.";
        if (TodoPost.TOO_MUCH.equals(why)) return german ? "Höchstens 100 MB an Dateien pro Nachricht." : "At most 100 MB of files per message.";
        return german ? "Höchstens " + TodoPost.FILES_MAX + " Dateien pro Nachricht." : "At most " + TodoPost.FILES_MAX + " files per message.";
    }

    // ------------------------------------------------------------------ audio: a recording sent as sound (AudioNote)

    /** Audio: the microphone records into a file until the red stop (the plus) – sent as audio, never transcribed. */
    private void recordAudio() {
        if (busy || recording != null) return;
        if (!Mic.allowed(service)) {
            collapse();
            openApp(); // the app asks for the microphone where the person sees why
            return;
        }
        if (post.files().size() >= TodoPost.FILES_MAX) { say(refusedLine(TodoPost.TOO_MANY)); return; }
        if (dictation != null) finishDictation(); // one microphone at a time: the dictated words still come
        endTyping();
        AudioNote note = new AudioNote(service, () -> stopAudio(true));
        if (!note.start()) { say(german ? "Das Mikrofon ging nicht auf." : "The microphone did not open."); return; }
        recording = note;
        keepAwake();
        showMenu(false);
        plus.setRotation(0f);
        plus.setImageResource(R.drawable.ic_todo_stop);
        plus.setColorFilter(RED);
        plus.setContentDescription(german ? "Aufnahme beenden und anhängen" : "Stop and attach the recording");
        main.post(recordTick);
    }

    /** While audio records: its time in the status line (and the level, which tells a silent take). */
    private final Runnable recordTick = new Runnable() {
        @Override public void run() {
            AudioNote note = recording;
            if (note == null) return;
            note.level();
            say((german ? "Audio läuft " : "Recording audio ") + BubbleChat.clock(note.elapsed()) + (german ? " – tippe auf ■ zum Anhängen." : " – tap ■ to attach."));
            main.postDelayed(this, 250);
        }
    };

    /** Ends the recording: `keep` attaches it to the draft (a chip), else it is dropped. True when a recording was attached. */
    private boolean stopAudio(boolean keep) {
        AudioNote note = recording;
        if (note == null) return false;
        recording = null;
        keepAwake();
        main.removeCallbacks(recordTick);
        if (plus != null) {
            plus.setImageResource(R.drawable.ic_todo_plus);
            plus.clearColorFilter();
            plus.setContentDescription(german ? "Anhängen" : "Attach");
        }
        if (!keep) { note.cancel(); say(null); return false; }
        AudioNote.Take take = note.stop();
        if (take == null) { say(german ? "Nichts aufgenommen." : "Nothing recorded."); return false; }
        if (take.silent) {
            take.file.delete();
            say(german ? "Android gibt der Blase gerade kein Mikrofon – die Aufnahme war stumm." : "Android gives the bubble no microphone right now – the recording was silent.");
            return false;
        }
        TodoPost.Item item = new TodoPost.Item(TodoPost.Item.AUDIO, take.file.getPath(),
                BubbleChat.audioName(take.ms, post.count(TodoPost.Item.AUDIO) + 1), "audio/mp4", take.file.length(), take.ms);
        String refused = post.attach(item);
        if (refused != null) { take.file.delete(); say(refusedLine(refused)); return false; }
        if (strip != null) renderStrip();
        say(null);
        return true;
    }

    /** Open the draft without capturing a page the person has not sent. */
    private void open() {
        if (busy || hold.active() || look == Look.PANEL) return;
        show(Look.PANEL);
        // the first opening asks once how the bubble behaves on the lock screen (never while locked: whoever holds a locked phone does not choose)
        if (!BubbleLock.chosen(lockChoiceNow()) && !place.getBoolean(BubbleLock.ASKED, false) && !locked()) {
            place.edit().putBoolean(BubbleLock.ASKED, true).apply();
            grow(ask, true);
        } else if (place.getBoolean(QUICK_OPEN, false)) {
            grow(quick, true);
            loadQuick();
        }
        renderArrow();
    }

    /** Back to the dot; the text, the shots and the files stay for the next opening (gone only with the service);
     *  a running recording is attached. */
    private void collapse() {
        finishDictation();
        stopAudio(true);
        show(Look.DOT);
    }

    private void say(String text) {
        if (line == null) return;
        line.setText(text == null ? "" : text);
        line.setVisibility(text == null || text.isEmpty() ? View.GONE : View.VISIBLE);
        keepSend(); // the line lies below the send row: it grows downwards and the button stays
    }

    private void setBusy(boolean on) {
        busy = on;
        for (ImageView button : buttons) button.setAlpha(on ? 0.4f : 1f);
    }

    // ------------------------------------------------------------------ screenshots

    private void shoot() {
        if (Build.VERSION.SDK_INT < 30 || busy || shooting) return;
        if (post.shots().size() >= TodoPost.MAX - 1) {
            say(german ? "Ein Platz bleibt für den Screenshot beim Senden frei." : "One slot is reserved for the screenshot taken on Send.");
            return;
        }
        endTyping(); // the keyboard is not part of the screenshot
        shooting = true;
        run(() -> {
            byte[][] jpeg = new byte[1][];
            Bitmap thumb = shot(jpeg);
            if (thumb == null || jpeg[0] == null) { main.post(() -> { shooting = false; say(german ? "Gerade kein Screenshot möglich." : "No screenshot right now."); }); return; }
            byte[] bytes = jpeg[0];
            main.post(() -> {
                shooting = false;
                if (!post.add(bytes)) return;
                thumbs.add(thumb);
                renderStrip();
                say(null);
            });
        });
    }

    /** One screenshot (the worker thread): its JPEG (longest side at most 1600 px, quality 85) into jpeg[0], the thumbnail
     *  returned; null when Android gave none. */
    private Bitmap shot(byte[][] jpeg) throws InterruptedException {
        Bitmap full = service.capture();
        if (full == null) { // Android hands out one per second: once more after that
            Thread.sleep(1_100);
            full = service.capture();
        }
        if (full == null) return null;
        Bitmap scaled = scaleShot(full);
        jpeg[0] = shotJpeg(scaled);
        int thumbHeight = dp(THUMB_DP);
        return Bitmap.createScaledBitmap(scaled, Math.max(1, Math.round(scaled.getWidth() * thumbHeight / (float) scaled.getHeight())), thumbHeight, true);
    }

    private static Bitmap scaleShot(Bitmap full) {
        int[] size = TodoPlace.shotSize(full.getWidth(), full.getHeight());
        return size[0] == full.getWidth() ? full : Bitmap.createScaledBitmap(full, size[0], size[1], true);
    }

    private static byte[] shotJpeg(Bitmap scaled) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        return scaled.compress(Bitmap.CompressFormat.JPEG, 85, out) ? out.toByteArray() : null;
    }

    /** Queue before dictation finishes or the link is probed. No delayed retry on a later page. */
    private FutureTask<TodoPost.Shot> captureAtSend() {
        // The keyboard of the person's typing closes first (it is not part of the page); the deadline gives it ShotWait.KEYBOARD_MS.
        // 650 ms for everything were too short for that: the first Send tap with the keyboard open said "no screenshot" (29.11.2026).
        boolean keyboardWasOurs = typing;
        long deadline = ShotWait.deadline(SystemClock.elapsedRealtime(), keyboardWasOurs);
        endTyping();
        FutureTask<TodoPost.Shot> picture = new FutureTask<>(() -> {
            Bitmap full = service.capture(deadline, keyboardWasOurs);
            if (full == null) { // Android hands out one picture per second (and may fail once): once more, as the manual shot does
                Thread.sleep(1_100);
                full = service.capture(SystemClock.elapsedRealtime() + ShotWait.HIDE_MS, false);
            }
            if (full == null) return null;
            byte[] jpeg = shotJpeg(scaleShot(full));
            return jpeg == null ? null : new TodoPost.Shot(jpeg);
        });
        sendCapture.execute(picture);
        return picture;
    }

    /** After the words for the agent when the phone cannot take a screenshot (Android 10 or older), on their line
     *  (BubbleChat.withNote: tasks.addLine makes one to-do per line). English: the agent's line. */
    static final String NO_SHOT_NOTE = "(Sent from the bubble on Android 10 or older: no screenshot of the page is possible there.)";

    private TodoPost.Shot requiredPicture(FutureTask<TodoPost.Shot> picture) throws Failed, InterruptedException {
        if (picture != null) {
            try {
                TodoPost.Shot shot = picture.get();
                if (shot != null) return shot;
            } catch (ExecutionException error) {
                android.util.Log.w("autark", "to-do send screenshot failed: " + error.getCause().getClass().getName());
            }
        }
        // Android 8–10 (minSdk 26) cannot take a screenshot at all: the words go out without one and say so (deliver),
        // instead of a bubble that never sends there (Felix, S9 on Android 10, 27.11.2026).
        if (Build.VERSION.SDK_INT < 30) return null;
        // (There is no screen sharing on this path – the accessibility service takes the picture –, so the line names none.)
        throw new Failed(german ? "Nicht gesendet – kein Screenshot möglich. Tippe noch mal auf Senden."
                : "Not sent – no screenshot possible. Tap Send again.");
    }

    /** The thumbnails, in the order of post.shots(). */
    private final List<Bitmap> thumbs = new ArrayList<>();

    private void renderStrip() {
        strip.removeAllViews();
        List<TodoPost.Shot> shots = post.shots();
        for (int i = 0; i < shots.size() && i < thumbs.size(); i++) {
            TodoPost.Shot shot = shots.get(i);
            Bitmap thumb = thumbs.get(i);
            ImageView view = new ImageView(service);
            view.setImageBitmap(thumb);
            view.setScaleType(ImageView.ScaleType.CENTER_CROP);
            view.setContentDescription((german ? "Screenshot " : "Screenshot ") + (i + 1) + (german ? " entfernen" : ", remove"));
            view.setOnClickListener((v) -> {
                if (busy) return;
                post.remove(shot);
                thumbs.remove(thumb);
                renderStrip();
            });
            LinearLayout.LayoutParams at = new LinearLayout.LayoutParams(dp(THUMB_DP * 2 / 3), dp(THUMB_DP));
            at.setMarginEnd(dp(4));
            strip.addView(view, at);
        }
        // the plus menu's files: a photo or a picked image as its small picture, a recording or another file as a chip
        for (TodoPost.Item item : post.files()) {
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
                chip.setText(audio ? "♪ " + BubbleChat.clock(item.durationMs) : item.name);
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
            String what = audio ? (german ? "Audio-Aufnahme " : "Audio recording ") + BubbleChat.clock(item.durationMs)
                    : TodoPost.Item.PHOTO.equals(item.kind) ? (german ? "Foto" : "Photo") : item.name;
            view.setContentDescription(what + (german ? " entfernen" : ", remove"));
            view.setOnClickListener((v) -> {
                if (busy) return;
                post.detach(item);
                fileThumbs.remove(item);
                new File(item.path).delete();
                renderStrip();
            });
            at.setMarginEnd(dp(4));
            strip.addView(view, at);
        }
        stripScroll.setVisibility(post.bare() ? View.GONE : View.VISIBLE);
        keepWhole();
    }

    // ------------------------------------------------------------------ dictation

    /** The mic: a tap records (the mic orange), the next tap hands the take to the PC; its words land at the caret while typing, else at the end of the field. */
    private void dictate() {
        if (busy || asking) return;
        if (dictation != null) { finishDictation(); return; } // a second tap ends the take
        stopAudio(true); // one microphone at a time: a running recording is attached first
        if (!Mic.allowed(service)) {
            collapse();
            openApp(); // the app asks for the microphone where the person sees why
            return;
        }
        UseLink link = UseLink.linked();
        if (link == null) { say(german ? "Gerade nicht mit Autark verbunden." : UseLink.UNLINKED); return; }
        endTyping();
        if (!PhoneAudio.on(service)) { startDictation(link, null, null); return; }
        // 28.11.2026 "Include phone audio": Android asks for this take first (the panel folds to the dot meanwhile, as for a photo)
        collapse();
        asking = true;
        PhoneAudioAsk.ask(service, this::finishDictation, (projection, why) -> {
            asking = false;
            if (root == null || closed || dictation != null || UseLink.linked() != link) { PhoneAudio.release(service, projection); return; }
            if (look != Look.PANEL) show(Look.PANEL);
            startDictation(link, projection, why);
        });
    }

    /** Records a take: the microphone alone, or with the phone's sound over `projection`; `why`: why it is alone although wanted. */
    private void startDictation(UseLink link, MediaProjection projection, String why) {
        Dictation[] mine = new Dictation[1];
        MicSource source = projection == null ? new Mic(service)
                : new MixedMic(service, projection, (reason) -> main.post(() -> { if (dictation == mine[0] && dictation != null) say(PhoneAudioText.line(reason, german)); }));
        String at = company();
        mine[0] = new Dictation(service, link, language(), (text, problem) -> dictated(mine[0], text, problem), this::finishDictation, source,
                (wav, ms) -> kept.piece(at, wav, ms, System.currentTimeMillis())); // every piece, heard or not, is a file of the draft line from the moment it is cut
        if (!mine[0].start()) { source.stop(); say(german ? "Das Mikrofon ging nicht auf." : "The microphone did not open."); return; }
        dictation = mine[0];
        transcribing = false;
        keepAwake();
        if (mic != null) mic.setColorFilter(ORANGE); // Autark orange while it records
        String alone = PhoneAudioText.line(why, german);
        say(alone != null ? alone : german ? "Ich höre … tippe nochmal zum Beenden." : "Listening … tap again to finish.");
    }

    /** The take goes to the PC (a second mic tap, Collapse, Send); the mic is dimmed until the words are there. */
    private void finishDictation() {
        if (dictation == null || transcribing) return;
        transcribing = true;
        keepAwake();
        if (mic != null) { mic.clearColorFilter(); mic.setAlpha(0.4f); }
        say(german ? "Wird geschrieben …" : "Transcribing …");
        dictation.finish();
    }

    /** The PC heard the take: its words at the caret while the person types (BubbleCaret.insert, 08.12.2026), else at the
     *  end of the field; then Send, when it waited for them. */
    private void dictated(Dictation take, String text, String problem) {
        if (dictation != take) return;
        dictation = null;
        transcribing = false;
        keepAwake();
        if (mic != null) { mic.clearColorFilter(); mic.setAlpha(1f); }
        boolean window = root != null && field != null; // gone (the lock hid the bubble while the take ran): the draft holds the words
        int[] caret = window && typing ? BubbleTyping.selection() : null;
        if (!text.isEmpty() && caret != null) {
            BubbleCaret.Edit put = BubbleCaret.insert(field.getText().toString(), caret[0], caret[1], text);
            setText(put.text, put.start);
        } else if (!text.isEmpty()) {
            String now = window ? field.getText().toString() : draft;
            String next = SpokenAudio.join(now, text);
            if (window) setText(next); else { draft = next; keepDraft(); }
        }
        boolean unheard = take.keepsPieces() ? !take.held().isEmpty() : keepAudio(take.held()); // a take with a sink has every piece on the draft line already
        say(problem != null ? problem : unheard ? heldLine() : text.isEmpty() ? (german ? "Nichts verstanden." : "Didn't catch that.") : null);
        FutureTask<TodoPost.Shot> picture = sendAfter;
        sendAfter = null;
        if (picture == null) return;
        String words = (window ? field.getText().toString() : draft).trim();
        if (problem != null || (words.isEmpty() && draftBare())) {
            picture.cancel(true);
            setBusy(false);
            return;
        }
        submit(words, picture);
    }

    /**
     * A take's pieces nobody heard (no plan login, no link) become one recording of the draft – a chip in the strip, a WAV in
     * the app's cache – that goes along with the next Send as sound Autark hears (Einfach-Runde 2 point 26: no list in memory,
     * no second hearing loop). True when one was kept.
     */
    private boolean keepAudio(HeldAudio from) {
        if (from == null || from.isEmpty()) return false;
        byte[] wav = SpokenAudio.joinWav(from.wavs());
        long ms = SpokenAudio.wavMs(wav);
        File file = new File(service.getCacheDir(), "dictation-" + System.currentTimeMillis() + ".wav");
        try (java.io.FileOutputStream out = new java.io.FileOutputStream(file)) { out.write(wav); }
        catch (IOException error) { android.util.Log.w("autark", "dictation not kept: " + error.getClass().getName()); return false; }
        TodoPost.Item item = new TodoPost.Item(TodoPost.Item.AUDIO, file.getPath(), BubbleChat.dictationName(ms, post.count(TodoPost.Item.AUDIO) + 1), "audio/wav", file.length(), ms);
        String refused = post.attach(item);
        if (refused != null) { file.delete(); say(refusedLine(refused)); return false; }
        if (strip != null) renderStrip();
        return true;
    }

    private String heldLine() {
        return german ? "Aufnahme gespeichert – sie geht beim Senden als Sprachaufnahme mit, Autark hört sie."
                : "Recording kept – it goes along as audio when you send, and Autark hears it.";
    }

    /** The take is dropped (the window goes, the link went): nothing more is sent. */
    private void dropDictation() {
        if (dictation != null) { if (!dictation.keepsPieces()) keepAudio(dictation.held()); dictation.cancel(); } // what nobody heard yet stays with the draft (a take with a sink: every piece is on its line)
        dictation = null;
        transcribing = false;
        keepAwake();
        if (sendAfter != null) { sendAfter.cancel(true); setBusy(false); }
        sendAfter = null;
        if (mic != null) { mic.clearColorFilter(); mic.setAlpha(1f); }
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

    private void submit() {
        if (busy) return;
        boolean wasRecording = recording != null;
        stopAudio(true); // Send while audio records: the recording goes along
        showMenu(false);
        String text = field.getText().toString().trim();
        if (dictation == null && text.isEmpty() && draftBare()) {
            if (!wasRecording) say(german ? "Schreib oder sag etwas." : "Type or say something."); // else its line says why nothing came
            return;
        }
        setBusy(true);
        FutureTask<TodoPost.Shot> picture = captureAtSend();
        if (dictation != null) {
            sendAfter = picture;
            finishDictation();
        } else {
            submit(text, picture);
        }
    }

    /** Send (the main thread): the draft becomes an outbox entry on the worker – kept on the phone from then on – and goes out. */
    private void submit(String text, FutureTask<TodoPost.Shot> picture) {
        say(german ? "Wird gesendet …" : "Sending …");
        boolean wasLocked = locked(); // as the person sent it
        String choice = lockChoiceNow();
        String company = company();
        run(() -> {
            try {
                Outbox.Entry entry = put(company, text, post, requiredPicture(picture), new ArrayList<>(), choice, wasLocked, true);
                main.post(() -> { draftSent(); setBusy(false); awaiting = entry.id; awaitingHold = false; showClock(); sendOutbox(); });
            } catch (Failed error) {
                main.post(() -> { setBusy(false); say(error.getMessage()); });
            } catch (IOException | RuntimeException error) {
                android.util.Log.w("autark", "to-do send failed: " + error.getClass().getName());
                main.post(() -> { setBusy(false); say(german ? "Senden ging nicht – kein Platz auf dem Handy?" : "Sending failed – no room on the phone?"); });
            }
        });
    }

    /**
     * The worker thread (Einfach-Runde 29.11.2026: the bubble sends tasks through tasks.addLine, the Tasks line's own door;
     * Einfach-Runde 2 point 26: through the durable outbox): one Outbox entry with the words, every shot of `from` (the page
     * at Send last), every file of the plus menu (moved in) and the dictated audio nobody heard (`voice`, one recording Autark
     * hears). Sent while locked (`wasLocked`): nothing in OFF, the note for the agent after the words in NOTE (BubbleLock);
     * without a screenshot (Android 8–10) the words say so (NO_SHOT_NOTE) – both on the words' line, never a to-do of their own.
     */
    private Outbox.Entry put(String company, String text, TodoPost from, TodoPost.Shot currentPage, List<byte[]> voice, String choice, boolean wasLocked, boolean ofDraft) throws Failed, IOException {
        if (!BubbleLock.shows(choice, wasLocked)) throw new Failed(german ? "Nicht gesendet – die Blase ist auf dem Sperrbildschirm aus." : "Not sent – the bubble is off on the lock screen.");
        String body = BubbleLock.body(text, BubbleLock.noted(choice, wasLocked));
        if (currentPage == null && Build.VERSION.SDK_INT < 30) body = BubbleChat.withNote(body, NO_SHOT_NOTE);
        List<Outbox.Part> parts = new ArrayList<>();
        for (TodoPost.Shot shot : from.shotsWith(currentPage)) parts.add(new Outbox.Part(BubbleChat.shotName(parts.size() + 1), "image/jpeg", shot.jpeg));
        for (TodoPost.Item item : from.files()) parts.add(new Outbox.Part(item.name, item.mime, new File(item.path)));
        if (!voice.isEmpty()) {
            byte[] wav = SpokenAudio.joinWav(voice);
            parts.add(new Outbox.Part(BubbleChat.dictationName(SpokenAudio.wavMs(wav), 1), "audio/wav", wav).as(DraftLines.DICTATION));
        }
        if (!ofDraft) return outbox.put(company, body, parts, System.currentTimeMillis()); // the dot's hold: a task of its own, the panel's draft is not it
        // Send: the draft line is turned into the task – the same client id, its task id, only what the PC does not have yet.
        // The line ends for the bubble first, so a late write of its words never brings it back.
        String line = kept.id();
        kept.finish();
        try { return outbox.sendDraft(company, line, body, parts, System.currentTimeMillis()); }
        catch (IOException | RuntimeException failed) { if (line != null) kept.adopt(line); throw failed; }
    }

    /** Whether words may go from the lock screen now (the person's choice, BubbleLock): the use bubble asks before its field. */
    boolean mayWrite() { return BubbleLock.shows(lockChoiceNow(), locked()); }

    /**
     * The line written into the use bubble (UseBubble, main thread): through this same outbox, so a dead link loses nothing,
     * but as one phoneUse.line for the run `job` that holds the phone, never a task (`chat`: for a PC from before phoneUse.line). `taken` runs on the main
     * thread once the PC has it; `lost` when the PC says that run no longer holds the phone (or refuses it for good).
     */
    void line(String job, String chat, String words, Runnable taken, Runnable lost) {
        boolean wasLocked = locked(); // as the person sent it
        String choice = lockChoiceNow();
        String company = company();
        run(() -> {
            Outbox.Entry entry;
            try {
                entry = outbox.putLine(company, job, chat, BubbleLock.body(words, BubbleLock.noted(choice, wasLocked)), System.currentTimeMillis());
            } catch (IOException | RuntimeException error) {
                android.util.Log.w("autark", "bubble line failed: " + error.getClass().getName());
                main.post(() -> {
                    Toast.makeText(service, german ? "Senden ging nicht – kein Platz auf dem Handy?" : "Sending failed – no room on the phone?", Toast.LENGTH_LONG).show();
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

    /** A round ended (the main thread): for what Autark took a toast naming the task and who got it (sentTo), the words of a
     *  refused entry back in the panel, the clock. */
    private void roundEnded(Outbox.Round round, List<String[]> taken) {
        sending = false;
        if (closed) return;
        for (int i = 0; i < round.sent.size(); i++) {
            lineLost.remove(round.sent.get(i).id);
            Runnable then = lineTaken.remove(round.sent.get(i).id);
            if (then != null) then.run();
            if (!"task".equals(round.sent.get(i).kind)) continue;
            sentTo(taken.get(i));
            if (!round.sent.get(i).id.equals(awaiting)) continue;
            awaiting = null;
            if (awaitingHold) holdSent(); else if (look == Look.PANEL && field != null && field.getText().length() == 0 && draftBare()) sent();
        }
        for (int i = 0; i < round.refused.size(); i++) {
            if ("line".equals(round.refused.get(i).kind)) {
                lineTaken.remove(round.refused.get(i).id);
                Runnable lost = lineLost.remove(round.refused.get(i).id);
                Toast.makeText(service, (german ? "Nicht gesendet – " : "Not sent – ") + round.why.get(i), Toast.LENGTH_LONG).show();
                if (lost != null) lost.run();
            }
            if (!"task".equals(round.refused.get(i).kind)) continue; // a refused log entry never comes back into the panel
            if (round.refused.get(i).id.equals(awaiting)) awaiting = null;
            takenBack(round.refused.get(i), (german ? "Nicht gesendet – " : "Not sent – ") + round.why.get(i));
        }
        if (round.waiting) {
            outboxTries++;
            main.postDelayed(outboxRound, Again.againIn(outboxTries, Again.SEND));
            if (awaiting != null && !awaitingHold && look == Look.PANEL && field != null && field.getText().length() == 0) say(clockLine());
        } else {
            outboxTries = 0;
            if (roundAgain) sendOutbox(); // put while the round ran: it goes now
        }
        showClock();
    }

    /** The link's calls for the outbox: Autark's refusal for good (a bad request, not allowed; for phoneUse.line also that its run
     *  no longer holds the phone) ends the entry; no socket, no
     *  answer or a passing refusal waits – a socket that answered nothing in time is dropped and connects anew (20.11.: six
     *  recordings arrived after 14 hours on a dead socket), instead of a ping before every send. */
    private Outbox.Wire wire(UseLink link) {
        return (method, params) -> {
            try { return link.request(method, params, CALL_MS); }
            catch (UseLink.Refused refused) {
                if (refused.late) link.reconnect();
                if (!refused.late && Outbox.forGood(method, refused.code)) throw new Outbox.Refused(refused.getMessage());
                throw new Outbox.Waiting();
            }
        };
    }

    /** The dot's clock: shown while the outbox holds an entry for this company that Autark has not taken. */
    private void showClock() {
        if (dotClock != null) dotClock.setVisibility(outbox.has(company()) ? View.VISIBLE : View.GONE);
    }

    private String clockLine() {
        return german ? "🕓 Auf dem Handy gesichert – geht von selbst raus, sobald Autark erreichbar ist."
                : "🕓 Kept on the phone – it goes out by itself as soon as Autark is reachable.";
    }

    /** task_244tjyzf: for the call in the bubble only (a send is a task, no chat is looked up for it) – the chat the head
     *  showed when the call began (`to`) and its agent {chatId, agentId}, never ui.state's last chat or any newer target;
     *  gone, archived or without an agent: Failed, nothing sent (no other chat is guessed). */
    private String[] chatTarget(UseLink link, String to) throws Failed, InterruptedException {
        if (link == null) throw new Unreachable(german ? "Gerade nicht mit Autark verbunden." : UseLink.UNLINKED);
        if (to == null) throw new Failed(german ? "Kein Chat für den Anruf – halte Anrufen gedrückt und wähle den Chat." : "No chat for the call – hold Call and pick the chat.");
        String[] target = BubbleTarget.sendTo(to, answer(link, "chats.get", Json.map("id", to)));
        if (target == null) {
            main.post(() -> { if (to.equals(headId)) { headGone = true; renderHead(); } });
            throw new Failed(german ? "Nicht gesendet – der Chat für den Anruf ist nicht mehr da oder hat keinen Agenten. Halte Anrufen gedrückt und wähle einen anderen."
                    : "Not sent – the chat for the call is gone or has no agent. Hold Call and pick another.");
        }
        return target;
    }

    /** The call's draft up once – every shot (named for the agent: BubbleChat.shotName), then every file of the plus menu –
     *  through the outbox's one uploader (Outbox.store, files.uploadChunk pieces); {fileId, name} in order. */
    private List<String[]> uploadDraft(UseLink link) throws Failed, InterruptedException {
        List<String[]> attachments = new ArrayList<>();
        Outbox.Wire wire = wire(link);
        try {
            for (TodoPost.Shot shot : post.shots()) {
                String name = BubbleChat.shotName(attachments.size() + 1);
                if (shot.fileId == null) shot.fileId = taken(Outbox.store(wire, shot.jpeg, name, "image/jpeg"), name);
                attachments.add(new String[] { shot.fileId, name });
            }
            for (TodoPost.Item item : post.files()) {
                if (item.fileId == null) {
                    File file = new File(item.path);
                    try (InputStream in = new FileInputStream(file)) { item.fileId = taken(Outbox.store(wire, in, file.length(), item.name, item.mime), item.name); }
                    catch (IOException gone) {
                        throw new Failed(german ? "„" + item.name + "“ ist nicht mehr auf dem Handy – entferne es und hänge es neu an."
                                : "“" + item.name + "” is no longer on the phone – remove it and attach it again.");
                    }
                }
                attachments.add(new String[] { item.fileId, item.name });
            }
        } catch (Outbox.Waiting waiting) {
            throw new Unreachable(german ? "Autark hat nicht geantwortet." : "Autark did not answer.");
        } catch (Outbox.Refused refused) {
            throw new Failed(refused.getMessage());
        }
        return attachments;
    }

    /** A stored file's id, or Failed when Autark kept none. */
    private String taken(String fileId, String name) throws Failed {
        if (fileId == null) throw new Failed(german ? "Autark hat „" + name + "“ nicht angenommen." : "Autark did not take “" + name + "”.");
        return fileId;
    }

    /** The assistant's name for the line that says who took it; null when Autark does not say. */
    private String agentName(UseLink link, String agentId) throws InterruptedException {
        try { return BubbleChat.agentName(link.request("agents.get", Json.map("id", agentId), CALL_MS)); }
        catch (UseLink.Refused unnamed) { return null; }
    }

    /** Which task and who took it, in one short line (a toast over the app the person is in): "✓ Aufgabe „…“ → Mia" (BubbleChat.sentLine). */
    private void sentTo(String[] taken) {
        String line = BubbleChat.sentLine(taken == null ? null : taken[2], taken == null ? null : taken[1], german);
        Toast.makeText(service, line, Toast.LENGTH_SHORT).show();
    }

    /** One call of the call's path to Autark, waited for on this worker thread (at most CALL_MS): no socket or no answer is
     *  Unreachable – a socket that answered nothing in time is dropped and connects anew –, Autark's refusal is Failed. */
    private Object answer(UseLink link, String method, Map<String, Object> params) throws Failed, InterruptedException {
        try { return link.request(method, params, CALL_MS); }
        catch (UseLink.Refused refused) {
            if (refused.late) { link.reconnect(); throw new Unreachable(german ? "Autark hat nicht geantwortet." : "Autark did not answer."); }
            if (UseLink.UNLINKED.equals(refused.getMessage())) throw new Unreachable(german ? "Gerade nicht mit Autark verbunden." : UseLink.UNLINKED);
            throw new Failed(refused.getMessage());
        }
    }

    /** The task is there: ✓, the draft empty, back to the dot. */
    private void sent() {
        draftSent();
        say("✓");
        main.postDelayed(() -> { setBusy(false); say(null); if (look == Look.PANEL) collapse(); }, DONE_MS);
    }

    /** task_7h78g0xj (main thread): the phone forgot the company at `origin` this draft was for – a running take or
     *  recording ends unkept, the words, shots and files go (their copies too) and so do its outbox entries not taken yet,
     *  so nothing of it reaches a company paired later on that origin. */
    void forgetDraft(String origin) {
        draftEpoch++;
        kept.finish();
        outbox.forget(origin); // its draft lines go too, locally (the PC is the one that phone forgot)
        showClock();
        stopAudio(false);
        dropDictation();
        dropHold();
        headId = null; // task_244tjyzf: that company's recipient goes with its draft
        headTitle = null;
        headDevice = null;
        setBusy(false);
        draftSent();
    }

    /** The draft went out: no text, no shots, no files (their copies on the phone go too) – the next opening starts a new draft. */
    private void draftSent() {
        for (TodoPost.Item item : post.files()) new File(item.path).delete();
        fileThumbs.clear();
        post.clear();
        thumbs.clear();
        draft = "";
        draftCaret = -1;
        if (field != null) setText("");
        if (strip != null) renderStrip();
        kept.finish(); // the line ended (sent: it is the task now; forgotten: gone) – the next words are a new line
        refreshHead(); // no draft now: the head follows the phone's call target again
        keepDraft(); // empty: nothing is written
    }

    /** The draft as it is now goes to the phone's disk (BubbleDraft, off this thread): the field's text and caret, else the
     *  text kept while the window is gone; with the recipient it keeps. Empty: the file goes. Not once the bubble closed –
     *  its teardown must not overwrite the words kept for the next start. */
    private void keepDraft() {
        if (closed) return;
        String text = field != null ? field.getText().toString() : draft;
        int caret = field != null ? field.getSelectionEnd() : draftCaret;
        kept.changed(company(), text, caret, headDevice, headId, look == Look.PANEL);
    }

    // ------------------------------------------------------------------ the draft line's sync (DraftLines)

    /** The draft line changed on the disk (any thread): its sync starts in a moment – at most one every DRAFT_SYNC_MS while the person types. */
    private void draftSoon() {
        main.post(() -> {
            if (closed || draftDue) return;
            draftDue = true;
            main.postDelayed(draftRound, DRAFT_SYNC_MS);
        });
    }

    /** The link stands (the main thread): the open draft is joined with the PC's line once (its newer words win), then its writes go. */
    private void syncDraft(UseLink link) {
        String id = kept.id();
        if (link != null && id != null && reconciled.add(id)) {
            String before = currentText();
            String origin = link.origin();
            draftNet.execute(() -> {
                DraftLines.Line line = null;
                try { line = outbox.lines().reconcile(wire(link), origin, id, null, System.currentTimeMillis()); }
                catch (Outbox.Waiting | Outbox.Refused | IOException | RuntimeException away) { main.post(() -> reconciled.remove(id)); }
                catch (InterruptedException stop) { Thread.currentThread().interrupt(); }
                DraftLines.Line joined = line;
                main.post(() -> remoteDraft(id, before, joined));
            });
        }
        draftSoon();
    }

    private String currentText() { return field != null ? field.getText().toString() : draft; }

    /** The PC's words for the open draft came (main thread): shown when the person did not type meanwhile and they differ. */
    private void remoteDraft(String id, String before, DraftLines.Line line) {
        if (closed || line == null || !id.equals(kept.id())) return;
        String now = currentText();
        if (!now.equals(before) || line.text.equals(now)) return;
        if (field != null) setText(line.text, line.caret >= 0 ? line.caret : line.text.length());
        else { draft = line.text; draftCaret = line.caret; }
    }

    /** The two loops (main thread): the small writes – words, counts, open, attaches – and the audio uploads, each one at a time, each again after a backoff while it waits. */
    private void sendDrafts() {
        main.removeCallbacks(draftRound);
        draftDue = false;
        UseLink link = UseLink.linked();
        if (closed || link == null) return;
        String origin = link.origin();
        DraftLines lines = outbox.lines();
        if (draftWriting) draftWriteAgain = true;
        else {
            draftWriting = true;
            draftNet.execute(() -> {
                boolean waits = true;
                try { waits = lines.write(wire(link), origin); }
                catch (InterruptedException stop) { Thread.currentThread().interrupt(); }
                catch (RuntimeException error) { android.util.Log.w("autark", "draft sync failed: " + error.getClass().getName()); }
                boolean again = waits;
                main.post(() -> draftWritten(again));
            });
        }
        if (draftUploading) draftUploadAgain = true;
        else {
            draftUploading = true;
            draftUp.execute(() -> {
                boolean waits = true;
                try { waits = lines.upload(wire(link), origin); }
                catch (InterruptedException stop) { Thread.currentThread().interrupt(); }
                catch (RuntimeException error) { android.util.Log.w("autark", "draft upload failed: " + error.getClass().getName()); }
                boolean again = waits;
                main.post(() -> draftUploaded(again));
            });
        }
    }

    private void draftWritten(boolean waits) {
        draftWriting = false;
        boolean again = draftWriteAgain;
        draftWriteAgain = false;
        if (closed) return;
        if (waits) { draftTries++; main.postDelayed(draftRound, Again.againIn(draftTries, Again.SEND)); }
        else { draftTries = 0; if (again) draftSoon(); }
    }

    private void draftUploaded(boolean waits) {
        draftUploading = false;
        boolean again = draftUploadAgain;
        draftUploadAgain = false;
        if (closed) return;
        if (waits) { uploadTries++; main.postDelayed(draftRound, Again.againIn(uploadTries, Again.SEND)); }
        else { uploadTries = 0; if (again) draftSoon(); }
    }

    /**
     * The Tasks card's Continue (the page's {t:'draft.continue', clientId, taskId}, NativePort → BubblePull; main thread): the bubble opens
     * with the draft line `clientId` – the phone's own copy joined with the PC's (the newer words win), or the PC's alone when this
     * phone never had it. The draft in the bubble now stays as its own line. Send then makes the task.
     */
    void continueDraft(String clientId, String taskId) {
        if (closed || clientId == null || clientId.isEmpty()) return;
        keepDraft(); // what is in the field now is kept as its own line first
        UseLink link = UseLink.linked();
        if (link == null) { Toast.makeText(service, german ? "Gerade nicht mit Autark verbunden." : UseLink.UNLINKED, Toast.LENGTH_SHORT).show(); return; }
        draftNet.execute(() -> {
            DraftLines.Line line = outbox.lines().get(clientId);
            try { line = outbox.lines().reconcile(wire(link), link.origin(), clientId, taskId, System.currentTimeMillis()); }
            catch (Outbox.Waiting | Outbox.Refused | IOException | RuntimeException away) { /* the phone's own copy, if it has one */ }
            catch (InterruptedException stop) { Thread.currentThread().interrupt(); return; }
            DraftLines.Line found = line;
            main.post(() -> openDraft(clientId, found));
        });
    }

    private void openDraft(String clientId, DraftLines.Line line) {
        if (closed) return;
        if (line == null || line.deleted) { Toast.makeText(service, german ? "Den Entwurf gibt es nicht mehr." : "That draft is gone.", Toast.LENGTH_SHORT).show(); return; }
        kept.adopt(clientId);
        reconciled.add(clientId);
        headDevice = line.device;
        headId = line.recipient;
        if (root == null) {
            draft = line.text;
            draftCaret = line.caret;
            comeOut(-1, -1);
        } else if (field != null) {
            setText(line.text, line.caret >= 0 ? line.caret : line.text.length());
        }
        if (root != null) open();
        draftSoon();
    }

    /** An AI tap on Send or Call stays the person's. */
    private boolean aiTap() {
        if (!BubbleTyping.aiTouch()) return false;
        say(german ? "Senden und Anrufen bleiben bei dir – die KI tippt das nicht." : "Send and Call stay yours – the AI doesn't tap them.");
        return true;
    }

    /** Open the same page and outgoing-call path as the in-app call; the app steps back once it is connected (DotCall).
     *  The draft stays in the bubble. */
    private void call() {
        if (busy) return;
        if (DotCall.PHONE.active()) { say("A call is already running."); return; }
        if (!BubbleLock.calls(lockChoiceNow(), locked())) {
            say(german ? "Anrufen geht auf dem Sperrbildschirm nicht – entsperre das Handy." : "Unlock the phone before calling.");
            return;
        }
        UseLink link = UseLink.linked();
        if (link == null || !link.reachable()) {
            String line = german ? "Gerade nicht mit Autark verbunden." : UseLink.UNLINKED;
            say(line);
            if (link != null) callFailure(link.origin(), headId, "device unreachable");
            return;
        }
        if (BubbleTarget.seekFirst(headId, headGone)) { callWhenChat(link); return; } // no chat yet: the PC's last chat is asked for and the call goes on with it
        String problem = headProblem();
        if (problem != null) { say(problem); if (pick.getVisibility() != View.VISIBLE) togglePick(); return; }
        String route = PhoneRoutes.call(headId);
        if (route == null) { say(german ? "Dieser Chat kann nicht angerufen werden." : "This chat cannot be called."); callFailure(link.origin(), headId, "route-refused"); return; }
        dropDictation();
        stopAudio(true);
        collapse();
        Intent intent = new Intent(service, MainActivity.class).putExtra(PhoneRoutes.EXTRA, route);
        callChat = headId;
        callCompany = link.origin();
        callInitial = DotCall.initial(headTitle);
        DotCall.PHONE.ask(!appFront, SystemClock.elapsedRealtime());
        agentInitial(link, headId);
        if (!UnlockThen.open(service, intent)) {
            DotCall.PHONE.drop();
            show(Look.PANEL);
            say(german ? "Die App ging nicht auf." : "The app did not open.");
            callFailure(callCompany, callChat, "route-refused");
        }
    }

    private boolean seeking;

    /**
     * The first tap on Call while the head has no chat yet (the PC's last chat has not come as the seed): it asks for that chat
     * now (the same two asks as the head's seed, kept on the phone as its target) and the call goes on with it – no second tap.
     * Only when there is no chat at all or the PC does not answer does the chooser open with one plain line.
     */
    private void callWhenChat(UseLink link) {
        if (seeking) return;
        seeking = true;
        say(german ? "Chat für den Anruf wird gesucht …" : "Finding the chat for the call …");
        String device = link.deviceId();
        try {
            quickWork.execute(() -> {
                String last = null, lastName = null;
                try {
                    last = BubbleChat.lastChatId(link.request("ui.state", Json.map(), QUICK_MS));
                    if (last != null) {
                        Object summary = link.request("chats.get", Json.map("id", last), QUICK_MS);
                        if (BubbleTarget.sendTo(last, summary) == null) last = null; else lastName = BubbleTarget.name(summary);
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
                    say(BubbleTarget.callProblem(null, false, german));
                    if (pick.getVisibility() != View.VISIBLE) togglePick();
                });
            });
        } catch (RuntimeException shutDown) { seeking = false; }
    }

    /** The agent's initial for the dot (the chat's own first letter stands until it is known). */
    private void agentInitial(UseLink link, String chat) {
        run(() -> {
            String name = agentName(link, chatTarget(link, chat)[1]);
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
    }

    private void checkCall() {
        DotCall.Over over = DotCall.PHONE.due(SystemClock.elapsedRealtime());
        if (over == DotCall.Over.NO) { callChanged(); return; }
        if (over == DotCall.Over.ENDED) { callEnded(); return; }
        callFailure(callCompany, callChat, "call-not-started");
        if (root != null) { show(Look.PANEL); say(german ? "Der Anruf konnte nicht gestartet werden." : "The call could not start."); }
    }

    /** The dot during the bubble's call: fully visible, a ring (white while it connects, orange once live) and the agent's
     *  initial. Without a call it only takes back its own look (a hold's ring and a send's tick are theirs). */
    private void renderCall() {
        if (dot == null || root == null) return;
        DotCall.Dot state = DotCall.PHONE.dot();
        boolean on = state != DotCall.Dot.NONE;
        if (!on && !callShown) return;
        callShown = on;
        dot.setAlpha(on ? 1f : 0.72f);
        dot.setContentDescription(on ? "End call" : (german ? "Autark-Aufgabe" : "Autark to-do"));
        dotRound.setStroke(on ? dp(3) : 0, !on ? Color.TRANSPARENT : state == DotCall.Dot.LIVE ? ORANGE : Color.WHITE);
        dotCheck.setText(!on ? "✓" : callInitial != null ? callInitial : DotCall.initial(null));
        dotCheck.setVisibility(on ? View.VISIBLE : View.GONE);
        dotMark.setVisibility(on ? View.GONE : View.VISIBLE);
        settleDodge(); // in the open app the dot comes out of the side for the call
    }

    /** The dot's tap during the call: the person's, never the AI's. */
    private void endCall() {
        if (aiTap()) return;
        if (DotCall.PHONE.end()) KeepAlive.end(service);
        callEnded(); // end() clears the call, so due() never reports this one
    }

    /** Said over another app only: in Autark the page shows it. */
    private void callEnded() {
        if (!appFront) Toast.makeText(service, "Call ended.", Toast.LENGTH_SHORT).show();
    }

    /** Keep a non-chat diagnostic for the next outbox retry; never include the draft. */
    private void callFailure(String company, String target, String reason) {
        long at = System.currentTimeMillis();
        android.util.Log.w("AutarkCall", "bubble call failed: " + reason + " at " + at);
        run(() -> {
            try {
                Map<String, Object> fields = Json.map("reason", reason);
                if (target != null) fields.put("chatId", target);
                outbox.putLog(company, at, "call.failed", fields);
                main.post(this::sendOutbox);
            } catch (IOException error) {
                android.util.Log.w("AutarkCall", "could not retain call failure", error);
            }
        });
    }

    /** The app on screen where it was (the microphone right is asked there); on the lock screen after the person unlocked. */
    private void openApp() {
        if (!UnlockThen.open(service, new Intent(service, MainActivity.class))) say(german ? "Die App ging nicht auf." : "The app did not open.");
    }
}
