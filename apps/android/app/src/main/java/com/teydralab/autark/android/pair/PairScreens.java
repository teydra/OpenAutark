// Owns: the native pairing levels (B-084 decision 3), also used for "Add a company": 1 "Connect to Autark" (icon, where
// the ID is, the one big "Enter ID" – the ID alone is enough (CEO 18.12.2026) –, below it "Scan QR code" and "Choose from
// gallery" (ChooseImage); a small "Feedback" at the top right opens the feedback form); after a Company ID "Who joins?": the accounts on this phone or "Create new account"; 2 the full-height scanner
// (ScanView) with "Choose from gallery" pinned below and a status overlay that never moves anything; 2b
// "Enter ID": the 9 digits grouped 3-3-3 with "Connect" enabled at 9 digits; – a link another app opened, or one pasted here,
// fills them in, and a line says so (OpenedLink); a join code is pasted here; one from outside, or a QR code's link, says all by itself
// and only asks "Join this company?" –; 3 the wait: the loader and a line, then the digits for any device of the company (JoinDigits),
// or, where an older device is asked alone, "Joining … Type this code on …" with the code large in a place of its own; 7,
// with such a device after nine digits: "Which code does your other device show?", where the person types its four
// digits (CodeCheck) and only then sees level 3's code. Light/dark from
// uiMode. Back walks the levels. Every way to a code (scan, picture, typing) ends in one callback; the pairing itself, its texts and what follows belong to
// MainActivity. Parked (feedback by the volume keys, 18.12.2026) the levels live on out of sight: the camera rests and the bar
// strips are the page's; a typed code stays and a running pairing still moves them on. Never: pairs, stores or sends anything.
package com.teydralab.autark.android.pair;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import com.teydralab.autark.android.AutarkLoader;
import com.teydralab.autark.android.ConnectionAddress;
import com.teydralab.autark.android.person.Parts;
import com.teydralab.autark.android.relay.CodeCheck;
import com.teydralab.autark.android.relay.CodeWords;
import com.teydralab.autark.android.relay.OpenedLink;
import com.teydralab.autark.android.relay.PhoneConnection;
import com.teydralab.autark.android.usage.UsageText;
import java.util.List;
import java.util.function.BiConsumer;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.Supplier;

public final class PairScreens {
    private static final int START = 1, SCAN = 2, CODE = 3, WAIT = 4, WHO = 5, NAME = 6, CHECK = 7;
    private static Activity activity;
    private static FrameLayout host;
    private static PairLook look;
    private static boolean cancelable, parked;
    private static int barTop, barBottom;
    private static Consumer<String> onCode;
    private static Runnable onCancel;
    private static BiConsumer<String, String> bars;
    private static BooleanSupplier usageOn;
    private static Consumer<Boolean> usageSet;
    private static Runnable feedback;
    private static Supplier<Again> again;
    private static Again tapped;
    /** What the start gets for "without a PC" in place of a typed ID. */
    public static final String OWN = "own";
    private static java.util.function.Function<Boolean, String> ownLabel;
    private static Runnable ownTap;
    private static int level, from;
    private static List<String> accounts;
    private static BiConsumer<String, Boolean> onAccount;
    private static String typed = "";
    /** The link that opened level 2b; it holds while the field still shows its nine digits. */
    private static OpenedLink opened = new OpenedLink(null);
    private static ScanView scan;
    private static ChooseImage gallery;
    private static TextView message, digits;
    private static EditText entered; // the field of the code level
    private static JoinDigits joins; // the digits of the pairing that runs
    /** A QR code's link or a join code from outside, while "Join this company?" asks or its wait is up. */
    private static String whole;

    private PairScreens() {}

    /**
     * Shows level 1 in host (or level 2b with codeOrNull filled in, one tap on Connect). onId gets what the person
     * scanned, picked or typed (PairTarget: a link's company key with the 9 digits of a Company ID or My ID, or the digits alone) – the screens then wait (level 3) – or null when the person
     * cancels that wait. cancelable: Back on level 1 leaves through onCancel (Add a company); otherwise back() returns false there.
     */
    public static void show(Activity a, FrameLayout into, String codeOrNull, boolean canCancel, Consumer<String> onId, Runnable cancel) {
        stop();
        activity = a; host = into; look = new PairLook(a); cancelable = canCancel; onCode = onId; onCancel = cancel;
        opened = new OpenedLink(codeOrNull);
        typed = codeOrNull == null ? "" : ConnectionAddress.digits(codeOrNull);
        if (codeOrNull != null && ConnectionAddress.whole(codeOrNull)) offered(codeOrNull); else if (codeOrNull != null) code(); else start();
    }

    /** Optional: paints the system bar strips (CSS colours top, bottom) for each level, e.g. SystemBars::apply. */
    public static void bars(BiConsumer<String, String> paint) { bars = paint; }

    /** Optional (owner 25.11.2026): the anonymous usage count's switch on level 1 (the phone's own; once paired it is also in Settings › General, NativePort.sendUsage) – its state and what a tap on it does; null shows no row. */
    public static void usage(BooleanSupplier on, Consumer<Boolean> set) { usageOn = on; usageSet = set; }

    /** Optional (CEO 18.12.2026: feedback also before there is a company): what "Feedback" at level 1's top right opens; null shows none. */
    public static void feedback(Runnable open) { feedback = open; }

    /** A company deleted from this phone that level 1 offers again: the pairing it had here, the time of the delete, and its name, icon (data URL, may be null) and the person's name (may be null). */
    public static final class Again {
        final PhoneConnection.Paired paired;
        final long at;
        final String name, icon, person;
        public Again(PhoneConnection.Paired paired, long at, String name, String icon, String person) { this.paired = paired; this.at = at; this.name = name; this.icon = icon; this.person = person; }
        String code() { return paired.company.companyPub + "#" + paired.company.companyId; }
    }

    /** Optional (CEO 23.12.2026): the deleted company level 1 shows above "Enter ID" while the phone is in none; null shows none. */
    public static void again(Supplier<Again> deleted) { again = deleted; }

    /** The deleted company whose "Add to this phone" just gave `code`, once; else null. */
    static Again tapped(String code) {
        Again one = tapped;
        tapped = null;
        return one != null && one.code().equals(code) ? one : null;
    }

    /** Optional (23.12.2026): the way in without a PC, last on level 1. `label` (is this "Add a company"?) says what it is called, null shows none; `tap` asks first, then calls alone(). */
    public static void own(java.util.function.Function<Boolean, String> label, Runnable tap) { ownLabel = label; ownTap = tap; }

    /** Main thread: the person said yes to it; the wait begins as after an ID. */
    public static void alone() { if (level == START && onCode != null) go(OWN); }

    /** No entered code, camera, open picture choice or outstanding pairing. */
    public static boolean updateIdle(Activity owner) {
        return owner == activity && level == START && !cancelable && typed.isEmpty() && (gallery == null || !gallery.busy());
    }

    /** Back: one level up; true when the screens took it. */
    public static boolean back() {
        if (activity == null) return false;
        if (level == SCAN || level == CODE) { start(); return true; }
        if (level == NAME && !accounts.isEmpty()) { who(); return true; }
        if (level == WAIT || level == WHO || level == NAME || level == CHECK) { cancelWait(); return true; }
        if (level == START && cancelable) { Runnable leave = onCancel; stop(); if (leave != null) leave.run(); return true; }
        return false;
    }

    /** The link that stands in the field, as it came (OpenedLink.link), or the 9 digits typed there, while the code level or its wait is up; else null. */
    public static String held(Activity owner) {
        if (owner != activity || !(level == CODE || level >= WAIT && from == CODE)) return null;
        if (whole != null) return whole;
        if (level == CODE && entered != null) try { return opened.link(ConnectionAddress.code(entered.getText().toString())); } catch (IllegalArgumentException half) { /* no whole code: what came with the link stays */ }
        return typed.isEmpty() ? null : opened.link(typed);
    }

    /** True while owner shows the levels (not parked). */
    public static boolean shown(Activity owner) { return owner == activity && !parked; }

    /** The caller takes the host off the screen for a while; everything on it stays as it is. */
    public static void park() {
        if (activity == null) return;
        parked = true;
        if (scan != null) scan.stop();
        keyboard().hideSoftInputFromWindow(host.getWindowToken(), 0);
    }

    /** The host is on the screen again. */
    public static void unpark() {
        if (activity == null) return;
        parked = false;
        if (bars != null) bars.accept(PairLook.css(barTop), PairLook.css(barBottom));
        if (scan != null) scan.start();
    }

    /** Leaves the screens: the camera and the photo thread end, nothing is kept. */
    public static void stop() {
        leaveCamera();
        accounts = null; onAccount = null;
        activity = null; host = null; look = null; onCode = null; onCancel = null; message = null; joins = null; whole = null; digits = null; entered = null; level = 0; parked = false;
    }

    /** Request 44 (camera); true when it was that. */
    public static boolean onPermissionResult(int code, int[] grants) {
        if (code == ScanView.CAMERA_REQUEST) {
            if (scan != null) scan.permission(grants != null && grants.length > 0 && grants[0] == PackageManager.PERMISSION_GRANTED);
            return true;
        }
        return false;
    }

    /** Request 46 (the system's photo picker); true when it was that. */
    public static boolean onActivityResult(int code, int result, Intent data) {
        if (code != ChooseImage.PICK_REQUEST) return false;
        if (gallery != null) gallery.result(result, data);
        return true;
    }

    /** The one status slot of the level shown: a line, never a code (joining). Any thread. */
    public static void status(String text) { say(text, ""); }

    private static void say(String text, String code) {
        Activity shown = activity;
        if (shown == null) return;
        shown.runOnUiThread(() -> {
            if (message == null) return;
            String value = text == null ? "" : text;
            message.setText(value);
            if (digits != null) digits.setText(CodeWords.spaced(code));
            if (level == SCAN) message.setVisibility(value.isEmpty() ? View.INVISIBLE : View.VISIBLE);
            // A refusal under the code field is hidden by the keyboard: put the keyboard away so it can be read.
            if (level == CODE && !value.isEmpty() && host != null) keyboard().hideSoftInputFromWindow(host.getWindowToken(), 0);
        });
    }

    /** The pairing did not work: back to the level the code came from, with the reason in its status slot. Any thread. */
    public static void failed(String reason) {
        Activity shown = activity;
        if (shown == null) return;
        shown.runOnUiThread(() -> {
            if (activity == null) return;
            joins = null;
            // Back on the code level with a reason: no keyboard, it would cover the reason (S9 density 640, rc2 29.11.2026).
            if (from == SCAN) scan(); else if (whole != null) offered(whole); else if (from == CODE) code(false); else start();
            status(reason);
        });
    }

    // ------------------------------------------------------------------ levels

    private static void start() {
        leaveCamera();
        level = START;
        joins = null; whole = null;
        LinearLayout page = look.column(look.bg);
        page.addView(look.topRow(cancelable ? look.back(look.ink, PairScreens::back) : null, feedback == null ? null : look.quiet("Feedback", look.muted, feedback)), PairLook.row(look.dp(48)));
        page.addView(new View(activity), PairLook.fill());
        page.addView(look.icon(), look.centred(96));
        page.addView(look.text("Connect to Autark", 26, look.ink, true), look.spaced(24, 0));
        page.addView(look.text(Parts.ON ? PairWords.help(!cancelable) : "Your own PC: My ID in the profile menu there – this phone then uses the same account. Another company: its Company ID (Team, +). Older versions show both in Settings › Devices.", 15, look.muted, false), look.spaced(8, 0));
        page.addView(new View(activity), PairLook.fill());
        if (usageOn != null && usageSet != null) page.addView(look.check(UsageText.TITLE, UsageText.SENTENCE, usageOn.getAsBoolean(), usageSet), look.spaced(8, 0));
        TextView status = slot();
        status.setMinHeight(look.dp(64)); // a picture chosen here may need the same explanation as in the scanner
        page.addView(status, PairLook.row(-2));
        Again deleted = cancelable || again == null ? null : again.get();
        if (deleted != null) deleted(page, deleted);
        page.addView(look.primary("Enter ID", PairScreens::code), PairLook.row(look.dp(56)));
        page.addView(look.quiet("Scan QR code", look.link, PairScreens::scan), look.spaced(8, 0));
        gallery = new ChooseImage(activity, PairScreens::picked);
        page.addView(look.quiet(ChooseImage.LABEL, look.link, gallery::choose), look.spaced(0, 0));
        String own = ownLabel == null ? null : ownLabel.apply(cancelable);
        if (own != null) page.addView(look.quiet(own, look.link, ownTap), look.spaced(8, 0));
        put(scrolling(page), look.bg, look.bg);
    }

    /** Icon, name and one button: the company comes back without an ID. */
    private static void deleted(LinearLayout page, Again one) {
        Bitmap picture = null;
        try {
            byte[] image = one.icon == null ? null : Base64.decode(one.icon.substring(one.icon.indexOf(',') + 1), Base64.DEFAULT);
            if (image != null) picture = BitmapFactory.decodeByteArray(image, 0, image.length);
        } catch (IllegalArgumentException unreadable) { /* the name alone */ }
        if (picture != null) {
            ImageView icon = new ImageView(activity);
            icon.setImageBitmap(picture);
            icon.setBackground(look.round(look.card, 10, 0));
            icon.setClipToOutline(true);
            page.addView(icon, look.centred(48));
        }
        page.addView(look.text(one.name, 18, look.ink, true), look.spaced(8, 0));
        page.addView(look.primary("Add to this phone", () -> { tapped = one; go(one.code()); }), look.spaced(8, 56));
        page.addView(new View(activity), PairLook.row(look.dp(16)));
    }

    private static void scan() {
        leaveCamera();
        level = SCAN;
        whole = null;
        LinearLayout page = look.column(PairLook.CAMERA);
        page.setPadding(0, 0, 0, 0);
        FrameLayout camera = new FrameLayout(activity);
        scan = new ScanView(activity, look, PairScreens::scanned);
        camera.addView(scan, new FrameLayout.LayoutParams(-1, -1));
        FrameLayout.LayoutParams backAt = new FrameLayout.LayoutParams(look.dp(48), look.dp(48), Gravity.TOP | Gravity.START);
        backAt.setMargins(look.dp(8), look.dp(8), 0, 0);
        camera.addView(look.back(0xFFFFFFFF, PairScreens::back), backAt);
        TextView hint = look.text(Parts.ON ? "Scan a Company ID or an older My ID" : "Point at the QR code of a Company ID or My ID", 15, 0xFFFFFFFF, true);
        FrameLayout.LayoutParams hintAt = new FrameLayout.LayoutParams(-1, look.dp(48), Gravity.TOP);
        hintAt.setMargins(look.dp(56), look.dp(8), look.dp(56), 0);
        camera.addView(hint, hintAt);
        TextView pill = slot();
        pill.setTextColor(0xFFFFFFFF);
        pill.setBackground(look.round(0xB3000000, 20, 0));
        pill.setPadding(look.dp(16), look.dp(10), look.dp(16), look.dp(10));
        pill.setVisibility(View.INVISIBLE);
        FrameLayout.LayoutParams pillAt = new FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        pillAt.setMargins(look.dp(16), 0, look.dp(16), look.dp(16));
        camera.addView(pill, pillAt);
        page.addView(camera, PairLook.fill());
        gallery = new ChooseImage(activity, PairScreens::picked);
        page.addView(gallery.bar(look), PairLook.row(ChooseImage.height(look)));
        put(page, PairLook.CAMERA, PairLook.CAMERA);
        if (!parked) scan.start();
    }

    private static void code() { code(true); }

    /** The code level; keyboard false when it comes back with a refusal to read – a tap on the field brings the keyboard. */
    private static void code(boolean keyboardUp) {
        leaveCamera();
        level = CODE;
        whole = null;
        LinearLayout page = look.column(look.bg);
        page.addView(look.topRow(look.back(look.ink, PairScreens::back), null), PairLook.row(look.dp(48)));
        page.addView(look.text("Enter ID", 26, look.ink, true), look.spaced(24, 0));
        page.addView(look.text(Parts.ON ? "Enter the 9 digits. " + PairWords.help(!cancelable) : "My ID from the profile menu or the Company ID under Team, +, on a device of the company. Older versions: Settings › Devices. Or a join code you were sent.", 15, look.muted, false), look.spaced(8, 0));
        TextView link = look.text(OpenedLink.LINE, 15, look.ink, true); // above the field: under it the keyboard would cover it
        link.setVisibility(opened.held() ? View.VISIBLE : View.GONE);
        page.addView(link, look.spaced(16, 0));
        EditText[] field = new EditText[1];
        TextView connect = look.primary("Connect", () -> typedId(field[0]));
        field[0] = CodeField.create(look, typed, connect, () -> typedId(field[0]), () -> {
            if (message != null) message.setText("");
            if (field[0] == null) return;
            opened.changed(field[0].getText().toString());
            if (!opened.held()) link.setVisibility(View.GONE);
        }, text -> pasted(text, field[0], link));
        entered = field[0];
        page.addView(field[0], look.spaced(24, 72));
        TextView status = slot();
        status.setMinHeight(look.dp(64)); // grows with the text: a fixed 64 dp cut the refusal after "accepting" on the S9 at density 640 (29.11.2026)
        page.addView(status, PairLook.row(-2));
        page.addView(new View(activity), PairLook.fill());
        page.addView(connect, PairLook.row(look.dp(56)));
        page.addView(look.quiet("Paste join code", look.link, () -> pasteJoinCode(field[0], link)), look.spaced(8, 0));
        put(scrolling(page), look.bg, look.bg);
        // With a refusal to read the field takes no focus: a focused field got the keyboard back after Home and return,
        // over the refusal from line 4 on (emulator, density 640, font 2.0, 30.11.2026) – the page holds the focus.
        View holder = keyboardUp ? field[0] : page;
        page.setDefaultFocusHighlightEnabled(false);
        holder.setFocusableInTouchMode(true);
        holder.requestFocus();
        if (keyboardUp) field[0].post(() -> { if (level == CODE) keyboard().showSoftInput(field[0], InputMethodManager.SHOW_IMPLICIT); });
        else field[0].post(() -> keyboard().hideSoftInputFromWindow(field[0].getWindowToken(), 0));
    }

    /** A join code is long and is sent, never read out: one tap takes it from the clipboard, with the words around it. */
    private static void pasteJoinCode(EditText field, View line) {
        ClipData copied = ((ClipboardManager) activity.getSystemService(Context.CLIPBOARD_SERVICE)).getPrimaryClip();
        CharSequence text = copied == null || copied.getItemCount() == 0 ? null : copied.getItemAt(0).coerceToText(activity);
        if (text == null || ConnectionAddress.scanned(ConnectionAddress.address(text.toString())) == null) {
            String damaged = text == null ? null : ConnectionAddress.incomplete(text.toString());
            status(damaged != null ? damaged : "No join code was copied. Copy the whole code you were sent (it begins with AJ1-), then tap here again.");
        } else pasted(text.toString(), field, line);
    }

    /** A QR code's link or a join code from outside: it says which company and device, so one tap is all it needs – but that one. */
    private static void offered(String code) {
        leaveCamera();
        level = CODE;
        whole = code; entered = null;
        LinearLayout page = look.column(look.bg);
        page.addView(look.topRow(look.back(look.ink, PairScreens::back), null), PairLook.row(look.dp(48)));
        page.addView(new View(activity), PairLook.fill());
        page.addView(look.icon(), look.centred(96));
        page.addView(look.text("Join this company?", 26, look.ink, true), look.spaced(24, 0));
        page.addView(look.text(PairWords.offered(code), 15, look.muted, false), look.spaced(8, 0));
        TextView status = slot();
        status.setTextColor(look.ink);
        page.addView(status, look.spaced(16, 0));
        page.addView(new View(activity), PairLook.fill());
        page.addView(look.primary("Connect", () -> go(code)), look.spaced(16, 56));
        put(scrolling(page), look.bg, look.bg);
    }

    /** A pair link or join code pasted here, alone or with the words of its message, counts like one another app opened (show); any other text empties the field. */
    private static void pasted(String text, EditText field, View line) {
        if (level != CODE || message == null) return;
        String address = ConnectionAddress.address(text), code = ConnectionAddress.scanned(address);
        if (code != null && ConnectionAddress.whole(code)) { offered(code); return; }
        opened = new OpenedLink(code);
        field.setText(code == null ? "" : ConnectionAddress.digits(code));
        field.setSelection(field.length());
        line.setVisibility(opened.held() ? View.VISIBLE : View.GONE);
        if (code == null) status(refusal(address, "Enter the 9-digit Company ID or My ID, or paste a whole join code."));
    }

    /** The code is a Company ID: which account joins? One already on this phone (name, false) or a new one (name, true). UI thread. */
    static void whoJoins(List<String> onThisPhone, BiConsumer<String, Boolean> answer) {
        if (activity == null || level != WAIT) return;
        accounts = onThisPhone; onAccount = answer;
        if (accounts.isEmpty()) name(); else who();
    }

    private static void who() {
        leaveCamera();
        level = WHO;
        LinearLayout page = look.column(look.bg);
        page.addView(look.topRow(look.back(look.ink, PairScreens::back), null), PairLook.row(look.dp(48)));
        page.addView(look.text("Who joins this company?", 26, look.ink, true), look.spaced(24, 0));
        page.addView(look.text("Someone in the company confirms it next.", 15, look.muted, false), look.spaced(8, 0));
        page.addView(new View(activity), PairLook.fill());
        for (String account : accounts) page.addView(look.primary(account, () -> joinAs(account, false)), look.spaced(12, 56));
        page.addView(look.quiet("Create new account", look.link, PairScreens::name), look.spaced(12, 0));
        put(scrolling(page), look.bg, look.bg);
    }

    private static void name() {
        leaveCamera();
        level = NAME;
        LinearLayout page = look.column(look.bg);
        page.addView(look.topRow(look.back(look.ink, PairScreens::back), null), PairLook.row(look.dp(48)));
        page.addView(look.text("Create new account", 26, look.ink, true), look.spaced(24, 0));
        page.addView(look.text("Your name in this company. Someone there confirms it next.", 15, look.muted, false), look.spaced(8, 0));
        EditText field = new EditText(activity);
        TextView go = look.primary("Join", () -> joinAs(field.getText().toString().trim(), true));
        // The company may have taken this phone in while its answer got lost: then the name is there, and only this says it is the same person.
        TextView known = look.quiet("I'm already in this company", look.link, () -> joinAs(field.getText().toString().trim(), false));
        PairLook.enable(go, false);
        PairLook.enable(known, false);
        field.setSingleLine(true);
        field.setInputType(android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_VARIATION_PERSON_NAME | android.text.InputType.TYPE_TEXT_FLAG_CAP_WORDS);
        field.setFilters(new android.text.InputFilter[] { new android.text.InputFilter.LengthFilter(80) });
        field.setSaveEnabled(false);
        field.setTextSize(20);
        field.setTextColor(look.ink);
        field.setHintTextColor(look.muted);
        field.setHint("Name");
        field.setGravity(Gravity.CENTER);
        field.setBackground(look.round(look.card, 16, look.line));
        field.setImeOptions(android.view.inputmethod.EditorInfo.IME_ACTION_GO);
        field.addTextChangedListener(new android.text.TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) {}
            @Override public void afterTextChanged(android.text.Editable text) { // digits alone are an ID, no name
                boolean named = text.codePoints().anyMatch(Character::isLetter);
                PairLook.enable(go, named);
                PairLook.enable(known, named);
            }
        });
        field.setOnEditorActionListener((view, action, event) -> { if (go.isEnabled()) go.performClick(); return true; });
        page.addView(field, look.spaced(24, 64));
        page.addView(new View(activity), PairLook.fill());
        page.addView(go, PairLook.row(look.dp(56)));
        page.addView(known, look.spaced(8, 0));
        put(scrolling(page), look.bg, look.bg);
        field.requestFocus();
        field.post(() -> { if (level == NAME) keyboard().showSoftInput(field, InputMethodManager.SHOW_IMPLICIT); });
    }

    private static void joinAs(String account, boolean created) {
        BiConsumer<String, Boolean> answer = onAccount;
        if (answer == null) return;
        onAccount = null;
        waiting();
        answer.accept(account, created);
    }

    /** Nine digits were typed and an older device answered: the person now types the four digits the other device shows; only then this phone shows them too. UI thread. */
    static void check(CodeCheck of) {
        if (activity == null || level != WAIT) return;
        if (joins != null) { joins("", (page) -> page.own(of)); return; } // the digits for the other devices stay in sight
        leaveCamera();
        level = CHECK;
        LinearLayout page = look.column(look.bg);
        page.addView(look.topRow(look.back(look.ink, PairScreens::back), null), PairLook.row(look.dp(48)));
        TextView title = look.text("Which code does your other device show?", 26, look.ink, true);
        page.addView(title, look.spaced(24, 0));
        page.addView(look.text("Type the 4 digits you see there. No code there? Then a different device answered: cancel.", 15, look.muted, false), look.spaced(8, 0));
        TextView status = slot(); // above the field: under it the keyboard would cover the words
        status.setTextColor(look.ink);
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        page.addView(status, look.spaced(16, 0));
        EditText[] field = new EditText[1];
        TextView next = look.primary("Continue", () -> typedDigits(of, field[0]));
        field[0] = CodeField.four(look, next, () -> typedDigits(of, field[0]), () -> { if (message != null) message.setText(""); });
        field[0].setId(View.generateViewId());
        title.setLabelFor(field[0].getId()); // TalkBack says the question with the field
        page.addView(field[0], look.spaced(8, 72));
        page.addView(new View(activity), PairLook.fill());
        page.addView(next, look.spaced(16, 56));
        page.addView(look.quiet("Cancel", look.link, PairScreens::cancelWait), look.spaced(8, 0));
        put(scrolling(page), look.bg, look.bg);
        field[0].requestFocus();
        field[0].post(() -> { if (level == CHECK && !parked) keyboard().showSoftInput(field[0], InputMethodManager.SHOW_IMPLICIT); });
    }

    private static void typedDigits(CodeCheck check, EditText field) {
        CodeCheck.Answer answer = check.type(field.getText().toString());
        if (level != CHECK) return; // joining() was faster
        if (answer == CodeCheck.Answer.SAME) { waiting(); return; } // joining() follows
        field.setText("");
        if (answer == CodeCheck.Answer.AGAIN) { status(CodeCheck.AGAIN); return; }
        field.setEnabled(false); // failed() follows with the reason
        if (check.failed()) status(CodeCheck.ENDED);
    }

    /** What the wait says, and the code the person types on the other device, each in its own place. Any thread. */
    static void joining(String line, String code) {
        Activity shown = activity;
        if (shown == null) return;
        shown.runOnUiThread(() -> {
            if (activity == null || level != WAIT && level != CHECK) return;
            if (level == CHECK || message == null) waiting(); // message: JoinDigits' page has none
            say(line, code);
        });
    }

    /** The digits of the pairing that runs (JoinDigits), on the screen from now on; `number`: the Company ID, "" without one. UI thread. */
    static void joins(String number, Consumer<JoinDigits> change) {
        if (activity == null || level != WAIT && level != CHECK) return;
        boolean stands = joins != null && level == WAIT && message == null;
        if (joins == null) joins = new JoinDigits(look, number, PairScreens::cancelWait);
        change.accept(joins);
        if (stands) return;
        leaveCamera();
        level = WAIT;
        if (joins.page.getParent() != null) ((android.view.ViewGroup) joins.page.getParent()).removeView(joins.page);
        put(scrolling(joins.page), look.bg, look.bg);
    }

    /** What an older device asks for beside the digits; null: it is over there, and the digits stand alone again. UI thread. */
    static void older(String eight) { if (joins != null) joins("", (page) -> page.older(eight)); }

    private static void waiting() {
        leaveCamera();
        level = WAIT;
        LinearLayout page = look.column(look.bg);
        page.addView(look.topRow(null, null), PairLook.row(look.dp(48)));
        page.addView(new View(activity), PairLook.fill());
        page.addView(new AutarkLoader(activity, look.ink), look.centred(72));
        TextView line = look.text("Connecting…", 18, look.ink, true);
        line.setMaxLines(3); // "Joining <company> as <person>'s device. Accept …"
        page.addView(line, look.spaced(24, 84));
        digits = look.text("", 44, look.ink, true);
        digits.setLetterSpacing(0.1f);
        digits.setMaxLines(1); // eight digits fit a narrow phone with large type, too
        digits.setAutoSizeTextTypeUniformWithConfiguration(20, 44, 1, android.util.TypedValue.COMPLEX_UNIT_SP);
        page.addView(digits, look.spaced(8, 64));
        message = line;
        page.addView(new View(activity), PairLook.fill());
        page.addView(look.quiet("Cancel", look.link, PairScreens::cancelWait), look.spaced(8, 0));
        put(page, look.bg, look.bg);
    }

    // ------------------------------------------------------------------ what the levels do

    private static String refusal(String text, String other) {
        return Parts.ON ? PairWords.refusal(text, !cancelable, other) : ConnectionAddress.refused(text, other);
    }

    private static boolean scanned(String text) {
        String id = ConnectionAddress.scanned(text);
        if (id == null) {
            String why = refusal(text, "This QR code is not an Autark pairing code.");
            // ScanView calls on the UI thread for every frame. Compare the sentence, never keep the code.
            if (message != null && !why.contentEquals(message.getText())) status(why);
            return false;
        }
        go(id);
        return true;
    }

    private static void picked(String text) {
        String id = text == null ? null : ConnectionAddress.scanned(text);
        if (id == null) { status(text == null ? "No QR code found in this picture." : refusal(text, "This picture's QR code is not an Autark pairing code.")); return; }
        go(id);
    }

    private static void typedId(EditText field) {
        String id;
        try { id = ConnectionAddress.code(field.getText().toString()); } catch (IllegalArgumentException wrong) { status(refusal(field.getText().toString(), wrong.getMessage())); return; }
        keyboard().hideSoftInputFromWindow(field.getWindowToken(), 0);
        typed = id;
        go(opened.go(id));
    }

    private static void go(String id) {
        from = level;
        joins = null;
        Consumer<String> target = onCode;
        waiting();
        if (target != null) target.accept(id);
    }

    private static void cancelWait() {
        Consumer<String> target = onCode;
        start();
        if (target != null) target.accept(null);
    }

    // ------------------------------------------------------------------ parts

    private static void put(View page, int top, int bottom) {
        host.removeAllViews();
        host.addView(page, new FrameLayout.LayoutParams(-1, -1));
        barTop = top; barBottom = bottom;
        if (bars != null && !parked) bars.accept(PairLook.css(top), PairLook.css(bottom));
    }

    /**
     * The first level on a scroll view (29.11.2026, S9 with a large display size): the usage-count sentence is long, and on a small or
     * zoomed screen the column was taller than the screen and pushed "Scan QR code" out of reach. fillViewport keeps the roomy
     * look (the spacers share the free height) while the page fits and lets it scroll when it does not.
     */
    private static ScrollView scrolling(LinearLayout page) {
        ScrollView scroll = new ScrollView(activity);
        scroll.setFillViewport(true);
        scroll.setVerticalScrollBarEnabled(false);
        scroll.addView(page, new FrameLayout.LayoutParams(-1, -2));
        return scroll;
    }

    private static void leaveCamera() {
        if (scan != null) { scan.stop(); scan = null; }
        if (gallery != null) { gallery.stop(); gallery = null; }
        if (host != null && (level == CODE || level == NAME || level == CHECK)) keyboard().hideSoftInputFromWindow(host.getWindowToken(), 0);
        message = null; digits = null;
    }

    private static InputMethodManager keyboard() { return (InputMethodManager) activity.getSystemService(Context.INPUT_METHOD_SERVICE); }

    /** The level's status line: two lines high, empty until something is said. */
    private static TextView slot() {
        message = look.text("", 14, look.muted, false);
        message.setMaxLines(8); // a refusal is read whole: four lines at 14 sp on the S9 at density 640, more with large fonts (29.11.2026)
        return message;
    }
}
