// Owns: the shell's wiring for the 16.11.2026 feedback round, read from the sources (the parts need Android to run):
// the old company's link closes off the main thread with its entrance freed first (the S23 crash), the connection
// notice is fixed and never re-posted, every notification carries the Autark mark, the camera capture and its files,
// the page's 'shot'/'refused'/'crash' messages, the user agent's device group, the volume pair
// (VolumePair in dispatchKeyEvent, the page's 'feedback') and, owner 27.11.2026, the interface in the APK (assets/ui)
// with the entrance screen as the only native screen left besides pairing.
// Never: a device test (the screen, the camera, the notices are checked on a phone).
package com.teydralab.autark.android;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.HashMap;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

public final class ShellWiringTest {
    private static int assertions;

    public static void main(String[] args) throws Exception {
        String link = source("CompanyLink.java");
        int stop = link.indexOf("void stop(Context context)");
        check(stop > 0 && link.indexOf("connection.closeEntrance();", stop) > stop
                && link.indexOf("new Thread(", stop) > link.indexOf("connection.closeEntrance();", stop), "the entrance frees at once, the sockets close on a thread");
        check(link.contains("try { use.stop(); connection.stop(); }"), "the phone-use socket and the connection close on that thread");
        check(!link.contains("KeepAlive."), "the link no longer writes the notice");
        String keep = source("KeepAlive.java");
        check(!keep.contains("static void update("), "the notice has no changing line");
        check(keep.contains("if (running) return;"), "start() does nothing while the service runs (a swiped notice stays away)");
        check(keep.contains("VISIBILITY_SECRET") && keep.contains("\"Background connection\"") && keep.contains("CHANNEL = \"background\""), "quiet, off the lock screen, same channel id");
        check(keep.contains("ACTION_CHANNEL_NOTIFICATION_SETTINGS") && keep.contains("EXTRA_CHANNEL_ID, CHANNEL"), "a tap opens the channel's settings so the notice can be hidden (19.11.)");
        // Two notifications with one number replace each other. 4108 alone stands twice: the Lite app's request and the full app's question.
        Pattern number = Pattern.compile("\\b(?:ID|NOTICE)(?:_[A-Z]+)? = (4\\d{3})\\b");
        Map<String, String> numbers = new HashMap<>();
        try (Stream<Path> files = Files.walk(Paths.get(System.getProperty("autark.android"), "app/src"))) {
            for (Path file : (Iterable<Path>) files.filter(p -> p.toString().endsWith(".java"))::iterator) {
                String text = new String(Files.readAllBytes(file), StandardCharsets.UTF_8);
                check(!text.replaceAll("//[^\\n]*", "").contains("FLAG_SECURE") && !text.contains(".setSecure(true)"), "Android may take the person's screenshot: " + file.getFileName());
                check(!text.contains("android.R.drawable"), "no system icon on a notification: " + file.getFileName());
                for (Matcher found = number.matcher(text); found.find();) {
                    String other = numbers.put(found.group(1), String.valueOf(file.getFileName()));
                    check(other == null || "4108".equals(found.group(1)), "notification " + found.group(1) + " belongs to one place: " + other + " and " + file.getFileName());
                }
                if (text.contains("new Notification.Builder(")) check(text.contains("AppNotices.branded(") || text.contains("branded(new"), "branded: " + file.getFileName());
            }
        }
        String res = new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "app/src/main/res/drawable/ic_stat_autark.xml")), StandardCharsets.UTF_8);
        check(res.contains("#FFFFFFFF") && !res.contains("#FF4F00"), "the status icon is one white shape");
        String launcher = new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "app/src/main/res/mipmap-anydpi-v26/autark_launcher.xml")), StandardCharsets.UTF_8);
        check(launcher.contains("<monochrome>") && launcher.contains("@drawable/ic_stat_autark"), "themed icons get the mark");
        String manifest = new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "app/src/main/AndroidManifest.xml")), StandardCharsets.UTF_8);
        check(manifest.contains("android:name=\".CaptureFiles\"") && manifest.contains("${applicationId}.capture\"\n            android:exported=\"false\" android:grantUriPermissions=\"true\""), "the capture provider is private with per-file grants");
        String chrome = source("PhoneChrome.java");
        check(chrome.contains("params.isCaptureEnabled()") && chrome.contains("Manifest.permission.CAMERA }, CAMERA_REQUEST"), "capture asks for the camera first");
        check(chrome.contains("MediaStore.ACTION_VIDEO_CAPTURE : MediaStore.ACTION_IMAGE_CAPTURE") && chrome.contains("MediaStore.EXTRA_OUTPUT, out"), "photo or video into a CaptureFiles file");
        String capture = source("CaptureFiles.java");
        check(capture.contains("name.matches(\"capture-\\\\d+\\\\.(jpg|mp4|png)\")"), "only capture names, never a path");
        // 25.12.2026 (task 11.1.21): the page's browser never reads a picked file whose date moved after it got the address.
        String picked = source("PickedFiles.java");
        check(manifest.contains("android:name=\".PickedFiles\"") && !manifest.substring(manifest.indexOf("android:name=\".PickedFiles\""), manifest.indexOf("/>", manifest.indexOf("android:name=\".PickedFiles\""))).contains("exported=\"true\""), "the provider of the picked copies is private");
        check(chrome.indexOf("PickedFiles.keep(activity, chosen") > 0 && chrome.indexOf("PickedFiles.keep(activity, chosen") < chrome.indexOf("callback.onReceiveValue(kept)")
                && !chrome.contains("onReceiveValue(shared)") && !chrome.contains("onReceiveValue(readable"), "picked and shared files are copied before the page gets an address");
        check(picked.contains("parts.get(0).matches(\"\\\\d+-\\\\d+\")") && picked.contains("!\"r\".equals(mode)") && picked.contains("\"data\""), "the copies: only their own folders, read only, never a path from a name");
        check(picked.indexOf("if (copied < size) throw") > 0 && picked.indexOf("if (copied < size) throw") < picked.indexOf("return new Uri.Builder()"), "a copy that ended early is never handed to the page as the whole file");
        String port = source("NativePort.java");
        check(port.contains("case \"refused\": listener.refused(); break;") && port.contains("case \"shot\": shot(); break;"), "the page's refused and shot");
        // 21.12.2026 (task 2.1.75): a 0.3.71/0.3.72 PC answered the phone's "Count my use anonymously" off with on:true, carried:true,
        // and the phone took it. The switch is the phone's own now: carried is dropped unanswered, only the person's tap (set) changes it.
        int usageAt = port.indexOf("case \"usage\":");
        String usageCase = usageAt < 0 ? "" : port.substring(usageAt, port.indexOf("break;", port.indexOf("sendUsage();", usageAt)));
        check(usageCase.contains("if (in.optBoolean(\"carried\")) break;") && usageCase.indexOf("carried") < usageCase.indexOf("UsageCount.set(")
                && usageCase.contains("if (in.has(\"on\") && in.optBoolean(\"set\")) UsageCount.set(activity, in.optBoolean(\"on\"));")
                && !port.contains("UsageCount.adopt") && !port.contains("UsageCount.pending"), "a PC never hands the phone its usage switch; only the person's tap sets it");
        check(port.contains(".put(\"own\", true).put(\"title\", UsageText.TITLE).put(\"text\", UsageText.SENTENCE)") && !port.contains(".put(\"pending\""), "the phone tells the page its switch is its own, with its words, for Settings › General");
        check(!source("usage/UsageText.java").contains("all your devices"), "the switch's words claim no reach beyond this phone");
        check(!port.contains(".put(\"save\", true)") && !port.contains("case \"save\":") && port.contains("case \"download\": downloads.chunk("), "identity-sync P8: the page reads a stored file over the link and hands its bytes over; the app fetches nothing of its own");
        // Review of #67, point 7 (what 0.3.28 left of it): each start removes the cache parts a process left that ended mid-download, off the main thread.
        String opened = source("MainActivity.java"), downloads = source("PhoneDownloads.java");
        int appStart = opened.indexOf("private void start(Bundle state)");
        check(appStart > 0 && opened.indexOf("optional(() -> PhoneDownloads.sweep(this));", appStart) > appStart && opened.indexOf("optional(() -> PhoneDownloads.sweep(this));", appStart) < opened.indexOf("createWebView();", appStart)
                && downloads.contains("DISK.execute(() -> {") && downloads.contains("PartFiles.sweepOnce(cache, System.currentTimeMillis())"), "the start sweeps old cache parts off the main thread");
        check(downloads.indexOf("PartFiles.sweepOnce(activity.getCacheDir()") > 0 && downloads.indexOf("PartFiles.sweepOnce(activity.getCacheDir()") < downloads.indexOf("File.createTempFile(\"download\"")
                && downloads.contains("PartFiles.begin(part);") && downloads.contains("PartFiles.end(part);") && downloads.contains("PartFiles.end(done);"), "the first download of a process sweeps before it creates a part; a running part is registered until it ends");
        // 24.12.2026: captures, bubble files and parts of shared files went only when the same thing was used again; now once after
        // the start too, away from the main thread – and nothing of the running process ever goes (it may wait in a draft).
        String tidying = between(opened, "private static void tidy(Context app)", "\n    }\n");
        check(opened.indexOf("optional(() -> tidy(app));", appStart) > appStart && opened.indexOf("optional(() -> tidy(app));", appStart) < opened.indexOf("createWebView();", appStart)
                && tidying.contains("if (tidied) return;") && tidying.contains("new Thread(") && tidying.contains("TIDY_AFTER_MS")
                && tidying.contains("CaptureFiles.sweep(app)") && tidying.contains("BubblePick.sweep(app)") && tidying.contains("SharedFiles.sweep(app)"), "the start clears old leftovers late and off the main thread");
        String pick = source("phoneuse/BubblePick.java"), shared = source("phoneuse/SharedFiles.java");
        for (String keeper : new String[] { capture, pick, shared })
            check(keeper.contains("static final OldFiles OLD = new OldFiles(") && keeper.contains("OLD.once(") && !keeper.contains("lastModified()") && !keeper.contains("getLastModifiedTime("), "old files go by OldFiles alone, once per process");
        check(capture.indexOf("sweep(context);") > 0 && capture.indexOf("sweep(context);") < capture.indexOf("file.createNewFile()")
                && pick.indexOf("sweep(context);") > 0 && pick.indexOf("sweep(context);") < pick.indexOf("file.createNewFile()"), "and before the process' first own file");
        // 18.12.2026: a saved file opens from the page, read by the app Android picks and by no other.
        check(port.contains("case \"open\": openSaved(text(in, \"file\"), in.optBoolean(\"share\")); break;") && port.contains("\"saved\", \"name\", name, \"file\", file"), "'saved' names the page's file, 'open' takes it");
        check(downloads.contains("Intent.ACTION_VIEW).setDataAndType(kept.uri, type)") && downloads.contains("Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK") && !downloads.contains("Uri.fromFile(")
                && !downloads.contains("grantUriPermission(") && downloads.contains("No app on this phone can open this file."), "one read grant with the intent, a plain line when no app takes the file");
        check(manifest.contains("${applicationId}.saved\"\n            android:exported=\"false\" android:grantUriPermissions=\"true\""), "the saved files' provider is private with per-file grants");
        check(source("SavedFiles.java").contains("!name.equals(PhoneDownloads.clean(name))") && source("SavedFiles.java").contains("!\"r\".equals(mode)"), "only a plain name, read only");
        check(port.contains("PixelCopy.request(window, full,") && port.contains("compress(Bitmap.CompressFormat.JPEG, 85,") && port.contains("SHOT_SIDE = 1600"), "the window picture as agreed");
        check(port.contains("message(\"crash\", \"text\", crash)") && port.contains("CrashReport.clear(activity)"), "a reported crash goes to the page once, then its file");
        String main = source("MainActivity.java");
        Path hosts = Paths.get(System.getProperty("autark.android"), "app/src/site/java/com/teydralab/autark/android/phonepc");
        String service = new String(Files.readAllBytes(hosts.resolve("PhonePcService.java")), StandardCharsets.UTF_8);
        String host = new String(Files.readAllBytes(hosts.resolve("PhonePc.java")), StandardCharsets.UTF_8);
        check(service.contains("setContentIntent(open(context, pc))") && service.contains("setContentIntent(open(c, pc))")
                && service.contains("setAction(PhoneRoutes.OPEN_HOST)") && service.contains("putExtra(PhonePc.HOST, pc.id)")
                && service.contains("getActivity(context, pc.id, OwnIntent.mark(context, tap)"), "running and failed notices each open their own host, distinct from the service summary");
        check(host.contains("PhonePcService.open(c, p);") && host.contains("if (!p.visible(c)) return null;") && host.contains("of(c, company) == p"),
                "renew the single-use tap and resolve only the host's currently listed company");
        check(main.contains("hostNotice(initial, true)") && main.indexOf("hostNotice(initial, true)") < main.indexOf("if (paired != null) open(paired);")
                && main.contains("if (hostNotice(intent, false)) return true;") && main.contains("!PhoneRoutes.OPEN_HOST.equals(intent.getAction()) || !OwnIntent.take(this, intent)")
                && main.contains("company == null || companies.screen() != null") && main.contains("if (starting) companies.setCurrent(company);"),
                "a native tap selects its company on the person's screen, on warm and cold starts");
        check(main.contains("port.crash(crash)") && main.contains("@Override public void refused() { if (link != null) link.refused(); }"), "the activity wires Report and refused");
        // 2.1.145: a task's old pair link is not followed again when Android starts the task anew (after an update)
        check(main.contains("boolean followed = linked != null && ConnectionAddress.follows(intent == sent, getTaskId(), preferences.getInt(LINK_TASK, -1), companies.size() > 0, ConnectionAddress.lies(preferences.getString(LINKS_LIE, \"\"), getTaskId(), linked));") && main.contains("        if (followed) follow(linked);")
                && main.contains("CompanyLink.waitingLink(this).clear();\n        preferences.edit().putInt(LINK_TASK, getTaskId()).putString(LINKS_LIE, ConnectionAddress.taken(preferences.getString(LINKS_LIE, \"\"), code)).apply();\n        if (companies.currentId() != null) showPair(code, true); else showStart(code);")
                && main.contains("        sent = intent;\n        arrivals.came(intent, SystemClock.elapsedRealtime());"), "a pair link is followed once per task, one just opened always");
        // 24.12.2026: an agent that takes the app to its screen neither loses the person's pairing screen nor leaves a link of its own on theirs
        check(main.contains("String code = ownCode();\n            if (code != null) CompanyLink.waitingLink(this).keep(code, System.currentTimeMillis());")
                && main.indexOf("String code = ownCode();") < main.indexOf("companies.screen(sign);\n        if (pairing != null)"), "the person's pairing screen waits for them before the app moves");
        check(main.contains("boolean link = ConnectionAddress.fromLink(intent.getDataString()) != null;\n        if (viewless ? link : port != null && (link || companies.screen() != null || AgentScreen.sign(this) != null)) awaitMove();")
                && main.contains("private void awaitMove() {\n        moving = true;") && main.indexOf("|| AgentScreen.sign(this) != null)) awaitMove();") < main.indexOf("arrivals.came(intent, ")
                && main.contains("started && !moving && !WebViewScreen.on(content) && java.util.Objects.equals(AgentScreen.sign(this), companies.screen())")
                && main.contains("if (linked != null && companies.screen() != null) {"), "whose a pair link is, the screen says once the app is there");
        // 26.12.2026: Android can make the screen anew meanwhile (dark mode, or for the move itself): the link goes on to the next one, which waits as long
        String saved = main.substring(main.indexOf("@Override protected void onSaveInstanceState(Bundle out) {"), main.indexOf("@Override public boolean dispatchKeyEvent("));
        check(saved.contains("if (link && !moving && AgentScreen.sign(this) != null) return;") && saved.contains("out.putBoolean(MOVING, link && moving);")
                && saved.indexOf("if (link && !moving") < saved.indexOf("out.putParcelable(UNHANDLED, waits);"), "only one that stays on an agents' screen is kept for no later start");
        String made = main.substring(main.indexOf("@Override public void onCreate(Bundle state) {"), main.indexOf("private void reportCrash("));
        check(made.contains("if (state != null && state.getBoolean(MOVING)) awaitMove();") && made.indexOf("awaitMove();") < made.indexOf("arrivals.came(first, "), "the next one does not take it before it knows its screen");
        check(saved.contains("String code = port == null ? null : companies.screen() == null ? ownCode() : late.back(SystemClock.elapsedRealtime());") && saved.indexOf("out.putString(HELD, code);") < saved.indexOf("Intent waits = arrivals.last();")
                && main.contains("if (held != null && !held.equals(HomePage.waiting()) && state.getInt(HELD_IN) == companies.size()) CompanyLink.waitingLink(this).keep(held, state.getLong(HELD_AT));")
                && main.indexOf(".keep(held, ") < main.indexOf("Runnable proceed = () -> {"), "the code on the person's pairing screen goes with it");
        check(main.indexOf(".keep(held, ") > main.indexOf("leaveUnseen(getApplicationContext()") && main.indexOf(".keep(held, ") > main.indexOf("forgetNative(this,"), "the company count is checked after both pending removals");
        check(main.contains("ownPlace = state == null ? null : PhoneRoutes.place(state.getString(\"route\"));")
                && main.contains("ownCompany = state == null ? null : state.getString(\"company\");"), "the place waits with its company");
        String linkKept = main.substring(main.indexOf("private void keepLink() {"), main.indexOf("private void followWaiting() {"));
        check(linkKept.contains("if (code == null || moving) return;") && linkKept.contains("if (agents) { arrivals.drop(this::letLie); return; }") && linkKept.contains("(agents || waits == shells) && SystemClock.elapsedRealtime() - arrivals.since() <= LateLink.MS")
                && linkKept.indexOf("arrivals.drop(this::letLie)") < linkKept.indexOf(".keep(code, "), "without a WebView a link on an agents' screen does not wait for the person either");
        String pairScreens = source("pair/PairScreens.java");
        check(pairScreens.contains("if (level == CODE && entered != null) try { return opened.link(ConnectionAddress.code(entered.getText().toString())); }") && pairScreens.contains("digits = null; entered = null; level = 0;"), "the digits in the field are what waits, not the link's from before");
        // Join a company without our server: one page of digits for any device of the company, and every end tells the device there whether it is kept.
        String joinRun = source("pair/PairRun.java"), joinPage = source("pair/JoinDigits.java"), pairing = between(source("MainActivity.java"), "running[0] = pairing = ", "String added = companies.add(paired, false, user);");
        check(pairScreens.contains("if (joins != null) { joins(\"\", (page) -> page.own(of)); return; }") && pairScreens.contains("static void older(String eight) { if (joins != null)"), "what an older device asks for stands beside the digits and never in their place");
        check(joinRun.contains("if (running.cancelled()) { running.stored(false); return; }") && pairing.split("running\\[0\\]\\.stored\\(false\\)", -1).length == 3 && source("MainActivity.java").contains("running[0].stored(true);")
                && source("CompanyOffers.java").contains("running.stored(shown.store("), "whoever takes the pairing says whether it is stored");
        check(pairScreens.contains("ConnectionAddress.whole(codeOrNull)) offered(codeOrNull);") && pairScreens.contains("ConnectionAddress.whole(code)) { offered(code); return; }"), "a join code or QR link from outside asks once before it goes on");
        for (String old : new String[] { "meeting server", "Autark's server" }) check(!joinRun.contains(old) && !pairScreens.contains(old) && !joinPage.contains(old), "no pairing screen names a server that is not needed: " + old);
        // 2.1.145: waiting for the code keeps the steps on the page: Android sends a person back whose developer options are off
        String setup = new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "app/src/site/java/com/teydralab/autark/android/shell/ShellSetup.java")), StandardCharsets.UTF_8).replace("\r\n", "\n");
        check(setup.contains("else if (doing != null) {\n            text(doing, 18);\n            if (ShellPairing.waiting()) steps();\n        } else if (ShellState.paired(this) == 0"), "who comes back without the code finds the steps");
        // Owner 27.11.2026: no PC picker and no Try again; the page is the app's own, so the one native screen left is a
        // company port that stays taken, and the app retries by itself while it shows.
        String entrance = source("EntranceScreen.java");
        check(!entrance.contains("android.widget.Button") && !entrance.contains("setOnClickListener"), "the entrance screen has no button");
        check(!port.contains("case \"pcs\"") && !main.contains("pickPc") && !source("CompanyLink.java").contains("AlertDialog"), "no PC picker anywhere in the shell");
        check(entrance.contains("form.postDelayed(again[0], RETRY_MS);") && entrance.contains("if (form.getParent() != content || !form.isAttachedToWindow()) return;"), "the screen retries by itself while it shows, and stops once it is gone");
        check(main.contains("catch (IOException error) { entranceClosed(error.getMessage()); others(); return; }") && main.contains("if (!paused && link == null && paired != null) open(paired);"), "a taken port shows the screen, whose retry opens the company again");
        String navigation = source("PhoneNavigation.java");
        check(!navigation.contains("offline") && !navigation.contains("onReceivedHttpError") && !main.contains("offline("), "a page load never swaps the page for a native screen");
        String reload = "optional(() -> { if (pageUp && !setup && !voiceLive && PhoneUi.store(this).reloadDue()) { pageUp = false; web.reload(); } PhoneUi.resumed(this); });";
        check(!main.contains("version()") && main.indexOf("web.reload()") == main.indexOf(reload) + reload.indexOf("web.reload()") && main.indexOf("web.reload()") == main.lastIndexOf("web.reload()")
                && main.contains("@Override public void linked(String company) { on(shown -> { if (link != null && company.equals(link.company)) shown.port.resume(); }); }"), "another PC or its version never reloads the page (it hears resume); only a newer interface does, on return, voice not live");
        check(port.contains("voice(in.optBoolean(\"on\"), text(in, \"kind\"), in.optBoolean(\"connected\"), in.optBoolean(\"starting\"), text(in, \"held\"));") && port.contains("if (current != null) current.held(on ? held : null);") && port.contains("if (voice) voice(false, null, false, false, null);"), "7.1.7: the chat of a live voice reaches the connection, and the voice's end or the page's clears it");
        check(source("PhoneUi.java").contains("assets.open(\"ui/\" + path)") && link.contains("connection.start(port, gate, new UiFiles(PhoneUi.store(app)))"), "the entrance answers the interface from the app's store over the APK's assets/ui");
        check(main.contains("link.connection.front(true)") && main.contains("link.connection.front(false)"), "the link hears whether the app is in front");
        String web = source("PhoneWeb.java");
        check(web.contains("\" AutarkAndroid/\" + UpdateCheck.installedName(activity) + device()") && web.contains("\" (Android \" + release"), "the user agent names Android and the device");
        myIdScreen(main);
        String pair = new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "app/src/main/java/com/teydralab/autark/android/pair/PairScreens.java")), StandardCharsets.UTF_8);
        // 29.11.2026 (S9 1080x2220, display size large): the usage-count sentence pushed "Scan QR code" and "Enter the code instead"
        // off the first level, which did not scroll. It scrolls now: one ScrollView that fills the viewport (the spacers keep
        // the roomy look on a tall screen), and the two buttons stay inside the scrolled column.
        int startAt = pair.indexOf("private static void start()");
        String start = pair.substring(startAt, pair.indexOf("private static void scan()", startAt));
        check(pair.contains("import android.widget.ScrollView;") && start.contains("put(scrolling(page), look.bg, look.bg);") && !start.contains("put(page,"), "the first level is put on a scroll view, not as a bare column");
        String scanner = between(pair, "private static void scan()", "private static void code()");
        String typed = between(pair, "private static void code(boolean keyboardUp)", "EditText[] field");
        check(start.contains("Parts.ON ? PairWords.help(!cancelable) : \"Your own PC: My ID in the profile menu") && typed.contains("Parts.ON ? \"Enter the 9 digits. \" + PairWords.help(!cancelable) : \"My ID from the profile menu"),
                "both levels say what fits a phone with or without a company (PairWordsTest)");
        check(scanner.contains("Parts.ON ? \"Scan a Company ID or an older My ID\" : \"Point at the QR code of a Company ID or My ID\""), "the scanner explains which codes it takes on each phone");
        String reads = between(pair, "private static boolean scanned(", "private static void picked(");
        check(reads.contains("ConnectionAddress.scanned(text)") && reads.contains("go(id);")
                && reads.contains("String why = refusal(text,") && reads.contains("!why.contentEquals(message.getText())) status(why);"), "old codes still proceed and repeated frames say the same sentence once");
        check(between(pair, "private static void picked(", "private static void typedId(").contains("refusal(text,")
                && between(pair, "private static void pasted(", "static void whoJoins(").contains("status(refusal(address,") && between(pair, "private static void typedId(", "private static void go(").contains("status(refusal(")
                && pair.contains("Parts.ON ? PairWords.refusal(text, !cancelable, other) : ConnectionAddress.refused(text, other)"), "scanned, picked, pasted or typed: the same directions for a personal code");
        int scrollAt = pair.indexOf("private static ScrollView scrolling(");
        check(scrollAt > 0 && pair.substring(scrollAt, pair.indexOf("\n    }", scrollAt)).contains("setFillViewport(true)") && pair.substring(scrollAt, pair.indexOf("\n    }", scrollAt)).contains("scroll.addView(page"), "the scroll view fills the viewport and holds the page");
        check(start.indexOf("look.primary(\"Enter ID\"") > 0 && start.indexOf("look.quiet(\"Scan QR code\"") > start.indexOf("look.primary(\"Enter ID\""), "the ID is the first way, the scan stays below it on the scrolled first level");
        // 18.12.2026 (CEO): a picture of the code counts on the first level too, and the setup has no name field or user button next to the ID.
        check(start.contains("look.quiet(ChooseImage.LABEL, look.link, gallery::choose)") && pair.contains("gallery.bar(look)"), "a picture from the gallery is one tap on the first level and under the scanner");
        check(!start.contains("EditText") && !start.contains("accounts"), "the first level has no field and no accounts");
        // 18.12.2026 (CEO): after a Company ID the phone asks which of its accounts joins, or makes a new one; the ID alone opens nothing.
        check(pair.contains("if (accounts.isEmpty()) name(); else who();") && pair.contains("look.quiet(\"Create new account\", look.link, PairScreens::name)") && source("pair/PairRun.java").contains("running.whoJoins ="), "a Company ID asks who joins");
        check(pair.contains("look.quiet(\"I'm already in this company\", look.link, () -> joinAs(field.getText().toString().trim(), false))"), "a phone whose answer got lost can say it is the same person, never silently");
        // 29.11.2026 (S9 density 640, rc1): the refusal under the code field was cut after "accepting" by a fixed 64 dp row,
        // and the keyboard covered it. The status line grows with its text and a refusal puts the keyboard away.
        int codeAt = pair.indexOf("private static void code()");
        String codeLevel = codeAt < 0 ? "" : pair.substring(codeAt, pair.indexOf("\n    }", codeAt));
        check(codeLevel.contains("status.setMinHeight(look.dp(64))") && codeLevel.contains("PairLook.row(-2)") && !codeLevel.contains("page.addView(slot(), PairLook.row(look.dp(64)))"), "the code level's status line grows with the refusal");
        check(!pair.contains("message.setMaxLines(3)"), "a refusal is not cut at three lines");
        check(pair.contains("if (level == CODE && !value.isEmpty() && host != null) keyboard().hideSoftInputFromWindow("), "a refusal on the code level puts the keyboard away");
        // rc2 on the S9: failed() rebuilt the code level, whose posted showSoftInput ran after the hide and opened it again.
        check(pair.contains("else if (from == CODE) code(false);") && codeLevel.contains("if (keyboardUp) field[0].post("), "a refusal rebuilds the code level without opening the keyboard");
        // 30.11.2026 (emulator, font 2.0): Home and return brought the keyboard back over the refusal, the field kept the focus.
        check(codeLevel.contains("View holder = keyboardUp ? field[0] : page;") && codeLevel.contains("holder.requestFocus();") && !codeLevel.contains("field[0].requestFocus()"), "after a refusal the code field takes no focus");
        // 30.11.2026 (S9 density 640): "is sent." was cut inside the usage-count card – aligned by baseline, the sentence sat
        // lower than the row was measured for.
        String look = source("pair/PairLook.java");
        int checkAt = look.indexOf("View check(String title");
        String checkRow = checkAt < 0 ? "" : look.substring(checkAt, look.indexOf("\n    }", checkAt));
        check(checkRow.contains("row.setBaselineAligned(false);") && checkRow.contains("new LinearLayout.LayoutParams(0, -2, 1)"), "the ticked row is as tall as its whole sentence");
        // The update line on the same phone: two lines in a fixed row cut "Confirm the update in Android's dialog".
        String bar = source("UpdateBar.java");
        check(!bar.contains("setMaxLines(") && !bar.contains("LayoutParams(-1, px(density, 52))") && bar.contains("row.setMinimumHeight(px(density, 52));") && bar.contains("row.setBaselineAligned(false);"), "the update line shows its whole sentence and keeps 52 dp for short ones");
        String gradle = new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "app/build.gradle")), StandardCharsets.UTF_8);
        String build = new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "build.ps1")), StandardCharsets.UTF_8);
        check(gradle.contains("assets.srcDir('build/generated/ui')") && build.contains("@('scripts/build.mjs', '--only', 'ui')") && build.contains("'app/build/generated/ui'")
                && build.contains("(Join-Path $uiAssets 'ui')") && build.contains("'assets/ui/index.html'"), "build.ps1 bundles the interface as assets/ui and a release checks its index.html");
        // Round 19c: read or done elsewhere closes the notice here (the PC's 'notify' with clear); a chat's notice has a Reply field.
        String notices = source("AppNotices.java"), reply = source("NoticeReply.java");
        check(notices.contains("Boolean.TRUE.equals(data.get(\"clear\"))") && notices.contains("cancel(context, NoticeTag.of(company, PhoneRoutes.tag(null, Json.str(data, \"conversationId\"), Json.str(data, \"taskId\"))));"), "a clear cancels that chat's or to-do's notice, of the company that says so (30.12.2026: every company is linked)");
        check(notices.indexOf("data.get(\"clear\")") < notices.indexOf("PhoneRoutes.forNotice("), "a clear never shows a notice");
        check(notices.contains("builder.addAction(NoticeReply.action(app, chat, chatRef, tag, instance, roomPublished));") && manifest.contains("<receiver android:name=\".NoticeReply\" android:exported=\"false\" />"), "a chat's notice carries the Reply action, its receiver is private");
        check(reply.contains("addRemoteInput(") && reply.contains("FLAG_MUTABLE") && reply.contains("NoticeLine.send(link.pinned(),")
                && reply.contains("AppNotices.replied(app, tag, instance, end == NoticeLine.End.SENT ? null :"), "the typed text goes as a chat line over the link; the notice goes once the PC took it");
        check(reply.contains("link.pinned(), intent.getStringExtra(REF), intent.getStringExtra(PUBLISHED), text.toString()") && notices.contains("chat != null && chatRef != null")
                && notices.contains("Json.str(data, \"chatRef\"), Json.str(data, \"roomPublished\")") && reply.contains(".putExtra(PUBLISHED, roomPublished)")
                && reply.contains("(end == NoticeLine.End.NOT_SENT ? \"Not sent: \" : \"Maybe not sent: \") + text)") && notices.contains("setRemoteInputHistory("), "it goes with the displayed chat and audience; not taken, the notice stays and shows the typed words");
        check(reply.contains("setAction(\"autark.reply.\" + instance)") && notices.contains("builder.getExtras().putString(NoticeReply.INSTANCE, instance)")
                && notices.contains("!instance.equals(shown.getNotification().extras.getString(NoticeReply.INSTANCE))")
                && notices.contains("String id = UUID.randomUUID().toString();") && notices.contains("manager.notify(id, FAILED_REPLY,"),
                "an old action cannot change targets or touch the new notice; failures have a separate home");
        // Volume up + down together on the page: feedback, one key alone the volume.
        check(main.contains("@Override public boolean dispatchKeyEvent(KeyEvent event)") && main.contains("volume.key(code == KeyEvent.KEYCODE_VOLUME_UP ? VolumePair.UP : VolumePair.DOWN,"), "the activity reads both volume keys first");
        check(main.contains("if (port == null) return super.dispatchKeyEvent(event);") && !main.contains("NO_COMPANY"), "only the crash report's screen leaves the keys to Android; no screen asks for a company first");
        // 18.12.2026 (CEO): feedback works at once, also before or without a company – the app's own form, straight to Firebase.
        check(main.contains("else feedbackNative();") && main.contains("if (setup) openForm(null, image); else port.openFeedback(null);") && main.contains("PairScreens.feedback(() -> feedbackKeys(true));")
                && start.contains("look.quiet(\"Feedback\", look.muted, feedback)"), "the keys and the first level's Feedback open the native form");
        check(main.contains("if (companies.current() != null) { port.crash(crash); return; }\n        openForm("), "a crash report without a company goes into the native form");
        check(main.contains("!FeedbackForm.shown()") && main.contains("FeedbackForm.close(this);") && main.contains("FeedbackSend.resumed(this)") && main.contains("FeedbackSend.paused();"), "an open form holds an update back and goes with its screen; what waits goes when the app is in front");
        String send = source("feedback/FeedbackSend.java");
        check(send.contains("UsageCount.address(app)") && !send.contains("AIza") && send.contains("setInstanceFollowRedirects(false)") && !send.contains("link.call"), "a report goes straight to the shipped address, with no key in the code and no PC");
        // 18.12.2026 (CEO): the pair also works on the pairing screens; they are parked, never stopped, behind the feedback form.
        String lines = main.replace("\r\n", "\n"), parkedPair = pair.substring(pair.indexOf("public static void park()"), pair.indexOf("public static void stop()"));
        String loads = main.substring(main.indexOf("private void loadPage() {"), main.indexOf("web.loadUrl(origin + path)"));
        check(loads.contains("if (setup) freshWebView();") && loads.indexOf("freshWebView();") < loads.indexOf("setup = false;") && loads.indexOf("freshWebView();") < loads.indexOf("content.addView(web,"), "after a pairing or an emptied page the app's page starts in a WebView of its own: WebView 91 gives it no port after about:blank");
        check(main.contains("FeedbackKeys.to(setup, PairScreens.shown(this), pageUp, companyOpen())") && main.contains("if (setup) { parked = true; PairScreens.park(); loadPage(); }"), "a pairing screen is parked for the feedback form");
        check(port.contains("case \"feedback.closed\": listener.feedbackClosed(); break;") && main.contains("@Override public void feedbackClosed() { if (parked && !setup && forgetting == null) unpark(); }"), "the form closed by the person shows the parked pairing again");
        check(lines.contains("if (!parked) PairScreens.stop();\n        String gate") && main.contains("PairScreens.show(this, pairHost, code,"), "opening a page keeps a parked pairing; the levels have a host of their own");
        check(main.contains("if (parked && companies.setCurrent(shown)) {") && main.contains("if (parked) { backParked(); return; }"), "a pairing that finishes meanwhile waits for Back");
        check(parkedPair.contains("scan.stop()") && parkedPair.contains("scan.start()") && !parkedPair.contains("typed =") && !parkedPair.contains("onCode"), "parking rests the camera and drops no code and no pairing");
        check(port.contains("if (sendOnce(feedbackOpen)) feedbackOpen = null;") && port.indexOf("sendFeedbackOpen();") < port.indexOf("void openFeedback("), "'feedback.open' waits for the page's port");
        check(main.contains("adjustSuggestedStreamVolume(step.volume > 0 ? AudioManager.ADJUST_RAISE : AudioManager.ADJUST_LOWER, AudioManager.USE_DEFAULT_STREAM_TYPE, AudioManager.FLAG_SHOW_UI)"), "a single key changes the volume as Android would");
        check(main.contains("feedbackKeys(step.feedback > 0)") && main.contains("port.feedback(down)") && main.contains("keys.postDelayed(() -> volumeStep(volume.expired(SystemClock.uptimeMillis())), step.waitMs)"), "the pair tells the page; the wait runs out on the main thread");
        check(main.contains("if (!focused) volumeStep(volume.reset());"), "losing the keyboard lets a held pair go");
        check(port.contains("put(\"t\", \"feedback\").put(\"down\", down)"), "the page's message {t:'feedback', down}");
        fullAccess();
        System.out.println(assertions + " shell wiring assertions passed.");
    }

    /** 23.12.2026, emulator run 51270176509: three things a person met there. */
    private static void fullAccess() throws Exception {
        String setup = shell("ShellSetup.java"), pairing = shell("ShellPairing.java"), back = shell("ShellReturn.java"), door = shell("ShellDoor.java");
        // Run 51400997008, Android 14: the tap on "Open About phone" opened nothing, and no word of the page had changed
        String lines = setup.replace("\r\n", "\n"), watch = lines.substring(lines.indexOf("private void watch() {"), lines.indexOf("private void under() {"));
        check(watch.contains("String now = words.toString();\n        if (now.equals(shown)) { under = stands; hold = holds; } else { shown = now; setContentView(page); }")
            && lines.indexOf("setContentView(") == lines.lastIndexOf("setContentView("), "the page is put up anew only when a word or a button of it changed, else a tap in that second is lost");
        check(lines.contains("words.append(line).append('\\n');") && lines.contains("words.append(name).append('\\n');") && lines.split("form\\.addView\\(", -1).length == 3, "and every line and every button counts");
        int awake = pairing.indexOf("Runnable rest = AdbPort.awake(context);");
        check(awake > 0 && awake < pairing.indexOf("ShellReturn.pairing(context);") && pairing.indexOf("rest.run();") > pairing.indexOf("ShellReturn.connect(context);"), "a search stays open from the first tap until the helper runs, so Android 13 keeps adbd's announcement");
        String state = shell("ShellState.java");
        check(back.contains("boolean here = ShellDoor.await(began + COMES_MS - SystemClock.elapsedRealtime());") && door.contains("!ShellState.any(context) && !ShellState.owes(context)") && state.contains("return !any(context) && paired(context) != 0;"), "switched off while the helper is away: it is let in once more, so the key and the right go, however often it was switched on and off in between");
        // Where only the person may switch wireless debugging on (the beta after Android 17): the page says so before and after a restart, and Connect waits for them
        int hand = setup.indexOf("} else if (why == ShellWhy.HAND || ShellState.byHand(this)) {"), other = setup.indexOf("} else {", hand);
        check(hand > 0 && setup.substring(hand, other).contains("this::open") && setup.substring(hand, other).contains("this::connect"), "both ways stand there: Android's page, and Connect for when they are back");
        check(setup.substring(hand, other).contains("if (ShellPairing.switching()) text("), "and while Autark waits for the switch the page says so");
        String open = setup.substring(setup.indexOf("private void open() {"), setup.indexOf("private void go("));
        check(open.contains("ShellPairing.connects(this, device);") && !open.contains("ShellPairing.begin") && pairing.contains("static boolean switching() { return looking != null && doing == null; }"), "Android's page is opened without a new pairing, which would take Connect away; Autark waits for the switch and connects");
        String already = back.substring(back.indexOf("private static boolean already()"), back.indexOf("private static AdbClient reach("));
        check(back.contains("if (!already()) through(true);") && already.contains("if (on && !stays) wireless(false);") && !already.contains("wireless(true)") && already.contains("ShellState.wirelessBefore(context, null);"), "a look that was quicker than the person's way leaves only the end of it: wireless debugging does not come on once more");
        // 14.1.15, run 51675585471: the person had connected it, it ended again, and the agent's question waited for a try from before that
        String connects = back.substring(back.indexOf("static void connect(Context of)"), back.indexOf("private static boolean already()")), comes = back.substring(back.indexOf("static void here(Context of)"), back.indexOf("static void gone()"));
        check(connects.indexOf("tried = 0;") > connects.indexOf("throw failed;") && !comes.contains("tried"), "after the person's own Connect the next question tries at once, after a helper that came by itself it waits its time");
        check(pairing.contains("if (!ShellDoor.here() && AdbPort.find("), "and the person is brought back all the same");
        check(pairing.contains("if (looking != Thread.currentThread()) return;") && setup.substring(setup.indexOf("private void connect() {"), setup.indexOf("private void approve() {")).contains("ShellPairing.stop();"), "the person's own Connect ends that wait, so it is not done twice");
        check(setup.contains("text(ShellWords.on(Build.VERSION.SDK_INT, ShellState.byHand(this)));"), "nothing promises a return by itself there (the words: ShellWordsTest)");
        check(back.contains("if (mayWrite(context)) ShellState.byHand(context, true);"), "only a refusal in spite of the right to settings counts; without it every Android refuses");
        check(shell("FullAccess.java").contains("case HAND: return"), "the agent hears what the person has to do");
        // Android 12 needs the person after every restart, on any Wi-Fi: away from it the page and the agent said "by itself" there too
        check(setup.contains("text(ShellWords.idle(Build.VERSION.SDK_INT, why));"), "the page says so from its first second, before the app has looked (the words: ShellWordsTest)");
        check(setup.contains("text(ShellWords.hand(ShellState.byHand(this)));"), "\"Android lets only you\" only where this version of Android does");
        check(shell("FullAccess.java").contains("Android 12 asks the person once after each restart: on Wi-Fi they tap"), "and the agent hears that it needs Wi-Fi");
        // Read in the review of 23.12.2026: one search that missed the port was told as a switch that is off
        int through = back.indexOf("private static void through("), reach = back.indexOf("private static AdbClient reach("), port = back.indexOf("if (port == 0) throw AdbFailure.missed(Build.VERSION.SDK_INT, Settings.Global.getInt(context.getContentResolver(), WIRELESS, 0) == 1, refused);", reach);
        check(back.substring(through, reach).contains("catch (AdbFailure only) { refused = only; was = true; }"), "refused by Android, the app still looks whether the person has switched it on");
        check(port > 0 && port < back.indexOf("try { return AdbClient.connect(port, key); }", reach), "refused or off is said only when no port shows (which of them: ShellWhyTest)");
        check(back.indexOf("if (!failed.tooSoon(System.currentTimeMillis() - ShellState.paired(context))) throw failed;", port) > port && pairing.indexOf("ShellReturn.paired(context);") > 0 && pairing.indexOf("ShellReturn.paired(context);") < pairing.indexOf("ShellReturn.connect(context);"), "right after a pairing a refused key is tried again, so the pairing is noted before the first try");
        String look = back.substring(back.indexOf("private static void look("), through);
        check(look.contains("why = why.then(ShellWhy.of(failed, --left));") && look.contains("if (why != ShellWhy.NOTHING || left == 0 || started != 0) break;"), "only the last of the three tries says that debugging does not answer, and a helper that was started ends them");
        String once = back.substring(through, reach); // 14.1.6, run 51454364367: behind the crash window wireless debugging went on six times, 21 s each
        check(once.indexOf("started = SystemClock.elapsedRealtime();") > once.indexOf("adb.run(ShellHelper.start(") && once.indexOf("started = 0;") > once.indexOf("if (!ShellDoor.await(20_000)) throw") && look.contains("start == 0 ? -1 : now - start, missed);") && look.contains("if (next != ShellRule.Next.TRY) return;"),
            "a helper that was started and has not come is not started again by itself: it comes on its own, and only an agent's question or the person tries anew (when: ShellRuleTest)");
        check(back.substring(back.indexOf("static void here("), back.indexOf("static void gone(")).contains("started = 0;") && back.substring(back.indexOf("static void wanted("), back.indexOf("static ShellWhy why(")).contains("started = 0;"), "until it has come, or full access is switched on anew");
        check(look.contains("seen = false;\n            for (int left = 3; ; ) {") && back.substring(through, reach).contains("boolean was = seen || wireless(") && back.substring(through, reach).contains("seen = was;"),
            "seen on by the first try, wireless debugging is the person's own for the next ones too, also when their search misses it");
        // Switched off: what the app was allowed goes back, now or on the next known Wi-Fi, and a switch-on in the same moment is not lost
        String clear = back.substring(back.indexOf("private static void clear("), back.indexOf("private static boolean givenBack(") < 0 ? back.indexOf("private static void later(") : back.indexOf("private static boolean givenBack("));
        int again = clear.indexOf("if (!givenBack(app) || ShellState.any(app)) return;");
        check(again > 0 && again < clear.indexOf("AdbKey.forget()"), "switched on again while it cleared up without the helper: the key stays");
        check(state.contains("if (!key.startsWith(GRANT)) edit.remove(key);") && !state.contains(".clear().commit()"), "clearing up never takes a switch-on that came meanwhile");
        // 14.1.6, run 51432933843: 44 s after its return the agent heard "starting again", and no notice came
        int told = look.indexOf("if (next.why != null) why = why.then(next.why);");
        check(told > 0 && told < look.indexOf("if (next != ShellRule.Next.TRY) return;") && look.indexOf("through(false)") > told, "what the app can read (no Wi-Fi, debugging off) is told at once, only another try waits (in which order: ShellRuleTest)");
        // The review of 24.12.2026: a helper that never comes left the agent with "starting again" for ever, and wireless debugging on every minute
        check(look.contains("if (next == ShellRule.Next.WAIT) why = why.then(last);") && look.indexOf("missed += 1;") > look.indexOf("if (ShellDoor.here()) return;") && look.contains("last = why = why.then(ShellRule.missed(why, started != 0, missed));"), "each look without a helper counts, and what it ended with holds until the next try");
        check(back.split("afresh\\(\\);", -1).length == 4 && back.contains("private static void afresh() { missed = 0; last = ShellWhy.NOTHING; }"), "a helper that came, a pairing and a switch-on begin the count anew");
        check(back.contains("if (!ShellState.any(context)) { if (ShellState.owes(context)) clear(context); return; }") && back.contains("!ShellState.any(of) && !ShellState.owes(of)) return;"), "what could not be given back is tried at each start of the app and each Wi-Fi");
        String give = back.substring(Math.max(0, back.indexOf("private static boolean givenBack(")), back.indexOf("private static void later("));
        check(give.contains("adb.run(\"pm revoke \"") && give.contains("ShellState.known(app, wifi), ") && give.indexOf("if (next != ShellGiveBack.TRY) return next == ShellGiveBack.DONE;") > 0 && give.indexOf("if (next != ShellGiveBack.TRY)") < give.indexOf("wireless(true);"), "without the helper the right goes back through adbd, only where Android does not ask");
        // Android 17 lets no app read the switch: a search of one second that missed the port switched the person's own wireless debugging off
        check(back.contains("QUIET_MS = Build.VERSION.SDK_INT > 36 ? 5_000 : 1_000;") && give.contains("wireless(app, QUIET_MS)") && back.substring(through, reach).contains("person ? 1_000 : QUIET_MS"), "where nobody waits, the search takes its time before it says the person had it off");
        check(back.contains("stays != null ? stays : wirelessOn();") && back.contains("ShellDoor.run(\"settings get global \" + WIRELESS)"), "and where the helper is there it is asked: it reads the real value");
        // Switched off, and on again within these seconds: the person had to pair twice (3.1.62)
        int revoke = clear.indexOf("ShellDoor.run(\"pm revoke \""), on = clear.indexOf("if (ShellState.any(app)) return;", revoke), held = clear.indexOf("if (mayWrite(app)) { later(Cause.JOINED, ShellRule.AGAIN_MS); return; }", revoke), unpair = clear.indexOf("ShellDoor.unpair(");
        check(revoke > 0 && revoke < on && on < held && held < unpair && unpair < clear.indexOf("ShellDoor.run(\"settings put global \" + USB + \" 0\")"), "the right goes first; the pairing only when nobody switched it on again and the right is really gone; else it tries again in a minute");
        String owed = back.substring(back.indexOf("static ShellGiveBack owed("), back.indexOf("static void paired("));
        check(owed.contains("if (ShellState.any(of) || !mayWrite(of)) return null;") && owed.contains("return ShellDoor.here() ? ShellGiveBack.LATE : giveBack(of);"), "and as long as the app holds the right the page says so, also while the helper is there");
        check(give.indexOf("if (ShellState.any(app)) return false;") > 0 && give.indexOf("if (ShellState.any(app)) return false;") < give.indexOf("adb.run(\"pm revoke \""), "and so over adbd, right before the right goes");
        String care = back.substring(back.indexOf("private static void care("), back.indexOf("private static void renew("));
        check(care.indexOf("if (!mayWrite(context)) ShellDoor.run(\"pm grant \"") > 0 && care.indexOf("if (!mayWrite(context))") < care.indexOf("renew(told);"), "what was given back in between the helper gives again, on any network");
        // The second review of 24.12.2026: on an access point Android does not know yet, a renewal over Wi-Fi would have asked the person in the middle of something else
        check(care.contains("try { told = wifi != null && trustHere(false, null); }") && care.indexOf("trustHere(") < care.indexOf("finally { if (Math.abs(") && back.contains("!again(false) && !overWifi(told)") && back.contains("ShellRule.announce(told && ShellState.known(context, wifi), "), "Android is told the access point first, and where that failed nothing is looked for over Wi-Fi");
        check(state.contains("if (Build.VERSION.SDK_INT < 33 && prefs(context).getInt(BOOT, -1) != boot(context)) edit.remove(POINTS);"), "Android 12 forgets them with a restart, so they are told again");
        // 14.1.6: Android forgets the key a week after the pairing; away from the Wi-Fi it was not renewed, and wireless debugging went on for it
        String renew = back.substring(back.indexOf("private static void renew("), back.indexOf("private static boolean trustHere("));
        String over = renew.substring(renew.indexOf("private static boolean overWifi("), renew.indexOf("private static boolean again(")), pairs = renew.substring(renew.indexOf("private static boolean again("));
        check(renew.contains("if (!again(false) && !overWifi(told)) throw") && !pairs.contains("wireless(") && pairs.contains("ShellDoor.pairing(") && pairs.contains("if (port == 0 && search) port = AdbPort.find(") && pairs.contains("finally { pairingEnds(); }"), "renewed inside the phone: without Wi-Fi, without wireless debugging, and the pairing is closed after it");
        check(pairs.indexOf("ShellState.pairs(context, true);") > 0 && pairs.indexOf("ShellState.pairs(context, true);") < pairs.indexOf("ShellDoor.pairing(") && pairs.contains("{ ShellDoor.pairingEnds(); ShellState.pairs(context, false); }") && state.contains("putBoolean(PAIRS, now).commit();") && care.contains("if (ShellState.pairs(context)) try { pairingEnds(); } catch (IOException | RuntimeException failed) {"), "noted on disk before it opens, ended by the next look, and renewed also where that fails");
        // The review of 24.12.2026: no real phone has shown yet that its maker lets the helper read the ports; without that the key would end after a week
        check(over.indexOf("if (!ShellRule.announce(") > 0 && over.indexOf("ShellRule.announce(") < over.indexOf("wireless(true);") && over.contains("try { if (!on) wireless(true); return again(true); } finally { if (!on && ShellState.wirelessOurs(context)) wireless(false); }"), "only where the helper saw no port, and only on an allowed Wi-Fi, over what Android announces; then wireless debugging is as it was");
        check(back.contains("WORK.scheduleWithFixedDelay(ShellReturn::keep, KEEP_MS, KEEP_MS, TimeUnit.MILLISECONDS);"), "looked at in every hour the phone is awake, not only at a new Wi-Fi");
        // 14.1.6: wireless debugging Autark switched on goes off again also when the app ended in between
        String set = back.substring(back.indexOf("private static void wireless(boolean on)"), back.indexOf("private static void care("));
        int noted = set.indexOf("if (on) { ShellState.wirelessOurs(context, true); lend(true); }");
        check(noted > 0 && noted < set.indexOf("Settings.Global.putInt("), "noted before the switch, on disk and with the helper, if one is there");
        check(state.contains("putInt(OURS_BOOT, boot(context)).commit();") && state.contains("putBoolean(OURS, now).commit();"), "and on disk by then");
        check(set.contains("if (!on) { ShellState.wirelessOurs(context, false); lend(false); }"), "and both hear that it is off again");
        check(look.contains("if (ShellState.wirelessOurs(context)) wireless(false);") && look.indexOf("ShellState.wirelessOurs(context)") < look.indexOf("ShellState.any(context)") && back.contains("if (ShellState.wirelessOurs(context)) later(Cause.JOINED, 0);"), "the next start switches it off first, also when full access is off by then");
        check(back.substring(through, reach).contains("boolean stays = ShellRule.stays(was, ours, before);") && give.contains("!ShellState.wirelessOurs(app) && wireless("), "and nobody takes it for the person's own");
        String helps = shell("ShellHelper.java"), stay = helps.substring(helps.indexOf("private void stay("), helps.indexOf("private void wirelessOff("));
        check(back.contains("ShellHelper.start(context.getApplicationInfo().sourceDir, Process.myUid(), name, !stays)") && helps.contains("helper.stay(context); helper.wirelessOff(); System.exit(0);")
                && stay.contains("began > LENT_MS) wirelessOff();") && stay.indexOf("lent = false") > stay.indexOf("gone.await()") && helps.contains("if (!lent) return;"), "without the app the helper does it, but never where the person has it on");
        // The review of 24.12.2026: the helper had switched it off, the person on for themselves, and the app's next start took it for its own
        int hears = door.indexOf("ShellState.helperSwitchedOff(context, off);");
        check(hears > 0 && hears < door.indexOf("LOCK.notifyAll();") && helps.contains("extras.putLong(OFF, ") && look.indexOf("ShellRule.askHelper(") > 0 && look.indexOf("ShellRule.askHelper(") < look.indexOf("wireless(false);"), "so the helper says when it did, and an old note waits for that word");
        check(helps.contains("case LEND: held = in.readInt() != 0; if (!held) lent = false;") && stay.contains("if (held) { held = false; lent = true; }"), "and it also does it where the app ended while it renewed or told Android an access point");
        String opens = helps.substring(helps.indexOf("private int pairing("));
        check(stay.indexOf("if (pairs != 0) unpaired();") > stay.indexOf("gone.await()") && opens.indexOf("adb(\"enablePairingByQrCode\", name, code);") < opens.indexOf("SystemClock.sleep(PAIRS_MS); if (pairs == opened) unpaired();") && opens.indexOf("if (pairs == opened)") < opens.indexOf("if (before == null) return 0;") && helps.contains("case PAIRED: pairingEnds();"), "the helper ends a pairing it opened");
        // 14.1.15, run 51675585471: where the ports cannot be read, one was opened and ended within 2 ms, and Android 12, 13 and 14 restarted
        String ends = helps.substring(helps.indexOf("private void pairingEnds()"), helps.indexOf("private ApplicationInfo installed("));
        check(ends.indexOf("SystemClock.sleep(ShellRule.settles(shown, SystemClock.elapsedRealtime() - opened));") > 0 && ends.indexOf("ShellRule.settles(") < ends.indexOf("adb(\"disablePairing\");") && helps.indexOf("\"disablePairing\"") == helps.lastIndexOf("\"disablePairing\""), "but never before Android has it up");
        check(opens.indexOf("if (!search) return 0;") > 0 && opens.indexOf("if (!search) return 0;") < opens.indexOf("adb(\"enablePairingByQrCode\"") && opens.indexOf("shown = false;") > 0 && opens.indexOf("shown = false;") < opens.indexOf("adb(\"enablePairingByQrCode\"") && opens.contains("if (port != 0) { shown = true; return port; }"), "and none is opened that nobody would find");
        check(helps.contains("pairing(in.readString(), in.readString(), in.readInt() != 0)") && door.contains("in.writeString(name); in.writeString(code); in.writeInt(search ? 1 : 0);") && pairs.contains(", code, search);"), "the app says whether it looks for the announced port");
        check(setup.contains("ShellWords.failed(broken, ShellReturn.leftOn(app))") && pairing.contains("ShellWords.failed(broken, ShellReturn.leftOn(context))"), "where only the person can, a failure tells them that it is still on");
        // 14.1.6: the tap on the notification connects, but only the person's
        String tapped = setup.substring(setup.indexOf("private void tapped(Intent intent) {"), setup.indexOf("private boolean current() {"));
        check(tapped.contains("UseService.touched(AGENT_MS)") && tapped.contains("FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY") && tapped.contains("ShellState.granted(this, device)") && setup.contains("if (saved == null) tapped(getIntent());"), "not an agent's touch, not the list of recent apps, not a turned page");
        // Android opens a notification tapped on a locked phone only after the unlock, however late: the agent's tap is still the agent's then
        String use = source("phoneuse/UseService.java");
        check(use.split("BubbleTyping\\.aiGesture\\(", -1).length - 1 == use.split("BubbleTyping\\.aiGesture\\([^;]*, locked\\(\\)\\);", -1).length - 1 && use.contains(", locked());") && source("phoneuse/Relock.java").contains("BubbleTyping.unlocked();"), "each of its touches says whether the phone was locked, and the unlock is noted (LockedTouchTest)");
        check(source("phoneuse/Relock.java").contains("service.registerReceiver(screen, filter, Context.RECEIVER_EXPORTED);") && !source("phoneuse/Relock.java").contains("RECEIVER_NOT_EXPORTED"), "and Android 13 and newer tell it of the unlock, which System UI sends");
        check(shell("FullAccess.java").contains("ShellSetup.asked(context, device)") && setup.split("ASKED, true", -1).length == 2, "and only the notification carries it");
        // Android's bundle of an app's notifications opens the app, not the page: this one has a group with a summary, and both go together
        String full = shell("FullAccess.java"), gone = full.substring(full.indexOf("static void settled(Context context) {"));
        check(full.contains(".setContentIntent(open).setGroup(\"full-access\")") && full.contains("PhoneUseAsk.post(context, NOTICE_GROUP, notice.setGroupSummary(true).setGroupAlertBehavior(Notification.GROUP_ALERT_CHILDREN)"), "its tap opens the page, whatever else Autark shows");
        check(gone.contains("notices.cancel(NOTICE);") && gone.contains("notices.cancel(NOTICE_GROUP);") && tapped.indexOf("FullAccess.settled(this);") > 0 && tapped.indexOf("FullAccess.settled(this);") < tapped.indexOf("touched(AGENT_MS)"), "and the tap takes all of it away");
        check(setup.contains("ShellReturn.wanted(this);") && back.contains("if (ShellState.paired(of) != 0) later(Cause.JOINED, 0);"), "and at once, not at the next Wi-Fi");
        // Android 12 and the beta after 17: only the helper can take the right, and one that came after twelve seconds found the door closed (3.1.62)
        int late = clear.indexOf("if (giveBack(app) == ShellGiveBack.LATE) { later(Cause.JOINED, 30_000); return; }");
        check(late > 0 && late < clear.indexOf("Settings.Global.putInt(app.getContentResolver(), USB, 0)") && late < clear.indexOf("ShellState.clear(app)"), "it stays owed for a late helper, and USB debugging on, without which that helper would end");
        check(give.contains("SystemClock.uptimeMillis() - Process.getStartUptimeMillis()"), "counted from the start of the process, so it ends");
        check(give.contains("ShellState.mayLive(app)") && back.substring(back.indexOf("static void here("), back.indexOf("static void gone(")).contains("ShellState.cameNow(of);") && state.contains("Settings.Global.BOOT_COUNT"), "and only in the start of the phone in which a helper came in");
        int usb = clear.indexOf("ShellState.switchedUsb(app, false);"), refusedUsb = clear.indexOf("Log.w(TAG, \"USB debugging stays on\", failed); return;", usb);
        check(usb > 0 && refusedUsb > usb && refusedUsb < clear.indexOf("ShellState.clear(app)"), "USB debugging that Android did not let the app switch off stays owed and is not forgotten");
        int first = clear.indexOf("why = ShellWhy.NOTHING;");
        check(first > 0 && first < clear.indexOf("AdbKey.forget()"), "after switching off, the next set-up is a first one, not \"Please pair it again\"");
        // "Turn on" did nothing at all while the phone had no link
        check(setup.contains("ShellWords.off(refusal, away(), ShellReturn.owed(this))"), "Turn on without a link says so, and what the app still owes stands there too");
        check(setup.contains("link == null ? ShellWords.AWAY : link.deviceId().equals(device) ? null : ShellWords.OTHER;"), "and with another company open it names that, because waiting would not help");
        check(setup.contains("if (!current()) { under(); return; } // the link went while the finger was asked for"), "and so does a finger given after the link went");
        check(setup.contains("under = text(\"\", 15);") && !setup.contains("text(String.valueOf(error))"), "what went wrong stands once, under the button");
        String approve = setup.substring(setup.indexOf("private void approve() {"), setup.indexOf("private void approved() {")), refuse = setup.substring(setup.indexOf("private void refused("));
        check(approve.indexOf("refused(null);") > 0 && approve.indexOf("refused(null);") < approve.indexOf("new BiometricPrompt.Builder") && refuse.indexOf("under();") < refuse.indexOf("}") && refuse.indexOf("under();") > 0, "a new tap takes the old line away at once, so Cancel leaves none");
        // Without a fingerprint: two steps, and the second one is a hand's (14.1.4)
        check(approve.contains("Authenticators.BIOMETRIC_STRONG) != BiometricManager.BIOMETRIC_SUCCESS) { lock(); return; }") && approve.indexOf("lock(); return;") < approve.indexOf("new BiometricPrompt.Builder"), "a phone without a usable fingerprint goes the other way at once");
        String lock = between(setup, "private void lock() {", "private static boolean byHand("), hold = between(setup, "private void held() {", "private void approved() {"), real = between(setup, "private static boolean byHand(", "private boolean touched(");
        check(lock.contains("Authenticators.DEVICE_CREDENTIAL)") && lock.contains("two.first(") && !lock.contains("approved()") && !lock.contains("ShellState.grant("), "the screen lock alone switches nothing on");
        check(hold.contains("if (two.done(now)) {") && hold.indexOf("two.done(now)") < hold.indexOf("approved();") && hold.contains("if (!front || !hasWindowFocus()) two.up();") && hold.indexOf("hasWindowFocus()") < hold.indexOf("two.done(now)"), "only a finished hold on the open page does");
        check(setup.split("approved\\(\\)", -1).length == 4 && setup.split("ShellState\\.grant\\(", -1).length == 2, "the finger and the hold are the only two ways to it");
        check(real.contains("return from != null && !from.isVirtual() && !from.isExternal();"), "a hand is what the phone's own hardware reports");
        check(setup.contains("boolean hand = byHand(event) && event.isFromSource(InputDevice.SOURCE_TOUCHSCREEN);") && setup.contains("boolean hand = byHand(event) && (event.getFlags() & KeyEvent.FLAG_FROM_SYSTEM) != 0;"), "asked for touches and for keys");
        check(between(setup, "@Override protected void onPause() {", "}").contains("two.end();") && between(setup, "private void opened(", "}").contains("two.end();") && between(setup, "private void watch() {", "TextView stands").contains("if (!current()) two.end();"), "leaving, another company and a lost link end the attempt");
        String step = between(use, "private Object runStep(", "private static boolean forPerson(");
        check(step.contains("boolean acts = RecordRule.TOUCHING.contains(op) && !(\"key\".equals(op) && forPerson("), "every step that touches counts as an agent's, but for the two keys that are the person's");
        check(step.contains("if (acts) acting.incrementAndGet();\n        try {") && step.indexOf("if (acts) { acted = SystemClock.elapsedRealtime(); acting.decrementAndGet(); }") > step.indexOf("} finally {")
                && use.contains("public static long acted() { return acting.get() > 0 ? SystemClock.elapsedRealtime() : acted; }"), "what an agent does on the phone is known from its beginning to its end, also between two touches of one step");
        check(hold.indexOf("if (two.agent(UseService.acted())) { watch(); return; }") > 0 && hold.indexOf("two.agent(") < hold.indexOf("two.done(now)") && between(setup, "private void watch() {", "TextView stands").contains("two.agent(UseService.acted()) ? ShellWords.AGENT"), "and ends the attempt, also in the last moment of a hold");
        check(lock.indexOf("if (!two.begin(SystemClock.elapsedRealtime(), UseService.acted())) { refused(ShellWords.AGENT); return; }") > 0 && lock.indexOf("two.begin(") < lock.indexOf("two.ask(") && lock.indexOf("two.begin(") < lock.indexOf("new BiometricPrompt.Builder"), "its own tap does not begin one");
        check(lock.contains("String asked = device;") && lock.indexOf("if (!asked.equals(device)) return;") > lock.indexOf("onAuthenticationSucceeded(") && lock.indexOf("if (!asked.equals(device)) return;") < lock.lastIndexOf("two.first("), "the lock given for one company does not count for the next one the page opens");
        check(between(setup, "private void watch() {", "TextView stands").contains("if (ShellWords.READER.equals(refusal) && !reader()) refusal = null;"), "the line about a screen reader goes when it is off");
        check(!setup.contains("FLAG_SECURE") && setup.contains("view.setFilterTouchesWhenObscured(true);") && setup.contains("setHideOverlayWindows(true)"), "allow screenshots, not obscured touches or overlays");
        String approval = source("phoneuse/ApprovalPage.java");
        check(setup.contains("extends ApprovalPage") && source("phoneuse/FilesDisclosure.java").contains("extends ApprovalPage")
                && shell("../code/CodeSetup.java").contains("extends ApprovalPage") && approval.contains("!= Display.DEFAULT_DISPLAY) finish();"),
                "approval pages belong on the phone");
        String siteManifest = new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "app/src/site/AndroidManifest.xml")), StandardCharsets.UTF_8);
        for (String page : new String[] { "phoneuse.FilesDisclosure", "shell.ShellSetup", "code.CodeSetup" }) {
            String tag = between(siteManifest, "<activity android:name=\"." + page + "\"", "/>");
            check(tag.contains("android:launchMode=\"singleTask\"") && tag.contains("android:taskAffinity=\"\"")
                    && tag.contains("android:excludeFromRecents=\"true\""), "own excluded task even on older phones: " + page);
        }
        check(approval.contains("if (Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(false);")
                && source("phoneuse/BubbleTyping.java").contains("setRecentsScreenshotEnabled(false);"), "no approval or draft in Android's task thumbnails");
        check(approval.contains("getIntent().getStringExtra(\"device\"), intent.getStringExtra(\"device\")")
                && approval.indexOf("finish();") < approval.indexOf("startActivity(intent);"), "another company opens a new approval page");
        check(approval.contains("clear = null;") && approval.contains("if (--visible == 0) clear = new Object();")
                && use.contains("Object approval = ApprovalPage.captureTicket();") && use.contains("if (approval != ApprovalPage.captureTicket()) throw"),
                "no Autark capture across an approval page");
        String darkCapture = between(use, "private Bitmap coverShot(", "private Bitmap clearShot(");
        check(darkCapture.contains("Object approval = ApprovalPage.captureTicket();")
                && darkCapture.contains("if (approval != ApprovalPage.captureTicket()) throw"),
                "an approval page also stops a dark-screen capture");
        check(setup.contains("if (!FullAccess.available(this) || device == null) finish();"), "off and without a link the page stays and says what to do, it does not close without a word");
    }

    private static void myIdScreen(String main) throws Exception {
        String screen = source("MyIdScreen.java");
        String front = between(screen, "void front()", "void away()");
        check(main.contains("if (myId != null) myId.front();") && screen.contains("returned = () -> send.accept(Json.write(Json.map(\"t\", \"myId.updated\", \"anew\", true)))")
                && front.contains("returned.run()") && front.indexOf("returned.run()") < front.indexOf("status.run()"), "return asks for the current picture even when status stays the same");
        check(between(screen, "boolean ready()", "void close()").contains("if (activity.inFront()) main.postDelayed(status,")
                && between(screen, "void close()", "void front()").contains("main.removeCallbacks(status)")
                && between(screen, "void away()", "boolean asks()").contains("main.removeCallbacks(status)"), "a quick return rechecks availability only while the page is here");

        check(main.contains("if (myId != null) optional(() -> Start.hold(") && main.contains("if (myId != null && !isChangingConfigurations()) optional(() -> Start.let(Start.PAGE));"), "with My ID off the page neither holds it nor lets go of it");

        String notice = source("MyIdNotice.java"), heard = between(screen, "void heard(", "public Object set(");
        check(between(notice, "static void seen(", "static Consumer<String> at(").contains("notices.cancel(TAG, ID)")
                && heard.contains("if (asks()) MyIdNotice.seen(activity);") && heard.indexOf("pad.place(word)") < heard.indexOf("MyIdNotice.seen")
                && front.contains("if (asks()) MyIdNotice.seen(activity);"), "a request's banner goes once its keypad is open, also when it rang first");

        String keys = source("MyIdPad.java");
        check(keys.contains("if (from < to && pad.getContentDescription() == null) explain(pad)")
                && keys.contains("keys.setContentDescription(help)") && keys.contains("pad == keys && keys.isShown() && screen.reader()")
                && keys.contains("keys.announceForAccessibility(help)") && keys.contains("TalkBack double taps") && keys.contains("enter the numbers there")
                && keys.contains("tap with one finger"), "the pad explains direct taps and the other way to answer before any key works");
        check(keys.contains("MyIdScreen.glass(event)") && !keys.contains("setOnClickListener"), "the explanation is not another way to press a key");
        check(keys.contains("build(word.optBoolean(\"newNumbers\"), word.optBoolean(\"paste\"))") && keys.contains("newNumbers ? \"New numbers\" : \"Try again\"")
                && keys.contains("else if (\"again\".equals(mode)) call = \"again\";"), "the retry key takes the page's label, not a different action");
        check(keys.contains("waits = word.optBoolean(\"waits\")") && keys.contains("if (\"again\".equals(mode)) PairLook.enable(action, !waits);")
                && keys.contains("view.isEnabled()"), "a retry that has to wait holds its own key, not Scan");
    }

    private static String between(String all, String from, String to) {
        int start = all.indexOf(from), end = all.indexOf(to, start + from.length());
        check(start >= 0 && end > start, "\"" + from + "\" and after it \"" + to + "\"");
        return all.substring(start, end);
    }

    private static String source(String name) throws Exception {
        return new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "app/src/main/java/com/teydralab/autark/android", name)), StandardCharsets.UTF_8).replace("\r\n", "\n");
    }

    private static String shell(String name) throws Exception {
        return new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "app/src/site/java/com/teydralab/autark/android/shell", name)), StandardCharsets.UTF_8);
    }

    private static void check(boolean condition, String what) {
        assertions++;
        if (!condition) throw new AssertionError(what);
    }
}
