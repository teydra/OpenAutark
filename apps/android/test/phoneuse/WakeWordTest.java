// Owns: host checks of "Hey Autark" around its listener (task 2.1.29, 19.12.2026) – the words leave the take's text in the
// spellings recognizers write, and nothing else does – and the wiring: the switch is the phone's own (Hotword, the bubble's
// preferences, off by default), the page can only ask whether it is ready, the service holds the microphone for it
// (KeepAlive.hotword), no recognizer of the phone is in it, and the bubble hands the listener's microphone to the take, answers
// on the screen and lets go of it before it opens another (TodoButton). WakeEarTest has the handover itself, WordEarTest the
// hearing. Never: a device test (microphone, battery).
package com.teydralab.autark.android.phoneuse;

public final class WakeWordTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static void after(String said, String rest) {
        String got = WakeWord.after(said);
        check(rest.equals(got), "“" + said + "” gives “" + got + "”, not “" + rest + "”");
    }

    private static String source(String path) throws java.io.IOException {
        return new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(System.getProperty("autark.android"), path)), java.nio.charset.StandardCharsets.UTF_8).replace("\r\n", "\n");
    }

    private static String part(String source, String from, String to) {
        int at = source.indexOf(from);
        check(at >= 0, "there is " + from);
        return source.substring(at, source.indexOf(to, at + from.length()));
    }

    /** Task 8.1.28: the locked phone with no PC in reach. It takes his words down, they are heard once the PC is there, and then they are
     *  words in the line and nothing more. */
    private static void withoutPc(String button, String follow, String begins) throws Exception {
        String at = "app/src/main/java/com/teydralab/autark/android/";
        check(begins.contains("else if (said != null && link != null && (!wakeAny || link.reachable())) startDictation(link, null, null, said);"),
                "the words start a locked take without a PC, any voice does not: nobody could check it, and it may be anybody's");
        String starts = part(button, "    private void startDictation(", "\n    }\n");
        check(starts.contains("if (talks && dark && !wakeAny) mine[0].later(link.origin());") && starts.indexOf("mine[0].later(link.origin())") < starts.indexOf("mine[0].start()"),
                "only a take of the locked phone waits for the PC, and it says so before its first sound");
        String over = part(button, "    private void dictated(", "\n    }\n");
        check(over.indexOf("if (take.waits()) {") > 0 && over.indexOf("if (take.waits()) {") < over.indexOf("if (take == darkTake && sendAfter == null)")
                && part(over, "if (take.waits()) {", "return;").contains("dropSend();") && part(over, "if (take.waits()) {", "return;").contains("oneMoreLater();")
                && part(over, "if (take.waits()) {", "return;").contains("voiceChanged();"),
                "kept: no Send goes on without its words, the PC's return brings them, and the phone listens again at once");
        check(part(over, "if (take.waits()) {", "return;").contains("say(link != null && link.reachable() ? \"Autark could not hear it yet. Your words are kept.\" : \"No connection to Autark. Your words are kept.\");"),
                "a PC that is there and could not hear is not called gone");
        String later = part(button, "    private void oneMoreLater() {", "    /** A kept recording needs no line");
        for (String acts : new String[] { "SpokenTurn", "WakeTalk", "WakeHost", "calls.said", "submit(", "callByVoice", "startCall", "messages.send", "finishDictation", "hangUp" })
            check(!later.contains(acts), "what was asked for hours ago does not begin by itself: " + acts);
        String kept = source(at + "phoneuse/LaterTake.java");
        check(!kept.substring(kept.indexOf("package ")).contains("SpokenTurn") && !kept.substring(kept.indexOf("package ")).contains("UseLink"), "nor does LaterTake read what the words ask for");
        check(later.contains("waitAlone(company, one.words, one.voice,") && !later.contains("setText(") && later.contains("&& !guarded()) say("),
                "each is an entry of its own that waits: nobody's typing or take is disturbed, and the locked screen shows none of it");
        check(later.contains("if (closed || epoch != draftEpoch || link == null || !company.equals(link.origin())) { round.leave(); laterDue.more(); hearLater(); return; }"), "never into another company's line");
        check(part(button, "    private void hearLater() {", "\n    }").indexOf("laterDue.begins();") < part(button, "    private void hearLater() {", "\n    }").indexOf("LaterTake.hear(") && part(button, "    private void hearLater() {", "\n    }").contains("laterDue.begins();")
                && later.contains("laterDue.ended(round.waits);"), "a sentence that ends while an earlier one is heard gets its own round (LaterTakeTest)");
        check(later.contains("one.take::taken, one.take::leave,"), "a take goes only once its words are written down (waitAlone, DraftHomeTest)");
        check(later.contains("\"Hey Autark: \" + round.said.size()") && !part(later, "android.util.Log.i(", ");").contains("words"), "the log counts them and holds none of his words");
        check(follow.contains("hearLater();") && button.contains("main.removeCallbacks(later);"), "each look comes by – the PC's return and the unlock are two – until the service ends");
        check(part(button, "    private void dropDictation() {", "    // ----").contains("boolean waits = dictation != null && (dictation == darkTake || dictation.later());")
                && part(button, "    private void dropDictation() {", "    // ----").contains("Runnable left = waits ? () -> { recoverTakes(); oneMoreLater(); } : recover;"), "a take that is broken off waits as well, also one a tap on the mic took over");
        String tapped = part(button, "    private void submit(boolean omitPage, SpokenTurn.Request said) {", "\n    }");
        check(tapped.contains("dictation.later(null);") && tapped.indexOf("dictation.later(null);") < tapped.indexOf("finishDictation();"), "sent by hand it goes now, as a recording if nobody hears it");
        String dictation = source(at + "phoneuse/Dictation.java");
        check(source(at + "phoneuse/WakeTalk.java").contains("public boolean later() { return take.later(); }") && dictation.contains("later = company != null;"), "the turn knows that a take waits: one said before the words were known is kept (SpokenTurn.waits)");
        check(source(at + "phoneuse/WakeTalk.java").contains("public boolean alone() { return link == null || !link.reachable(); }"), "and it knows when no PC is in reach: a shorter quiet ends it then");
        check(dictation.contains("if ((!held.isEmpty() || link != null && !link.reachable()) && held.waits()) {") && dictation.contains("held.later(null);"), "heard to its end with the PC there it is a take like any other");
    }

    /** Task 2.1.171: a still dark phone is not looked at every 2 s any more (WakeLook), so each state followWake reads has to tell of its
     *  change. One of these lines gone, and the phone lies there deaf until the rare look. */
    private static void quietDark(String button, String follow, String hotword) throws Exception {
        String at = "app/src/main/java/com/teydralab/autark/android/";
        String begins = part(button, "    void start() {", "\n    }"), ends = part(button, "    void close() {", "\n    }\n");
        check(button.contains("wakeCheck = () -> { wakeLook.byTime(); followWake(); };") && follow.contains("if (next != WakeLook.NONE) main.postDelayed(wakeCheck, next);")
                && follow.lastIndexOf("main.removeCallbacks(wakeCheck);", follow.indexOf("main.postDelayed(wakeCheck, next)")) > follow.indexOf("wakeLook.next(")
                && !hotword.contains("CHECK_MS"), "one next look at a time, and WakeLook says when");
        check(follow.contains("wakeLook.next(now, on || summoned && root != null, inUse() || news || calling || opening || proving || wakeTake || micBusy(), Math.min(wakePace.due(now), left ? wakeRest.due(now) : Long.MAX_VALUE));")
                && follow.contains("return !watchingLock || power == null || power.isInteractive();"), "rare only while nobody is at the phone and nothing is under way");
        // the screen and the lock, the switches, other recordings and the app's own hushed one
        String screen = part(button, "    private final BroadcastReceiver lockChanged", "    private final SharedPreferences.OnSharedPreferenceChangeListener lockChoice");
        check(begins.contains("new IntentFilter(Intent.ACTION_SCREEN_OFF)") && begins.contains("filter.addAction(Intent.ACTION_SCREEN_ON);") && begins.contains("filter.addAction(Intent.ACTION_USER_PRESENT);")
                && screen.contains("main.post(() -> { sync(); opened(); });") && part(button, "    private void sync() {", "    // ---").contains("followWake();"), "event: the screen and the lock");
        check(screen.contains("\n            wakeRest.there("), "a press so short that the screen is dark again before followWake looks: the receiver itself ends the rest, on every one of its broadcasts");
        check(button.contains("if (Hotword.KEY.equals(key) || lock) main.post(this::followWake);"), "event: the switch and the choice for the locked phone");
        check(part(button, "        @Override public void onRecordingConfigChanged(", "\n        }").contains("followWake();") && begins.contains("registerAudioRecordingCallback(recordings, main)"),
                "event: another app's recording, and the app's own hushed one");
        // the audio mode: a phone call or one of another app
        check(begins.contains("mode = now -> followWake();") && begins.contains("audio.addOnModeChangedListener(main::post, mode);") && ends.contains("if (modeOver != null) modeOver.run();"),
                "event: a call begins or ends");
        // the way to the PC: it stands, and it is gone (30.12.2026: of the company on screen, the others are linked beside it)
        String link = source(at + "phoneuse/UseLink.java");
        check(begins.contains("UseLink.onReach(() -> { voiceChanged(); main.post(this::waitsChanged); main.post(this::cameBack); });") && ends.contains("UseLink.onReach(null);") && link.contains("        link.onLinked(this::reach);")
                && link.contains("        link.onUnlinked(this::reach);")
                && link.contains("private void reach() { if (linked == this) tellReach(); }"), "event: the PC can be reached, or no longer");
        // the app's own voices: a call, the page's microphone, its take, the dot's call
        String keep = source(at + "KeepAlive.java"), service = source(at + "phoneuse/UseService.java");
        check(part(keep, "    private static void follow(Context context) {", "KeepAlive created").contains("tellVoice();") && part(keep, "    private void apply() {", "boolean on").contains("tellVoice();")
                && part(keep, "    private static void tellVoice() {", "\n    }").contains("UseService.voiceChanged();"), "event: a voice of the app begins or ends");
        check(part(service, "    public static void took(Object take) {", "\n    }").contains("voiceChanged();") && part(button, "    void microphone() {", "\n    }").contains("voiceChanged();")
                && part(button, "    private void callChanged() {", "\n    }").contains("voiceChanged();"), "event: the page's microphone and take, a call from the bubble");
        // the listener itself: it hears, it is mute, it was stopped by anybody, its words became a take
        check(part(button, "    private void listen() {", "    private void wakeLost(").contains("() -> main.post(() -> { if (wake == listener) followWake(); })"), "event: the microphone gives sound, or none any more");
        check(part(button, "    private void stopWake() {", "\n    }").contains("lookSoon();") && part(button, "    private void woke() {", "boolean dark").contains("lookSoon();")
                && part(button, "    private void lookSoon() {", "\n    }").contains("main.postDelayed(wakeCheck, WakeLook.CHECK_MS);"), "whoever stops it gets it back");
        // a PC that stays away: the sleeping phone finds it again only by the alarm (WakePaceTest has when, WakeLookTest a whole night)
        String tries = part(button, "    private void wakeTry() {", "\n    }"), alarm = source(at + "phoneuse/WakeAlarm.java");
        check(follow.contains("boolean would = on && darkToo && pc != null && state != WakeWhen.HIDDEN && state != WakeWhen.RESTS;") && follow.contains("wakeAlarm.at(wakePace.rings(now, would && !gives));") // the listener's own microphone keeps the processor on, and the link tries by itself
                && button.contains("    private final WakeAlarm wakeAlarm;") // there before the first look, whoever starts it
                && ends.contains("wakeAlarm.close();"), "the alarm follows each look and ends with the service");
        check(tries.indexOf("wakePace.rang(") >= 0 && tries.indexOf("wakePace.rang(") < tries.indexOf("pc.reconnect();") && tries.indexOf("pc.reconnect();") < tries.indexOf("followWake();"),
                "it rang: awake, one try, and a look that holds the processor before Android lets go of it");
        check(alarm.contains("alarms.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, time, ring);") && alarm.contains("setPackage(context.getPackageName())")
                && alarm.contains("Context.RECEIVER_NOT_EXPORTED"), "it wakes the sleeping phone, and only the app hears it");
        // a word nobody heard: the phone's log says what the gate and the net did meanwhile
        check(part(button, "    private void woke() {", "boolean dark").contains("wakeTally(wake, ") && part(button, "    private void stopWake() {", "\n    }").contains("wakeTally(listener, ")
                && follow.contains("if (wakeLook.rare() && wake != null) wakeTally(wake, "), "what the listener did is in the log at the words, at its end and at each rare look");
        check(ends.contains("main.removeCallbacks(wakeCheck); stopWake(); letSleep(); wakeAlarm.close();") && part(button, "    private void lookSoon() {", "\n    }").contains("if (closed) return;"), "closed: no look and no lock stays");
        // nothing else of the app's file sharing wakes it meanwhile
        String shared = source(at + "phoneuse/SharedFiles.java");
        check(!part(shared, "    SharedFiles(Context app, String device) {", "\n    }").contains("postDelayed") && shared.contains("if (files.open() && !stopped.get()) timer.postDelayed(cleanup, SWEEP_MS);"),
                "shared files run a timer only during a copy");
    }

    /** 26.12.2026: a hit the ear is not certain of needs the greeting (WakeProof): the name alone is mostly talk about Autark. */
    private static void greeted() throws Exception {
        for (String called : new String[] { "Hey Autark.", "Hey, Autark, ruf Thomas an.", "Hallo Autark", "Ey Autark, schreib Mama", "Also gut, okay, hey Autark, wie spät ist es?", "Hey Ortaque, I need an overview",
                "Hey-oh-tar, call Thomas.", "Ihr Autark, ruf Thomas an.", "EO Tark, call Thomas.", "How talk, call Thomas.", "Halo Turk, ruf Thomas an.", "Geotac ruf Thomas an." })
            check(WakeWord.called(called) && WakeWord.heard(called), "“" + called + "” is a call");
        for (String bare : new String[] { "Autark.", "Autark, ruf Thomas an.", "Auto ark.", "Out arc.", "Oh tar.", "Or talk.", "All talk.", "At arc.", "Tark.", "Autark ist echt gut." })
            check(!WakeWord.called(bare) && WakeWord.bare(bare), "“" + bare + "” has no greeting");
        for (String alone : new String[] { "Autark.", "Oh tar.", "Auto ark!", "Hey Alter." }) check(WakeWord.bareAlone(alone), "“" + alone + "” says nothing else");
        for (String more : new String[] { "Autark, ruf Thomas an.", "Oh tar, call Thomas.", "Hey Alter, was geht?", "Hey Autark.", "Hey Ottawa." }) check(!WakeWord.bareAlone(more), "“" + more + "” does, or is not bare");
        for (String friend : new String[] { "Hey Alter.", "Hey, Alter, was geht?", "Hey Alda", "Ey Alter, ruf Thomas an.", "Hey Alte" })
            check(!WakeWord.called(friend) && WakeWord.bare(friend), "“" + friend + "” greets somebody else");
        for (String other : new String[] { "", "Wir ernähren uns hauptsächlich von Gemüse", "Hey Peter", "Hey doctor", "Hey, order the pizza" }) check(!WakeWord.called(other), "“" + other + "” is no call");
        for (String soft : new String[] { "Nie oft.", "Nie auf.", "Die oben.", "Geh auf." }) check(WakeWord.tune(soft) && !WakeWord.called(soft), "“" + soft + "” has only the tune of the words");
        for (String other : new String[] { "", "Wie", "Autark.", "Ohrtag.", "So aus.", "Wie alt.", "Nie auf dem", "Hey Peter", "Wie oftmals", "Drei Uhr", "Σήμερα βρέχει" }) check(!WakeWord.tune(other), "“" + other + "” has not");
        for (String near : new String[] { "Hey Ottawa, was hat Anna geschrieben?", "Aotar, tell the team that I am sick." }) check(!WakeWord.called(near) && !WakeWord.bare(near), "“" + near + "” the PC may know");
        String button = source("app/src/main/java/com/teydralab/autark/android/phoneuse/TodoButton.java"), follow = part(button, "    private void followWake() {", "\n    }\n");
        check(follow.contains("boolean proving = wake != null && !wakeTake && wake.proving();") && follow.contains("if (wake != null && !wakeTake && !proving && (wakeDark != dark"),
                "nobody takes the microphone from a look at the words: not for another ear, not for rest");
        String hotword = source("app/src/main/java/com/teydralab/autark/android/phoneuse/Hotword.java");
        String dictation = source("app/src/main/java/com/teydralab/autark/android/phoneuse/Dictation.java");
        check(hotword.contains("ear instanceof VoiceGate ? new WakeProof(() -> Dictation.looks(language, locked)) : null;") && dictation.contains("link.reachable() ? WakeProof.meant(link.request(\"calls.said\", WakeProof.question(text, locked), WakeProof.JUDGE_MS)) : null;"),
                "the words' ear has its uncertain hits looked at by whoever hears a take's first seconds, and judged by the PC");
        String called = part(dictation, "    void called(", "\n    }\n");
        check(called.contains("if (always || proved == null) return;") && called.contains("main.post(() -> { if (!cancelled) sure.run(); });"), "a take of such a call is somebody's from the start, and says so once");
    }

    public static void main(String[] args) throws Exception {
        for (String words : new String[] { "Hey Autark", "hey autark,", "Hey, Autark!", "Hey Autarch", "hey auto ark", "Hi Autark.", "Hej autark", "heyautark",
                "Hey Autarq", "hey Autárk", "Hey OTAK", "Hey, Otalk.", "Hey Otark –", "Hey out arc", "Hey Mark", "Autark,", "Hallo Autark" }) {
            after(words, "");
            after(words + " schreib mir eine Mail", "Schreib mir eine Mail");
        }
        // what the PC's German recognizer (fastconformer-de) wrote for the words in 13 made-up voices
        for (String words : new String[] { "Hei Autak.", "Hei au Tag,", "Hei au Tark.", "Hei Authak.", "Ei autak,", "Ei autok,", "Hei Autac,", "Hei AU Tag,",
                "Hei Autra,", "Ei Autag,", "Hei audac,", "Hey autag,", "Herr Auta,", "Herr Autaki" }) {
            after(words + " wie wird das Wetter morgen?", "Wie wird das Wetter morgen?");
        }
        after("Hey Autark, \"quote\" this", "\"quote\" this");
        after("Hey Autark. Über den Bericht.", "Über den Bericht.");
        for (String other : new String[] { "", "Schreib mir eine Mail", "Hey, are you there", "The car is parked", "Das Auto parkt hier" }) after(other, other);
        // the take begins a moment before the words, so what was said just before them goes too (review of PR 837, finding 3)
        after("Okay. Hey Autark, schreib Mama", "Schreib Mama");
        after("Ähm, hey Autark schreib Mama", "Schreib Mama");
        after("So. Hey Autark, schreib Mama", "Schreib Mama");
        after("Und dann hey Autark schreib Mama", "Schreib Mama");
        after("Ja genau. Hey Autark. Schreib Mama.", "Schreib Mama.");
        after("Also gut, okay, hey Autark, wie spät ist es?", "Wie spät ist es?");
        after("Mama sagt Autark schreib", "Mama sagt Autark schreib"); // a name alone only as the first word
        after("Eins zwei drei vier fünf sechs hey Autark", "Eins zwei drei vier fünf sechs hey Autark"); // too far in
        // the text check of a take's first seconds: a wrong reaction holds no words
        for (String called : new String[] { "Hey Autark", "Okay. Hey Autark, schreib", "Hei Autak.", "Autark, wie wird das Wetter", "ähm hey otark" }) {
            check(WakeWord.heard(called), "“" + called + "” holds the words");
        }
        for (String other : new String[] { "", "Schreib mir eine Mail", "Hey, are you there", "The car is parked", "Das Auto parkt hier",
                "He told me about it", "Ich habe heute keine Zeit", "Er hat ein Auto gekauft", "Und dann sagte er, ja" }) {
            check(!WakeWord.heard(other), "“" + other + "” holds no words");
        }

        // 22.12.2026, the locked emulator: what an English recognizer wrote for real "Hey Autark"s – every one was thrown away
        for (String called : new String[] { "Hey-oh-tar, call Thomas.", "Hey Ortaque, I need an overview of all", "Hey, Otarque. Call Thomas." }) {
            check(WakeWord.heard(called), "“" + called + "” holds the words by their sound");
        }
        after("Hey-oh-tar, call Thomas.", "Call Thomas.");
        after("Hey Ortaque, I need an overview of all", "I need an overview of all");
        for (String other : new String[] { "Hey, other people do that", "Eh, oder wir gehen", "Hey there, come in", "Hey, order the pizza",
                "Herr Otto kommt", "Hey doctor", "He told her", "Hi Walter", "Hey Peter", "He ordered it" }) {
            check(!WakeWord.heard(other), "“" + other + "” only sounds a little like them");
        }
        // 22.12.2026, 600 sentences in computer voices: the ear heard the words and the text check threw more than half away,
        // because the PC's recognizers write neither the greeting nor the name – by the first words' sound together they count
        for (String words : new String[] { "Ihr Autark,", "Hier auTag,", "E Autarc,", "Eottak,", "Ehe Ottak,", "Geotac", "Die Otag,", "E-Attack.", "Heartak,",
                "Ihr Alltag,", "Eau outtak,", "E. Ottark", "A autark", "Eotarch,", "Payot Ack.", "Heya Tark,", "He ought arc", "Halo Turk,", "Hey, I'll talk." }) {
            check(WakeWord.heard(words + " ruf Thomas an."), "“" + words + "” sounds like the words");
            after(words + " ruf Thomas an.", "Ruf Thomas an.");
        }
        // the name glued to the next word, and one further off right before a word that calls or joins (the same recordings, the emulator)
        String[][] bent = { { "Heotagbuch einen Tisch für vier", "Buch einen Tisch für vier" }, { "Hel o tagstell ein Wecker auf 7 Uhr.", "Stell ein Wecker auf 7 Uhr." },
                { "Hier auch Tagruf an der Maie an.", "Ruf an der Maie an." }, { "Hi Otter, ruft Thomas an.", "Ruft Thomas an." },
                { "Hotar call Thomas.", "Call Thomas." }, { "He, au, tag, dritte Montagsrunde bei.", "Dritte Montagsrunde bei." }, { "Hey-ya, Doc Cole Thomas.", "Cole Thomas." }, { "Hey up Tarth, join the meeting.", "Join the meeting." },
                { "Hearta, tritt der Besprechung bei.", "Tritt der Besprechung bei." },
                { "He ought our call and a mayor.", "Call and a mayor." }, { "He ought to make a note.", "Make a note." }, { "Here I'll talk right to the team", "Right to the team" }, { "Healtaric call Thomas.", "Call Thomas." },
                { "Die Autarkrufe an der Meier an.", "Rufe an der Meier an." } };
        for (String[] one : bent) { check(WakeWord.heard(one[0]), "“" + one[0] + "” holds the words"); after(one[0], one[1]); }
        for (String other : new String[] { "Herr Otter kommt heute", "Hey, the talk was good", "Der Tag war gut, ruf Thomas an", "Please call Thomas", "Dann ruf Thomas an",
                "I will call Thomas", "Heute noch Thomas anrufen", "You should join the meeting", "Let us call Thomas", "Leute, ruft Thomas an", "He has to call Thomas", "He bought a car", "The light is on", "Hey all of you", "Der Beruf ist schwer", "Ein Anruf von Thomas" }) {
            check(!WakeWord.heard(other), "“" + other + "” holds no words");
        }
        // the name bent beyond its sound, the English command behind it written down well (the emulator, 22.12.2026)
        for (String words : new String[] { "Hey or type,", "He or Ty,", "Hail to our", "Hey, all of our", "Hey, what's up?", "Here you are, Tarek,", "Hey, the talk," }) {
            check(WakeWord.heard(words + " call Thomas."), "“" + words + "” before a command are the words");
            after(words + " call Thomas.", "Call Thomas.");
        }
        after("He ordered Col'Animea.", "Col'Animea.");
        after("Hey, if it's hard, join the meeting.", "Join the meeting.");
        for (String other : new String[] { "He will call Thomas", "He had to call Thomas", "Hey, can you call Thomas?", "Hey guys, join the meeting", "Hey, come join us", "He missed our call",
                "Here is the call", "He never called", "Hey, it is cold outside", "Hey Siri, call Thomas", "Hey, what is up with Thomas?", "We said hey, then call Thomas", "Herr Huber ruft Thomas an" }) {
            check(!WakeWord.heard(other), "“" + other + "” is a sentence of its own");
        }
        // what people say beside the phone does not, nor what sounds like it further in
        for (String other : new String[] { "Heute Abend dann auch im Park", "Heute kann ich nicht", "Hätte ich das gewusst", "Guten Tag, Herr Huber", "Hey, guten Tag",
                "Der Tag war lang", "Ein Auto kam von links", "Mein Auto ist kaputt", "Wir hatten keine Zeit", "Hey Leute, kommt ihr", "It is quite dark outside already",
                "Hey, I will talk to him", "Hat er angerufen?", "Europa klar befördern", "Als ob sich die Erde bewegt, oder?", "Dann hat auch keiner gefragt" }) {
            check(!WakeWord.heard(other), "“" + other + "” does not sound like the words");
        }
        // 23.12.2026: "you" sounds like the name's own beginning, so other speech that starts with it came through
        for (String other : new String[] { "You talk", "You attack", "You took", "You do your dance?", "Your top five.", "You order it" }) check(!WakeWord.heard(other), "“" + other + "” is a sentence");
        for (String words : new String[] { "Your talk,", "Your tark" }) check(WakeWord.heard(words + " ruf Thomas an."), "“" + words + "” is near enough to be the words");
        check(WakeWord.heard("You, hey Autark, call Thomas"), "the name behind a “you” is the name");
        // two hearings of one sound: the first seconds' text held the words, the whole take's lost them
        String[][] twice = { { "Hier oben, ruft Thomas an.", "He, autark, ruft Thomas an.", "Ruft Thomas an." },
                { "Hier oben, ruft Thomas an.", "Hey Autark, ruf Thomas", "Ruft Thomas an." },
                { "Hey Autark, ruf Thomas an.", "Hier au da", "Ruf Thomas an." }, // it has them itself
                { "Hier oben, ruft Thomas an.", null, "Hier oben, ruft Thomas an." }, // not checked yet
                { "Hier oben, ruft Thomas an.", "Hey Autark.", "Hier oben, ruft Thomas an." }, // nothing behind them to find
                { "Eins zwei drei vier fünf sechs sieben acht ruf an", "Hey Autark, ruf an", "Eins zwei drei vier fünf sechs sieben acht ruf an" } };
        for (String[] one : twice) check(one[2].equals(WakeWord.after(one[0], one[1])), "“" + one[0] + "” after “" + one[1] + "” gives “" + WakeWord.after(one[0], one[1]) + "”");
        greeted();
        String takes = source("app/src/main/java/com/teydralab/autark/android/phoneuse/Dictation.java");
        check(takes.contains("-> firstSaid = first.hear(wav, before);") && takes.contains("called && !doubted() ? check.after(text, firstSaid) : text") && takes.contains("called ? rest(text()) : held.words()"),
                "the take keeps what its check heard and cuts its text by it, once it is in no doubt");
        String talks = source("app/src/main/java/com/teydralab/autark/android/phoneuse/WakeTalk.java");
        check(takes.contains("int given() { return rest(given).length(); }") && talks.split("from = take\\.given\\(\\);", -1).length == 3 && !talks.contains("from = heard"),
                "the next answer begins behind the words as they are by then: the name leaves them when a doubt ends");
        check(takes.contains("void deaf(boolean on) { deaf = on; mic.own(on); }"), "the microphone is told when the phone itself speaks: a soft call's lift does not follow it (Lift)");
        // 23.12.2026: the name written down as other words – near them, so the PC's model is asked (WakeCheck.holds)
        for (String near : new String[] { "Hey Ottawa, was hat Anna geschrieben?", "Aotar, tell the team that I am sick.", "Her Otter ruft die anderen Maya an." }) {
            check(!WakeWord.heard(near) && WakeWord.near(near), "“" + near + "” does not hold the words and is near them");
        }
        for (String far : new String[] { "", "…", "Wir ernähren uns hauptsächlich von Gemüse", "Σήμερα βρέχει" }) check(!WakeWord.near(far), "“" + far + "” is not near them");
        String[][] cut = { { "Hey Ottawa, was hat Anna geschrieben?", "Was hat Anna geschrieben?" }, { "Hey Ottawa.", "" }, { "Hey Ottawa", "" },
                { "Hi El Tar. When does the next train leave?", "When does the next train leave?" }, // its W is no k
                { "Hey Out, tritt der Besprechung bei.", "Tritt der Besprechung bei." }, { "Hey Ot tell Anna, Thomas and Maya", "Hey Ot tell Anna, Thomas and Maya" },
                { "Her Otter ruft die anderen Maya an.", "Her Otter ruft die anderen Maya an." }, // nothing says where the name ends: whole
                { "Zwischendurch, sagt Anna, sprechen wir", "Zwischendurch, sagt Anna, sprechen wir" } }; // not near them: no name to cut
        for (String[] one : cut) check(one[1].equals(WakeWord.afterNear(one[0])), "“" + one[0] + "” gives “" + WakeWord.afterNear(one[0]) + "”");
        String named = part(takes, "    static Boolean named(UseLink link, String text) throws Exception {", "\n    }");
        check(takes.contains("check.near((text) -> named(link, text));") && named.contains("if (link == null || !link.reachable()) return null;")
                && named.contains("return WakeCheck.yes(link.request(\"calls.said\", WakeCheck.question(text), WakeCheck.NAME_MS));") && named.contains("catch (UseLink.Refused refused) { if (!link.reachable()) return null; throw refused; }")
                && takes.contains("checked(check.holds(all));") && !takes.contains("WakeWord.heard(") && takes.contains("all = whole(all);\n                    if (check.says(all)) checked(true);"),
                "both hearings of a take decide by the check, and it asks the PC, whose silence is no \"no\" when it is not there; heard once more in one piece, the plain name is enough");
        check(takes.contains("if (words == null || cancelled) return;") && takes.contains("main.post(() -> { if (!cancelled) say.run(); });"), "an answer after the take was cancelled does not bring it back");

        String hotword = source("app/src/main/java/com/teydralab/autark/android/phoneuse/Hotword.java");
        check(hotword.contains("getBoolean(KEY, false)"), "the switch is off by default");
        check(hotword.contains("getSharedPreferences(\"todo_button\""), "the switch is this phone's own, beside the bubble's");
        check(hotword.contains("new WakeEar(new Mic(context, true), ear, SpokenAudio.samples(BACK_MS), ear instanceof VoiceGate, proof)") && hotword.contains(": new WordEar(net(context, R.raw.hey_autark), locked ? WordEar.LOCKED : 0)"), "the app's own ear on one open microphone, a keener one on the locked phone");
        check(hotword.contains("anyVoice(context, locked) ? new VoiceStart()") && hotword.contains("return !locked && on(context) && always();")
                && hotword.contains("static boolean always() { return false; }"), "without the words: off for everybody, whatever an earlier build stored (24.12.2026)");
        String manifest = source("app/src/main/AndroidManifest.xml");
        check(!hotword.contains("SpeechRecognizer") && !manifest.contains("android.speech.RecognitionService"),
                "no recognizer of the phone: it opened and closed the microphone for every utterance and was deaf in between");
        for (String file : new String[] { "Hotword", "WakeEar", "WordEar", "MicRun" }) {
            String code = source("app/src/main/java/com/teydralab/autark/android/phoneuse/" + file + ".java");
            check(!code.contains("http") && !code.contains("UseLink") && !code.contains("FileOutputStream"), file + ": nothing goes out or is kept before the words");
        }
        String port = source("app/src/main/java/com/teydralab/autark/android/NativePort.java");
        String hey = part(port, "case \"bubble.hey\": {", "\n            }");
        check(hey.contains("Hotword.available(activity)") && hey.contains(".put(\"ready\", com.teydralab.autark.android.phoneuse.Hotword.ready(activity))"),
                "the page may ask whether Hey Autark is ready on a supported phone");
        check(!port.contains("\"hotword\"") && !port.replace("Hotword.available(activity)", "").replace("Hotword.ready(activity)", "").contains("Hotword"),
                "readiness only: the bubble still has the only switch");
        check(source("app/src/main/java/com/teydralab/autark/android/phoneuse/TodoButton.java").contains("quickRow(Hotword.row(service), this::toggleHotword, true)")
                && !source("app/src/main/java/com/teydralab/autark/android/phoneuse/TodoButton.java").contains("alwaysRow"), "its one switch stands in the bubble (24.12.2026)");
        check(hotword.contains("return on(context) && BubbleLock.shows(BubbleSettings.choice(place(context)), true);"), "on the locked phone unless the bubble's choice for it is Off");
        String keep = source("app/src/main/java/com/teydralab/autark/android/KeepAlive.java");
        check(keep.contains("mic = on || hotword;"), "the service holds the microphone while it listens");
        check(keep.contains("listen == listening && micHeld == mic) return;"), "a microphone type Android refused is asked for again");
        check(keep.contains("service.micHeld && service.live"), "the bubble's call logic still sees only the page's voice");

        String button = source("app/src/main/java/com/teydralab/autark/android/phoneuse/TodoButton.java");
        String follow = part(button, "    private void followWake() {", "    private void listen() {");
        check(follow.contains("on = !closed && Hotword.on(service);") && follow.contains("if (!state.may()) stopWake();") && follow.indexOf("if (!state.may())") < follow.indexOf("listen();"),
                "switched off, or the phone in a state it may not listen in (WakeWhenTest): the microphone is not opened");
        check(follow.contains("WakeWhen.now(on, Mic.allowed(service), pc != null, place.getBoolean(HIDDEN, false), dark, darkToo, reached, micBusy());") && follow.contains("if (state == WakeWhen.BUSY) stopWake();"),
                "whoever else uses the microphone goes first");
        check(!follow.contains("if (appFront"), "Autark in front leaves it listening (22.12.2026)");
        // Stanislaus, 23.12.2026: it listens while the bubble is there and never once he put it away; that counts, not what is drawn
        String hides = part(button, "    private void hide() {", "\n    }"), parks = part(button, "    void park() {", "\n    }"), comes = part(button, "    void comeOut(", "\n    }");
        check(hides.contains("putBoolean(HIDDEN, true)") && hides.contains("sync();") && parks.contains("putBoolean(HIDDEN, true)") && parks.contains("sync();")
                && comes.contains("putBoolean(HIDDEN, false)") && comes.contains("sync();") && part(button, "    private void sync() {", "\n    }").trim().endsWith("followWake();"),
                "put away or back, the microphone follows at once");
        check(part(hotword, "    private static android.content.SharedPreferences.Editor flip(", "\n    }").contains("on && putAway(context) ? edit.putBoolean(TodoButton.HIDDEN, false)")
                && part(hotword, "    public static boolean toggle(", "\n    }").contains("flip(context, on).apply();")
                && button.contains("if (HIDDEN.equals(key) && !preferences.getBoolean(HIDDEN, false)) main.post(() -> { if (root == null) sync(); });"),
                "turned on while the bubble is put away, the switch brings it back: never on and silent");
        check(follow.contains("boolean darkToo = dark && Hotword.locked(service), reached = pc != null && pc.reachable();"),
                "locked or dark only where the bubble may stay, with a PC in reach or without (WakeWhen.ALONE)");
        // 2.1.98 and 2.1.99 together: an agent that opened the phone itself opened it for nobody beside it
        String woken = part(button, "    private void woke() {", "    private void wakeLight() {"), begins = part(button, "    private void wakeDictate() {", "    private void wakeWrong(");
        check(button.contains("private boolean guarded() { return locked() || service.agentHolds(); }") && follow.contains("boolean dark = guarded()")
                && woken.contains("boolean dark = guarded();") && begins.contains("if (!guarded()) dictate(said);") && button.contains("boolean dark = guarded(), talks = said != null")
                && part(button, "    private void listen() {", "Hotword.listener(service, dark, language())").contains("boolean dark = guarded();"),
                "a phone an agent holds open is a locked one for whoever speaks");
        check(source("app/src/main/java/com/teydralab/autark/android/phoneuse/UseService.java").contains("return lock != null && lock.held();"), "and that is Relock's word");
        String asked = part(button, "    private void callByVoice(", "    private boolean spokenCall;"), opens = part(button, "    private void opened() {", "\n    }");
        check(asked.contains("if (!guarded()) { spokenCall = false; startCall(") && asked.indexOf("if (!locked()) { callUnheard(") > asked.indexOf("if (!guarded())") && asked.indexOf("if (!locked()) { callUnheard(") < asked.indexOf("whenOpen(")
                && opens.indexOf("if (guarded()) return;") >= 0 && opens.indexOf("if (guarded()) return;") < opens.indexOf("then.run();"),
                "nor does a spoken call start there: nobody unlocked the phone as its owner");
        // Autark's own page goes first with the microphone: before Android hands it out, and for as long as its voice lives
        String chrome = source("app/src/main/java/com/teydralab/autark/android/PhoneChrome.java");
        check(chrome.contains("UseService.microphone();") && chrome.indexOf("UseService.microphone();") < chrome.indexOf("request.grant(resources)")
                && part(button, "    void microphone() {", "\n    }").contains("stopWake();") && part(button, "    private boolean micBusy() {", "\n    }").contains("KeepAlive.voiceLive() || micWatch.page("),
                "the page's voice: the listener lets go first");
        // not on the screen, the bubble comes out for the words alone and goes again; a restart leaves nobody deaf until the app is opened
        String away = part(button, "    private boolean putAway() {", "\n    }");
        check(away.contains("if (!summoned") && away.contains("engaged()") && away.contains("awaiting != null") && away.contains("|| !draftEmpty()"),
                "a called-out bubble stays while anything of the person's is in it");
        check(part(button, "    private void sync() {", "boolean locked").contains("if (UseLink.linked() == null && Hotword.on(service)) MainActivity.linkBehind(service);"),
                "after a restart the link stands without the app's screen");
        // 30.12.2026: every company is linked, not only the one on screen, so the rule names the companies that may (LinkRuleTest).
        String behind = part(source("app/src/main/java/com/teydralab/autark/android/MainActivity.java"), "    private static void linkAll(", "CompanyLink.open(");
        check(behind.contains("for (String company : LinkRule.opens(rows, journal(app), leaving, deleting, pause > 0)) {"),
                "but never to a company the person deleted here or left on all their devices");
        check(hotword.contains("public static boolean ready(Context context) { return on(context) && Mic.allowed(context) && there(context); }")
                && hotword.contains("(!ready(context) ? \"Off\"") && hotword.contains("KeepAlive.hotword(context, ready(context));"),
                "the switch and the notice are on only where the phone can listen");
        check(!hotword.contains("LOCKED =") && !button.contains("Hotword.LOCKED"), "the locked phone has one choice, in the bubble: no switch here sets it, and the old one is not read");
        // the same review: the page's own take is one of the app's own sessions, so MicWatch never sees it
        String takesOver = part(port, "    private PhoneAudioAsk.Done sourceFor(", "\n    }"), takeEnds = part(port, "    private void mixStop(", "\n    }");
        check(takesOver.contains("UseService.takes(source);") && takesOver.indexOf("UseService.takes(source);") < takesOver.indexOf("source.start(")
                && takesOver.contains("source.stop(); UseService.took(source);") && takeEnds.contains("UseService.took(running);")
                && part(button, "    private boolean micBusy() {", "\n    }").contains("UseService.pageTakes()"),
                "a dictation inside the app: the listener lets go before it and stays away until it is over");
        check(follow.contains("boolean taken = wake != null && !wakeTake && (mute || wakeHushed) && micWatch.others();") && follow.contains("taken ? WakeWhen.TAKEN"),
                "another app has the sound: the notice says that and not \"Listening\"");
        check(follow.contains("(wakeDark != dark || wakeAny != Hotword.anyVoice(service, dark))) stopWake();") && button.contains("        wakeDark = dark;\n        wakeAny ="),
                "locked or unlocked meanwhile: the listener starts anew with that state's limit");
        check(follow.contains("boolean gap = opening || state == WakeWhen.BUSY || wake == null && wakePace.soon(now);") && follow.contains("boolean hold = wakePace.holds(now, reached, gap) && would;") && follow.contains("if (hold) stayAwake(next + 2 * WakeLook.CHECK_MS); else letSleep();")
                && button.contains("wakeAwake.acquire(limit);") && part(button, "    private void letSleep() {", "\n    }").contains("wakeAwake.release();"),
                "the dark phone's processor stays on only while it listens with its PC there or tries to reach it, and without one from a take's microphone, or a lost one, until the listener's is open again, which then keeps it on (neither with the bubble put away), by a time limit that outlasts the next look");
        // the rest (WakeRest): no event that comes by here may open the microphone or hold the processor in it, and none may be needed to end it
        check(!button.contains("cycleRest") && !button.contains("hotword_rest") && button.contains("Sleeps after 30 minutes idle"),
                "the bubble explains automatic rest instead of offering a timer");
        int rests = follow.indexOf("if (left && !proving && wakeRest.rests(seen, SystemClock.uptimeMillis())) state = WakeWhen.RESTS;");
        check(rests > follow.indexOf("WakeWhen state = WakeWhen.now(") && rests > 0 && rests < follow.indexOf("state.may()", rests) && rests < follow.indexOf("listen();") && !WakeWhen.RESTS.may()
                && follow.contains("boolean left = state.may() && !interactive;"),
                "a rest is a state that may not listen, set before anything opens or closes the microphone");
        check(follow.indexOf("if (!left) wakeRest.ends(seen, SystemClock.uptimeMillis(), ") > rests && part(button, "    void close() {", "\n    }\n").contains("wakeRest.ends("),
                "a rest that is not due any more, or whose service goes off, has its end in the log too, and the next one its beginning");
        check(follow.contains("state != WakeWhen.HIDDEN && state != WakeWhen.RESTS;") && follow.contains("boolean hold = wakePace.holds(now, reached, gap) && would;") && follow.contains("wakePace.rings(now, would && !gives)"),
                "a rest holds no processor and rings no alarm for the microphone that is closed on purpose");
        check(follow.contains("if (interactive) wakeRest.there(seen, SystemClock.uptimeMillis(), \"the screen is on\");")
                && follow.indexOf("wakeRest.there(") < rests && follow.contains("else if (calling || wakeTake || micBusy()) wakeRest.activity(seen);"),
                "only screen-on ends a rest; a call or recording can extend an active countdown");
        String sense = source("app/src/main/java/com/teydralab/autark/android/phoneuse/WakeSense.java");
        check(follow.indexOf("wakeSense.on(left && state != WakeWhen.RESTS);") > rests
                && button.contains("new WakeSense(service, main, () -> wakeRest.activity(SystemClock.elapsedRealtime()))")
                && sense.contains("sensors.unregisterListener(movement)") && sense.contains("sensors.cancelTriggerSensor")
                && sense.contains("shake.sample(") && !sense.contains("ACTION_POWER") && !follow.contains("charging("),
                "motion only extends a running countdown; no movement sensors at rest, no charger override");
        check(part(button, "    private void woke() {", "\n    }").contains("wakeRest.there(SystemClock.elapsedRealtime(), SystemClock.uptimeMillis(), \"the words were heard\");"),
                "a wake word restarts the countdown, also one that was looked at past its end");
        quietDark(button, follow, hotword);
        withoutPc(button, follow, begins);
        // A panel mic order needs both taps and the same visible draft, not an interrupted/automatic finish.
        String secondTap = part(button, "    private void dictate() {", "\n    }");
        String snapshot = part(button, "    private final class MicDraft {", "\n    }");
        String closingRead = part(takes, "    private SpokenTurn.Closing readClosing(", "\n    }");
        check(secondTap.contains("micDraft.current()") && secondTap.contains("dictation.checkClosing(micDraft.filled())")
                && button.split("\\.checkClosing\\(", -1).length == 2, "only the mic tap asks");
        check(snapshot.contains("guarded()") && snapshot.contains("!words().isShown()") && snapshot.contains("row != openRow")
                && snapshot.contains("files.equals(post.files())") && snapshot.contains("shots.equals(post.shots())")
                && button.contains("!began.current()") && button.contains("if (off) micDraft = null;"), "the same visible unlocked draft and destination");
        check(closingRead.contains("ended.get()") && closingRead.contains("smallModel") && closingRead.contains("\"closingOnly\", true")
                && closingRead.contains("if (hasDraft) question.put(\"draft\", true)") && takes.contains("if (line == null && kept.isEmpty()) closing = readClosing(heard);"),
                "only a complete take and only a closing order; the draft itself stays here");
        // run 51163493262: a line begun earlier, on the phone or in the PC's Tasks field, went out with every spoken note
        String sends = part(button, "        @Override public void send(SpokenTurn.Request request, java.util.function.Consumer<SpokenTurn.Delivery> sent) {", "\n        }"), alone = part(button, "    private void sendAlone(", "    private void sendLocked(");
        String wakeHost = part(button, "    private final class WakeHost implements WakeTalk.Host {", "        private boolean dark()");
        check(woken.contains("wakeFieldVisible = !dark && look == Look.PANEL && words() != null && words().isShown();")
                && woken.indexOf("wakeFieldVisible =") < woken.indexOf("ensure();") && woken.contains("else if (words() != null) wakeDictate();")
                && wakeHost.contains("private final MicDraft visibleDraft;")
                && wakeHost.contains("visibleDraft = wakeFieldVisible && wakeFrom == Look.PANEL ? new MicDraft(link) : null;"),
                "the field already in sight gets a snapshot, even an empty chat, never a later panel");
        String foreign = part(sends, "if (!home.maySubmit(link.origin()) && visibleDraft != null && !dark()) {", "\n            }");
        check(foreign.contains("mayUseDraft(link);") && foreign.contains("waitAlone(link.origin(), request.text,") && foreign.contains("return;")
                && !foreign.contains("putWords(") && !foreign.contains("submit("), "a foreign draft stays put and only the new spoken words wait with their own company");
        String fieldSend = part(sends, "BubbleNow.Row before = visibleDraft", "handsFree = false;");
        check(snapshot.contains("final String text = currentText();") && snapshot.contains("final List<TodoPost.Item> files = post.files();")
                && snapshot.contains("final List<TodoPost.Shot> shots = post.shots();") && snapshot.contains("return matches(currentText())")
                && snapshot.contains("!home.maySubmit(link.origin())") && snapshot.contains("text.equals(now)") && snapshot.contains("!joining.isEmpty()")
                && sends.contains("boolean current = visibleDraft == null ? draftEmpty() && joining.isEmpty() : visibleDraft.current();")
                && sends.contains("boolean mayUseField = home.maySubmit(link.origin()) && words() != null && current && (draftEmpty() || !request.separate(visibleDraft != null, before));")
                && fieldSend.indexOf("visibleDraft.current()") < fieldSend.indexOf("wakeEnded();"),
                "a PC edit, a changed screenshot or a file still arriving keeps the draft out of every spoken send");
        String draftOrder = part(button, "        private void sendDraft(", "\n        }");
        check(sends.contains("if (request.text.isEmpty()) { sendDraft(request); return; }") && draftOrder.contains("drafted() && link == UseLink.linked()")
                && draftOrder.indexOf("drafted()") < draftOrder.indexOf("wakeEnded();") && draftOrder.contains("if (!goes) { if (mayUseDraft(link)) say(\"Not sent. The draft changed.\"); return; }"),
                "a spoken order for the draft alone takes it only as he saw it");
        check(snapshot.contains("final BubbleNow.Row row = openRow;")
                && sends.contains("BubbleNow.Row before = visibleDraft == null ? null : visibleDraft.row;")
                && sends.contains("boolean sameLink = link == UseLink.linked() && (openRow == null || link.origin().equals(openPlace));")
                && sends.contains("SpokenTurn.Request apart = request.apart(before, openRow, sameLink, mayUseField);")
                && sends.contains("if (apart != null) { sendAlone(apart, link.origin()); return; }")
                && sends.indexOf("sendAlone(apart") < sends.indexOf("putWords(request.text);"),
                "the original destination is checked even when the new field is empty, before anything is inserted");
        check(alone.contains("request.hold ? java.util.Collections.singletonList(Outbox.WAIT) : Outbox.marks(")
                && alone.contains("if (request.hold) { waitsChanged(); return; }")
                && alone.indexOf("if (request.hold)") < alone.indexOf("sendOutbox();"),
                "a changed destination keeps the words for review, with no picture, success tick or dispatch");
        // spoken run 51493191796: the panel the words had opened stood open after their call, and the next words took the line in it along
        check(part(button, "    private void callByVoice(", "    private boolean spokenCall;").contains("wakePanel = !dark && look == Look.PANEL && wakeFrom != Look.PANEL && !writes();")
                && part(button, "    private void woke() {", "    private void wakeLight() {").contains("if (look != Look.PANEL || !wakePanel || writes()) wakeFrom = ")
                && button.contains("private boolean writes() { return typing && (over == null || activity != null); }"),
                "a panel left open by a spoken call is not one he writes in, also with an app's keyboard up behind it");
        check(button.split(java.util.regex.Pattern.quote("if (look == Look.PANEL && wakeFrom != Look.PANEL && !writes()) show(wakeFrom);"), -1).length == 3, "nor does that keyboard keep it open");
        check(part(button, "    private void show(Look next) {", "        if (opening) {").contains("wakePanel = false;")
                && part(button, "    private LinearLayout makePanel() {", "return super.dispatchTouchEvent(event);").contains("{ answered(); if (!hangsUp(this, event)) wakePanel = false; }")
                && part(button, "    private void remove() {", "windows.removeView(root)").contains("wakePanel = false;"),
                "a finger on it, or closing it, makes it his again");
        check(part(button, "    private boolean hangsUp(", "    private LinearLayout makePanel() {").contains("if (callIcon == null || !DotCall.PHONE.active()) return false;"),
                "but hanging up there is no writing in it: the icon counts only while a call runs");
        String began = part(button, "    private void startCall(", "    private void callByVoice("), app = part(button, "    private void callInApp() {", "    private String callRoute"), opener = part(button, "    private void callOpens() {", "\n    }");
        check(began.contains("callWake = wakePanel;") && app.indexOf("if (look == Look.PANEL) callWake = wakePanel;") > 0 && app.indexOf("callWake = wakePanel;") < app.indexOf("collapse();")
                && opener.contains("if (opening) wakePanel = callWake;") && opener.indexOf("show(Look.PANEL);") < opener.indexOf("wakePanel = callWake;")
                && !app.contains("show(Look.PANEL)") && !part(button, "    private void checkCall() {", "\n    }").contains("show(Look.PANEL)"),
                "a call that fails opens the panel as it was: the words' own, or his");
        check(alone.contains("put(company, body, new TodoPost(), page, new ArrayList<>(), marks, recipient, request.at);") && !alone.contains("draftSent()") && alone.contains("waitAlone(company, request.text, "),
                "it stays, with its files, and a note that could not go waits as an entry of its own");
        check(alone.contains("boolean people = request.to != null && (request.to.people || request.to.needsRoom());") && alone.contains("boolean dark = locked();") && alone.contains("Outbox.marks(lockChoiceNow(), dark)") && alone.contains("picture = request.hold || people || dark ? null : captureAtSend();") && alone.contains("body = picture == null ? request.text : spokenBody(request.text, page);"),
                "another person gets the words alone: no picture, no word about one");
        check(alone.contains("if (look != Look.PANEL) holdSent();") && alone.contains("clockLine()") && away.contains("|| ticking ||"), "and he sees that it was noted, also with the PC away and with a bubble the words called out");
        // the same run, Android 12: after the panel's first opening Android gives no picture until a restart, and the note waited for a tap
        String submits = part(button, "    private void submit(UseLink pc, String text, TodoPost.Page picture, BubbleNow.Row to, List<String> tapped, long at, Map<String, Object> state, boolean same) {", "\n    }");
        check(sends.contains("handsFree = true;\n            submit(false, request);\n            handsFree = false;") && submits.contains("boolean spoken = handsFree;") && submits.contains("if (spoken && error instanceof NoPicture) { submit(pc, BubbleChat.withNote(text, NO_PAGE_NOTE), TodoPost.Page.none(), to, marks, at, state, false); return; }")
                && alone.contains("pictureIfAny(picture)") && button.contains("BubbleChat.withNote(text, NO_PAGE_NOTE)"),
                "a spoken note goes without a picture that cannot be taken, and says so");
        check(away.contains("!draftEmpty() && !currentText().equals(leftDraft)"), "and it keeps no called-out bubble on the screen");
        // on the locked phone it may not be the owner (BubbleLock): the call waits until he unlocked it, and "Stopp" ends that too
        check(asked.indexOf("whenOpen(() -> {") >= 0 && asked.indexOf("if (callOff ||", asked.indexOf("whenOpen(")) < asked.indexOf("startCall(now, chat, name, route, true);") && !asked.contains("messages.send"),
                "no call from the locked phone, and no line in anybody's chat");
        check(part(button, "        @Override public void hangUp() {", "\n        }").contains("opened = null;"), "a call that still waits is dropped");
        // the room's talk on a dark phone, which nobody could check, is dropped however the take ends
        check(part(button, "    private void finishDictation() {", "endTalk();").contains("if (unmeant()) { dictation.cancel(); wakeGone(); wakeOver(); return; }")
                && part(button, "    private void dropDictation() {", "    // ----").contains("if (unmeant) dictation.cancel(); else dictation.leave(left);"),
                "an unchecked take of the locked phone in which nobody spoke is not kept (SpokenTurn.waits)");
        // second review of 23.12.2026: Send tapped in such a take is what it was at the tap, also when the phone is unlocked before the words are there
        String tapped = part(button, "    private void submit(boolean omitPage, SpokenTurn.Request said) {", "\n    }"), heardWords = part(button, "    private void dictated(", "\n    }");
        check(tapped.contains("Outbox.marks(lockChoiceNow(), dark || dictation != null && dictation == darkTake)") && tapped.split("locked\\(\\)", -1).length == 2 && tapped.contains("sendMarks = marks;") && tapped.indexOf("sendMarks = marks;") < tapped.indexOf("finishDictation();"), "the marks are the tap's");
        // A local copy can fail or span an unlock: the old tap must not be replayed against the new draft.
        String copying = part(tapped, "if (!joining.isEmpty() || shooting || shots.coming()) {", "\n        }");
        check(copying.contains("tap Send again") && copying.contains("return;") && !tapped.contains("postDelayed(")
                && tapped.indexOf("if (!joining.isEmpty()") < tapped.indexOf("captureAtSend()")
                && tapped.contains("boolean dark = locked();") && tapped.contains("to.people || dark ? TodoPost.Page.none()"),
                "no delayed Send after a failed or changed pick, nor a picture of the unlocked phone");
        check(heardWords.contains("List<String> marks = sendMarks;") && heardWords.contains("submit(pc, words, picture, to, toPlace, marks, 0);") && submits.contains("Outbox.stricter(tapped, Outbox.marks(lockChoiceNow(), locked()));"), "they come through the hearing, and only become stricter");
        check(part(button, "    private void dropSend() {", "\n    }").contains("sendMarks = null;"), "a dropped Send leaves none");
        // silent or do not disturb: no voice, but the line on the lock screen; no tone either
        String talk = source("app/src/main/java/com/teydralab/autark/android/phoneuse/WakeTalk.java");
        String receipt = part(talk, "    @Override public void send(SpokenTurn.Request request) {", "\n    }");
        check(receipt.contains("if (locked)") && receipt.contains("sending = true;") && receipt.contains("take.deaf(true);")
                && receipt.indexOf("take.deaf(true);") < receipt.indexOf("host.send(") && talk.contains("!speaking && !sending"),
                "no more dictation on the locked phone while the receipt is pending, even when the ready tone ends");
        String says = part(talk, "    @Override public void say(String line) {", "    private void voiceEnded() {"), tells = part(talk, "    static void tell(", "PhoneSpeech[] one");
        check(says.indexOf("if (!aloud) {") >= 0 && says.indexOf("if (!aloud) {") < says.indexOf("voice.speak(") && says.contains("if (locked) WakeLine.show(context, line);")
                && tells.contains("if (!WakeLine.aloud(context)) { WakeLine.show("), "a silenced phone shows its line and says nothing");
        check(talk.contains("@Override public void fresh() { from = take.given(); }"), "what was read and was no \"stopp\" stays out of the next look");
        // 23.12.2026 (8.1.12): a turn that listens once more after "I did not understand that." runs on by itself for up to eight
        // seconds. Whoever puts the bubble away meanwhile, on the red x or on the app's icon, has ended it: nothing more is asked or said
        String puts = "        place.edit().putBoolean(HIDDEN, true).apply();\n        sync();";
        check(part(button, "    private void hide() {", "\n    }").contains(puts) && part(button, "    void park() {", "\n    }").contains(puts), "a bubble put away is looked at in the same moment");
        String hidden = part(button, "    private void sync() {", "        followWake();\n    }");
        check(hidden.indexOf("if (UseLink.linked() == null || talk == null || !talk.locked()) {") >= 0
                && hidden.indexOf("if (UseLink.linked() != null && dictation != null) finishDictation(); else dropDictation();") > hidden.indexOf("!talk.locked()"),
                "the lit phone's take ends with it, the locked phone's turn never needed it");
        check(part(button, "    private void finishDictation() {", "\n    }").contains("        endTalk();") && part(button, "    private void dropDictation() {", "\n    }").contains("        endTalk();")
                && part(button, "    private void wakeEnded() {", "\n    }").contains("        endTalk();") && part(button, "    private void endTalk() {", "\n    }").contains("if (ends != null) ends.leave();"),
                "and however the take ends, its turn is left");
        String leaves = part(talk, "    void leave() {", "\n    }");
        check(leaves.contains("over = true;") && leaves.contains("main.removeCallbacks(ticking);") && leaves.contains("main.removeCallbacks(voiceLate);") && leaves.contains("reader.shutdownNow();")
                && leaves.contains("voice.shutdown();"), "a turn that was left looks no more, asks no more and falls silent");
        for (String late : new String[] { "    private void tick() {", "    private void answer(int look, Object said) {", "    @Override public void say(String line) {", "    private void voiceEnded() {" })
            check(part(talk, late, "\n    }").contains("if (over") || part(talk, late, "\n    }").contains("if (!over)"), "nothing that comes later wakes it: " + late.trim());
        check(part(talk, "    @Override public void ready() {", "ToneGenerator tone").contains("if (!locked || !WakeLine.rings(context)) return;"), "nor the tone");
        // task 2.1.201: one vibration at the hit, in every state, before anything is drawn; two when a locked phone let the take go
        String line = source("app/src/main/java/com/teydralab/autark/android/phoneuse/WakeLine.java"), hit = part(button, "    private void woke() {", "\n    }");
        check(hit.contains("if (!wakeAny) WakeLine.woke(service);") && hit.indexOf("micBusy()") < hit.indexOf("WakeLine.woke(") && hit.indexOf("WakeLine.woke(") < hit.indexOf("ensure();")
                && hit.indexOf("WakeLine.woke(") < hit.indexOf("if (dark)"), "the words are answered with a vibration at once, on the lit, the locked and the dark phone");
        check(line.contains("vibrator.vibrate(how, PURPOSE);") && line.contains("setUsage(AudioAttributes.USAGE_ASSISTANT)") && line.split("vibrator\\.vibrate\\(", -1).length == 2,
                "it is no touch feedback, which Android drops when that is off or the battery is saved");
        String called = part(source("app/src/main/java/com/teydralab/autark/android/phoneuse/Dictation.java"), "    void called(Runnable sure, Runnable wrong, boolean always) {", "\n    }");
        check(called.contains("int hit = mic.words() < 0 ? SpokenAudio.samples(Hotword.BACK_MS) : mic.words();") && called.contains("after = hit + mic.late() + SpokenAudio.samples(VoiceEar.HUM_MS);") && called.contains("ear.humming(hit, after);"),
                "the take knows where the vibration lies in it, also when the listener had only just opened, or took its time to make sure");
        check(part(button, "    private void wakeWrong(", "    }").contains("wakeGone();") && part(button, "    private void wakeDictate() {", "\n    }").contains("if (dictation == null) wakeGone();")
                && button.contains("private void wakeGone() { if (!wakeAny) WakeLine.gone(service); }"), "a phone that let the take go says so");
        check(hotword.contains("BACK_MS = 2_500") && WakeCheck.HIT_MS == 2_500 && hotword.contains("also when it was wrong"), "so much from before the words goes along, also after a wrong reaction");
        String unseen = part(button, "    private void sendLocked(", "    // ----");
        check(unseen.contains("new TodoPost(), null, new ArrayList<>(), java.util.Collections.singletonList(request.hold ? Outbox.WAIT : Outbox.NOTE), recipient, request.at)"), "a request from there goes with the note, or waits");
        // second review of PR 837, finding B: every look goes through the pace, so the switch, a new screen-on and Autark in
        // front start a lost microphone's pause anew (WakePaceTest), before a switched-off look returns
        int pace = follow.indexOf("boolean may = wakePace.may(SystemClock.elapsedRealtime(), on, state.may(), appFront);");
        check(pace >= 0 && pace < follow.indexOf("if (!state.may())") && follow.contains("else if (wake == null && may) listen();"),
                "the person's remedies let the listener try at once");
        check(!button.contains("wakeLosses") && !button.contains("wakeNot"), "no second count of losses beside the pace");
        // emulator run 51156563294 (Android 16): sound for a moment, then zeros for minutes, and the notice said "Listening"
        check(follow.contains("boolean mute = wake != null && !wakeTake && wake.mute(), deaf = mute && !micWatch.others();") && follow.contains("if (deaf) wakeDeaf = true;")
                && follow.contains("state.heard(wake != null && !wakeDeaf)"), "an open microphone without sound: the notice says so");
        // emulator run 51199462408 (Android 12): closed for its silence, the listener heard nothing for up to five minutes after the sound was back
        int anew = follow.indexOf("if (deaf && may) wakeLost(wake);");
        check(anew > pace && anew < follow.indexOf("if (!state.may())") && follow.split("wakeLost\\(", -1).length == 2, "a silent listener is closed only to be opened anew in the same look, and stays open until then");
        check(follow.contains("boolean gives = wake != null && wake.sounds();") && follow.contains("if (gives) wakeDeaf = false;"), "once there is sound the notice says \"Listening\" again");
        check(follow.contains("wakePace.gives(SystemClock.elapsedRealtime(), gives);") && !follow.contains("wakePace.heard()"), "and the pace hears of it at every look: an instant of sound is no working microphone");
        check(follow.contains("if (wakeSeenDark && !dark) wakePace.free();"), "unlocking lets a lost microphone be tried at once");
        // review of PR 837: a lost microphone is said in the log with its reason, and tried again ever later (15 s, 1 min, 5 min)
        String lost = part(button, "    private void wakeLost(", "    private void stopWake() {");
        check(lost.contains("listener.why()") && lost.contains("listener.mute()") && lost.indexOf("listener.mute()") < lost.indexOf("stopWake();") && lost.contains("long pause = wakePace.lost(SystemClock.elapsedRealtime());") && lost.contains("KeepAlive.micTypeHeld()"),
                "the reason, the microphone type and the pause are logged");
        check(part(button, "    private void woke() {", "    private void wakeDictate() {").contains("wakePace.heard();"), "a hit: the next loss is a first one");
        // finding C: Android 8/9 never opens it, also with a key an earlier build stored there
        check(hotword.contains("return available(context) && place(context).getBoolean(KEY, false);"), "the switch counts only where it can listen");
        // finding A: a take from the words ends on quiet only once its check said whether it was a wrong reaction (WakeCheckTest)
        String dictation = source("app/src/main/java/com/teydralab/autark/android/phoneuse/Dictation.java");
        String heard = part(dictation, "    private void heard(short[] block, int count) {", "    private void checked(Boolean words) {");
        check(heard.contains("check.answer(first, checker, this::checked)") && heard.contains("check.unasked();")
                && heard.contains("if (check.ends(now, began, spokeAt)) end();") && !heard.contains("WakeCheck.quiet("),
                "the quiet end waits for the check's answer");
        // 22.12.2026 (2.1.99): a pause is when nobody near speaks, not when it is quiet
        check(heard.contains("if (ear == null ? loud >= SpokenAudio.THRESHOLD : ear.heard(block, count)) {") && heard.contains("spokeAt = now;")
                && dictation.contains("ear = new VoiceEar(Hotword.net(context, R.raw.silero_vad));"), "a take from the words listens for a voice");
        // the phone locks while a name is said or shown (second review, 23.12.2026): the voice stops, its queue goes, and the panel shows none
        String late = part(talk, "    private void voiceLate() {", "\n    }");
        check(talk.contains("private final Runnable voiceLate = this::voiceLate;") && late.contains("lines++;") && late.indexOf("lines++;") < late.indexOf("voice.stop();")
                && late.contains("voice.stop();") && late.indexOf("voice.stop();") < late.indexOf("voiceEnded();"), "a line taken as said is not heard any more, also when the voice only starts now");
        String instead = part(button.isEmpty() ? "" : source("app/src/main/java/com/teydralab/autark/android/phoneuse/WakeTalk.java"), "    @Override public void instead(String line) {", "\n    }");
        check(instead.contains("host.replaces(said, line)") && instead.contains("lines++;") && instead.contains("voice.stop();") && instead.indexOf("lines++;") < instead.indexOf("voice.stop();") && instead.indexOf("voice.stop();") < instead.indexOf("say(line);"), "the cut line's end does not count as the new one's");
        String syncs = part(button, "    private void sync() {", "\n    }");
        check(syncs.contains("if (locked && talk == null && stopWord == null && turnLine != null)") && syncs.contains("renderCall();"), "a finished turn's line goes too, and the call button says no name there");
        // third review: the turn that says "Calling Thomas" beside its call hears of the lock at once; with Off it ends, and no answer acts before that
        check(syncs.contains("if (stopWord != null) stopWord.hears.lockedMeanwhile();") && syncs.contains("if (locked && stopWord != null && !stopWord.hears.locked()) endStopWord();")
                && syncs.indexOf("endStopWord();") > syncs.indexOf("} else {"), "the lock stops the name also once the call began");
        for (String now : new String[] { "    private void tick() {", "    private void answer(int look, Object said) {" }) {
            String does = part(talk, now, "\n    }");
            check(does.contains("if (goes()) {") && does.indexOf("if (goes()) {") < does.indexOf("lockedMeanwhile();"), "with Off nothing is done on the locked phone: " + now.trim());
        }
        check(part(button, "        @Override public boolean goes() {", "\n        }").contains("main.post(TodoButton.this::sync);"), "the bubble ends that turn itself");
        // and "Call X" acts at once: the turn hears on beside the call for "Stopp", which also ends one that has not begun yet
        String host = part(button, "    private final class WakeHost implements WakeTalk.Host {", "        @Override public void send(");
        check(host.contains("if (before != null && dark) sendLocked(new SpokenTurn.Request(before, null, 0, true), link.origin(),"),
                "words before a call on the locked phone wait with the company of that take");
        check(host.contains("stopWord = this;") && host.indexOf("stopWord = this;") < host.indexOf("callByVoice(") && host.contains("callOff = true;"), "the call starts, and the take listens on");
        String byVoice = part(button, "    private void callByVoice(", "    private void callUnheard(");
        check(talk.contains("host.call(chat, chatRef, name, before)") && host.contains("callByVoice(link, chat, chatRef, name, dark)")
                && byVoice.contains("String route = PhoneRoutes.spoken(chat, chatRef);") && byVoice.contains("startCall(now, chat, name, route, true)")
                && button.contains("startCall(began.link, order.chat, order.name, PhoneRoutes.spoken(order.chat, order.chatRef), true)"),
                "both wake and panel keep the spoken chat reference; unlock uses that route too");
        check(byVoice.contains("if (callOff || DotCall.PHONE.active()") && byVoice.indexOf("if (callOff ||") < byVoice.indexOf("startCall(now, chat"), "\"Stopp\" before the call began: it never does");
        check(part(button, "    private void endCall() {", "    private void hangUp() {").contains("endStopWord();"), "the call's end ends the listening");
        check(hotword.contains("Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q") && hotword.contains("hasMicrophone(context)"),
                "only where Android lets a service keep the microphone (10+) and there is one");
        String call = part(button, "    private void call() {", "    private boolean seeking;");
        check(call.indexOf("stopWake();") >= 0 && call.indexOf("stopWake();") < call.indexOf("DotCall.PHONE.ask("), "a call: the listener lets go first");
        String wrong = part(button, "    private void wakeWrong(", "    private ");
        check(wrong.contains("take.cancel();") && wrong.contains("if (dictation != take || transcribing) return;"),
                "a take whose first seconds hold no words ends unsent; one the person already sent stays");
        String woke = part(button, "    private void woke() {", "    // ----");
        check(woke.contains("wakeLight();") && woke.indexOf("wakeLight();") < woke.indexOf("open();") && woke.contains("glow.show("), "the words are answered on the screen at once");
        check(woke.contains("summoned = true;") && woke.indexOf("ensure();") < woke.indexOf("wakeLight();"), "a bubble that is not on the screen comes out for them");
        check(woke.contains("wake.take()") && woke.contains("dictate(said);"), "the take gets the listener's microphone");
        check(button.contains("if (wakeTake && look == Look.PANEL && words() != null) wakeDictate();"), "as soon as the panel's field is there");
        String start = part(button, "    private void startDictation(", "    private void showWaves(");
        check(start.indexOf("stopWake();") >= 0 && start.indexOf("stopWake();") < start.indexOf("new Mic(service)"), "the mic's take: the listener lets go first");
        check(start.contains("said != null ? said :") && start.contains("mine[0].called(talks ? this::keepAwake : () -> { WakeLine.woke(service); keepAwake(); }, () -> wakeWrong(mine[0]), !talks);") && start.contains("showWaves(mine[0]);"), "the words' take, its text without them, its waves");
        String hold = button.substring(0, button.indexOf("holdTake = take;"));
        check(hold.lastIndexOf("stopWake();") > hold.lastIndexOf("mine[0] = new Dictation("), "the dot's hold: the listener lets go before it records");
        String record = part(button, "    private void recordAudio() {", "note.start()");
        check(record.contains("stopWake();"), "an audio recording: the listener lets go first");
        System.out.println("WakeWordTest: " + assertions + " assertions passed");
    }
}
