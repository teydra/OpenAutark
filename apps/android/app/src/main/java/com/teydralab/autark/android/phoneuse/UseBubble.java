// Owns: the small opaque bubble at the screen's top edge while the AI uses the phone (an accessibility overlay: no
// extra permission, shown above every app). A pill of fixed width – the Autark mark, the line, then the cells on the
// right – and, under it, the AI's bigger buttons as bubbles of their own (owner 19.11.2026). Looks: active – "<agent> is
// using this phone" (or the AI's own short status line, phone.say) with Pause and ✕; paused by the person's Pause –
// "Paused · the phone is yours" with Continue and ✕; the AI's question (phone.say with ask or buttons) – its
// text, its small buttons in the row (SayChoices.row) and ✕, its bigger ones under the pill, answered once. The line
// takes up to three lines, so the pill grows downwards when the AI writes more; Pause and ✕ keep their place.
// Touches outside it reach the app as before and change nothing for the AI (owner 20.11.2026: the person keeps using
// the phone while the AI works; there is no touch-pause). For the AI's screenshot it is invisible for one
// frame (hideForShot), and while the AI's own gesture runs touches pass through it (passThrough: FLAG_NOT_TOUCHABLE),
// so the AI neither sees nor presses it. The person writes to the agent here too (owner 08.12.2026): a tap on a bubble
// makes the line's place the text field (under the AI's line when it wrote one), the words come through BubbleTyping,
// Enter or the arrow sends them to the exact run that holds the phone (the step's job, UseState.Run; none: no field), and the bubbles
// stack downward like a tiny chat (UseStack). While they type the bubble stays; a done meanwhile waits.
// When the PC says the AI's run is over (finished),
// Pause and ✕ go at once and the line says for EndSignal.SHOW_MS that the AI is done (EndSignal.line,
// task_wz8y4krs), touches passing through it; then it goes – a new step in between brings the active look back.
// While the person's own Moonwalk session is open (Session) it stays as a small talk: the session's line in the pill, their words
// under it, and what they write goes to the session. It is for talking (Stanislaus, 29.12.2026): a tap on it brings it back to listening
// where it does not, and never the keyboard; a long press on it, or a tap on their own words, writes.
// Never: stays after ✕ (it closes at once and says nothing), says done for another job or while asking, hides while
// paused, asking or typed into, lets the AI's own touch send, or treats the AI's text as anything but text.
package com.teydralab.autark.android.phoneuse;

import android.accessibilityservice.AccessibilityService;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.drawable.GradientDrawable;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import com.teydralab.autark.android.R;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;

final class UseBubble {
    /** What the person did with the bubble (called on the main thread). */
    interface Person {
        void pause();
        void resume();
        void end();
        /** Whether a line may be written now (the bubble's lock-screen rule). */
        boolean mayWrite();
        /** The person's line for the run `holder` the bubble showed when they opened the field. */
        void wrote(UseState.Run holder, String words);
        /** The bubble came, grew, shrank or went (main thread): the resting dot steps out of its way (TodoPlace.clearOf). */
        void moved();
    }

    /** The person's own open Moonwalk session (MoonSession): while it is there the bubble stays, shows their words and its line, and
     *  what they write goes to it. Main thread. */
    interface Session {
        String line();
        /** What they said or wrote this turn. */
        String heard();
        void wrote(String words);
        boolean hears();
        /** Listens again, though sound plays or another app has the microphone. */
        void again();
        void close();
    }

    private enum Look { ACTIVE, HELD, DONE }

    /** Without a step this long the AI is thinking or done elsewhere: the bubble says done and goes (the next step
     *  brings it back). */
    static final long HIDE_AFTER_MS = 2 * 60_000;
    /** After a frame was drawn, this long until it is on the screen (composited). */
    private static final long FRAME_MS = 32;
    /** The longest a step waits for the bubble to hide or let touches through. */
    private static final long WAIT_MS = 1_000;
    /** The light outline of the AI's answer choices under the pill. */
    private static final int BUTTON_OUTLINE = Color.argb(200, 255, 255, 255);
    private final UseService service;
    private final WindowManager windows;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Person person;
    private boolean aside;
    private final Runnable returnFromAside = () -> setAside(false);
    private final Runnable hide = () -> end(false);
    private final Runnable gone = this::remove;
    private float density;
    private LinearLayout view;

    /** Whether the AI's bubble is on the screen now (main thread): the to-do dot keeps its place then (DotDodge). */
    boolean showing() { return view != null; }

    /** task_244tjyzf (S9 B1: the pill lay over the bubble panel's lock-screen question and its "Off"): the screen y where this
     *  bubble ends, 0 while it is not there (main thread); before its first layout its top plus one pill's height. */
    int bottomOnScreen() {
        if (view == null || params == null) return 0;
        if (view.getHeight() <= 0) return params.y + Math.round(56 * view.getResources().getDisplayMetrics().density);
        int[] at = new int[2];
        view.getLocationOnScreen(at);
        return at[1] + view.getHeight();
    }

    /** The screen y where this bubble (its stack) begins, 0 while it is not there (main thread). */
    int topOnScreen() {
        if (view == null || params == null) return 0;
        int[] at = new int[2];
        view.getLocationOnScreen(at);
        return view.getHeight() <= 0 ? params.y : at[1];
    }
    private WindowManager.LayoutParams params;
    private LinearLayout header;
    private TextView line;
    private LinearLayout row;
    private TextView primary;
    private TextView close;
    private LinearLayout below;
    private Look look = Look.ACTIVE;
    private String by;
    private String said;
    private ImageView mark;
    /** The run that holds the phone, as the bubble shows it (the admitted step: link and job); null without a job. */
    private UseState.Run holder;
    private final UseStack stack = new UseStack();
    private BubbleTyping activity;
    private boolean hiddenForShot;
    private final BubbleCapture capture = new BubbleCapture();
    private EditText editor;
    private LinearLayout replyPill;
    private LinearLayout afterReply;
    private UseState.Run to;
    private String toName;
    private String draft = "";
    private int caret;
    /** A done that came while the person typed (its `confirmed`), held until they are through. */
    private Boolean endLater;
    private String question;
    private List<String> choices = Collections.emptyList();
    private Consumer<String> answer;
    private boolean shownBeforeQuestion;
    private final EndSignal endSignal = new EndSignal();
    /** The link to the PC whose AI uses the phone is gone (main thread). */
    private boolean lost;
    private static final String MOONWALK = "Moonwalk";
    /** So much of a long order is shown, its end. */
    private static final int HEARD_CHARS = 220;
    private Session session;
    /** The open field writes to the session, not to an agent's run. */
    private boolean toSession;

    UseBubble(UseService service, Person person) {
        this.service = service;
        this.windows = (WindowManager) service.getSystemService(AccessibilityService.WINDOW_SERVICE);
        this.person = person;
    }

    /** A real step establishes the owner; identity and loss travel together on the main queue. `run`: the holder the step was
     *  admitted with – the person's line goes to exactly it; one without a job gets no field. */
    void stepFrom(String agent, UseState.Run run, boolean sameJob) {
        String name = agent == null ? null : agent.replaceAll("\\s+", " ").trim();
        main.post(() -> {
            endSignal.stepStarted();
            by = name == null || name.isEmpty() ? null : name.length() > 40 ? name.substring(0, 40) : name;
            holder = run != null && run.job != null ? run : null;
            if (!sameJob) {
                said = null;
                if (!stack.typing()) stack.clear();
            }
            endLater = null;
            lost = false;
        });
    }

    /** The AI's status line (phone.say without ask; any thread): paired with a show in the same step. */
    void said(String text) { main.post(() -> { said = text; stack.ai(text, false); }); }

    /** Active, visible; it goes HIDE_AFTER_MS after the last call. */
    void active() { main.post(() -> { setAside(false); show(Look.ACTIVE); main.removeCallbacks(hide); main.postDelayed(hide, HIDE_AFTER_MS); }); }

    /** A phone.wait of the run that holds the phone reads (every second or so; main thread via post): the AI waits for the person,
     *  and the bubble is their only way to write to it, so it stays – each read renews HIDE_AFTER_MS – and comes back when the AI
     *  thought longer than that before it waited (UseState.holdForWait gave the run the bubble again after the PC's idle "done").
     *  An open question and the lock-screen step-aside are left as they are; Pause never gets here (UseState.read refuses it). */
    void waiting() {
        main.post(() -> {
            if (question != null) return;
            if (view == null || look == Look.DONE) show(Look.ACTIVE);
            rearm();
        });
    }

    /** Paused by the person's Pause: stays until Continue, ✓ or ✕. */
    void held() { main.post(() -> { setAside(false); show(Look.HELD); main.removeCallbacks(hide); }); }

    void close() { main.post(() -> { main.removeCallbacks(hide); if (session != null) rest(); else remove(); }); }

    /** The person's Moonwalk session opens, or ends with null: its job, its words and its bubble go together then. */
    void session(Session next) {
        main.post(() -> {
            if (next != null) {
                session = next;
                setAside(false);
                if (view == null || look == Look.DONE) { by = null; holder = null; said = null; }
                show(look == Look.HELD ? Look.HELD : Look.ACTIVE);
                if (holder == null) main.removeCallbacks(hide);
                return;
            }
            if (session == null) return;
            boolean mine = holder != null && MOONWALK.equals(by);
            session = null;
            if (toSession) { toSession = false; stack.clear(); draft = ""; caret = 0; BubbleTyping.end(host); }
            if (mine) person.end();
            else if (question == null && holder == null) remove();
            else { render(); rearm(); }
        });
    }

    /** Its words or its line changed. */
    void sessionChanged() { main.post(() -> { if (session != null) { ensure(); render(); } }); }

    /** The bubble is the session's now: no agent of the company has the phone or asks. */
    private boolean talking() {
        return session != null && question == null && !stack.typing() && look != Look.DONE && (by == null || MOONWALK.equals(by));
    }

    /** Their field stands open in their own session: ✕ still ends that one. */
    boolean writesToSession() { return session != null && toSession && stack.typing(); }

    /** The run is over, the session is not: the bubble goes on listening. */
    private void rest() {
        setAside(false);
        main.removeCallbacks(hide);
        main.removeCallbacks(gone);
        by = null;
        holder = null;
        said = null;
        lost = false;
        if (!stack.typing()) stack.clear();
        if (look == Look.DONE) leaveDone(Look.ACTIVE);
        look = Look.ACTIVE;
        ensure();
        render();
    }

    private void renderSession() {
        header.setVisibility(View.VISIBLE);
        mark.setVisibility(View.VISIBLE);
        plain(line);
        line.setMaxLines(10); // the answer stands here
        String button = look == Look.HELD ? "Continue" : holder != null ? "Pause" : null;
        line.setText(look == Look.HELD ? "Paused · the phone is yours" : lost && holder != null ? EndSignal.lost(by) : session.line());
        primary.setVisibility(button == null ? View.GONE : View.VISIBLE);
        primary.setText(button);
        close.setVisibility(View.VISIBLE);
        close.setContentDescription("End");
        String heard = session.heard();
        if (heard.length() > HEARD_CHARS) heard = "… " + heard.substring(heard.length() - HEARD_CHARS).trim();
        if (!heard.isEmpty()) below.addView(mine(heard), under());
        below.setVisibility(heard.isEmpty() ? View.GONE : View.VISIBLE);
    }

    /** What the person said or wrote: a bubble of its own at the right edge, like the AI's big buttons. */
    private TextView mine(String words) {
        int dp4 = Math.round(4 * density);
        TextView mine = text(12, false);
        mine.setText(words);
        mine.setPadding(dp4 * 3, dp4 * 2, dp4 * 3, dp4 * 2);
        mine.setBackground(pillBackground());
        mine.setOnClickListener((tap) -> startTyping());
        return mine;
    }

    /** A short lease: the next read renews it, and cancel, disconnect or a stalled read cannot hide the bubble indefinitely. */
    void stepAside(boolean hideNow) {
        main.post(() -> {
            if (question != null || look != Look.ACTIVE || view == null || stack.typing()) return;
            setAside(hideNow);
            if (hideNow) main.postDelayed(returnFromAside, 1800);
        });
    }

    private void setAside(boolean hidden) {
        main.removeCallbacks(returnFromAside);
        if (aside == hidden) return;
        aside = hidden;
        updateVisibility();
    }

    private void updateVisibility() {
        if (view != null) view.setVisibility(aside || hiddenForShot || service.dark() ? View.INVISIBLE : View.VISIBLE);
    }

    /** The phone looks dark now (DarkCover), or no more: a bubble that came after the cover would shine on it (main thread). */
    void darkened() { updateVisibility(); }

    /** UseState already checked the owner and ordered this before/after other UI transitions. */
    void linkLost(boolean gone) {
        main.post(() -> {
            if (lost == gone) return;
            lost = gone;
            if (gone && !stack.typing()) stack.clear(); // the pill says the link is gone, not an old chat
            if (look != Look.DONE) render(); // a later disconnect cannot retract confirmed completion
        });
    }

    /** The owning PC's run is over: show done, after any open question has closed. */
    void finished() { main.post(() -> end(true)); }

    /** Idle expiry hides the bar but cannot certify completion. */
    private void end(boolean confirmed) {
        if (look == Look.DONE && view != null) return; // already saying it
        if (stack.typing()) { // never under their fingers: typingOver ends it
            endLater = confirmed || Boolean.TRUE.equals(endLater);
            render();
            return;
        }
        EndSignal.Outcome outcome = endSignal.ending(question != null, view != null, confirmed);
        if (outcome == EndSignal.Outcome.IGNORE) return;
        if (session != null) { rest(); return; }
        setAside(false);
        said = null;
        stack.clear();
        main.removeCallbacks(hide);
        // The person's own Moonwalk job without a session here: its answer comes as a notification at this very place.
        if (outcome == EndSignal.Outcome.GONE || MOONWALK.equals(by)) { remove(); return; }
        look = Look.DONE;
        render();
        touchable(false);
        main.removeCallbacks(gone);
        main.postDelayed(gone, EndSignal.SHOW_MS);
    }

    /** The AI's question (any thread) with its buttons (SayChoices; empty: only ✕): `then` hears the tapped label – ✕
     *  for the ✕ cell – once, on the main thread. */
    void ask(String text, List<String> buttons, Consumer<String> then) {
        main.post(() -> {
            setAside(false);
            shownBeforeQuestion = view != null && look != Look.DONE;
            if (look == Look.DONE) leaveDone(Look.ACTIVE);
            question = text;
            choices = buttons;
            answer = then;
            stack.ai(text, true);
            ensure();
            main.removeCallbacks(hide);
            render();
        });
    }

    /** The question is over (answered, or no answer in time): back to the look before it – or gone when it came
     *  alone and was not answered with ✓ (`keep` false). */
    void askDone(boolean keep) {
        main.post(() -> {
            question = null;
            choices = Collections.emptyList();
            answer = null;
            stack.answered(false); // a question answered by writing already stands as plain words
            if (endSignal.questionClosed()) { end(true); return; }
            if (!keep && !shownBeforeQuestion && stack.empty() && session == null) { remove(); return; }
            render();
            if (look == Look.ACTIVE) { main.removeCallbacks(hide); main.postDelayed(hide, HIDE_AFTER_MS); }
        });
    }

    void prepareShot(ShotHide hide) {
        BubbleCapture.Shot shot = hide.shot;
        capture.begin(shot, stack.typing() || editor != null);
        hide.confirm(view, main, "bubble");
    }

    void finishShot(BubbleCapture.Shot shot) { capture.end(shot); }

    /** Invisible until showAfterShot (a step's thread, never the main one): returns once a frame without it reached the
     *  screen, at most WAIT_MS. */
    boolean hideForShot() throws InterruptedException {
        CountDownLatch hidden = new CountDownLatch(1);
        main.post(() -> {
            hiddenForShot = true;
            updateVisibility();
            if (view == null) { hidden.countDown(); return; }
            ShotHide.afterFrame(view, main, hidden::countDown); // the frame without it has reached the screen (ShotHide)
        });
        return hidden.await(WAIT_MS, TimeUnit.MILLISECONDS);
    }

    void showAfterShot() { main.post(() -> { hiddenForShot = false; updateVisibility(); }); }

    /** While the AI's own gesture runs, touches pass through the bubble (a step's thread; on: returns once applied). */
    void passThrough(boolean on) {
        CountDownLatch applied = new CountDownLatch(1);
        main.post(() -> {
            if (view == null || params == null) { applied.countDown(); return; }
            touchable(!on && look != Look.DONE); // the done line lets touches through anyway
            afterFrame(applied::countDown);
        });
        if (on) await(applied);
    }

    private void afterFrame(Runnable then) {
        if (view == null) { then.run(); return; }
        view.postOnAnimation(() -> main.postDelayed(then, FRAME_MS));
    }

    private static void await(CountDownLatch latch) {
        try { latch.await(WAIT_MS, TimeUnit.MILLISECONDS); } catch (InterruptedException stop) { Thread.currentThread().interrupt(); }
    }

    /** Touches on the bubble reach it (true) or pass through to the app below (false); main thread. */
    private void touchable(boolean on) {
        if (view == null || params == null) return;
        if (on) params.flags &= ~WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;
        else params.flags |= WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;
        if (activity != null) { host.resized(); return; }
        try { windows.updateViewLayout(view, params); } catch (RuntimeException removed) { /* removed meanwhile */ }
    }

    /** Out of the done look into `next` (a new step or question in its 2 s): the bubble stays and takes touches again. */
    private void leaveDone(Look next) {
        main.removeCallbacks(gone);
        look = next;
        touchable(true);
    }

    private void show(Look next) {
        if (look == Look.DONE) leaveDone(next);
        look = next;
        ensure();
        if (question != null) shownBeforeQuestion = true; // a newer status arrived underneath
        render();
    }

    /** The cells' texts for the look (or the question, which comes first). */
    private void render() {
        if (view == null) return;
        row.removeAllViews();
        below.removeAllViews();
        if (afterReply != null) afterReply.removeAllViews();
        // While the typing activity opens, keep status and question controls current without a field.
        boolean opening = stack.typing() && editor == null;
        if (talking()) { renderSession(); return; }
        if (look != Look.DONE && !stack.empty() && !opening) { renderChat(); return; }
        header.setVisibility(View.VISIBLE);
        mark.setVisibility(View.VISIBLE);
        plain(line);
        if (question != null) {
            line.setText(question);
            primary.setVisibility(View.GONE);
            close.setVisibility(View.VISIBLE);
            close.setContentDescription("Not now");
            for (String label : SayChoices.row(choices)) row.addView(choice(label, true), cell(LinearLayout.LayoutParams.WRAP_CONTENT));
            for (String label : SayChoices.below(choices)) below.addView(choice(label, false), under());
            below.setVisibility(below.getChildCount() > 0 ? View.VISIBLE : View.GONE);
            return;
        }
        below.setVisibility(View.GONE);
        if (look == Look.DONE) { // only the line: no Pause, no ✕
            line.setText(EndSignal.line(by));
            primary.setVisibility(View.GONE);
            close.setVisibility(View.GONE);
            return;
        }
        primary.setVisibility(View.VISIBLE);
        close.setVisibility(View.VISIBLE);
        close.setContentDescription("End");
        switch (look) {
            case HELD: set("Paused · the phone is yours", "Continue"); break;
            default: {
                String who = by == null ? "Autark" : by;
                if (lost) set(EndSignal.lost(by), "Pause"); // the link to the PC is gone: never "is using" then
                else set(said != null ? said : who + " is using this phone", "Pause");
            }
        }
    }

    /** The tiny chat (UseStack): its first bubble in the pill, the others under it. */
    private void renderChat() {
        List<UseStack.Bubble> bubbles = stack.bubbles();
        UseStack.Bubble first = bubbles.get(0);
        // A question can expire above the field. Move the surrounding lines, never the focused pill.
        if (replyPill != null) replyPill.setLayoutParams(pillSize(first.field()));
        header.setVisibility(first.field() ? View.GONE : View.VISIBLE);
        if (!first.field()) {
            mark.setVisibility(first.mine ? View.GONE : View.VISIBLE);
            boolean nobody = writesToSession() && holder == null && look != Look.HELD; // nobody to pause
            primary.setVisibility(first.asks || nobody ? View.GONE : View.VISIBLE);
            primary.setText(look != Look.HELD ? "Pause" : "Continue");
            close.setVisibility(View.VISIBLE);
            close.setContentDescription(first.asks ? "Not now" : "End");
            line.setText(first.text);
            if (first.asks) {
                for (String label : SayChoices.row(choices)) row.addView(choice(label, true), cell(LinearLayout.LayoutParams.WRAP_CONTENT));
                for (String label : SayChoices.below(choices)) below.addView(choice(label, false), under());
            }
        }
        LinearLayout target = first.field() ? afterReply : below;
        for (UseStack.Bubble one : bubbles.subList(1, bubbles.size())) {
            if (one.field()) {
                target = afterReply;
                continue;
            }
            if (one.mine) {
                target.addView(mine(one.text), under());
                continue;
            }
            LinearLayout bubble = pill();
            bubble.addView(mark(), markSize());
            TextView words = lineText();
            bubble.addView(words, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1));
            words.setText(one.text);
            if (one.asks) {
                for (String label : SayChoices.row(choices)) bubble.addView(choice(label, true), cell(LinearLayout.LayoutParams.WRAP_CONTENT));
                TextView no = cross();
                no.setContentDescription("Not now");
                no.setOnClickListener((tap) -> reply(SayChoices.NO));
                bubble.addView(no, cell(Math.round(36 * density)));
            }
            target.addView(bubble, pillSize(false));
            if (one.asks) for (String label : SayChoices.below(choices)) target.addView(choice(label, false), under());
        }
        below.setVisibility(below.getChildCount() > 0 ? View.VISIBLE : View.GONE);
    }

    private LinearLayout.LayoutParams pillSize(boolean first) {
        LinearLayout.LayoutParams size = cell(LinearLayout.LayoutParams.MATCH_PARENT);
        if (!first) size.topMargin = Math.round(4 * density);
        return size;
    }

    private ImageView sendArrow() {
        int dp = Math.round(7 * density);
        ImageView send = new ImageView(service);
        send.setImageResource(R.drawable.ic_todo_send);
        send.setContentDescription("Send");
        send.setScaleType(ImageView.ScaleType.CENTER_INSIDE);
        send.setPadding(dp, dp, dp, dp);
        send.setOnClickListener((tap) -> send());
        return send;
    }

    private LinearLayout.LayoutParams arrowSize() {
        return new LinearLayout.LayoutParams(Math.round(36 * density), Math.round(32 * density));
    }

    private void tapped() {
        if (!talking()) startTyping();
        else if (!session.hears() && !BubbleTyping.aiTouch()) session.again();
    }

    /** The person writes: the field comes, and the keyboard with it. */
    private void startTyping() {
        boolean moon = talking();
        if (view == null || look == Look.DONE || holder == null && !moon || stack.typing() || BubbleTyping.aiTouch() || !person.mayWrite()) return;
        toSession = moon;
        to = holder;
        toName = moon ? MOONWALK : by;
        setAside(false);
        capture.changed();
        stack.type(question != null ? question : moon ? session.line() : said, question != null);
        BubbleTyping.begin(service, host);
    }

    private final BubbleTyping.Panel host = new BubbleTyping.Panel() {
        @Override public TodoButton policy() { return service.todo(); }

        @Override public void attach(BubbleTyping window) {
            capture.changed();
            try { windows.removeViewImmediate(view); }
            catch (RuntimeException gone) { window.finish(); return; }
            activity = window;
            editor = window.editor();
            editor.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
            editor.setMaxLines(1);
            editor.setHorizontallyScrolling(true);
            editor.setImeOptions(editor.getImeOptions() | EditorInfo.IME_ACTION_SEND);
            editor.setHint(BubbleChat.destination(toName));
            editor.setHintTextColor(Color.argb(150, 255, 255, 255));
            editor.setTextColor(Color.WHITE);
            editor.setTextSize(12);
            editor.setText(draft);
            editor.setSelection(BubbleCaret.at(caret, editor.length()));
            editor.setOnEditorActionListener((v, action, event) -> {
                if (event == null || event.getAction() == KeyEvent.ACTION_DOWN) send();
                return true;
            });
            replyPill = pill();
            replyPill.addView(editor, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1));
            replyPill.addView(sendArrow(), arrowSize());
            view.addView(replyPill);
            afterReply = new LinearLayout(service);
            afterReply.setOrientation(LinearLayout.VERTICAL);
            view.addView(afterReply, cell(LinearLayout.LayoutParams.MATCH_PARENT));
            render();
            editor.requestFocus();
            window.show(view);
            resized();
            window.focusOnOpen(editor);
        }

        @Override public void resized() {
            int width = activity.room()[2]; // left, top, width, height: the left edge here made a field 0 wide, with no keyboard
            activity.place(params, Math.min(params.width, width));
        }

        @Override public void ended() {
            capture.changed();
            if (editor != null) {
                if (stack.typing()) {
                    draft = editor.getText().toString();
                    caret = editor.getSelectionEnd();
                }
                replyPill.removeView(editor);
                view.removeView(replyPill);
                view.removeView(afterReply);
                replyPill = null;
                afterReply = null;
                editor = null;
                activity = null;
                try { windows.addView(view, params); }
                catch (RuntimeException gone) { capture.bind(); view = null; params = null; }
            }
            if (stack.typing()) typingOver();
        }
    };

    /** Enter or the arrow. Send stays the person's: the AI's own touch does nothing. */
    private void send() {
        if (editor == null) return;
        if (!person.mayWrite()) { BubbleTyping.end(host); return; }
        String words = editor.getText().toString().trim();
        if (!stack.typing() || words.isEmpty() || BubbleTyping.aiTouch()) return;
        if (toSession) {
            Boolean ended = endLater;
            stack.clear();
            draft = "";
            caret = 0;
            endLater = null;
            BubbleTyping.end(host);
            if (ended != null) end(ended);
            render();
            if (session != null) session.wrote(words);
            return;
        }
        stack.sent(words);
        if (question != null) stack.answered(true);
        draft = "";
        endLater = null; // no "done" over the line that just went to this agent
        caret = 0;
        BubbleTyping.end(host);
        render();
        rearm();
        person.wrote(to, words);
    }

    /** The line did not go out (no room on the phone, or Autark refused it; a toast says which, main thread): its bubble
     *  goes and its words wait in the field for the next tap, ahead of anything typed since. */
    void notSent(String words) {
        if (view == null) return;
        stack.unsent(words);
        String now = editor == null ? draft : editor.getText().toString();
        String back = now.isEmpty() ? words : words + " " + now;
        int at = now.isEmpty() ? back.length() : (editor == null ? caret : editor.getSelectionEnd()) + back.length() - now.length();
        if (editor == null) { draft = back; caret = at; }
        else { editor.setText(back); editor.setSelection(BubbleCaret.at(at, editor.length())); }
        render();
    }

    /** The keyboard went with nothing sent: the field goes (its words wait for the next tap), a held done happens. */
    private void typingOver() {
        stack.closed();
        Boolean ended = endLater;
        endLater = null;
        render();
        if (ended != null) end(ended); else rearm();
    }

    private void rearm() {
        if (look != Look.ACTIVE || question != null) return;
        main.removeCallbacks(hide);
        main.postDelayed(hide, HIDE_AFTER_MS);
    }

    /** Whether the pill itself shows the AI's open question (its ✕ then answers it, and it has no Pause). */
    private boolean pillAsks() { return question != null && (stack.empty() || stack.bubbles().get(0).asks); }

    private void set(String text, String button) {
        line.setText(text);
        primary.setText(button);
    }

    /** One of the AI's buttons: in the row a bold cell, under the pill a bubble of its own (up to two lines). */
    private TextView choice(String label, boolean inRow) {
        int dp4 = Math.round(4 * density);
        TextView button = text(12, true);
        button.setText(label);
        button.setContentDescription(SayChoices.YES.equals(label) ? ("Yes") : label);
        button.setGravity(Gravity.CENTER);
        button.setMinWidth(dp4 * 9);
        if (inRow) button.setPadding(dp4 * 2, dp4 * 2, dp4 * 2, dp4 * 2);
        else {
            button.setMaxLines(2);
            button.setEllipsize(TextUtils.TruncateAt.END);
            button.setPadding(dp4 * 4, dp4 * 2, dp4 * 4, dp4 * 2);
            button.setBackground(buttonBackground()); // a button, not a line: the person's own typed line keeps the plain dark pill
        }
        button.setOnClickListener((tap) -> reply(label));
        return button;
    }

    private LinearLayout.LayoutParams cell(int width) {
        return new LinearLayout.LayoutParams(width, LinearLayout.LayoutParams.WRAP_CONTENT);
    }

    /** A bubble under the pill: as wide as its label, at the right edge (where the person's thumb is), 4 dp apart. */
    private LinearLayout.LayoutParams under() {
        LinearLayout.LayoutParams size = cell(LinearLayout.LayoutParams.WRAP_CONTENT);
        size.gravity = Gravity.END;
        size.topMargin = Math.round(4 * density);
        return size;
    }

    private void tapPrimary() {
        if (pillAsks()) return; // hidden while asking
        if (look == Look.HELD) person.resume(); else person.pause();
    }

    private void tapClose() {
        if (pillAsks()) { reply(SayChoices.NO); return; }
        if (talking() || writesToSession()) { session.close(); return; }
        person.end();
    }

    private void reply(String label) {
        Consumer<String> then = answer;
        answer = null;
        if (then != null) then.accept(label);
    }

    private GradientDrawable pillBackground() {
        GradientDrawable background = new GradientDrawable();
        background.setColor(Color.rgb(32, 36, 34));
        background.setCornerRadius(20 * density);
        return background;
    }

    /** The AI's answer choices under the pill: the pill's dark shape with a 1 dp light outline,
     *  so they read as buttons and never as something the person said (S9 check 09.12.2026). */
    private GradientDrawable buttonBackground() {
        GradientDrawable background = pillBackground();
        background.setStroke(Math.max(1, Math.round(density)), BUTTON_OUTLINE);
        return background;
    }

    private void ensure() {
        if (view != null) return;
        density = service.getResources().getDisplayMetrics().density;
        int dp4 = Math.round(4 * density);
        view = new LinearLayout(service);
        capture.bind(view::setAlpha);
        updateVisibility();
        view.setId(R.id.autark_ai_bar); // phone.ui_tree with bubble knows it by this
        view.setOrientation(LinearLayout.VERTICAL);
        LinearLayout pill = pill();
        header = pill;
        mark = mark();
        pill.addView(mark, markSize());
        line = lineText();
        pill.addView(line, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1));
        row = new LinearLayout(service);
        row.setOrientation(LinearLayout.HORIZONTAL);
        pill.addView(row, cell(LinearLayout.LayoutParams.WRAP_CONTENT));
        primary = text(12, true);
        primary.setGravity(Gravity.CENTER);
        primary.setPadding(0, dp4 * 2, 0, dp4 * 2);
        primary.setOnClickListener((tap) -> tapPrimary());
        pill.addView(primary, cell(dp4 * 16));
        close = cross();
        close.setOnClickListener((tap) -> tapClose());
        pill.addView(close, cell(dp4 * 9));
        view.addView(pill, cell(LinearLayout.LayoutParams.MATCH_PARENT));
        below = new LinearLayout(service);
        below.setOrientation(LinearLayout.VERTICAL);
        below.setVisibility(View.GONE);
        view.addView(below, cell(LinearLayout.LayoutParams.MATCH_PARENT));
        int width = Math.min(service.getResources().getDisplayMetrics().widthPixels - dp4 * 8, dp4 * 80); // ≤ 320 dp, 16 dp gutters
        params = new WindowManager.LayoutParams(width, WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
                        | WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
                PixelFormat.TRANSLUCENT);
        params.gravity = Gravity.TOP | Gravity.CENTER_HORIZONTAL;
        params.y = Math.round(36 * density);
        try { windows.addView(view, params); } catch (RuntimeException error) { capture.bind(); view = null; params = null; return; }
        // The stack grows and shrinks as the person and the AI write: the dot keeps out from under it every time.
        view.addOnLayoutChangeListener((v, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom) -> {
            if (top != oldTop || bottom != oldBottom) person.moved();
        });
        person.moved();
    }

    /** One bubble's frame: opaque (task_fcse84jh, S9: the app's text ran through "… is using this phone" and its Pause and
     *  ✕); a tap on it, outside its buttons, writes to the agent, or has the person's own session listen again (tapped). */
    private LinearLayout pill() {
        int dp4 = Math.round(4 * density);
        LinearLayout pill = new LinearLayout(service);
        pill.setOrientation(LinearLayout.HORIZONTAL);
        pill.setGravity(Gravity.CENTER_VERTICAL);
        pill.setPadding(dp4 * 3, 0, dp4, 0);
        pill.setBackground(pillBackground());
        pill.setOnClickListener((tap) -> tapped());
        pill.setOnLongClickListener((press) -> { startTyping(); return true; });
        return pill;
    }

    private ImageView mark() {
        ImageView mark = new ImageView(service);
        mark.setImageResource(R.drawable.ic_stat_autark);
        return mark;
    }

    private LinearLayout.LayoutParams markSize() {
        int dp4 = Math.round(4 * density);
        LinearLayout.LayoutParams size = new LinearLayout.LayoutParams(dp4 * 4, dp4 * 4);
        size.setMarginEnd(dp4 * 2);
        return size;
    }

    private TextView lineText() {
        int dp4 = Math.round(4 * density);
        TextView words = text(12, false);
        words.setPadding(0, dp4 * 2, dp4, dp4 * 2); // one line is as tall as the cells beside it
        plain(words);
        return words;
    }

    /** A line to read (not the field): up to three lines, so the bubble grows downwards when there is more. */
    private void plain(TextView words) {
        words.setHint(null);
        words.setOnTouchListener(null);
        words.setMaxLines(3);
        words.setEllipsize(TextUtils.TruncateAt.END);
    }

    private TextView cross() {
        int dp4 = Math.round(4 * density);
        TextView cross = text(13, true);
        cross.setText(SayChoices.NO);
        cross.setGravity(Gravity.CENTER);
        cross.setPadding(0, dp4 * 2, 0, dp4 * 2);
        return cross;
    }

    private TextView text(int size, boolean bold) {
        TextView text = new TextView(service);
        text.setTextColor(Color.WHITE);
        text.setTextSize(size);
        if (bold) text.setTypeface(text.getTypeface(), android.graphics.Typeface.BOLD);
        return text;
    }

    private void remove() {
        aside = false;
        main.removeCallbacks(returnFromAside);
        main.removeCallbacks(gone);
        if (look == Look.DONE) look = Look.ACTIVE; // the next showing starts fresh
        stack.clear();
        draft = "";
        endLater = null;
        caret = 0;
        BubbleTyping.end(host);
        if (view == null) return;
        try { windows.removeView(view); } catch (RuntimeException ignored) { /* already gone */ }
        capture.bind();
        view = null;
        params = null;
        person.moved(); // the dot may return to its place
    }
}
