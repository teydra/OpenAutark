// Owns: the native shell – the companies this phone is paired with (Companies; each its own local port and origin) and
// the switch between them, pairing by a code (identity-sync P5: a Company ID or My ID) through the native screens
// (pair/PairScreens: scanner, photo strip, "Enter a code"; the same screens for "Add a company", where Back returns) – a
// re-enrolment's certificate and company stored like the PC list (CompanyLink.Events) –, when every company's live link opens and closes (linkAll, close – 30.12.2026: they all run at once, as
// on a PC, and a switch only changes which one is on screen: show;
// CompanyLink; linked to every PC of the company, the page's data on one of them, B-084 M1) – with this screen or without
// it (linkBehind: after a restart of the phone, an update or an ended process; LinkReturn, UseService) –, the WebView (PhoneWeb)
// that shows the app's own interface on the company's origin (owner 27.11.2026) and its one page↔app channel (NativePort),
// the system bar strips (SystemBars), places opened from notifications, shortcuts and a recreation (PhoneRoutes), shares
// into Autark (ShareIn), the foreground service while paired (KeepAlive), the phone-use upgrade's dialog and a crashed
// renderer's recovery. Back goes back layer by layer in the web UI (window.autarkBack) and, with nothing left, puts the
// app in the background – it never closes itself. Its own screen besides pairing: "can't open its page" (EntranceScreen,
// no button – owner 27.11.2026) when the company's port stays taken, which opens the company again every few seconds
// while it shows; the link hears whether the app is in front (short pauses between its tries then). And WebViewScreen (3.1.59) where the phone's WebView is too old for the page or missing.
// Above them all, the update line (UpdateBar, UpdateCheck) when a newer Autark is there. Before everything, the last
// start's crash report when there is one (CrashReport; its Report hands the trace to the page through NativePort); a
// failing optional part (bar colours, the foreground service, the notification question, the update line) never keeps
// the app from showing its screen. A PC that refused the page (the page's 'refused', 4401) hands the page to the
// company's next PC (CompanyLink). A link closes only when its company goes or is paired anew, off the main thread.
// W (19.11.2026): the page's 'wake' goes to CompanyLink.wake.
// Owner 19.11.2026: with the page's voice live ('voice.live') a pause leaves the WebView running, KeepAlive the microphone.
// 22.12.2026 (task 2.1.99): the link can stand before this screen – linkBehind, for "Hey Autark" after a restart or an update.
// A call the to-do bubble asked for (phoneuse/DotCall) opens here and, once the page says it is connected, the app steps back
// behind what the person was doing; the call button inside the app is unchanged.
// Owner/Konrad 24.11.2026 (#821): the AI's request to use the phone is an ongoing notification until tapped (PhoneUseAsk)
// and, while this screen is open in front (inFront), the large native card (PhoneUseCard); both lead to the one
// guided screen (UseDisclosure), which also fetches Autark Control where it is missing.
// The page loads with every PC off; its data paths go through the PC it is on (one PC per page; the app is linked to
// every PC of the company and no PC outranks another).
// Volume up + down together is the quick way into feedback (VolumePair, FeedbackKeys; NativePort.feedback), one key alone the
// volume. Where no page can take it – the first pairing, the entrance screen, a Forget, a crash report without a company – the
// app's own form does (feedback/FeedbackForm, straight to Firebase). Adding a company (18.12.2026), the current company's page takes it while the pairing is parked: its levels and a
// running pairing live on out of sight, closing the feedback form shows them again, and a pairing that finished meanwhile
// opens its company then.
// Leaving a company (Stanislaus 21.12.2026): the company list's Delete… (NativePort 'leave') is that company's Forget for "Only
// this phone"; "All my devices" is kept as a wish first (LeaveWishes, 2.1.118), then asks a PC of it (phone.leave), and without
// its yes (no PC reached, or none kept it in time) the company goes here all the same and LeaveJob tells a PC later –
// deleting here never depends on a PC. A PC's {t:'left'} (this phone's person left on another device) forgets the company
// here too, without asking a PC; the PC hears that once the journal holds it.
// 23.12.2026: on a screen an agent works on (AgentScreen) the app is that agent's company alone, from a fresh page, and takes
// nothing that is the person's: no pairing, no switch, their bubble, notices and calls as if it were closed. Back on their own
// screen (screenMoved), or with the agents' screen gone (backBehind), it is the company and the place they chose again.
// Never: needs a VPN or a reachable PC address, reads the UI's storage, or runs agents.
package com.teydralab.autark.android;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.view.KeyEvent;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.WebView;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.Toast;
import android.window.OnBackInvokedDispatcher;
import com.teydralab.autark.android.feedback.FeedbackForm;
import com.teydralab.autark.android.feedback.FeedbackSend;
import com.teydralab.autark.android.pair.PairRun;
import com.teydralab.autark.android.pair.PairScreens;
import com.teydralab.autark.android.person.Start;
import com.teydralab.autark.android.phonepc.PhonePc;
import com.teydralab.autark.android.phoneuse.Hotword;
import com.teydralab.autark.android.phoneuse.DotCall;
import com.teydralab.autark.android.phoneuse.Mic;
import com.teydralab.autark.android.usage.UsageCount;
import com.teydralab.autark.android.relay.PhoneConnection;
import com.teydralab.autark.android.relay.PhoneFloor;
import com.teydralab.autark.android.relay.Entrance;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.function.Consumer;

public final class MainActivity extends Activity implements PhoneNavigation.Host, NativePort.Listener, HomePage.Host {
    /** The link of the company on screen, or of the current one without a screen: one of CompanyLink.LINKS, moved by show() alone.
     *  It and the others outlive a recreated activity. */
    private static CompanyLink link;
    /** The app, once a screen started or a link opened without one (linkBehind): what the link hears with no screen there is stored through it. */
    private static android.content.Context app;
    /** The activity on screen: the process-wide link reports there. */
    private static volatile MainActivity current;
    /** Floor hint 0.3.29: the "app too old" hint whose update check already started (once per hint). */
    private static PhoneFloor floorChecked;
    private static final CompanyLink.Events EVENTS = new CompanyLink.Events() {
        @Override public void status(String company, String text, boolean connected) {
            on(shown -> { if (HomeRule.counts(company, link == null ? null : link.company)) { shown.linkStatus(connected); shown.floorUpdate(); } });
        }
        @Override public void linked(String company) { on(shown -> { if (link != null && company.equals(link.company)) shown.port.resume(); }); }
        @Override public void pcs(String company, List<PhoneConnection.Pc> pcs) { stored(rows -> rows.setPcs(company, pcs)); }
        @Override public void enrolled(String company, PhoneConnection.Paired paired) { stored(rows -> rows.setCompany(company, paired)); }
        @Override public void left(android.content.Context app, String company, Runnable heard) { MAIN.post(() -> leftHeard(app, company, heard)); }
        @Override public void carried(android.content.Context app, java.util.Map<String, Object> left, Runnable heard) { MAIN.post(() -> carriedHeard(app, left, heard)); }
    };

    private WebView web;
    private MyIdScreen myId;
    /** The person's page of a phone without a company; null while it is switched off. */
    private HomePage home;
    private PhoneChrome chrome;
    private FrameLayout content, incomingCard, pairHost;
    /** The pairing levels (in pairHost) wait behind the page; `joined`: the company a parked pairing added meanwhile. */
    private boolean parked;
    private String joined;
    private final FeedbackLeft feedbackLeft = new FeedbackLeft();
    private UpdateBar updates;
    private LinearLayout sharedFilesPrompt;
    private String sharedFilesOffered;
    private SharedPreferences preferences;
    private Companies companies;
    private NativePort port;
    private CompanyOffers offers;
    private String origin;
    private boolean setup;
    private boolean pageUp;
    private final PageEnds pageEnds = new PageEnds();
    private boolean pageRests; // it ended again and again behind another app: resumed() opens it, at pendingRoute
    private boolean resetHistory;
    private PhoneConnection.Pairing pairing;
    private String pendingRoute;
    private long pendingSince; // when the intent with pendingRoute came (toPage)
    private ShareIn.Shared pendingShare;
    /** Volume up + down together: feedback; one key alone waits here for the other, on `keys`. */
    private final VolumePair volume = new VolumePair();
    private final Handler keys = new Handler(Looper.getMainLooper());
    /** The page behind another app, woken for the bubble's call (callBehind), and the end of that (sleepBehind). */
    private final PageAwake awake = new PageAwake();
    private final Runnable asleep = this::noCallCame;
    private long stoppedAt = -1;
    private boolean pageVoice, friendTalk; // what voiceLive is made of: the page's own voice and its call with a friend
    private boolean voiceLive, paused; // the page's voice is live (it runs on while paused); the activity is paused
    private boolean viewless; // the phone has no WebView: WebViewScreen stands there and nothing else has started
    /** The microphone question asked at an accepted ring's tap (PhoneChrome's own requests are 41–48; its grant waits for the page). */
    private static final int CALL_MIC_REQUEST = 44;
    /** The task whose pair link was followed last (ConnectionAddress.follows), kept in the prefs 'pairing'. */
    private static final String LINK_TASK = "linkTask";
    /** The links that opened nothing on an agents' screen (ConnectionAddress.letLie), kept beside it. */
    private static final String LINKS_LIE = "linksLie";
    private Intent sent; // the last one that came in while the app was open: a person just opened it
    private Intent shells; // the last one Android's shell opened, as an agent opens apps on its screen; a browser, a camera or a chat says its own name
    private final LateLink late = new LateLink();
    private boolean started; // start() has opened the company or the pairing (what an earlier Forget owed is done)
    /** The person's place while the app is on an agents' screen, and the company it is in: that one can be gone when they are back. */
    private String ownPlace, ownCompany;
    private final Runnable moved = this::screenMoved;
    /** An intent can come before Android has taken the app from an agents' screen to the person's, or from theirs to an agents'. */
    private static final long MOVE_MS = 400;
    private boolean moving; // such an intent came a moment ago: it waits in `arrivals` until the app is where it belongs (settled)
    private final Runnable settled = () -> { moving = false; screenMoved(); optional(this::keepLink); };
    private final Runnable keeps = () -> optional(this::keepLink);
    /** What the app was opened with goes to arrive when the screen can take it. Without a WebView, or with one too old, it waits here, in the saved state for the next start, and a pair link on the disk too (WaitingLink). */
    private final Arrivals<Intent> arrivals = new Arrivals<>(() -> started && !moving && !WebViewScreen.on(content) && java.util.Objects.equals(AgentScreen.sign(this), companies.screen()), this::arrive);
    private static final String UNHANDLED = "unhandled", SINCE = "since", SENT = "sent", PAGE = "page", MOVING = "moving", SHELLS = "shells", HELD = "held", HELD_AT = "heldAt", HELD_IN = "heldIn",
        STOOD = "stood", SHARED = "shared", SHARED_FILES = "sharedFiles", SHARED_IN = "sharedIn";
    private final Runnable look = this::lookAgain;

    @SuppressWarnings("deprecation") // the typed getParcelable needs Android 13
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        Intent first = state == null ? getIntent() : state.getParcelable(UNHANDLED); // a recreated activity has handled its own, unless it still waited
        if (state != null && state.getBoolean(SENT)) sent = first;
        if (state != null && state.getBoolean(SHELLS)) shells = first;
        if (state != null && state.getBoolean(MOVING)) awaitMove(); // Android made the screen anew while its pair link waited, perhaps for that very move
        arrivals.came(first, state == null ? SystemClock.elapsedRealtime() : state.getLong(SINCE));
        String crash = CrashReport.last(this); // the last start's crash comes first, before anything that could crash again
        if (crash != null) {
            CrashReport.show(this, crash, () -> { start(state); resumed(); }, () -> { start(state); resumed(); reportCrash(crash); });
            return;
        }
        start(state);
    }

    /** The person's Report: into the feedback form of the company's page, or the app's own without a company. */
    private void reportCrash(String crash) {
        if (viewless) return; // the report stays for the next start
        if (companies.current() != null) { port.crash(crash); return; }
        openForm("Autark crashed:\n" + crash, null);
        CrashReport.clear(this); // the form's draft has it
    }

    /** The app itself; until it ran (port == null) the lifecycle methods below leave everything alone. */
    private void start(Bundle state) {
        viewless = WebViewScreen.missing(this);
        if (viewless) return;
        current = this;
        app = getApplicationContext(); // the link outlives this screen (stored)
        preferences = getSharedPreferences("pairing", MODE_PRIVATE);
        getSharedPreferences("connection", MODE_PRIVATE).edit().clear().apply(); // 0.1.0's https origin is no longer used
        optional(() -> PhoneDownloads.sweep(this)); // cache parts of a process that ended mid-download (review of #67, point 7)
        optional(() -> tidy(app));
        companies = CompanyLink.companies(this, preferences);
        companies.screen(AgentScreen.sign(this));
        if (HomeRule.on()) home = new HomePage(this, this);
        if (com.teydralab.autark.android.person.Parts.ON) myId = new MyIdScreen(this, home);
        port = new NativePort(this, () -> origin, () -> link == null ? null : link.connection, this, myId, home); // P8: the page's frames go over its link
        offers = new CompanyOffers(this, companies, port, () -> link == null ? null : link.connection, this::sendCompanies);
        content = new FrameLayout(this);
        updates = new UpdateBar(this);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.addView(updates.view, new LinearLayout.LayoutParams(-1, -2));
        incomingCard = new FrameLayout(this);
        root.addView(incomingCard, new LinearLayout.LayoutParams(-1, -2));
        root.addView(content, new LinearLayout.LayoutParams(-1, 0, 1));
        root.addView(updates.screen(content), new LinearLayout.LayoutParams(-1, 0, 1)); // in its place while a pressed update runs
        setContentView(root); // first: the window's decor exists before SystemBars asks it for the insets controller
        optional(() -> { SystemBars.install(this, root, content); PairScreens.bars(SystemBars::apply); });
        PairScreens.usage(() -> UsageCount.on(this), on -> UsageCount.set(this, on)); // the first level's tick of the anonymous usage count (owner 25.11.2026)
        PairScreens.feedback(() -> feedbackKeys(true));
        PairScreens.again(() -> CompanyOffers.last(this));
        PairScreens.own(this::ownOffer, () -> {
            int slot = Start.selected();
            PhonePc.ask(this, () -> {
                if (PhonePc.prepare(this, slot, "", "")) PairScreens.alone();
            });
        });
        createWebView();
        if (Build.VERSION.SDK_INT >= 33) getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::goBack);
        // task_7h78g0xj: a Forget the ended process left half done ends now; page storage it could not prove empty is wiped
        // before any company opens (never an origin a paired company uses).
        ForgetJournal owed = journal(this);
        String left = forgetting == null ? owed.leftover() : null;
        if (left != null) forgetNative(this, companies, left, owed.leftoverOrigin(), CompanyLink.wishes(this).alone(left), false);
        // 2.1.118: a confirmed delete whose process ended before its Forget began goes now, before its company opens
        for (LeaveWishes.Wish wish : CompanyLink.wishes(this).unfinished())
            if (forgetting == null && !wish.id.equals(deleting)) leaveUnseen(getApplicationContext(), companies, wish.id, wish.told || wish.alone, !wish.told && !wish.alone);
        // after both: either may have removed the company the kept place is in, and another one is current now
        String held = state == null ? null : state.getString(HELD);
        if (held != null && !held.equals(HomePage.waiting()) && state.getInt(HELD_IN) == companies.size()) CompanyLink.waitingLink(this).keep(held, state.getLong(HELD_AT)); // their code too (followWaiting), unless a company came or went since
        if (home != null && state != null) home.back(state.getInt(STOOD, HomeRule.NOBODY));
        if (state != null && state.containsKey(SHARED_FILES) && companies.screen() == null && java.util.Objects.equals(state.getString(SHARED_IN), companies.currentId()))
            pendingShare = ShareIn.again(state.getString(SHARED), state.getInt(SHARED_FILES)); // it still waits for the page of the same company, or for the first one
        ownPlace = state == null ? null : PhoneRoutes.place(state.getString("route"));
        ownCompany = state == null ? null : state.getString("company");
        List<String> live = new ArrayList<>();
        for (int used : companies.ports()) live.add(Entrance.originOf(used));
        List<String> wipes = owed.due(live, forgettingOrigin);
        boolean paged = state != null && state.getBoolean(PAGE); // the company's page was open before Android made this screen anew
        boolean anew = state != null;
        Runnable proceed = () -> {
            // Wiping page storage can take long enough for the app to change displays in either direction.
            companies.screen(AgentScreen.sign(this));
            // A cold notification start must not open (and restart) the previous user's company first.
            Intent initial = arrivals.only();
            boolean hostTap = !moving && hostNotice(initial, true);
            if (hostTap) arrivals.drop(one -> one == initial);
            if (!hostTap && !moving && initial != null && companies.screen() == null && deleting == null && forgetting == null && OwnIntent.marked(this, initial)) {
                String to = AppNotices.company(initial); // a notice of another company: its page is the first one that loads (arrive)
                if (to != null && companies.portOf(to) >= 0) companies.setCurrent(to);
            }
            pendingRoute = PhoneRoutes.restore(ownPlace, ownCompany, companies.screen(), companies.currentId());
            started = true;
            PhoneConnection.Paired paired = companies.current();
            if (paired != null) open(paired); // onResume shows the update line (UpdateCheck)
            else showStart(anew && companies.screen() == null ? HomePage.waiting() : null);
            boolean brought = arrivals.pass();
            if (!hostTap && !brought && !paged && !moving && !WebViewScreen.on(content)) followWaiting(); // never over a call, a notice's place, a share or the page a person was in: it waits on the disk for the next start
            if (home != null) home.back(HomeRule.NOBODY); // from here "who?" is asked as ever
            forgetNote();
        };
        if (wipes.isEmpty()) proceed.run(); else wipeLeft(wipes, proceed);
    }

    /** Late enough not to share the disk with the first page. */
    private static final long TIDY_AFTER_MS = 25_000;
    private static boolean tidied;

    /** 24.12.2026: captures, the bubble's files and unfinished shared files of an ended process go once per process, not only
     *  when the same thing is used again (OldFiles: only old ones, and none of this process). Main thread. */
    private static void tidy(Context app) {
        if (tidied) return;
        tidied = true;
        MAIN.postDelayed(() -> {
            Thread worker = new Thread(() -> {
                optional(() -> CaptureFiles.sweep(app));
                optional(() -> com.teydralab.autark.android.phoneuse.BubblePick.sweep(app));
                optional(() -> com.teydralab.autark.android.phoneuse.SharedFiles.sweep(app));
            }, "autark-tidy");
            worker.setPriority(Thread.MIN_PRIORITY);
            worker.start();
        }, TIDY_AFTER_MS);
    }

    /** A part the screen does without (bar colours, the notification question, the update line): its failure never stops the app. */
    private static void optional(Runnable step) {
        try { step.run(); } catch (RuntimeException error) { Log.w("Autark", "optional start step failed", error); }
    }

    /** The activity on screen, or null (where UpdateCheck delivers a background answer, and "Try again"). */
    static MainActivity shown() { return current; }

    /** This screen's update line. */
    UpdateBar updates() { return updates; }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        // whose pair link it is only the screen says, and that can still change: an agent's never opens on the person's
        boolean link = ConnectionAddress.fromLink(intent.getDataString()) != null;
        if (viewless ? link : port != null && (link || companies.screen() != null || AgentScreen.sign(this) != null)) awaitMove();
        if (intent.hasCategory(Intent.CATEGORY_LAUNCHER)) return; // the app's icon brings nothing and takes nothing away
        late.over();
        if (byShell()) shells = intent;
        sent = intent;
        arrivals.came(intent, SystemClock.elapsedRealtime());
    }

    /** What came waits in `arrivals` until Android has had the time to move the app (settled). */
    private void awaitMove() {
        moving = true;
        keys.removeCallbacks(settled);
        keys.postDelayed(settled, MOVE_MS);
    }

    /** Within onNewIntent: Android's shell opened this one. It tells only which way to lean when a move is reported late (LateLink). */
    private boolean byShell() {
        try { android.net.Uri by = getReferrer(); return by != null && "com.android.shell".equals(by.getHost()); }
        catch (RuntimeException unread) { return false; }
    }

    /** The code on the person's pairing screen, or the one their own page has not taken yet, for when it opens again; an agent's link that came just before the app moved is not theirs. */
    private String ownCode() { return late.own(atHome() ? HomePage.waiting() : PairScreens.held(this), SystemClock.elapsedRealtime()); }

    /** The app may be on another screen than before (AgentScreen): its company opens there on a new page, so nothing of the one
     *  before is left to see or to go back to. A Forget or a Delete… that runs ends first, with nothing to see meanwhile. */
    private void screenMoved() {
        if (port == null) return;
        keys.removeCallbacks(moved);
        String sign = AgentScreen.sign(this);
        if (java.util.Objects.equals(sign, companies.screen())) { content.setVisibility(View.VISIBLE); arrivals.pass(); return; }
        if (!started) { companies.screen(sign); return; } // the start goes on with it
        if (forgetting != null || deleting != null) { content.setVisibility(View.INVISIBLE); keys.postDelayed(moved, 300); return; }
        if (companies.screen() == null) {
            ownPlace = setup ? null : placeNow();
            ownCompany = companies.currentId();
            String code = ownCode();
            if (code != null) CompanyLink.waitingLink(this).keep(code, System.currentTimeMillis()); // back on their screen it opens again (followWaiting)
        } else if (sign == null) {
            String code = late.back(SystemClock.elapsedRealtime());
            if (code != null) CompanyLink.waitingLink(this).keep(code, System.currentTimeMillis()); // their own link brought the app here: followWaiting opens it below
            late.over();
        }
        companies.screen(sign);
        if (pairing != null) { pairing.cancel(); pairing = null; }
        parked = false;
        joined = null;
        pendingShare = null;
        hideSharedFilesPrompt();
        PairScreens.stop();
        PhoneUseCard.close();
        FeedbackForm.close(this);
        leaveWeb();
        freshWeb();
        pendingRoute = PhoneRoutes.restore(ownPlace, ownCompany, sign, companies.currentId());
        content.setVisibility(View.VISIBLE);
        PhoneConnection.Paired paired = companies.current();
        if (paired != null) open(paired); else showStart(null);
        if (!WebViewScreen.on(content)) followWaiting();
        if (paused) { web.onPause(); if (link != null) link.connection.front(false); } else inSight();
        arrivals.pass(); // what brought the app here
    }

    /** A pair link that cannot be followed yet waits on the disk too: the WebView's update ends this process, and the saved state with it. */
    private void keepLink() {
        Intent waits = arrivals.last();
        String code = waits == null ? null : ConnectionAddress.fromLink(waits.getDataString());
        if (code == null || moving) return;
        boolean agents = AgentScreen.sign(this) != null;
        if ((agents || waits == shells) && SystemClock.elapsedRealtime() - arrivals.since() <= LateLink.MS) { // whose it is may still show
            keys.removeCallbacks(keeps);
            keys.postDelayed(keeps, LateLink.MS);
            return;
        }
        if (agents) { arrivals.drop(this::letLie); return; } // an agents' screen never pairs, and what lies here does not open on the person's later
        SharedPreferences pairing = getSharedPreferences("pairing", MODE_PRIVATE); // without a WebView start() stopped before its own
        if (ConnectionAddress.follows(waits == sent, getTaskId(), pairing.getInt(LINK_TASK, -1), CompanyLink.companies(this, pairing).size() > 0, ConnectionAddress.lies(pairing.getString(LINKS_LIE, ""), getTaskId(), code)))
            CompanyLink.waitingLink(this).keep(code, System.currentTimeMillis());
    }

    /** A pair link on an agents' screen opens nothing, and a later start in this task does not follow it either; false when the intent is none. */
    private boolean letLie(Intent intent) {
        String code = ConnectionAddress.fromLink(intent.getDataString());
        if (code == null) return false;
        SharedPreferences pairing = getSharedPreferences("pairing", MODE_PRIVATE);
        pairing.edit().putString(LINKS_LIE, ConnectionAddress.letLie(pairing.getString(LINKS_LIE, ""), getTaskId(), code)).apply();
        return true;
    }

    /** The link that waited through the update, when the app was opened with nothing else. */
    private void followWaiting() {
        if (companies.screen() != null) return; // the person's own screen follows it (screenMoved)
        String code = CompanyLink.waitingLink(this).take(System.currentTimeMillis());
        if (code != null) follow(code);
    }

    private void follow(String code) {
        CompanyLink.waitingLink(this).clear();
        preferences.edit().putInt(LINK_TASK, getTaskId()).putString(LINKS_LIE, ConnectionAddress.taken(preferences.getString(LINKS_LIE, ""), code)).apply();
        if (companies.currentId() != null) showPair(code, true); else showStart(code);
    }

    /** A tap on a specific phone PC is a native user choice, never a page's switch command.
     *  Resolve the current pairing, not one cached when the notice first appeared. */
    private boolean hostNotice(Intent intent, boolean starting) {
        if (intent == null || !PhoneRoutes.OPEN_HOST.equals(intent.getAction()) || !OwnIntent.take(this, intent)) return false;
        String company = PhonePc.notice(this, intent.getIntExtra(PhonePc.HOST, -1));
        if (company == null || companies.screen() != null || deleting != null || forgetting != null) return true;
        if (starting) companies.setCurrent(company);
        else if (!setup && !parked && !voiceLive && pairing == null && companies.portOf(company) >= 0
                && (link == null || !company.equals(link.company))) {
            pendingShare = null;
            switchTo(company);
        }
        return true;
    }

    /** A pair link, a place (notification, shortcut), a share or the phone-use upgrade's tap; `came`: when (Arrivals). True when it brought one of them. */
    private boolean arrive(Intent intent, long came) {
        if (hostNotice(intent, false)) return true;
        String linked = ConnectionAddress.fromLink(intent.getDataString());
        if (linked != null && companies.screen() != null) { // an agents' screen never pairs
            letLie(intent);
            if (intent == sent && intent != shells) late.left(linked, came); // the person's own after all, if the app is on their screen in a moment
            linked = null;
        }
        boolean followed = linked != null && ConnectionAddress.follows(intent == sent, getTaskId(), preferences.getInt(LINK_TASK, -1), companies.size() > 0, ConnectionAddress.lies(preferences.getString(LINKS_LIE, ""), getTaskId(), linked));
        if (followed && intent == shells) { // an agent's after all, if the app is on its screen in a moment: then the person's own code waits for them
            String theirs = ownCode();
            late.opened(linked, theirs != null ? theirs : CompanyLink.waitingLink(this).take(System.currentTimeMillis()), came);
        }
        if (followed) follow(linked);
        if (companies.screen() == null) sayIncomplete(intent);
        boolean own = OwnIntent.take(this, intent);
        if (myId != null && own && MyIdNotice.OPEN.equals(intent.getAction())) { myId.page.show(); return true; }
        if (myId != null && own && FriendNotice.OPEN.equals(intent.getAction())) { myId.page.friendShow(intent.getStringExtra(FriendNotice.FRIEND)); return true; }
        String route = PhoneRoutes.opened(AppNotices.route(intent), own);
        String accepted = own ? intent.getStringExtra(CallSession.EXTRA_ACCEPT) : null;
        if (route != null && own && !brought(AppNotices.company(intent), accepted != null)) return true;
        // Its mark is used up (a start from Recents): it moves no company, and its chat number means another chat in the one that is open.
        if (route != null && !own && AppNotices.company(intent) != null && !AppNotices.company(intent).equals(companies.currentId())) route = null;
        if (accepted != null) { // calls rebuild P3: the Accept tap of a ring (notice, call screen or Telecom): audio runs inside this one tap
            intent.removeExtra(CallSession.EXTRA_ACCEPT);
            CallNotice.Incoming ring = CallNotice.active(accepted);
            // a ring the app no longer holds (Android killed it while the notice stayed) is still the person's Accept: the call opens, and CallSession keeps the restored ring from ringing again
            if (ring != null ? !ring.acceptRoute.equals(route) : !CallRingPlan.isAcceptRoute(route, accepted)) return followed;
            CallSession.accepted(this, accepted);
            askMicrophone();
        }
        boolean takes = pageUp && !atHome(); // the person's own page takes neither: they wait for the company (pageReady)
        if (route != null) { if (takes) toPage(route, came, false); else { pendingRoute = route; pendingSince = came; } }
        ShareIn.Shared shared = ShareIn.accept(intent);
        if (shared != null) { if (takes) port.share(shared.text, shared.files); else pendingShare = shared; }
        return followed || route != null || shared != null;
    }

    /** The company a notice or a ring is from takes the screen, so its place opens there and on no other company's page. `call`: the
     *  person accepted a ring, which may take the place of a call that runs. False: it cannot open now, which the person hears. */
    private boolean brought(String company, boolean call) {
        if (company == null || company.equals(companies.currentId())) return true;
        String name = companies.nameOf(company);
        if (name == null || !companies.onPage(company)) return false; // it left this phone, or this is another company's agents' screen
        if (voiceLive && !call) { told("End the call to open " + name + "."); return false; }
        if (parked || pairing != null || deleting != null || forgetting != null) { told("Finish this first, then open " + name + "."); return false; }
        pendingShare = null; // it was meant for the company that was open
        switchTo(company);
        return company.equals(companies.currentId());
    }

    /** The page opens the place of an intent that came at `since`; when that calls a chat, the page asks the app whether it was the one
     *  that opened it (NativePort.opening). A call that waited longer than its bubble does opens the chat (PhoneRoutes.inTime).
     *  `loaded`: the page has only just loaded, so the place takes its start screen's place (PhoneRoutes.opening). */
    private void toPage(String asked, long since, boolean loaded) {
        String route = PhoneRoutes.inTime(asked, SystemClock.elapsedRealtime() - since, DotCall.START_MS);
        port.opening(route);
        web.evaluateJavascript(loaded ? PhoneRoutes.opening(route) : "location.hash='" + route + "'", null);
    }

    /** A pair link whose key part is damaged opens nothing; the person hears why, once, as a good link opens once. */
    private void sayIncomplete(Intent intent) {
        String incomplete = ConnectionAddress.incomplete(intent.getDataString());
        if (incomplete == null || !ConnectionAddress.follows(intent == sent, getTaskId(), preferences.getInt(LINK_TASK, -1), companies.size() > 0, false)) return;
        preferences.edit().putInt(LINK_TASK, getTaskId()).apply();
        Toast.makeText(this, incomplete, Toast.LENGTH_LONG).show();
    }

    static void incomingChanged() { on(MainActivity::showIncomingCall); }

    private void showIncomingCall() {
        if (incomingCard == null) return;
        incomingCard.removeAllViews();
        if (port != null) port.calls(); // before the PC's call list reaches the page: one card, never two
        CallNotice.Incoming incoming = CallNotice.latest();
        if (incoming != null && !WebViewScreen.on(content)) incomingCard.addView(CallCard.compact(this, incoming), new FrameLayout.LayoutParams(-1, -2));
    }

    /** A call was accepted: the microphone's Android permission is asked now, at the tap, so the page's audio starts without a question of its own (the first call only). */
    private void askMicrophone() {
        if (checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[] { android.Manifest.permission.RECORD_AUDIO }, CALL_MIC_REQUEST);
        }
    }

    /** Show the first file request in the open app even when Android notifications are blocked. */
    public static void offerSharedFiles(String device, String what) {
        on(shown -> shown.showSharedFilesPrompt(device, what));
    }

    private void showSharedFilesPrompt(String device, String what) {
        PhoneConnection.Paired paired = companies.current();
        if (!inFront() || setup || paired == null || !device.equals(paired.deviceId) || (device + what).equals(sharedFilesOffered)
                || !(content.getParent() instanceof LinearLayout)) return;
        LinearLayout root = (LinearLayout) content.getParent();
        hideSharedFilesPrompt();
        sharedFilesOffered = device + what;
        LinearLayout row = new LinearLayout(this);
        Button review = new Button(this); review.setText(what);
        review.setOnClickListener(v -> sharedFiles());
        row.addView(review, new LinearLayout.LayoutParams(0, -2, 1));
        Button dismiss = new Button(this); dismiss.setText("Not now");
        dismiss.setOnClickListener(v -> hideSharedFilesPrompt());
        row.addView(dismiss);
        sharedFilesPrompt = row;
        root.addView(row, root.indexOfChild(content));
    }

    private void hideSharedFilesPrompt() {
        if (sharedFilesPrompt != null && sharedFilesPrompt.getParent() instanceof LinearLayout) {
            ((LinearLayout) sharedFilesPrompt.getParent()).removeView(sharedFilesPrompt);
        }
        sharedFilesPrompt = null;
    }

    @Override public void sharedFiles() {
        hideSharedFilesPrompt();
        PhoneConnection.Paired paired = companies.current();
        if (paired != null) com.teydralab.autark.android.phoneuse.SharedFiles.open(this, paired.deviceId);
    }

    @Override public void fullAccess() {
        PhoneConnection.Paired paired = companies.current();
        if (paired != null) com.teydralab.autark.android.shell.FullAccess.open(this, paired.deviceId);
    }

    @Override public void agentCode() {
        PhoneConnection.Paired paired = companies.current();
        if (paired != null) com.teydralab.autark.android.code.AgentCode.open(this, paired.deviceId);
    }

    /** True while this screen is open in front of the person (the large phone-use card shows only then). */
    @Override public String company() { return companies.currentId(); }
    @Override public String device() { String id = companies.currentId(); return id == null ? null : companies.deviceIdOf(id); }
    @Override public boolean inFront() { return port != null && !paused && !isFinishing() && !isDestroyed(); }

    private void createWebView() {
        web = PhoneWeb.create(this, () -> origin, this, (name, mime, data) -> port.paste(name, mime, data));
        chrome = new PhoneChrome(this, web, () -> origin);
        web.setWebChromeClient(chrome);
    }

    /** The WebView goes, with everything it still held, and an empty one takes its place. */
    private void freshWebView() {
        chrome.dispose();
        content.removeView(web);
        web.destroy();
        createWebView();
    }

    // ------------------------------------------------------------------ companies and the link

    /** `next` is on screen from now on (null: no company's page). Only this moves the pointer: the link before goes on at the
     *  quiet pace, and what follows the screen goes along (CompanyLink.show). Main thread. */
    private static void show(CompanyLink next) {
        CompanyLink before = link;
        link = next;
        if (before != null && before != next) before.connection.front(false);
        CompanyLink.show(next);
        if (next == null) return;
        boolean front = current != null && !current.paused;
        next.connection.front(front);
        if (front && next != before) next.connection.check();
    }

    /** Exactly this company's link ends, with its rings: it is forgotten, left or paired anew. The others stay. Its sockets close on
     *  a thread of their own (CompanyLink.stop: the main thread may not write to the network – the 16.11.2026 crash). */
    private static void close(android.content.Context app, String company) {
        CompanyLink gone = CompanyLink.LINKS.of(company);
        if (gone == null) return;
        if (gone == link) show(null);
        CallNotice.clear(app, company);
        gone.stop(app);
    }

    /** How soon a company whose link could not open (its port was taken) gets another try. */
    private static final long LINK_AGAIN_MS = 60_000;

    /** Every company that may have a link (LinkRule) and has none gets one, at the quiet pace, beside the one on screen: its PCs
     *  see this phone online, and its sync, notices, calls and agents reach it. One that is missing afterwards – the app did just
     *  crash, or its port was taken – is tried again. Main thread. */
    private static void linkAll(android.content.Context app, Companies rows) {
        MAIN.removeCallbacks(AGAIN);
        List<LeaveWishes.Wish> leaving = CompanyLink.wishes(app).unfinished();
        long pause = CrashReport.pause(app);
        SharedPreferences pairing = app.getSharedPreferences("pairing", MODE_PRIVATE);
        for (String company : LinkRule.opens(rows, journal(app), leaving, deleting, pause > 0)) {
            if (CompanyLink.LINKS.of(company) != null) continue;
            try { CompanyLink.open(app, company, rows.pairedOf(company), rows.portOf(company), CompanyLink.gate(pairing), EVENTS, rows.owner(company)).connection.front(false); }
            catch (IOException | IllegalArgumentException error) { Log.w("Autark", "no link behind the screen: " + error.getClass().getName()); }
        }
        boolean missing = false;
        for (String company : LinkRule.opens(rows, journal(app), leaving, deleting, false)) missing |= CompanyLink.LINKS.of(company) == null;
        if (missing) MAIN.postDelayed(AGAIN, pause > 0 ? pause + 1_000 : LINK_AGAIN_MS);
    }

    /** With this screen: the phone's other companies beside the one it shows. */
    private void others() {
        optional(() -> linkAll(getApplicationContext(), companies));
        if (!CompanyLink.LINKS.all().isEmpty()) optional(() -> KeepAlive.start(this));
    }

    /** Every company's link without a screen, by itself: after a restart of the phone or an update (LinkReturn), or once
     *  Android binds phone use again (UseService). A link that runs stays, and a screen that opens later takes them
     *  over as they are (open). Main thread. */
    public static void linkBehind(android.content.Context context) {
        if (current != null || forgetting != null) return; // a screen opens its company itself; a Forget wins
        app = context.getApplicationContext();
        Companies rows = CompanyLink.companies(app);
        linkAll(app, rows);
        if (link == null) show(CompanyLink.LINKS.of(rows.currentId()));
        if (CompanyLink.LINKS.all().isEmpty()) {
            if (!FriendNotice.keeps(app)) return;
            long pause = CrashReport.pause(app); // My ID alone
            if (pause > 0) { MAIN.removeCallbacks(AGAIN); MAIN.postDelayed(AGAIN, pause + 1_000); return; }
        }
        optional(() -> KeepAlive.start(app));
    }

    /** Somebody on this phone has a first friend by My ID, or the last one is gone: with one the app stays reachable without a company. Main thread. */
    static void friendsKept(android.content.Context app) {
        if (!CompanyLink.LINKS.all().isEmpty()) return; // it runs for the companies
        if (!FriendNotice.keeps(app)) optional(() -> KeepAlive.stop(app));
        else if (current != null && !current.paused) current.forFriends();
        else optional(() -> KeepAlive.start(app));
    }

    /** No company, but a friend: their rings and lines need the background service and, on Android 13+, the person's yes to notices. */
    private void forFriends() {
        if (!CompanyLink.LINKS.all().isEmpty() || !FriendNotice.keeps(this)) return;
        optional(() -> KeepAlive.start(this));
        optional(() -> AppNotices.askOnce(this, preferences));
    }

    /** After a crash nothing else calls linkBehind once its pause is over: Android binds phone use only once. With a screen the links
     *  still missing open beside it. */
    private static final Runnable AGAIN = MainActivity::again;
    private static void again() { MainActivity shown = alive(); if (shown != null) shown.others(); else linkBehind(app); }

    /** What the link heard about the companies is kept, with a screen or without one. */
    private static void stored(Consumer<Companies> change) {
        MAIN.post(() -> {
            MainActivity shown = alive();
            if (shown != null) { change.accept(shown.companies); shown.sendCompanies(); }
            else if (app != null) change.accept(CompanyLink.companies(app));
        });
    }

    /** Starts (or takes over, as it runs) the current company's link, lets only this WebView through its local entrance, opens the PC's
     *  UI; the other companies' links open or stay beside it. */
    private void open(PhoneConnection.Paired paired) {
        if (forgetting != null && forgetting.equals(companies.currentId())) return; // its Forget runs: its page never loads again
        leaveHome();
        selectUser(companies.owner(companies.currentId()));
        PhonePc.view(this, companies.currentId());
        if (!parked) PairScreens.stop();
        String gate = CompanyLink.gate(preferences);
        if (link == null || !link.company.equals(companies.currentId())) {
            teardown();
            CompanyLink runs = CompanyLink.LINKS.of(companies.currentId());
            try { show(runs != null ? runs : CompanyLink.open(this, companies.currentId(), paired, companies.port(), gate, EVENTS, companies.owner(companies.currentId()))); }
            catch (IOException error) { entranceClosed(error.getMessage()); others(); return; }
            catch (IllegalArgumentException error) { showPair(null, false); PairScreens.status("This phone's stored pairing could not be read; pair it once more."); return; }
        }
        others();
        optional(() -> KeepAlive.start(this));
        if (inFront() && companies.screen() == null) optional(() -> AppNotices.clear(this, link.company)); // the person is in it now
        origin = link.origin;
        linkStatus(link.pcName() != null);
        PhoneWeb.admit(origin, gate);
        loadPage();
        if (companies.screen() == null) optional(() -> AppNotices.askOnce(this, preferences));
        optional(this::offerFullScreenCalls);
    }

    /** A WebView too old for the page: its screen stands in the place of the page and of the pairing that would lead there. */
    private boolean tooOld() {
        String agent = web.getSettings().getUserAgentString();
        if (!WebViewAge.tooOld(agent)) return false;
        leaveWeb();
        incomingCard.removeAllViews(); // a call could not be taken here
        WebViewScreen.show(this, content, agent);
        return true;
    }

    /** The open link's page takes the screen. */
    private void loadPage() { loadPage("/"); }

    private void loadPage(String path) {
        if (tooOld()) return;
        chrome.cancelMedia();
        if (setup) freshWebView(); // WebView 91 never hands a port to a page that follows about:blank: the chat stayed loading after a pairing (3.1.59)
        setup = false;
        pageUp = false;
        pageRests = false;
        feedbackLeft.pageLoads();
        content.removeAllViews();
        content.addView(web, new FrameLayout.LayoutParams(-1, -1));
        web.onResume();
        resetHistory = true;
        // identity-sync P8: the page reaches the company over this app's link, which names the phone (no token); a place follows in pageReady.
        web.loadUrl(origin + path);
    }

    /** The company's page leaves the screen. Its link goes on behind (close ends one), and a call that rings there keeps ringing. */
    private void teardown() {
        leaveHome();
        hideSharedFilesPrompt();
        sharedFilesOffered = null;
        port.dispose(); // the old company's page (a late 'card' or 'switch') never reaches the next company
        show(null);
    }

    /** Another company comes on screen: its own origin, on its link that runs already. */
    private void switchTo(String id) { switchTo(id, id.equals(joined)); }

    /** `anew`: it was just paired (again), so a link with the pairing before ends. */
    private void switchTo(String id, boolean anew) {
        if (forgetting != null) return; // a running Forget ends first (its company stays current and linked until then)
        if (!companies.setCurrent(id)) return;
        if (link == null || !id.equals(link.company)) pendingRoute = null; // a place that still waits is the company's before; the same one paired again keeps it
        if (id.equals(joined)) { joined = null; parked = false; }
        teardown();
        if (anew) close(this, id);
        open(companies.current());
    }

    /** A phone without a company: the person's page where it is switched on and stands, else the pairing levels. */
    private void showStart(String code) {
        if (home == null || !HomeRule.opens(companies.currentId(), companies.screen(), HomePage.silent())) { showPair(code, false); return; }
        if (atHome()) leaveWeb();
        selectUser(home.enter(false, code));
        openHome(code);
    }

    /** Without the picker, an existing local company can still reopen for its own founder.
     *  Never create a new company from a silent page's unconfirmed user. */
    private String ownOffer(boolean adding) {
        if (home != null && !HomePage.silent()) return null;
        String action = PhonePc.creation(this, Start.selected());
        return "Open company on this phone".equals(action) || "Continue setup".equals(action) ? action : null;
    }

    public static int selectedUser() { return Start.selected(); }

    /** The name of the bubble draft's company, even when no page for it is open. */
    public static String draftCompanyName(Context context, String origin) { return CompanyLink.companies(context).nameAt(origin); }

    private void selectUser(int slot) {
        if (home == null) return;
        Start.select(this, slot, new LoadedCompanies());
        home.selected();
        OfferCode.again(this);
    }

    private void openHome(String code) {
        if (tooOld()) return;
        PairScreens.stop();
        leaveWeb();
        teardown();
        if (pairing != null) { pairing.cancel(); pairing = null; }
        parked = false;
        joined = null;
        String gate = CompanyLink.gate(preferences);
        String at = home.open(code, gate);
        if (at == null) { homeSilent(code); return; }
        origin = at;
        PhoneWeb.admit(origin, gate); // before the page asks for its first file
        loadPage(HomeRule.PATH);
        port.home();
        home.loading();
    }

    /** The home's entrance goes: never two at once, and nothing of it outlives its page. */
    private void leaveHome() {
        if (home == null || !home.stands(origin)) return;
        home.close();
        origin = null;
    }

    private boolean atHome() { return home != null && home.stands(origin); }

    @Override public boolean linked() { return link != null; }
    @Override public void termsAccepted() { if (companies.size() == 0 && companies.screen() == null) FirstRights.offer(this); }
    @Override public void pairFromHome(String code) { showPair(code, true, () -> openHome(null)); }
    @Override public void homeSilent(String code) { showPair(code, companies.currentId() != null); }
    @Override public void homeAgain() { openHome(null); }
    @Override public void chooseFromHome(int slot) {
        if (!atHome() || companies.screen() != null) return;
        leaveWeb();
        selectUser(slot);
        openHome(null);
    }
    @Override public boolean hasCompany(int slot) { return companies.firstFor(slot) != null; }
    @Override public void doneFromHome(boolean chosen) {
        String target = chosen ? companies.firstFor(Start.selected()) : null;
        if (target != null) { switchTo(target); return; }
        PhoneConnection.Paired previous = companies.current();
        if (previous != null) open(previous);
        else showStart(null);
    }
    @Override public void newCompanyFromHome(int slot, String name, String company) {
        PhonePc.ask(this, () -> {
            if (!atHome() || Start.selected() != slot) return;
            if (!PhonePc.prepare(this, slot, name, company)) { told("Could not start a company on this phone."); return; }
            home.startedCompany();
            pairFromHome(null);
            PairScreens.alone();
        });
    }

    /** The person's report from the page without a company: no company's page could take it. */
    @Override public void feedbackFromHome() {
        port.picture((image) -> {
            if (inFront() && atHome()) FeedbackForm.open(this, null, image, UpdateCheck.installedName(this), PhoneWeb.device(), () -> {});
        });
    }

    /** The pairing levels; adding: Back on the first level returns to the current company. An agents' screen never pairs. */
    private void showPair(String code, boolean adding) {
        showPair(code, adding, adding ? () -> { PhoneConnection.Paired p = companies.current(); if (p != null) open(p); else showPair(null, false); } : null);
    }

    private void showPair(String code, boolean adding, Runnable back) {
        if (tooOld()) return;
        leaveWeb();
        if (companies.screen() != null) { PairScreens.stop(); AgentScreen.closed(this, content); return; }
        if (pairing != null) { pairing.cancel(); pairing = null; } // a new pair link replaces a running pairing
        parked = false;
        joined = null;
        pairHost = new FrameLayout(this);
        content.removeAllViews();
        content.addView(pairHost, new FrameLayout.LayoutParams(-1, -1));
        PairScreens.show(this, pairHost, code, adding, this::pairOrCancel, back);
    }

    /** Volume up + down on a pairing screen: a picture of it, then the current company's feedback form with the levels parked. */
    private void feedbackWhilePairing() {
        FrameLayout host = pairHost;
        String shown = companies.currentId();
        port.picture((image) -> {
            if (!inFront()) return;
            if (pairHost != host || !java.util.Objects.equals(shown, companies.currentId())) return; // a new pair link or another company came meanwhile
            if (setup && (!PairScreens.shown(this) || !companyOpen())) return; // a Forget or a closed entrance took the screen meanwhile
            if (!setup && !parked) return; // the pairing ended or was left meanwhile: its picture goes to no other page
            if (setup) { parked = true; PairScreens.park(); loadPage(); }
            port.openFeedback(image);
        });
    }

    /** Feedback on a native screen without a page to take it: a picture of the screen, then the app's own form over it; a pairing goes on below. */
    private void feedbackNative() {
        port.picture((image) -> {
            if (!inFront()) return;
            if (setup) openForm(null, image); else port.openFeedback(null); // the page came up meanwhile
        });
    }

    private void openForm(String report, String image) {
        PairScreens.park();
        FeedbackForm.open(this, report, image, UpdateCheck.installedName(this), PhoneWeb.device(), PairScreens::unpark);
    }

    /** The current company's link is open, so its page can load. */
    private boolean companyOpen() { return link != null && forgetting == null && link.company.equals(companies.currentId()); }

    /** Back to the parked pairing as it was left – or, when it finished meanwhile, into the company it added. */
    private void unpark() {
        if (joined != null) {
            String added = joined;
            joined = null;
            parked = false;
            switchTo(added);
            return;
        }
        leaveWeb();
        parked = false;
        content.removeAllViews();
        content.addView(pairHost, new FrameLayout.LayoutParams(-1, -1));
        PairScreens.unpark();
    }

    /** A code from the levels starts the pairing (its success adds the company); null cancels the wait. */
    private void pairOrCancel(String id) {
        if (id == null) PhonePc.dropped(this); // before the cancel: that one also comes from a screen that merely closed
        if (pairing != null) { pairing.cancel(); pairing = null; }
        if (id == null) return;
        PhoneConnection.Pairing[] running = new PhoneConnection.Pairing[1];
        int user = Start.selected();
        running[0] = pairing = pair(id, (paired) -> {
            if (pairing != running[0]) { running[0].stored(false); return; }
            pairing = null;
            if (paired != null) {
                if (!companies.accepts(paired, user)) {
                    running[0].stored(false);
                    PairScreens.failed("This company is already on this phone for another user.");
                    return;
                }
                PairScreens.stop();
                String shown = companies.currentId();
                for (PhoneConnection.Paired extra : running[0].companies) companies.add(extra, true, user);
                List<String> devices = companies.deviceIdsExcept(null);
                String added = companies.add(paired, false, user);
                if (added.equals(deleting) && !deletingAsked) { deleting = null; MAIN.removeCallbacks(DELETE_NOW); } // joined again while its Delete… waited for a PC: the person changed their mind
                running[0].stored(true);
                CompanyLink.removedMark(this).clear(added);
                devices.removeAll(companies.deviceIdsExcept(null)); // paired anew the phone is another device there: full access asks for the person again (2.1.145)
                for (String old : devices) { com.teydralab.autark.android.shell.FullAccess.off(this, old); com.teydralab.autark.android.code.AgentCode.off(this, old); }
                PhonePc.added(this, added, paired);
                if (inFront()) optional(() -> BatteryExempt.ask(this, preferences)); // it lives on this phone now; from behind Android would not show it
                optional(() -> LeaveJob.tell(this)); // a wish this pairing withdrew leaves no job behind
                if (parked && companies.setCurrent(shown)) { // feedback is being written on the shown company's page: it stays
                    joined = added;
                    if (!added.equals(shown)) { close(this, added); others(); } // the one the feedback is written in changes with Back
                    sendCompanies();
                    Toast.makeText(this, "The company is connected. Back opens it.", Toast.LENGTH_LONG).show();
                } else {
                    parked = false;
                    switchTo(added, true);
                }
                if (running[0].missed > 0) android.widget.Toast.makeText(this, "Some companies could not be linked. Open them on the PC and try again.", android.widget.Toast.LENGTH_LONG).show();
            } else if (parked) Toast.makeText(this, "Adding the company did not work. Back shows why.", Toast.LENGTH_LONG).show();
        });
    }

    /** With a code to the company's PC, or with this phone as its first one: the same finished pairing. */
    private PhoneConnection.Pairing pair(String id, java.util.function.Consumer<PhoneConnection.Paired> done) {
        if (PairScreens.OWN.equals(id)) return PhonePc.own(this, done);
        List<String> names = companies.users(Start.selected());
        String person = home == null ? null : HomePage.name(this, Start.selected());
        if (person != null) { names.remove(person); names.add(0, person); }
        return PairRun.start(this, id, names, HeldCompanies.keys(companies, CompanyLink.wishes(this)), done);
    }

    /** The company's local entrance could not open its port: the reason, and the company opens again every few seconds. */
    private void entranceClosed(String reason) {
        leaveWeb();
        if (!parked) PairScreens.stop();
        EntranceScreen.show(this, content, reason, () -> {
            PhoneConnection.Paired paired = companies.current();
            if (!paused && link == null && paired != null) open(paired);
        });
    }

    /** "Delete from this phone" from the app itself (autark-app:forget or the port's 'forget') – the current company only. */
    @Override public void confirmForget() {
        String id = companies.currentId();
        if (id == null) return;
        if (PhonePc.isOwn(this, id)) { // it lives on this phone: forgetting it deletes it
            new AlertDialog.Builder(this).setMessage(PhonePc.question(companies.nameOf(id), companies.current().pcs.size()))
                    .setNegativeButton("Cancel", null).setPositiveButton("Delete", (dialog, which) -> {
                        if (!id.equals(companies.currentId())) return;
                        forgetConfirmed(companies.current().pcs.size() > 1, null, true); // alone there is no PC to tell, and none to name afterwards
                    }).show();
            return;
        }
        new AlertDialog.Builder(this)
                .setMessage("Delete " + companies.nameOf(id) + " from this phone? " + FORGET_TEXT)
                .setNegativeButton("Cancel", null).setPositiveButton("Delete", (dialog, which) -> deleteHere(id)).show();
    }

    /** task_7h78g0xj: the confirm says before what goes with the pairing – nothing unsent is deleted unsaid. */
    static final String FORGET_TEXT = "Messages not sent yet, drafts (the bubble's too) and everything this company's app kept on this phone "
            + "are deleted too. Your other devices keep the company.";

    /** "Delete from this phone" (CEO 23.12.2026): at once, whether or not a PC can be reached. The signed goodbye is on the disk
     *  first; the PC the link is on hears it now (forgetConfirmed), else any PC later (LeaveJob). A company that is not on screen
     *  goes behind the one that is. */
    private void deleteHere(String id) {
        if (forgetting != null || deleting != null || companies.portOf(id) < 0) return;
        if (!companies.onPage(id)) return; // an agents' screen takes away its own company only
        String name = companies.nameOf(id);
        LeaveWishes wishes = CompanyLink.wishes(this);
        if (!OfferRows.keep(companies, wishes, id, System.currentTimeMillis())) { told(leaveNotKept(name)); return; }
        if (id.equals(companies.currentId())) { forgetConfirmed(); return; }
        String gone = Entrance.originOf(companies.portOf(id));
        ForgetJournal owed = journal(this);
        boolean busy = owed.blocks(id);
        if (busy || !owed.begin(id, gone, companies.deviceIdOf(id))) { wishes.drop(id); told(busy ? FORGET_BUSY : FORGET_NOT_STARTED); return; }
        forgetBehind(getApplicationContext(), id, gone, name + " is deleted from this phone.");
    }

    /** No device of the company confirmed phone.forget in time (or none was reached): what is left to do there. */
    static final String FORGET_NOT_ON_PC = "Deleted from this phone. No device of the company confirmed it: remove this phone there too (Settings › Devices on a device of the company).";

    /** N5: the phone could not confirm it wrote "this Forget began", so it stopped – the PC was not asked, nothing deleted. A commit
     *  can say false after its write reached the disk (Konrad #371): then the next start finishes the Forget, so this never promises it stays paired. */
    static final String FORGET_NOT_STARTED = "Forget stopped: this phone could not confirm that it saved the start of it. The company's devices were not asked and nothing was deleted; the company is still paired here for now. If the start was saved after all, Autark finishes this Forget the next time it opens and tells you. Try again; if it fails again, restart Autark first.";

    /** N5: an earlier Forget of another company has not finished on this phone; starting this one would lose what it still owes. */
    static final String FORGET_BUSY = "Nothing was changed: an earlier Forget has not finished on this phone yet. Restart Autark (it finishes at the start), then try again.";

    /** How long Forget waits for the company to remove this phone's row; a device that is not reached never holds it up longer. */
    static final long FORGET_PC_MS = 3_000;

    /** The company's page storage on this phone was not proven empty (PhoneWeb.wipeOrigin): said, never claimed as done. */
    static final String FORGET_NOT_PROVEN = "Some of this company's data on this phone could not be confirmed as deleted. Autark tries "
            + "again each time it opens. To remove it for sure now, clear Autark's storage in Android's settings (that removes every "
            + "company from this phone).";

    /** The company whose Forget runs in this process (from the confirm until its pairing is gone), else null: no second Forget,
     *  no switch and no page of it meanwhile – also on an activity recreated in between (static, like the link). */
    private static String forgetting;
    /** That Forget's origin (a start meanwhile leaves it to the running Forget). */
    private static String forgettingOrigin;
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    /** What Forget still owes across a closed screen or an ended process (ForgetJournal), written at once (commit). */
    static ForgetJournal journal(android.content.Context context) {
        SharedPreferences prefs = context.getApplicationContext().getSharedPreferences("forget", android.content.Context.MODE_PRIVATE);
        return new ForgetJournal(new Companies.Store() {
            @Override public String get(String key) { return prefs.getString(key, null); }
            @Override public void put(String key, String value) {
                if (value == null) prefs.edit().remove(key).commit(); else prefs.edit().putString(key, value).commit();
            }
            @Override public boolean putNow(java.util.Map<String, String> values) { // N5: ForgetJournal.begin – one commit for the whole entry
                SharedPreferences.Editor edit = prefs.edit();
                for (java.util.Map.Entry<String, String> entry : values.entrySet()) {
                    if (entry.getValue() == null) edit.remove(entry.getKey()); else edit.putString(entry.getKey(), entry.getValue());
                }
                // a real change, so the whole memory state is written – also on a retry after a commit that failed (DiskCommit)
                String sync = DiskCommit.next(prefs.getString(DiskCommit.KEY, null));
                if (sync == null) edit.remove(DiskCommit.KEY); else edit.putString(DiskCommit.KEY, sync);
                return edit.commit();
            }
        });
    }

    /**
     * Konrad 1.12.2026 (task_7h78g0xj): first the device the link is on removes this phone's row (phone.forget over the
     * link – a device can only end its own row there, identity-sync P8: no token; the sync carries it to the company's other
     * devices; the answer comes before the link ends), at most FORGET_PC_MS; then the phone forgets the company locally
     * whatever the device said – with the screen on it (forgetLocally) or, when none is open by then,
     * without one (forgetNative). The journal holds the Forget from the confirm on: a process that ends before its end
     * finishes it at the next start.
     */
    private void forgetConfirmed() { forgetConfirmed(true, null, false); }

    /** `askPc` false (Stanislaus 21.12.2026): the person left the company on all their devices and a PC kept that leave – the
     *  company's PCs refuse this phone already, so no phone.forget, and nothing is left to remove there (no "remove it there too").
     *  `alone` (the company's name): "All my devices" that no PC took yet – the journal keeps that, and the end says so.
     *  `deletes`: the person said Delete to this phone's own company. Kept only once the Forget has begun: one that did not
     *  begin leaves no yes behind that a later leave would delete the company with. */
    private void forgetConfirmed(boolean askPc, String alone, boolean deletes) {
        String company = companies.currentId();
        if (company == null || forgetting != null || companies.portOf(company) < 0) return;
        String gone = Entrance.originOf(companies.portOf(company)); // from the record: known with the entrance closed too
        forgetting = company;
        forgettingOrigin = gone;
        ForgetJournal owed = journal(this);
        boolean busy = owed.blocks(company); // another company's Forget is still open: its journal is never overwritten
        // N5, fail-closed: the journal is on the disk before the PC is asked or anything is deleted; the device id names its bubble target (the list will not once the pairing is gone)
        if (busy || !owed.begin(company, gone, companies.deviceIdOf(company))) {
            forgetting = null;
            forgettingOrigin = null;
            if (CompanyLink.wishes(this).alone(company)) CompanyLink.wishes(this).drop(company);
            new AlertDialog.Builder(this).setMessage(busy ? FORGET_BUSY : FORGET_NOT_STARTED).setPositiveButton("OK", null).show();
            return;
        }
        owed.alone(alone);
        if (deletes) PhonePc.agreed(this, company);
        android.content.Context app = getApplicationContext();
        if (!askPc) { pcAnswered(app, company, gone, true); return; }
        boolean later = CompanyLink.wishes(this).alone(company); // the kept goodbye: a PC not reached now hears it by itself
        CompanyLink leaving = link != null && company.equals(link.company) && link.pcName() != null ? link : null;
        if (leaving == null) { pcAnswered(app, company, gone, later); return; }
        Toast.makeText(this, "Deleting from this phone…", Toast.LENGTH_SHORT).show();
        leaving.forgetOnPc(app, FORGET_PC_MS, (revoked) -> MAIN.post(() -> pcAnswered(app, company, gone, revoked || later)));
    }

    /** Main thread, after the PC's answer (or none): the activity on screen with this company wipes its page storage; with
     *  no such screen open any more (closed, or another company in front) the phone forgets it without one. */
    private static void pcAnswered(android.content.Context app, String company, String gone, boolean revoked) {
        MainActivity shown = alive();
        if (shown != null && company.equals(shown.companies.currentId())) shown.forgetLocally(company, gone, revoked);
        else settle(app, company, gone, revoked, false);
    }

    /** Any thread: `step` runs on the main one with the offers of the screen that is open, else with none's (CompanyOffers.unseen). */
    static void offers(android.content.Context app, Consumer<CompanyOffers> step) {
        MAIN.post(() -> { MainActivity shown = alive(); step.accept(shown != null ? shown.offers : CompanyOffers.unseen(app)); });
    }

    /** The screen that is open, for a dialog over the page (OfferCode); null: none. Main thread. */
    static Activity front() { return alive(); }

    /** The activity that runs the app now (not the crash report's screen, not a destroyed one), else null. */
    private static MainActivity alive() {
        MainActivity shown = current;
        return shown != null && shown.port != null && !shown.isDestroyed() ? shown : null;
    }

    /** The WebView leaves for the empty page on the forgotten origin and empties its storage there (PhoneWeb.wipeOrigin:
     *  neither the entrance nor a PC is needed, so a closed entrance or an error page changes nothing), then the pairing goes. */
    private void forgetLocally(String company, String gone, boolean revoked) {
        setup = true; // no page of the company gets the port or loads again meanwhile (pageReady, goBack, rendererGone)
        pageUp = false;
        chrome.cancelMedia();
        PhoneWeb.wipeOrigin(web, gone, (wiped) -> settle(getApplicationContext(), company, gone, revoked, wiped));
    }

    /** Main thread: the pairing goes on the activity whose current company it is, else without a screen (forgetNative);
     *  what is not confirmed (the PC, the page storage) is said on the screen that is open, or at the next start. */
    private static void settle(android.content.Context app, String company, String gone, boolean revoked, boolean wiped) {
        MainActivity shown = alive();
        if (shown != null && company.equals(shown.companies.currentId())) { shown.forgetCurrent(company, gone, revoked, wiped); shown.forgetNote(); return; }
        boolean linked = link != null && company.equals(link.company);
        forgetNative(app, shown == null ? null : shown.companies, company, gone, revoked, wiped);
        if (shown == null) return;
        if (linked) { shown.pendingRoute = null; shown.reopen(); } // its link was the forgotten company's (a pairing finished meanwhile): the current one opens
        else { shown.others(); shown.sendCompanies(); } // the page's list loses it; a link that waited for this Forget opens
        shown.forgetNote();
    }

    /** The pairing, the link, the origin's remaining storage, the bubble's draft, captures and notices go – this company's only (one
     *  WebView, one page: captures are the current company's); `wiped` false leaves the origin in the journal. */
    private void forgetCurrent(String company, String gone, boolean revoked, boolean wiped) {
        teardown();
        close(this, company);
        leaveWeb();
        port.dispose();
        boolean saved = companies.removeNow(company); // B2: the pairing is off the disk before the journal ends
        PhoneWeb.forgetOrigin(web, gone, companies.size() == 0); // B1: the shared gate cookie only with the last company
        origin = null;
        pendingShare = null;
        pendingRoute = null; // a place of this company never opens on the next one's page
        boolean kept = forgetKept(this, gone, journal(this), companies, company, true);
        if (!journal(this).endedWhen(saved, kept, company, gone, revoked, wiped)) Log.w("Autark", "forget: the company list, the bubble's recipient or the plan login was not written; the next start finishes the Forget");
        forgetting = null;
        forgettingOrigin = null;
        LeaveJob.tell(this);
        reopen();
    }

    /** The current company opens, or the pairing levels when none is left. */
    private void reopen() {
        PhoneConnection.Paired next = companies.current();
        if (next != null) { open(next); return; }
        if (companies.screen() != null && companies.size() > 0) { showPair(null, false); return; } // the person's companies stay as they are
        if (CompanyLink.LINKS.all().isEmpty() && !FriendNotice.keeps(this)) KeepAlive.stop(this);
        if (companies.size() == 0) preferences.edit().remove("gate").apply();
        if (parked && joined == null) unpark(); else showStart(null);
    }

    /** What the phone kept for the forgotten company besides its web storage; `rows` are the companies (the forgotten one may be off
     *  the list already), `journal` still holds this Forget's device id. `front`: it is the one on screen, so shares and captures
     *  are its; else they are another company's and stay. Notices and rings carry their company, so exactly its go. True once the bubble's recipient and the plan login are off the disk. */
    private static boolean forgetKept(android.content.Context context, String gone, ForgetJournal journal, Companies rows, String company, boolean front) {
        if (front) ShareIn.clear();
        com.teydralab.autark.android.phoneuse.UseService.forgetDraft(context, gone); // written for this company (its outbox entries too): never to go out to the next one
        if (front) {
            CaptureFiles.clear(context); // camera files the page or bubble asked for, not uploaded yet
            PickedFiles.clear(context); // and the copies of what was picked for the page
        }
        AppNotices.clear(context, company);
        CallNotice.clear(context, company);
        boolean login = com.teydralab.autark.android.phoneuse.UseService.forgetLogin(context, gone); // the ChatGPT login a PC of it gave for the phone's own hearing
        CompanyLink.removedMark(context).clear(company);
        com.teydralab.autark.android.phonepc.PhonePc.forget(context, company); // a phone that left the company keeps no PC in it, whichever is in front
        com.teydralab.autark.android.shell.FullAccess.off(context, ForgetTargets.deviceOf(journal, rows, company)); // and gives its PCs no debugging rights
        com.teydralab.autark.android.code.AgentCode.off(context, ForgetTargets.deviceOf(journal, rows, company)); // nor runs its agents' code; what that code kept goes too
        // task_244tjyzf: the bubble's recipient (chat id and title) is the company's own and goes with it. N5: only this
        // company's – another company's target stays (ForgetTargets: by the device id the Forget began with, never by prefix).
        SharedPreferences bubble = context.getSharedPreferences(com.teydralab.autark.android.phoneuse.BubbleTarget.PREFS, android.content.Context.MODE_PRIVATE);
        // N5 commit order: the removal is on the disk (commit, never apply) before the journal may end; false keeps it open.
        return ForgetTargets.dropNow(new ForgetTargets.Bubble() {
            @Override public java.util.Collection<String> keys() { return bubble.getAll().keySet(); }
            @Override public boolean removeNow(List<String> keys) {
                SharedPreferences.Editor drop = bubble.edit();
                for (String key : keys) drop.remove(key);
                String sync = DiskCommit.next(bubble.getString(DiskCommit.KEY, null)); // a real change: the memory state reaches the disk
                if (sync == null) drop.remove(DiskCommit.KEY); else drop.putString(DiskCommit.KEY, sync);
                return drop.commit();
            }
        }, journal, rows, company) && login;
    }

    /**
     * task_7h78g0xj: the phone forgets `company` with no screen of it open – after the PC's answer with the activity closed,
     * or at a start after the process ended mid-Forget: its link, what it kept, its origin's IndexedDB (and the shared gate cookie with the last company), its
     * pairing (on `list`, the open activity's, else read from the prefs). Its page storage stays listed in the journal
     * unless `wiped`; the next start wipes it (wipeLeft) before any company opens.
     */
    private static void forgetNative(android.content.Context app, Companies list, String company, String gone, boolean revoked, boolean wiped) {
        boolean linked = link != null && company.equals(link.company);
        close(app, company);
        SharedPreferences pairing = app.getSharedPreferences("pairing", android.content.Context.MODE_PRIVATE);
        Companies rows = list != null ? list : CompanyLink.companies(app, pairing);
        boolean kept = forgetKept(app, gone, journal(app), rows, company, linked || rows.currentId() == null || company.equals(rows.currentId()));
        com.teydralab.autark.android.relay.PageTexts.wipe(CompanyLink.textsOf(app, company));
        boolean saved = rows.removeNow(company); // B2: the pairing is off the disk before the journal ends
        PhoneWeb.forgetOriginStorage(gone, rows.size() == 0); // B1: another company's living page keeps the shared gate cookie
        if (!journal(app).endedWhen(saved, kept, company, gone, revoked, wiped)) Log.w("Autark", "forget: the company list, the bubble's recipient or the plan login was not written; the next start finishes the Forget"); // the journal still names it
        if (company.equals(forgetting)) { forgetting = null; forgettingOrigin = null; }
        if (CompanyLink.LINKS.all().isEmpty() && !FriendNotice.keeps(app)) optional(() -> KeepAlive.stop(app));
        if (rows.size() == 0) pairing.edit().remove("gate").apply();
        LeaveJob.tell(app);
        if (linked || !CompanyLink.LINKS.all().isEmpty()) linkBehind(app); // no screen: the current company's link takes its place, and one that waited for this Forget opens
    }

    /** What a Forget could not confirm, said once on this screen (it waits in the journal while none can show it). */
    private void forgetNote() {
        if (isFinishing() || isDestroyed() || companies.screen() != null) return; // it waits for the person's own screen
        ForgetJournal owed = journal(this);
        String note = owed.takeNote();
        if (note == null) return;
        String alone = (',' + note + ',').contains(',' + ForgetJournal.NOTE_ALONE + ',') ? owed.takeAlone() : null; // a running Forget's name stays
        String text = (alone != null ? leftAlone(alone)
                : note.contains(ForgetJournal.NOTE_PC) ? FORGET_NOT_ON_PC : "The company is deleted from this phone.")
                + (note.contains(ForgetJournal.NOTE_WIPE) ? "\n\n" + FORGET_NOT_PROVEN : "");
        new AlertDialog.Builder(this).setMessage(text).setPositiveButton("OK", null).show();
    }

    /** At a start: origins whose page storage a Forget could not prove empty (ForgetJournal.due – never one a paired company
     *  uses) are wiped one by one before any company opens; a failure stays listed and is said again. */
    private void wipeLeft(List<String> left, Runnable then) {
        if (left.isEmpty()) { then.run(); return; }
        String gone = left.remove(0);
        setup = true;
        PhoneWeb.wipeOrigin(web, gone, (wiped) -> {
            if (isDestroyed()) return; // the next start tries again
            ForgetJournal owed = journal(this);
            if (wiped) { web.loadUrl("about:blank"); PhoneWeb.forgetOrigin(web, gone, companies.size() == 0); owed.proven(gone); }
            else owed.unproven();
            wipeLeft(left, then);
        });
    }

    private void leaveWeb() {
        setup = true;
        pageUp = false;
        leaveHome();
        chrome.cancelMedia();
        web.stopLoading();
        web.loadUrl("about:blank"); port.leave(); // Leaving the app page releases its live camera/microphone streams, port and voice.
        web.onPause();
        SystemBars.apply(null, null);
    }

    /** The link's state: the page's 'status' and 'companies'. */
    private void linkStatus(boolean connected) {
        boolean removed = !connected && link != null && CompanyLink.removedMark(this).on(link.company, companies.deviceIdOf(link.company));
        port.status(connected && link != null ? link.pcName() : null, connected, link == null ? 0 : link.online(), link == null ? 0 : link.total(), link == null ? 0 : link.limitUntil(), link == null ? null : link.floor(), removed, link == null ? null : link.connectionHint());
        sendCompanies();
        deleteWhenLinked();
    }

    /** Floor hint 0.3.29: a PC newer than this app links with said so – the update check runs now, not after its minute. */
    private void floorUpdate() {
        PhoneFloor floor = link == null ? null : link.floor();
        if (floor == null || !floor.appOld || floor == floorChecked) return;
        floorChecked = floor;
        optional(() -> UpdateCheck.now(this, updates));
    }

    private void sendCompanies() {
        port.companies(companies.listJson(link == null ? null : link.pcName()));
        offers.changed();
    }

    private static void on(Consumer<MainActivity> step) {
        MainActivity shown = current;
        if (shown != null) shown.runOnUiThread(() -> { if (current == shown && !shown.isDestroyed()) step.accept(shown); });
    }

    // ------------------------------------------------------------------ the page (PhoneNavigation.Host, NativePort.Listener)

    @Override public boolean sameOrigin(String url) { return origin != null && ConnectionAddress.sameOrigin(origin, url); }

    @Override public void openExternal(Uri uri) {
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if (!(scheme.equals("https") || scheme.equals("http") || scheme.equals("mailto") || scheme.equals("tel"))) return;
        try { startActivity(OutsideLink.view(this, uri).addCategory(Intent.CATEGORY_BROWSABLE)); }
        catch (ActivityNotFoundException error) { Toast.makeText(this, "No app is installed to open this link.", Toast.LENGTH_SHORT).show(); }
    }

    @Override public void pageReady(WebView view, String url, boolean newDocument) {
        if (view != web || setup) return;
        if (resetHistory) { web.clearHistory(); resetHistory = false; }
        if (!newDocument) return;
        port.pageLoaded(view, url);
        pageUp = true;
        if (atHome()) return; // a share or a place waits for the company it is meant for
        if (pendingShare != null) { port.share(pendingShare.text, pendingShare.files); pendingShare = null; }
        if (pendingRoute != null) { toPage(pendingRoute, pendingSince, true); pendingRoute = null; }
    }

    /** The renderer crashed or was killed: a new WebView on the same place, or on the start page when that place ended it again (PageEnds). */
    @Override public void rendererGone(WebView view) {
        if (view != web) return;
        String place = PhoneRoutes.place(view.getUrl());
        freshWeb();
        if (setup) return;
        if (atHome()) { // no place to come back to
            if (!home.again(SystemClock.elapsedRealtime())) return; // the pairing levels stand
            pageRests = paused;
            if (!paused) openAgain();
            return;
        }
        if (paused) {
            if (place != null) pendingRoute = place; // none while it still loads: the place it was on its way to stays
            pageRests = !pageEnds.openBehind(SystemClock.elapsedRealtime());
            if (!pageRests) openAgain();
            return;
        }
        pendingRoute = pageEnds.next(place, SystemClock.elapsedRealtime());
        if (place != null && pendingRoute == null) Toast.makeText(this, "This page stopped twice. Autark opened Tasks instead.", Toast.LENGTH_LONG).show();
        long pause = pageEnds.pause(place);
        if (pause == 0) { openAgain(); return; }
        WebView fresh = web;
        keys.postDelayed(() -> { if (web == fresh && fresh.getUrl() == null && !setup) openAgain(); }, pause); // unless something else opened a page meanwhile
    }

    /** Where the page is, also while it loads anew; while none is up, where the next one opens. A call that waits there opens its chat only. */
    private String placeNow() {
        if (!pageUp && (pendingRoute != null || web == null || !sameOrigin(web.getUrl()))) return PhoneRoutes.opened(pendingRoute, false);
        return PhoneRoutes.place(web.getUrl());
    }

    private void openAgain() {
        if (atHome()) { openHome(null); return; }
        PhoneConnection.Paired paired = companies.current();
        if (paired != null) open(paired); else showStart(null);
    }

    private void freshWeb() {
        port.dispose();
        freshWebView();
        pageUp = false;
    }

    /** task_244tjyzf: a chat opened on this phone's page becomes the bubble's target for this company (BubbleTarget; the
     *  bubble's head shows it). Its title is looked up by the bubble; neither the PC's own last chat nor an agent's moves it. */
    @Override public void visited(String url) {
        if (setup) return;
        if (parked && feedbackLeft.visited(url, web.copyBackForwardList().getCurrentIndex())) keys.post(this::feedbackClosed);
        String chat = com.teydralab.autark.android.phoneuse.BubbleTarget.openedChat(url);
        PhoneConnection.Paired paired = chat == null || companies == null || companies.screen() != null ? null : companies.current();
        String key = paired == null ? null : com.teydralab.autark.android.phoneuse.BubbleTarget.idKey(paired.deviceId);
        if (key == null) return;
        SharedPreferences bubble = getSharedPreferences(com.teydralab.autark.android.phoneuse.BubbleTarget.PREFS, MODE_PRIVATE);
        if (!chat.equals(bubble.getString(key, null))) {
            bubble.edit().putString(key, chat).remove(com.teydralab.autark.android.phoneuse.BubbleTarget.nameKey(paired.deviceId)).apply();
        }
    }

    @Override public void card(String name, String avatar, String person, String logo) { companies.setCard(name, avatar, person, logo); sendCompanies(); }

    @Override public void switchCompany(String id) { if ((atHome() ? companies.belongsTo(id, Start.selected()) : companies.onPage(id)) && deleting == null && (link == null || !id.equals(companies.currentId()))) switchTo(id); } // a Delete… waits for its PC first

    @Override public void addCompany() {
        if (companies.screen() != null) told("Another company is added on the phone's own screen.");
        else if (parked && joined == null) unpark();
        else if (home != null && !HomePage.silent()) {
            leaveWeb();
            selectUser(home.enter(true, null));
            openHome(null);
        } else showPair(null, true);
    }

    @Override public void forget() { confirmForget(); }

    @Override public void offers() { offers.send(); }


    @Override public void offerAdd(String key, String join, boolean shifted) { if (join == null) offers.add(key); else offers.join(key, join, shifted); }

    /** Stanislaus 21.12.2026: the company list's Delete…, confirmed on the page (NativePort 'leave' – the page's question was
     *  the yes, so no second one here). Not `all`: deleteHere, except for a company that lives on this phone: that delete ends it, so the app asks. "Remove … from …", all my devices: the company comes to the front
     *  (a Forget is the current company's), then – once its link reaches a PC, or after LEAVE_LINK_MS – a PC of it takes the person
     *  out on all their devices first (phone.leave), and its yes, or a PC's {t:'left'} meanwhile, starts the Forget without phone.forget.
     *  Without either it goes here all the same (leaveAlone), and the wish – on the disk before anything else – waits for a PC. */
    @Override public void leave(String id, boolean all) {
        if (forgetting != null || deleting != null || companies.portOf(id) < 0) return;
        if (!companies.onPage(id)) return; // an agents' screen takes away its own company only
        if (!all && !PhonePc.isOwn(this, id)) { deleteHere(id); return; }
        if (!id.equals(companies.currentId())) switchTo(id);
        if (!id.equals(companies.currentId())) return; // the switch did not happen
        if (PhonePc.isOwn(this, id)) { confirmForget(); return; } // the page's question did not say that this deletes the company itself
        if (!CompanyLink.wishes(this).keep(id, companies.current(), System.currentTimeMillis())) { told(leaveNotKept(companies.nameOf(id))); return; }
        deleting = id;
        deletingAsked = false;
        deletingApp = getApplicationContext();
        MAIN.postDelayed(DELETE_NOW, LEAVE_LINK_MS);
        boolean linked = link != null && id.equals(link.company) && link.pcName() != null;
        if (!linked) Toast.makeText(this, "Looking for a PC of yours in " + companies.nameOf(id) + " (up to 20 seconds)…", Toast.LENGTH_LONG).show();
        deleteWhenLinked();
    }

    /** The Delete… the page confirmed, from then until the Forget starts or nothing changes (process-wide like `forgetting`). */
    private static String deleting;
    /** Its PC was asked (phone.leave). */
    private static boolean deletingAsked;
    /** The app it was confirmed in: it still goes when its screen closed meanwhile (leaveUnseen). */
    private static android.content.Context deletingApp;
    /** How long a Delete… waits for its company's link to reach a PC. */
    static final long LEAVE_LINK_MS = 20_000;
    /** How long "All my devices" waits for the PC's yes (the PC itself waits up to 5 s for the company's other PCs to keep it). */
    static final long LEAVE_PC_MS = 15_000;
    private static final Runnable DELETE_NOW = () -> { MainActivity shown = alive(); if (shown != null) shown.deleteNow(); else deleteUnseen(); };

    /** The waiting Delete…'s time came with no screen open (closed meanwhile, the process lives on): it still goes, without a
     *  screen and without asking a PC – a confirmed Delete is never dropped. */
    private static void deleteUnseen() {
        String id = deleting;
        deleting = null;
        if (id == null || deletingAsked || deletingApp == null) return;
        leaveUnseen(deletingApp, null, id, false, true);
    }

    /** A confirmed Delete… with no screen open: the Forget without one (forgetNative) – the journal on the disk first (N5),
     *  the page storage wiped at the next start, which also says how it ended. `list`: a starting screen's, else read from the
     *  prefs; `revoked`: a PC kept the leave, or a kept goodbye tells it; `alone`: "All my devices" that no PC took yet. */
    private static void leaveUnseen(android.content.Context app, Companies list, String id, boolean revoked, boolean alone) {
        if (forgetting != null) return; // a Forget runs: it is this one's (it says its end), or another's blocks the journal anyway
        Companies rows = list != null ? list : CompanyLink.companies(app, app.getSharedPreferences("pairing", android.content.Context.MODE_PRIVATE));
        int port = rows.portOf(id);
        if (port < 0) return; // already gone: its Forget spoke
        String gone = Entrance.originOf(port);
        ForgetJournal owed = journal(app);
        if (owed.blocks(id) || !owed.begin(id, gone, rows.deviceIdOf(id))) { Log.w("Autark", "leave: the Forget could not begin with no screen open; the company stays"); return; }
        owed.alone(alone ? rows.nameOf(id) : null);
        forgetting = id;
        forgettingOrigin = gone;
        forgetNative(app, rows, id, gone, revoked, false);
    }

    /** A waiting Delete… goes once its company's link reaches a PC – posted, so it never cuts an open() or a status step short. */
    private void deleteWhenLinked() {
        if (deleting == null || deletingAsked || link == null || !deleting.equals(link.company) || link.pcName() == null) return;
        MAIN.removeCallbacks(DELETE_NOW);
        MAIN.post(DELETE_NOW);
    }

    private void deleteNow() {
        MAIN.removeCallbacks(DELETE_NOW);
        String id = deleting;
        if (id == null || deletingAsked) return;
        String name = companies.nameOf(id);
        if (forgetting != null || !id.equals(companies.currentId()) || name == null) {
            deleting = null;
            if (name != null && !id.equals(forgetting)) notLeft(id, name);
            return;
        }

        CompanyLink asked = link != null && id.equals(link.company) && link.pcName() != null ? link : null;
        if (asked == null) { deleting = null; leaveAlone(id, name); return; }
        deletingAsked = true;
        Toast.makeText(this, "Taking you out of " + name + " on all your devices…", Toast.LENGTH_SHORT).show();
        asked.leaveOnPc(LEAVE_PC_MS, (kept) -> MAIN.post(() -> leaveAnswered(id, name, kept)));
    }

    /** Main thread, after the PC's answer to phone.leave (or none in time): its yes starts the Forget here; without it the
     *  phone leaves alone (leaveAlone) – unless a PC's {t:'left'} started the Forget meanwhile. With no screen open it goes
     *  without one (leaveUnseen), a yes as a PC's leave, a no as alone. */
    private static void leaveAnswered(String id, String name, boolean yes) {
        deleting = null;
        deletingAsked = false;
        LeaveWishes wishes = CompanyLink.wishes(deletingApp);
        if (yes) wishes.told(id);
        boolean kept = yes || wishes.isTold(id); // a PC's {t:'left'} ended the question
        MainActivity shown = alive();
        if (shown == null) { leaveUnseen(deletingApp, null, id, kept, !kept); return; }
        if (kept) shown.forgetLeft(id, "You left " + name + " on all your devices.");
        else if (!id.equals(forgetting)) shown.leaveAlone(id, name);
    }

    /** Stanislaus 21.12.2026 ("wenn es keine Geräte gibt, die es gerade bestätigen können, meldet sich das Ding einfach so ab
     *  und löscht die Daten"): "All my devices" that no PC of the company took – none reached (its PCs are off, or gone for
     *  good), or none kept the leave in time – still deletes it here, and the wish waits for a PC (LeaveJob). No phone.forget:
     *  a PC that removed this phone would not hear the wish any more. */
    private void leaveAlone(String id, String name) {
        if (companies.portOf(id) < 0) return; // already gone (a PC's {t:'left'} meanwhile): its Forget said how it ended
        if (forgetting != null || !id.equals(companies.currentId())) {
            if (!id.equals(forgetting)) notLeft(id, name);
            return;
        }
        Toast.makeText(this, "Deleting " + name + " from this phone…", Toast.LENGTH_SHORT).show();
        forgetConfirmed(false, name, false);
    }

    /** Another company came in front meanwhile: nothing changed, and the wish goes with it. */
    private void notLeft(String id, String name) { CompanyLink.wishes(this).drop(id); told(leaveNotKept(name)); }

    /** "All my devices" that could not even start here (another company came in front meanwhile, or the wish could not be saved): nothing changed. */
    static String leaveNotKept(String name) {
        return "Nothing changed: " + name + " is still on this phone. Open it and try again.";
    }

    /** The end of leaveAlone: the company went from this phone; the kept wish takes it off the others. */
    static String leftAlone(String name) {
        return name + " is deleted from this phone. Your other devices delete it as soon as they can be reached.";
    }

    /** Main thread, also with no screen open: a PC of `company` said {t:'left'} (relay/PhoneConnection.onLeft) – this phone's
     *  person left it on all their devices. First the journal holds the Forget, so it happens even if the process ends now;
     *  then the PC hears that (`heard`), which gets LeaveTeller.ANSWER_MS to go out before the Forget ends the link. Where the
     *  journal cannot hold it (another Forget is open, the disk) nothing is answered and nothing goes: a later link says it again. */
    private static void leftHeard(android.content.Context app, String company, Runnable heard) {
        MainActivity shown = alive();
        Companies rows = shown != null ? shown.companies : CompanyLink.companies(app, app.getSharedPreferences("pairing", android.content.Context.MODE_PRIVATE));
        String name = rows.nameOf(company);
        if (name == null || company.equals(forgetting)) { heard.run(); return; } // gone, or its Forget is in the journal already
        String gone = Entrance.originOf(rows.portOf(company));
        ForgetJournal owed = journal(app);
        if (forgetting != null || owed.blocks(company) || !owed.begin(company, gone, rows.deviceIdOf(company))) return;
        CompanyLink.wishes(app).told(company);
        heard.run();
        String said = company.equals(deleting) ? "You left " + name + " on all your devices."
                : "You left " + name + " on another device, so it is removed from this phone too.";
        MAIN.postDelayed(() -> {
            MainActivity now = alive();
            if (now != null && company.equals(now.companies.currentId())) now.forgetLeft(company, said);
            else if (forgetting == null) forgetBehind(app, company, gone, said);
        }, com.teydralab.autark.android.relay.LeaveTeller.ANSWER_MS);
    }

    /** Main thread: a PC of a linked company still carries the leave of another company with the same device key
     *  (relay/LeaveHeard.others). Here and proven: it goes as above. Not here any more: the PC hears that, and a wish that
     *  waits for it is over. Here and not proven: nothing is said and nothing goes. */
    private static void carriedHeard(android.content.Context app, java.util.Map<String, Object> left, Runnable heard) {
        MainActivity shown = alive();
        String company = (shown != null ? shown.companies : CompanyLink.companies(app)).leftBy(left);
        if (company == null) return;
        if (!company.isEmpty()) { leftHeard(app, company, heard); return; }
        CompanyLink.wishes(app).carried(left);
        heard.run();
    }

    /** The Forget of a company that is not the one on screen: that one stays as it is, page, link and notices. With no screen
     *  open the page storage waits for the next start (the journal lists it). */
    private static void forgetBehind(android.content.Context app, String company, String gone, String said) {
        forgetting = company;
        forgettingOrigin = gone;
        MainActivity shown = alive();
        if (shown == null) { settle(app, company, gone, true, false); return; }
        PhoneWeb.wipeBehind(shown, gone, (wiped) -> {
            settle(app, company, gone, true, wiped);
            Toast.makeText(app, said, Toast.LENGTH_LONG).show();
        });
    }

    /** The person left `company` on all their devices (a PC's yes to phone.leave, or its {t:'left'}): its Forget here, without
     *  asking a PC (askPc false). Only the current company's; one that is not on screen goes by forgetBehind. */
    private void forgetLeft(String company, String said) {
        if (forgetting != null || !company.equals(companies.currentId()) || companies.portOf(company) < 0) return;
        Toast.makeText(this, said, Toast.LENGTH_LONG).show();
        forgetConfirmed(false, null, false);
    }

    private void told(String text) {
        if (!isFinishing() && !isDestroyed()) new AlertDialog.Builder(this).setMessage(text).setPositiveButton("OK", null).show();
    }

    @Override public void refused() { if (link != null) link.refused(); }

    /** W (19.11.2026): the page's Wake while no PC answers – through this company's own meeting-server link. */
    @Override public void wake(String id, String key, String name) {
        if (link == null) port.woken(id, "This phone is not connected to a company yet.");
        else link.wake(key, name, (error) -> port.woken(id, error));
    }

    /** The page's voice went live or ended: KeepAlive holds the microphone meanwhile; ended in the background, the page pauses now. */
    @Override public void voiceLive(boolean on, String kind, boolean connected, boolean starting) {
        pageVoice = on;
        voiceLive = on || friendTalk;
        optional(() -> KeepAlive.voice(this, on, kind, connected, starting));
        optional(() -> CallSession.pageVoice(this, on)); // a call accepted from a ring: the page's voice live starts it, its end ends it
        boolean call = on && "call".equals(kind);
        optional(() -> bubbleCall(call, call && connected));
        if (call && connected) sleepBehind(); // its open microphone keeps it running from here
        if (awake.pauses(voiceLive, paused) && web != null) web.onPause();
    }

    /** A call with a friend by My ID: the page keeps its microphone behind other apps, as in a call of the company. */
    @Override public void friendTalk(boolean on) {
        friendTalk = on;
        voiceLive = on || pageVoice;
        optional(() -> KeepAlive.friendTalk(this, on));
        if (awake.pauses(voiceLive, paused) && web != null) web.onPause();
    }

    /** The to-do bubble's call (DotCall): once it is connected the person is back where they were. Only with the microphone
     *  held for the background – without it (not allowed yet, or Android refused) the app stays, else the call would be deaf. */
    private void bubbleCall(boolean call, boolean connected) {
        DotCall.Step step = DotCall.PHONE.heard(call, connected, SystemClock.elapsedRealtime());
        if (step == DotCall.Step.STOP) { voiceStop(); callHome(); }
        else if (step == DotCall.Step.BACK && !paused && KeepAlive.holdsMicrophone()) {
            moveTaskToBack(true);
            com.teydralab.autark.android.phoneuse.UseService.callBack();
        }
    }

    /**
     * The bubble's call goes to the page behind the app the person is in (Stanislaus, 22.12.2026: the app jumped up and away
     * again for it). `route` is the in-app call's own (PhoneRoutes.call), so every page version takes it. False: no page here
     * that could – the activity is gone, in front itself, still loading, pairing, or without the microphone, which only the
     * app can ask for. Whether the page took it, its 'voice.live' says (DotCall). Main thread only.
     */
    public static boolean callBehind(String route) {
        if (!callsBehind()) return false;
        MainActivity here = current;
        // A page out of sight for some minutes is frozen by the WebView: onResume alone leaves it so, its window has to count as
        // seen until the call stands (22.12.2026).
        here.web.onResume();
        here.web.dispatchWindowVisibilityChanged(View.VISIBLE);
        here.awake.woken();
        here.port.opening(route);
        here.web.evaluateJavascript("location.hash='" + route + "'", null);
        here.keys.removeCallbacks(here.asleep); // the call before this one: its wait would hide this one's page
        here.keys.postDelayed(here.asleep, DotCall.START_MS);
        return true;
    }

    /** Whether there is a page behind the screen that could take a call now (callBehind). Main thread only. */
    public static boolean callsBehind() {
        MainActivity here = current;
        return here != null && !here.isFinishing() && !here.isDestroyed() && here.paused && here.web != null && here.pageUp && !here.setup && !here.parked
                && here.pairing == null && Mic.allowed(here) && here.companies.screen() == null;
    }

    /** Hung up on the dot while the app was still coming up for the call: the person is back where they were (2.1.115). Main thread only. */
    public static void callHome() {
        MainActivity here = current;
        if (here != null && !here.paused && DotCall.PHONE.goesHome()) here.moveTaskToBack(true);
    }

    /** Moonwalk listens (BubblePull.moon): the app that stands in front, also under Android's question for the microphone, gives way to
     *  what was open before it. Main thread only. */
    public static void stepBehind() {
        MainActivity here = current;
        if (here != null && here.stoppedAt < 0 && !here.isFinishing()) here.moveTaskToBack(true);
    }

    /** The bubble's call was hung up, or did not come about: the page it woke sleeps again now. Main thread only. */
    public static void callLeft() { if (current != null) current.sleepBehind(); }

    /** START_MS after callBehind: no call came of it, the page sleeps. One that still connects – on a bad connection the page asks
     *  longer than that (start-turn.ts START_ASK_MS) – keeps it seen until the call stands or is over (7.1.31). */
    private void noCallCame() {
        if (awake.waits(voiceLive)) keys.postDelayed(asleep, DotCall.START_MS);
        else sleepBehind();
    }

    /** What callBehind woke counts as out of sight again, unless the app came to the front meanwhile: a page that counts as
     *  seen marks what arrives in its open chat as read. A call it holds keeps it running. */
    private void sleepBehind() {
        keys.removeCallbacks(asleep);
        if (!awake.asleep() || web == null) return;
        if (stoppedAt >= 0) web.dispatchWindowVisibilityChanged(View.GONE);
        if (paused && !voiceLive) web.onPause();
    }

    @Override public void updateIdle(long request, boolean ready) { SelfUpdate.pageIdle(this, request, ready); }

    /** The Activity has really left the screen, not just lost focus to a dialog. Main thread only. */
    boolean updateIdleNow(long now) {
        return !isFinishing() && !isDestroyed() && UpdateIdle.quiet(stoppedAt, now) && !voiceLive && pairing == null && !parked && !FeedbackForm.shown()
                && pendingShare == null && (chrome == null || !chrome.updateBusy())
                && (setup ? PairScreens.updateIdle(this) : pageRests || pageUp && web != null && web.getProgress() == 100); // a page that rests holds no draft
    }

    boolean updateNeedsPage() { return !setup && !pageRests; }
    void askUpdateIdle(long request) { if (port != null) port.askUpdateIdle(request); }

    @Override protected void onStart() {
        stoppedAt = -1;
        super.onStart();
        if (myId != null) optional(() -> Start.hold(this, Start.PAGE, new LoadedCompanies(), MyIdNotice.at(getApplicationContext()))); // My ID, off: person/Start
    }
    @Override protected void onStop() { super.onStop(); stoppedAt = android.os.SystemClock.elapsedRealtime(); SelfUpdate.left(this); DotCall.PHONE.left(); if (myId != null && !isChangingConfigurations()) optional(() -> Start.let(Start.PAGE)); }

    /** The voice notice's End (KeepAlive): the page ends its voice; false without a page to ask. */
    boolean voiceStop() { return !isDestroyed() && port != null && port.voiceStop(); }

    // ------------------------------------------------------------------ Back and the lifecycle

    /** Back: the pairing levels walk back; a native screen returns to the app; the web UI goes back one layer; with none left the app goes to the background. */
    private void goBack() {
        if (updates != null && updates.back()) return;
        if (myId != null && myId.back()) return;
        if (port == null) { moveTaskToBack(true); return; } // the crash report's screen
        if (parked) { backParked(); return; }
        if (setup && PairScreens.back()) return;
        if (setup && WebViewScreen.on(content)) { moveTaskToBack(true); return; }
        PhoneConnection.Paired paired = companies.current();
        if (setup && paired != null && pairing == null) { open(paired); return; }
        if (setup) { moveTaskToBack(true); return; }
        web.evaluateJavascript("(function(){try{return window.autarkBack?window.autarkBack():false}catch(e){return false}})()",
                (value) -> { if (!"true".equals(value)) moveTaskToBack(true); });
    }

    /** The person closed the page's feedback form (NativePort 'feedback.closed'), or an older interface left its feedback page backwards (visited): the pairing parked behind it shows again. */
    @Override public void feedbackClosed() { if (parked && !setup && forgetting == null) unpark(); }

    /** Back while the pairing waits behind the page: the page's layers first; with none left the pairing shows again. The
     *  feedback form is such a layer and says itself that it closed (feedbackClosed). An older interface has a feedback page: a
     *  step in its history leaves it after this answer (visited → feedbackClosed), or it has left it by now. */
    private void backParked() {
        if (forgetting != null) return; // its Forget ends first (reopen)
        if (setup || !pageUp) { unpark(); return; } // the entrance screen, or a page still loading
        web.evaluateJavascript("(function(){try{var f=function(){return location.hash.indexOf('#/settings/feedback')===0},was=f();return !!window.autarkBack&&window.autarkBack()&&!(was&&!f())}catch(e){return false}})()",
                (value) -> { if (parked && !"true".equals(value)) unpark(); });
    }

    // API 33+ uses the OnBackInvokedDispatcher above; this callback covers Android 8–12.
    @SuppressLint("GestureBackNavigation") @SuppressWarnings("deprecation")
    @Override public void onBackPressed() { goBack(); }
    @Override protected void onResume() {
        super.onResume();
        optional(() -> UsageCount.resumed(this)); // owner 25.11.2026: the app in front is "in use" – the anonymous usage count (usage/UsageCount)
        optional(() -> FeedbackSend.resumed(this)); // a report the app's own form could not send yet
        if (port != null) screenMoved();
        if (port != null || viewless) resumed();
    }
    /** No WebView, and the app is in front: is there one now? The person comes back from the store or the settings, or Google Play was only replacing it. */
    private void lookAgain() {
        keys.removeCallbacks(look);
        if (paused) return;
        // the package first: with none, there() holds the main thread for a second (Android waits for one)
        if (WebView.getCurrentWebViewPackage() != null && WebViewScreen.there(this)) recreate(); else keys.postDelayed(look, 3000);
    }
    @Override public void onConfigurationChanged(android.content.res.Configuration now) { super.onConfigurationChanged(now); screenMoved(); }

    /** The app is in front: the person sees it, or on an agents' screen they do not – then their bubble, notices and rings go on as with the app closed. */
    private void inSight() {
        boolean seen = companies.screen() == null;
        optional(() -> { if (seen) com.teydralab.autark.android.phoneuse.UseService.appFront(true); else com.teydralab.autark.android.phoneuse.UseService.appFront(false); }); // the resting to-do button hides (DotDodge)
        AppNotices.resumed(seen);
        if (seen) optional(() -> AppNotices.clear(this, companies.currentId()));
        if (seen) FriendNotice.front(this, true);
    }

    private void resumed() {
        optional(this::keepLink);
        if (viewless) { paused = false; lookAgain(); return; }
        current = this;
        paused = false;
        OfferCode.again(alive());
        keys.removeCallbacks(asleep);
        awake.asleep(); // seen by the person from here
        inSight();
        optional(() -> CallSound.mend("back", false)); // a running call: the app the person was in may have taken its sound
        showIncomingCall();
        optional(this::offerFullScreenCalls);
        optional(() -> LeaveJob.front(this, true));
        optional(() -> LeaveLook.look(this, EVENTS));
        if (link != null) { link.connection.front(true); link.connection.check(); optional(() -> KeepAlive.start(this)); optional(() -> Hotword.follow(this)); } // "Hey Autark" holds the microphone again from the front (Android 14+)
        else forFriends();
        optional(this::others);
        for (CompanyLink one : CompanyLink.LINKS.all()) if (one != link) one.connection.check(); // the phone may have slept: each proves itself
        if (home != null) home.front(true);
        if (pageRests && !setup) openAgain();
        if (web != null && !setup) { web.onResume(); port.syncFront(true); }
        if (myId != null) myId.front();
        if (link != null && !setup && !atHome()) optional(() -> PhonePc.view(this, link.company));
        optional(() -> PhonePc.opened(this)); // was it on, it goes on; the app is in front, so Android lets it start
        optional(() -> SelfUpdate.resumed(this, updates::step));
        optional(() -> SelfUpdate.maybeShowConfirm(this));
        optional(() -> PhoneUseAsk.settle(this)); // phone use there and agreed: the request goes
        optional(() -> PhoneUseCard.moved(this)); // agreed in an app that had phone use inside: Autark Control is still to come
        if (companies.screen() == null) optional(() -> BatteryExempt.ask(this, preferences)); // phone use on, or agents on this phone: once, so the AI goes on behind a dark screen
        optional(() -> UpdateCheck.start(this, updates));
        // Owner 27.11.2026: a newer interface fetched file by file loads now, unless the page's voice is live (PhoneUi).
        if (!atHome()) optional(() -> { if (pageUp && !setup && !voiceLive && PhoneUi.store(this).reloadDue()) { pageUp = false; web.reload(); } PhoneUi.resumed(this); });
    }
    @Override protected void onPause() { if (myId != null) myId.away(); if (home != null) home.front(false); paused = true; if (port != null) port.syncFront(false); optional(() -> com.teydralab.autark.android.phoneuse.UseService.appFront(false)); if (link != null) link.connection.front(false); optional(() -> LeaveJob.front(this, false)); UsageCount.paused(); FeedbackSend.paused(); AppNotices.resumed(false); FriendNotice.front(this, false); CallNotice.appLeft(this); if (web != null) { if (!voiceLive) web.onPause(); CookieManager.getInstance().flush(); } super.onPause(); }
    @Override protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        // A second recreation during a wipe or on another display still carries only the person's place.
        boolean away = !started || companies.screen() != null;
        String place = away ? ownPlace : web == null || setup || atHome() ? null : placeNow();
        if (place != null) { out.putString("route", place); out.putString("company", away ? ownCompany : companies.currentId()); }
        out.putBoolean(PAGE, web != null && !setup && !atHome() && companies.screen() == null && !WebViewScreen.on(content));
        // Android may make the screen anew for the move itself: the code on the person's pairing screen goes with it, or their link that lies on an agents' until then
        String code = port == null ? null : companies.screen() == null ? ownCode() : late.back(SystemClock.elapsedRealtime());
        if (code != null) { out.putString(HELD, code); out.putLong(HELD_AT, System.currentTimeMillis()); out.putInt(HELD_IN, companies.size()); }
        if (home != null && companies != null && companies.screen() == null && companies.currentId() == null) out.putInt(STOOD, home.menu());
        if (pendingShare != null) { out.putString(SHARED, pendingShare.text); out.putInt(SHARED_FILES, pendingShare.files); out.putString(SHARED_IN, companies.currentId()); }
        Intent waits = arrivals.last();
        if (waits == null || waits.hasExtra(CallSession.EXTRA_ACCEPT)) return; // a call is over by the next start; while it rings, its notice stays
        boolean link = ConnectionAddress.fromLink(waits.getDataString()) != null;
        if (link && !moving && AgentScreen.sign(this) != null) return; // an agents' screen never pairs, and the next start may be on the person's
        out.putBoolean(MOVING, link && moving); // whose it is, the next one says after the same wait
        out.putParcelable(UNHANDLED, waits);
        out.putLong(SINCE, arrivals.since()); // a call to a chat that waited too long opens the chat alone (toPage)
        out.putBoolean(SENT, waits == sent);
        out.putBoolean(SHELLS, waits == shells);
    }
    @Override public boolean dispatchTouchEvent(android.view.MotionEvent event) {
        if (port != null) port.touched(event);
        if (myId != null) myId.touch(event);
        return super.dispatchTouchEvent(event);
    }

    @Override public boolean dispatchKeyEvent(KeyEvent event) {
        if (port != null) port.touched(event);
        int code = event.getKeyCode(), action = event.getAction();
        if ((code != KeyEvent.KEYCODE_VOLUME_UP && code != KeyEvent.KEYCODE_VOLUME_DOWN) || (action != KeyEvent.ACTION_DOWN && action != KeyEvent.ACTION_UP)) return super.dispatchKeyEvent(event);
        if (port == null) return super.dispatchKeyEvent(event); // the crash report's screen
        VolumePair.Step step = volume.key(code == KeyEvent.KEYCODE_VOLUME_UP ? VolumePair.UP : VolumePair.DOWN,
                action == KeyEvent.ACTION_DOWN, event.getRepeatCount(), event.getEventTime());
        volumeStep(step);
        return step.consumed || super.dispatchKeyEvent(event);
    }

    private FeedbackKeys.To feedbackTo() { return FeedbackKeys.to(setup, PairScreens.shown(this), pageUp, companyOpen()); }

    /** The pair went down, or was let go (which only the page needs: it ends its dictation). */
    private void feedbackKeys(boolean down) {
        if (atHome()) { if (down) feedbackFromHome(); return; }
        FeedbackKeys.To to = feedbackTo();
        if (to == FeedbackKeys.To.PAGE) port.feedback(down);
        else if (!down) return;
        else if (to == FeedbackKeys.To.WHEN_LOADED) port.openFeedback(null);
        else if (to == FeedbackKeys.To.BEHIND_PAIRING) feedbackWhilePairing();
        else feedbackNative();
    }

    /** What the keys came to: the volume Android would change now (a call's, else the media's), the feedback, the wait. */
    private void volumeStep(VolumePair.Step step) {
        if (step.volume != 0) {
            AudioManager audio = getSystemService(AudioManager.class);
            if (audio != null) audio.adjustSuggestedStreamVolume(step.volume > 0 ? AudioManager.ADJUST_RAISE : AudioManager.ADJUST_LOWER, AudioManager.USE_DEFAULT_STREAM_TYPE, AudioManager.FLAG_SHOW_UI);
        }
        if (step.feedback != 0 && port != null) feedbackKeys(step.feedback > 0);
        if (step.waitMs > 0) keys.postDelayed(() -> volumeStep(volume.expired(SystemClock.uptimeMillis())), step.waitMs);
    }

    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (!focused) volumeStep(volume.reset());
        else screenMoved();
        if (focused) optional(() -> SelfUpdate.maybeShowConfirm(this));
    }

    @Override protected void onDestroy() {
        if (current == this) current = null;
        keys.removeCallbacksAndMessages(null);
        if (pairing != null) { pairing.cancel(); pairing = null; } // a recreated activity shows the first level again, or the code that stood there (HELD)
        PhoneUseCard.close();
        OfferCode.gone(this); // the next screen shows it again
        FeedbackForm.close(this);
        PairScreens.stop();
        leaveHome();
        if (port != null) port.dispose();
        if (chrome != null) chrome.dispose();
        if (web != null) { content.removeAllViews(); web.destroy(); }
        if (companies != null && companies.screen() != null) MAIN.post(MainActivity::backBehind);
        super.onDestroy();
    }

    /** The app ended with an agents' screen: what follows the screen goes back to the company the person chose. */
    private static void backBehind() {
        if (current != null || forgetting != null || deleting != null || app == null) return;
        String chosen = CompanyLink.companies(app).currentId();
        if (link != null && !link.company.equals(chosen)) show(CompanyLink.LINKS.of(chosen));
        if (link == null) linkBehind(app);
    }

    private void offerFullScreenCalls() {
        if (!setup && link != null && companies.screen() == null && inFront()) CallPermission.offer(this, preferences);
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code == NativePort.DICTATION_PERMISSION && port != null) port.micPermissionResult();
        if (code == AppNotices.REQUEST_NOTIFICATIONS) optional(this::offerFullScreenCalls);
        if (myId != null && myId.permission(code, results)) return;
        if (!PairScreens.onPermissionResult(code, results) && chrome != null) chrome.permissionResult(code);
    }
    @Override protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (!PairScreens.onActivityResult(code, result, data) && chrome != null) chrome.activityResult(code, result, data);
    }
}
