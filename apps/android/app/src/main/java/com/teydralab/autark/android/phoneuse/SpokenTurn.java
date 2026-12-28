// Owns: what happens between "Hey Autark" and the deed (Stanislaus, 22.12.2026: "eine KI, die wirklich wartet, bis ich fertig
// gesprochen habe"; "stell dir das vor, wie jetzt wäre das Alexa"): when the words so far are looked at, how long a pause may
// be, what is said back, and the stop word's chance after a call began. At each pause (PAUSE_MS) the words so far go to the PC
// (calls.said). Only what is sure acts there: a call, a meeting, the end word, stop. Everything else goes on listening, and
// only a long quiet (END_MS) ends it: thinking for ten seconds is no end. While no PC is in reach nobody can say that a sentence is
// whole, and what is said is kept either way: a shorter quiet ends it then (ALONE_END_MS). Words that came while the PC looked make its answer
// old – "Call Thomas … back tomorrow" – so it is dropped and the next pause looks again.
// A thought to note ("notiere dir das und das", said into the room; Stanislaus, 22.12.2026) needs no end word: it goes out once
// the person stays quiet for NOTE_MS, and going on speaking goes on with it.
// A call or a joined meeting starts at once, and the phone says meanwhile whom it understood (Stanislaus, 22.12.2026: "Call X"
// acts at once); until then it waited for the line and the stop word first. When the line was said the microphone listens on
// for STOP_MS beside the call: "stopp" hangs up, also in the middle of talk (STOP_RUN_MS), anything else lets it go on. What the PC is not sure of it asks back, ASKS
// times at most; when that leads nowhere, the words the question was about stay in the bubble's line and go to nobody.
// After "I did not understand that." it listens once more (REPLY_MS), so nobody has to say the name again; the second time the turn
// ends. Anybody may be talking then: the PC first says whether the words go on with that line (`after`), and others end the turn
// without a word. After a question back it need not: whether they answer it shows by itself.
// The PC's model may also say where the words go ("tell Builder …", "send it to the task about the phone") and when ("remind
// me tomorrow at nine"): both go along (Request). A locked phone writes to no person: an agent gets those words instead.
// On the lock screen (locked) a request without the end word is not sent: it waits in the bubble for the unlocked phone –
// unless nobody could hear that "Hey Autark" was said at all (keeps): that is the room's talk, not a request. So does one the PC finds
// strange or risky (`hold`), and every one when the owner chose to keep them (`keep`, BubbleLock.KEEP). A call from there starts at once
// in Send, else once the phone is unlocked (BubbleLock.calls); either way the phone says so instead of a name. A phone that locks in the middle of a turn does not end it: from
// then on it goes by these rules (lock), also once it is unlocked again; a name it is just saying or still shows goes (instead).
// In doubt (the owner, 23.12.2026: as long as somebody speaks it goes on): the hearing found no "Hey Autark" in the take's
// first seconds (WakeCheck). Until then that ended the take, also in the middle of his sentence. Now it goes on, but nothing acts and
// nothing is said: at each pause the PC judges all that was said (`doubt` → `meant`). "yes" ends the doubt and all goes on as
// usual; "no", the room's talk or a television, ends the take and nothing of it is kept; anything else listens on, and what was said
// waits unsent once the person is finished – also when the PC gives no answer: a person never loses words without knowing it. A
// television never pauses, so after DOUBT_MS it is judged as it stands. A tap on Send or on the mic is somebody meaning it (meant).
// An order read while somebody still speaks – the person or a television behind him – may go on ("call Thomas … back tomorrow", "… no,
// Clara"): once AGAIN_MS of talk have followed it the words are read again, all of them, and only the same order then acts – while
// the talk goes on (STILL_MS). Whoever stopped before the answer came may have taken the order back behind the cut: his pause is read first. Until
// 23.12.2026 such an answer was dropped: with a television on, the PC had the call 1 to 5 seconds after it was said, and the phone rang
// only when the television stopped. A breath is too soon for that: after the single word "No" the order still stood there, and it would have rung.
// Where no pause comes at all (a loud television, somebody who does not stop) nothing was read until the end: after RUN_MS of talk the words
// are read in the middle of it. The end word at such a cut may be the middle of a sentence and sends nothing ("absenden müssen wir morgen").
// The cut lies in the quietest moment of the last second, so no word is halved, and what was said after it is still unread: whoever stops
// right behind it is read whole at that pause, and nothing acts on the words up to the cut.
// None of this holds in doubt, after a question back or after "I did not understand that.": there the words are few and have rules of their own.
// Never: Android, the microphone, or a word of a chat – what is said back is fixed lines and the name of the chat it calls,
// because anybody near a locked phone can ask for it (BubbleLock). So a locked phone asks back without naming anybody.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.PhoneRoutes;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

final class SpokenTurn {
    /** What the turn has the phone do (main thread). */
    interface Phone {
        /** Hears what was said so far and has the PC read it (calls.said); its answer comes to answer(), or null when there was none.
         *  `action`, `among`, `chatRefs`, `names` (all in the order offered) and `about`: the question back it answers and the words that is about ("": none). `after`: the phone's
         *  line they came after, when the PC has to say first whether they are for Autark at all (else its answer is "other"), or null. */
        void look(boolean last, String action, List<String> among, List<String> chatRefs, List<String> names, String about, String after);
        /** What was read so far was no "stopp": the next look() hears only what is said from here on. */
        void fresh();
        /** No PC is in reach now: nobody reads the words. */
        boolean alone();
        /** The words were understood and nothing came after them yet: it listens. */
        void ready();
        /** Says the line aloud (or shows it); spoken() follows once it was said. */
        void say(String line);
        /** The phone locked while its last line, which has a name in it, is being said or still shown: this one takes its place. */
        void instead(String line);
        /** Starts the call in this chat, or joins the meeting there; the turn listens on beside it until over(). `before`: what
         *  was dictated ahead of it and stays in the bubble's line, or null. */
        void call(String chat, String chatRef, String name, String before);
        /** Asked for a call on the locked phone: whether it starts from there (BubbleLock.calls), else once unlocked. */
        default boolean calls() { return false; }
        /** "Stopp": the call it just started ends, also one that does not ring yet. */
        void hangUp();
        /** The doubt is over: these words are for Autark. */
        void sure();
        /** A finished request: for the agents – or, with `hold`, for the owner to send himself. On the locked phone sent() follows. */
        void send(Request request);
        void moonwalk(String words, boolean browser);
        /** The turn is over. `kept`: words that were not sent and wait in the bubble's line ("": all that was said, which the
         *  PC did not read), or null. */
        void over(String kept);
        /** Whether words that were not sent may wait in the bubble's line (SpokenTurn.keeps). */
        boolean keeps();
        /** Whether the take waits on the phone for its PC when nobody hears it now (Dictation.later). */
        boolean later();
    }

    /** Words for the agents. `to`: the chat or task they are for, or null (the team's router finds who it is for); `at`: when
     *  the person wants to be reminded (epoch ms), 0: not said; `hold`: it waits on the locked phone for the owner. */
    static final class Request {
        final String text;
        final BubbleNow.Row to;
        final long at;
        final boolean hold;
        final boolean tasks; // explicitly to Tasks, even when the open field writes into a chat
        Request(String text, BubbleNow.Row to, long at, boolean hold) { this(text, to, at, hold, false); }
        Request(String text, BubbleNow.Row to, long at, boolean hold, boolean tasks) {
            this.text = text; this.to = to; this.at = at; this.hold = hold; this.tasks = tasks;
        }

        /** The person said where or when. */
        boolean placed() { return tasks || to != null || at > 0; }

        /** A wake request never takes a hidden draft along, or a draft for another destination. A visible
         *  Tasks field (including a screenshot just taken there) already is where "send to Tasks" goes. */
        boolean separate(boolean visible, BubbleNow.Row open) {
            return !visible || to != null || (tasks ? open != null : at > 0);
        }

        /** At dispatch (including the quiet timer), null means the panel can send as usual. A change of
         *  destination needs the owner's tap on the original one, unless the words named their own.
         *  If only the draft changed, the words still go to the original destination, on their own. */
        Request apart(BubbleNow.Row before, BubbleNow.Row now, boolean sameLink, boolean mayUseField) {
            if (!sameLink || !placed() && before != now) return new Request(text, placed() ? to : before, at, true, tasks);
            if (to != null && to.needsRoom()) return this; // open its room on the send worker
            if (mayUseField) return null;
            return placed() ? this : new Request(text, before, 0, false);
        }
    }

    /** At the second tap on the panel mic only. A PC that ignored closingOnly could have read a command
     *  anywhere in the dictation. Accept only a marked reply that leaves the dictated prefix intact. */
    static final class Closing {
        final String text, chat, chatRef, name;
        final boolean tasks;

        private Closing(String text, String chat, String chatRef, String name, boolean tasks) {
            this.text = text; this.chat = chat; this.chatRef = chatRef; this.name = name; this.tasks = tasks;
        }

        /** A new task has its own words. Only a send order on its own moves an existing chat draft to Tasks. */
        boolean ownTask(boolean inChat, boolean filled) {
            return tasks && !text.isEmpty() && inChat && filled;
        }

        static Closing read(Object answer, String words, boolean draft) {
            if (!(answer instanceof Map)) return null;
            Map<?, ?> read = (Map<?, ?>) answer;
            if (!Boolean.TRUE.equals(read.get("closing")) || !(read.get("text") instanceof String)
                    || read.containsKey("to") || read.containsKey("at") || Boolean.TRUE.equals(read.get("hold"))) return null;
            String text = (String) read.get("text");
            String said = words.trim();
            if (!said.startsWith(text) || said.length() == text.length() || !text.equals(text.trim())) return null;
            Object kind = read.get("kind");
            if ("send".equals(kind)) {
                if (text.isEmpty() && !draft || read.containsKey("conversationId") || read.containsKey("chatRef") || read.containsKey("name")) return null;
                boolean tasks = Boolean.TRUE.equals(read.get("tasks"));
                if (!tasks && read.containsKey("tasks")) return null;
                return new Closing(text, null, null, null, tasks);
            }
            if (text.isEmpty() || read.containsKey("tasks") || !"call".equals(kind) && !"join".equals(kind)) return null;
            String chat = string(read.get("conversationId")), name = string(read.get("name"));
            String ref = chatRef(read);
            return PhoneRoutes.spoken(chat, ref) == null || name == null || name.trim().isEmpty() ? null : new Closing(text, chat, ref, name, false);
        }
    }

    /** What ends a dictation, the same for everyone in every language; the PC hears it (END_WORD in its call-spoken.ts,
     *  how it was chosen: hotword/README.md). Here it only stands in what the phone tells people. */
    static final String END_WORD = "Mission complete";

    /** A pause after which the words so far are looked at. Shorter ones are a breath within a sentence. */
    static final long PAUSE_MS = 1_200;
    /** At the turn's start (EARLY_FOR_MS) they are looked at sooner: hearing and reading take two to four seconds, and a call waited
     *  for them on top of the whole pause (spoken trial, 23.12.2026). Nothing is done sooner for it: an answer from before PAUSE_MS
     *  of quiet waits (early), and one whose person went on speaking is dropped as ever. */
    static final long EARLY_MS = 600;
    /** A call and a short request are said by then; a longer dictation is not heard at every breath. */
    static final long EARLY_FOR_MS = 10_000;
    /** Only "Hey Autark" was said, and then quiet: looked at sooner, so the phone can show that it listens (ready). */
    static final long FIRST_MS = 700;
    /** The words' own sound still comes out of the listener's memory (WakeEar.take): that is not the person going on. */
    static final long WORDS_MS = 400;
    /** Nobody said anything after "Hey Autark". */
    static final long NOTHING_MS = 8_000;
    /** The person began and is quiet: as long as somebody thinks about the next sentence. */
    static final long END_MS = 20_000;
    /** … while no PC is in reach, and has not been for as long: longer than he thinks within a sentence, and nobody reads it anyway. A
     *  link that drops for a moment ends nothing. */
    static final long ALONE_END_MS = 6_000;
    /** A take of the locked phone that no PC read and nobody heard the name in: a wrong reaction, or the real one without internet. In a room
     *  that never gets quiet it would record for hours; so it ends, says so, and what was said is kept (review of 24.12.2026). */
    static final long UNHEARD_MS = 3 * 60_000;
    /** After a thought to note: longer than a breath, shorter than anybody waits for "noted". */
    static final long NOTE_MS = 5_000;
    /** After a question back, or after "I did not understand that.": an answer comes sooner. */
    static final long REPLY_MS = 8_000;
    /** Another order at each reading is a television that names people, and not worth a reading every AGAIN_MS: "no, Clara" is one change. */
    private static final int SWAPS = 2;
    /** A voice had just begun where the words were cut (begun): so long after that they are read again with its first word. */
    static final long BEGUN_MS = 600;
    /** After the line that says whom it calls: the stop word's chance, while the call already starts. */
    static final long STOP_MS = 1_500;
    /** … when the line stood on the lock screen instead (WakeLine): it has to be looked at first. */
    static final long STOP_SHOWN_MS = 4_000;
    /** Somebody talks on after the line – perhaps the callee, out of the loudspeaker: from here on the call has the room alone. */
    static final long STOP_MAX_MS = 6_000;
    /** … and until then it is read after so much of it, without a pause: a "stopp" with a television behind it was never read, and the call went on. */
    static final long STOP_RUN_MS = 2_000;
    /** In doubt the person is finished sooner: it may be a room in which nobody talks to the phone. */
    static final long DOUBT_END_MS = 10_000;
    /** So long a doubt lasts at most: then what was said is judged also without a pause … */
    static final long DOUBT_MS = 60_000;
    /** … and this long an answer may take, there and anywhere: hearing a minute again, and the PC's reading. Then there is none. */
    static final long JUDGE_MS = 30_000;
    /** So much has to be said after an order that was read in running talk before it is read again: enough for a "no, wait, Clara instead" to show. */
    static final long AGAIN_MS = 3_000;
    /** Quiet for longer than between two words: he stopped. The ear misses about 200 ms of a sentence's soft end (VoiceEar.near). */
    static final long STILL_MS = 300;
    /** So long a call waits at most for a soft voice (softTo): a television behind him has soft voices all the time. */
    static final long SOFT_MAX_MS = 600;
    /** After so much talk without a pause the words so far are read all the same. */
    static final long RUN_MS = 10_000;
    /** Questions back in one turn; then it ends without a call. */
    static final int ASKS = 2;

    private enum Phase { LISTENING, SAYING, STOPPABLE, OVER }

    private final Phone phone;
    private final boolean german;
    private boolean locked, keep; // lock() turns them on, nothing off
    private Phase phase = Phase.OVER;
    private long since, looked, began;
    private long away; // since when no PC is in reach (0: one is)
    private boolean looking, last, talked, first, ahead;
    private boolean early; // the answer (soon) came before the pause was long enough to act
    private Object soon;
    private long softTo, waitsSince; // until when a soft voice may be his; since when a deed waits for it (0: none does)
    private boolean begun, afresh; // the newest look lacks the word a voice was just beginning; the one being asked for is read for it
    private boolean late; // the last look for a "stopp" is out, or was
    private int looks; // which look is the newest one
    private int stale; // up to this one they are from before the phone locked or last spoke: their answers do not know what has to wait, or what was asked
    private boolean nothing; // there was a sound, and no word in it: as if nobody had spoken yet
    private boolean known; // the PC read something of this take, if only that there is no word in it
    private long empty; // … up to here: what was heard later may hold one, also while the PC still reads it
    private int asks;
    private String action;
    private List<String> among = Collections.emptyList(), chatRefs = Collections.emptyList(), names = Collections.emptyList();
    private String about = ""; // the words the question back is about, or that a stop left over: they wait in the bubble's line
    private boolean missed; // it said once that it did not understand
    private String after; // that line, until the PC said that what came after it is for Autark
    private boolean called; // a call was started, and "stopp" still ends it
    private long chance = STOP_MS; // how long the stop word has
    private boolean ends; // the line being said is the last one
    private String kept;
    private Request noted; // a thought to note, read and not sent yet: the person may go on
    private boolean doubt, limit; // whether the words are for Autark is open; and it lasted so long that they are judged as they stand
    private long doubtAt;
    private boolean unsure; // the PC read words in doubt and did not say that they are none for Autark: they are kept
    private String order; // the order the PC read while somebody still spoke: it acts when it is read again
    private long went; // when talk first went on after the last look (0: not yet)
    private boolean again; // the look that is out reads such an order again
    private final Set<Integer> cuts = new HashSet<>(); // the looks that fell into the middle of talk since the phone last spoke: the words are cut off there
    private int swaps; // how often another order was read than the one before it, since somebody last paused
    private String unnamed; // what the last line is on a locked phone, when it has a name in it

    SpokenTurn(Phone phone, boolean german, boolean locked) { this(phone, german, locked, false); }

    /** `keep`: on the locked phone nothing goes out, all of it waits for the owner (BubbleLock.KEEP). */
    SpokenTurn(Phone phone, boolean german, boolean locked, boolean keep) {
        this.phone = phone;
        this.german = german;
        this.locked = locked;
        this.keep = keep;
    }

    /** The words "Hey Autark" were just heard. */
    void begin(long now) {
        phase = Phase.LISTENING;
        since = looked = now + WORDS_MS;
        began = now;
        first = true;
    }

    /** Somebody spoke behind the words before the turn began (Dictation.ahead; said again as often as one likes): it is no turn in which
     *  nobody spoke yet, so words nobody can judge now, or only in doubt, are kept. */
    void ahead() {
        if (ahead) return;
        ahead = true;
        talked |= phase == Phase.LISTENING;
    }

    boolean over() { return phase == Phase.OVER; }

    /** Whether it is open that the words are for Autark (Dictation.doubted; said again as often as one likes). */
    void doubt(boolean on, long now) {
        if (on == doubt || on && phase != Phase.LISTENING) return;
        doubt = on;
        order = null;
        limit = unsure = false;
        noted = null;
        doubtAt = now;
    }

    /** The phone locked in the middle of the turn: it goes on, and from now on whoever speaks may be anybody. `keep`: as in the constructor.
     *  A reading from before that does not count, it would send what has to wait now: the words are read again. Older ones may still be
     *  out although the newest one came. */
    void lock(boolean keep, long now, long spokeAt) {
        if (locked || phase == Phase.OVER) return;
        locked = true;
        this.keep = keep;
        if (phase != Phase.STOPPABLE) stale = looks; // there only "stopp" is waited for, and one from before the lock is one too
        if (unnamed != null) phone.instead(unnamed);
        unnamed = null;
        order = null;
        if (phase != Phase.LISTENING || !looking && noted == null) return;
        look(now, spokeAt, looking && last && (limit || spokeAt <= looked));
    }

    /** The person tapped Send or the mic: the words are meant, whatever the hearing made of their beginning. */
    void meant(long now) {
        if (phase == Phase.OVER) return;
        doubt(false, now);
        phone.sure();
    }

    /** Words that were not sent may wait: somebody meant them, or the PC could not tell (or did not answer). */
    boolean keeps() { return phone.keeps() || unsure; }

    /** The same for a take that ends in the middle – the microphone or the link went, its limit: somebody spoke, and nobody said yet
     *  that it was not for Autark. That "no" ends the turn itself, and nothing of it is kept. */
    boolean waits(long spokeAt) {
        return keeps() || phase != Phase.OVER && (unread() || (talked || spokeAt > since) && (!nothing || spokeAt > empty));
    }

    /** Said to the locked phone, and no PC read any of it: a short "call Thomas" is over before the phone knows that it was called, so
     *  no voice since then is not "nobody said anything" (24.12.2026: without internet it was gone). LaterTake drops the bare name. */
    private boolean unread() { return !known && !doubt && phone.later(); }

    /** Words that were not sent stay as a draft – on the locked phone only of a take that somebody meant (Dictation.sure). When
     *  its first seconds could not be heard, it may be a wrong reaction and the room's talk: nothing of that is kept. */
    static boolean keeps(boolean locked, boolean sure) { return !locked || sure; }

    /** Whether the phone may speak: not on silent or do not disturb (AudioManager's ringer mode, NotificationManager's filter;
     *  0 is a filter Android does not know), nor with the media volume at zero: nobody would hear the voice. On vibrate it does: that turns off the ringing, not an answer somebody asked for. */
    static boolean aloud(int ringer, int filter, int volume) { return ringer != 0 && filter <= 1 && volume > 0; }

    /** Until when a voice too soft to count as speaking may still be his (Dictation.softTo): the end of the sentence, or how a "no,
     *  wait" begins. To the ear a pause of 0.7 s lasted 1.2 s that way, and it rang while he took the call back (24.12.2026). */
    void softTo(long until) { softTo = until; }

    /** … then what he cannot take back waits a moment longer: he goes on, or he does not. The end word (`end`) counts either way. */
    private boolean waitsForHim(String kind, boolean end, long now) {
        if (now >= softTo || end || !kind.equals("call") && !kind.equals("join") && !kind.equals("send") && !kind.equals("moonwalk")) return false;
        if (waitsSince == 0) waitsSince = now;
        return now - waitsSince < SOFT_MAX_MS;
    }

    /** The words of the look just asked for end before a voice that was only beginning (TakeSound.cut): whoever says a soft "no" there takes the
     *  call back. Nothing acts on them; the next look has that word. Once: a television behind him begins again and again. */
    void begun() { begun = !afresh; }

    /** Several times a second: `spokeAt` is when somebody was last heard speaking (0: not yet). */
    void tick(long now, long spokeAt) {
        boolean spoke = spokeAt > since;
        long quiet = now - Math.max(spokeAt, since);
        if (!phone.alone()) away = 0; else if (away == 0) away = now;
        if (phase == Phase.STOPPABLE) {
            boolean more = spokeAt > looked || amid(); // said since the line, and not read yet
            if (went == 0 && spokeAt > looked) went = now;
            if (now - since >= END_MS) close(); // a reading that does not come
            else if (looking) return;
            else if (now - since >= (more ? STOP_MAX_MS : chance)) {
                if (!more || late) close();
                else { // said in time, and the PC was still reading what came before it: a "stopp" there was never read (24.12.2026)
                    late = true;
                    look(now, spokeAt, false);
                }
            } else if (more && (quiet >= PAUSE_MS / 2 || went > 0 && now - went >= STOP_RUN_MS)) look(now, spokeAt, false); // was that "stopp"?
            return;
        }
        if (early && phase == Phase.LISTENING && (spokeAt > looked || quiet >= PAUSE_MS)) {
            Object read = soon;
            early = false;
            soon = null;
            answer(looks, read, now, spokeAt);
        }
        if (phase != Phase.LISTENING) return;
        talked |= spoke;
        if (went == 0 && spokeAt > looked) went = now;
        if (now - began >= UNHEARD_MS && unread() && !phone.keeps()) { unanswered(); return; }
        if (begun && spokeAt <= looked && now - looked >= BEGUN_MS) {
            afresh = true;
            look(now, spokeAt, last);
            afresh = false;
            return;
        }
        if (limit) {
            if (now - looked >= JUDGE_MS) { unsure |= talked; finish(null, ""); } // no answer: as if the PC could not tell
            return;
        }
        if (doubt && now - doubtAt >= DOUBT_MS && !(looking && last && spokeAt <= looked)) { // else all of it is being judged already
            limit = true;
            look(now, spokeAt, true);
            return;
        }
        if (looking && spokeAt <= looked && !amid()) { // else the person went on and pauses again: a new look, and the one still out is an old one
            if (now - looked >= JUDGE_MS) answer(looks, null, now, spokeAt); // it does not come back
            return;
        }
        if (!looking && went > 0 && (order != null ? now - went >= AGAIN_MS : open() && now - went >= RUN_MS)) { look(now, spokeAt, false); return; }
        boolean more = spokeAt > looked || amid(); // words cut off in running talk are read whole once it stops
        long end = action != null ? REPLY_MS : talked && !nothing ? doubt ? DOUBT_END_MS : away > 0 && now - away >= ALONE_END_MS ? ALONE_END_MS : END_MS : NOTHING_MS;
        if (more && quiet >= (action == null && now - since < EARLY_FOR_MS ? EARLY_MS : PAUSE_MS)) look(now, spokeAt, action != null); // an answer to a question is short: read whole at once
        else if (first && !spoke && quiet >= FIRST_MS) look(now, spokeAt, false);
        else if (noted != null && spokeAt <= looked && quiet >= NOTE_MS) send(noted);
        else if (quiet >= end) look(now, spokeAt, true);
    }

    private void look(long now, long spokeAt, boolean end) {
        again = order != null && !end && went > 0 && now - went >= AGAIN_MS;
        begun = false;
        went = 0;
        looks++;
        if (!end && now - spokeAt < EARLY_MS) cuts.add(looks);
        else swaps = 0;
        early = false;
        soon = null;
        waitsSince = 0;
        looking = true;
        looked = now;
        noted = null;
        last = end;
        phone.look(end, action, among, chatRefs, names, about, after);
    }

    /** The number of the look that was just asked for: its answer brings it back. */
    int looks() { return looks; }

    /** Whether that look falls into running talk, so the PC must not take the words for a sentence that is still to end (calls.said `amid`). */
    boolean amid() { return cuts.contains(looks); }

    /** Not in doubt, not the answer to a question back or to "I did not understand that.": an order may be read in running talk. */
    private boolean open() { return !doubt && action == null && after == null; }

    /** The PC's reading of the words so far (calls.said's answer; null: none came). When the person went on speaking meanwhile, or
     *  a newer look replaced this one, only the end word still counts: it was said, whatever came after it. A stop does not:
     *  "Stoff … für die Vorhänge bestellen" began like one, and the whole sentence was gone (review of 23.12.2026). */
    void answer(int look, Object said, long now, long spokeAt) {
        if (!looking || phase == Phase.OVER || look <= stale) return;
        Map<?, ?> read = said instanceof Map ? (Map<?, ?>) said : Collections.emptyMap();
        String kind = String.valueOf(read.get("kind"));
        known |= !read.isEmpty();
        boolean direct = !locked && open() && !unsure && !SpokenRead.holds(read);
        if (doubt) {
            if (!"yes".equals(read.get("meant"))) { doubted(look, read, kind, now, spokeAt); return; }
            if (limit) last = false; // only the time was up, the person may go on
            doubt(false, now);
            phone.sure();
        }
        boolean cut = cuts.contains(look);
        // after "Anna Meyer or Anna Maier?" a send is the one picked, and the person may just have taken that back
        boolean end = kind.equals("send") && !"tell".equals(action) && !cut;
        if (look != looks) {
            if (phase != Phase.LISTENING || !end) return;
        } else if (begun && phase == Phase.LISTENING && spokeAt <= looked && !end) {
            return; // tick() reads them again with what was just being said
        } else if (phase == Phase.LISTENING && talked && spokeAt <= looked && (!last && now - Math.max(spokeAt, since) < PAUSE_MS || waitsForHim(kind, end, now))) {
            again = false; // a pause after the cut: should he go on, that may take the order back
            early = true; // tick() gives it again
            soon = said;
            return;
        }
        looking = false;
        String had = order, before = again && cut ? order : null; // at a breath it is a first reading again
        order = null;
        boolean only = first;
        first = false;
        if (phase == Phase.LISTENING && (spokeAt > looked || cut) && !end) { // the sentence was not finished: the next pause looks again
            String heard = open() && (kind.equals("call") || kind.equals("join")) ? PhoneRoutes.spoken(string(read.get("conversationId")), chatRef(read)) : null;
            if (heard == null) return;
            if (now - spokeAt >= STILL_MS || !heard.equals(before)) { // … or for an order AGAIN_MS of talk do: does it still stand with what was said since?
                if (had != null && !heard.equals(had)) swaps++;
                order = swaps < SWAPS ? heard : null;
                return;
            }
        }
        if (kind.equals("stop")) {
            if (called) phone.hangUp();
            else if (string(read.get("text")) != null) about = (String) read.get("text"); // only the model heard a stop there: a longer dictation is kept
            leave(line("Stopped.", "Abgebrochen."));
            return;
        }
        if (phase == Phase.STOPPABLE) { // not "stopp": the call goes on, and tick() ends the turn or looks once more
            if (!read.isEmpty()) phone.fresh(); // a "Stopp!" after a misheard "Stoff" is read alone: "Stoff Stopp!" was no stop, and the call went on
            return;
        }
        if (kind.equals("other")) { finish(null, null); return; } // somebody talks to somebody else: nothing is said, and nothing of it kept
        String text = read.get("text") instanceof String ? (String) read.get("text") : "";
        if (last && !locked && Boolean.TRUE.equals(read.get("updateMoonwalk"))) {
            finish(line("Update Autark on your PC to use Moonwalk.", "Aktualisiere Autark am PC, um Moonwalk zu nutzen."), text);
            return;
        }
        if (kind.equals("moonwalk")) {
            if (direct && !cut) { // the name alone opens the session, which then listens
                phone.moonwalk(text, Boolean.TRUE.equals(read.get("browser")));
                finish(null, null);
            } else if (last) finish(null, text);
            return;
        }
        nothing = kind.equals("request") && text.isEmpty();
        empty = looked;
        if (!read.isEmpty() && !nothing) after = null;
        if (kind.equals("call") || kind.equals("join")) {
            String chat = string(read.get("conversationId")), name = string(read.get("name"));
            if (chat == null) { miss(); return; }
            String ref = chatRef(read);
            if (PhoneRoutes.spoken(chat, ref) == null) {
                if (!text.isEmpty()) about = text;
                leave(line("Nothing was dialled. I couldn't confirm the chat.", "Nicht angerufen. Ich konnte den Chat nicht bestätigen."));
                return;
            }
            boolean join = kind.equals("join");
            boolean atOnce = locked && phone.calls();
            called = true;
            about = ""; // the call has them
            phase = Phase.SAYING;
            if (atOnce) say(line("The call starts.", "Der Anruf startet."), null); // no name on a locked phone
            else if (locked) say(join ? line("Unlock the phone, then you join.", "Entsperr das Handy, dann kommst du ins Meeting.") : line("Unlock the phone, then the call starts.", "Entsperr das Handy, dann startet der Anruf."), null);
            else if (join) say(line("Joining " + name + ".", "Ich gehe in " + name + "."), line("Joining the meeting.", "Ich gehe ins Meeting."));
            else say(line("Calling " + name + ".", "Ich rufe " + name + " an."), line("The call starts.", "Der Anruf startet."));
            phone.call(chat, ref, name, text.isEmpty() ? null : text); // while the line is said; one that follows from the call comes after it
        } else if ((!text.isEmpty() || takesDraft(read, kind)) && (kind.equals("send") || last && kind.equals("note") && keeps())) {
            send(request(read, text));
        } else if (!last && kind.equals("note") && keeps()) {
            noted = text.isEmpty() && !takesDraft(read, kind) ? null : request(read, text);
        } else if (kind.equals("ask")) {
            ask(read, now);
        } else if (last) { // quiet for long, and nothing that acts
            if (action != null && !read.isEmpty()) miss(); // no answer to the question back
            else if (read.isEmpty()) unanswered();
            else if (text.isEmpty()) miss();
            else finish(locked ? keep ? waiting() : line("Not sent. It waits in the bubble. End with: " + END_WORD + ".", "Nicht gesendet. Es wartet in der Blase. Ende mit: " + END_WORD + ".") : null, text);
        } else if (only && !talked && kind.equals("request") && text.isEmpty()) phone.ready();
    }

    /** The turn is over and no PC read its words: they are kept, and it says so. */
    private void unanswered() {
        boolean bare = !talked && unread(); // perhaps only the name
        unsure |= talked || bare;
        finish(!locked ? null : bare ? line("Autark does not answer. Anything you said is kept for the bubble.", "Autark antwortet nicht. Was du gesagt hast, ist für die Blase aufgehoben.")
            : keeps() ? line("Autark does not answer. Your words are kept for the bubble.", "Autark antwortet nicht. Deine Worte sind für die Blase aufgehoben.")
            : line("Autark does not answer.", "Autark antwortet nicht."), "");
    }

    /** The PC's reading of words in doubt, not a yes. As ever, one that came while the person went on speaking is old. */
    private void doubted(int look, Map<?, ?> read, String kind, long now, long spokeAt) {
        if (look != looks) return;
        boolean old = !limit && spokeAt > looked;
        if (!old && !limit && talked && !last && now - Math.max(spokeAt, since) < PAUSE_MS) {
            early = true;
            soon = read;
            return;
        }
        looking = first = false;
        if (old) return;
        if ("no".equals(read.get("meant")) || kind.equals("other")) { finish(null, null); return; } // "other": talk to somebody else
        boolean words = string(read.get("text")) != null || !kind.equals("request");
        nothing = !read.isEmpty() && !words;
        empty = looked;
        if (kind.equals("stop")) { unsure = string(read.get("text")) != null; finish(null, unsure ? "" : null); return; }
        if (!read.isEmpty() && words) unsure = true;
        if (last && talked && read.isEmpty()) unsure = true; // no answer is not a no
        if (last) finish(null, talked && !nothing ? "" : null);
    }

    /** "Send to Tasks" alone: the PC answers so only when told of a draft on screen, and then that draft is what goes. */
    private boolean takesDraft(Map<?, ?> read, String kind) {
        return !locked && kind.equals("note") && Boolean.TRUE.equals(read.get("tasks")) && "".equals(read.get("text"));
    }

    private Request request(Map<?, ?> read, String text) {
        Map<?, ?> to = read.get("to") instanceof Map ? (Map<?, ?>) read.get("to") : Collections.emptyMap();
        String id = string(to.get("id")), name = string(to.get("name"));
        long at = read.get("at") instanceof Number ? ((Number) read.get("at")).longValue() : 0;
        boolean hold = locked && (keep || SpokenRead.holds(read));
        if (Boolean.TRUE.equals(read.get("tasks"))) return new Request(text, null, at, hold, true);
        if (id == null || name == null) return new Request(text, null, at, hold);
        boolean people = Boolean.TRUE.equals(to.get("people"));
        // anyone may be speaking, and the note for a locked phone's words is only read by agents (BubbleLock): one of them gets
        // these, with the name when it was the answer to a question and stands nowhere in them
        // – unless they wait: then the owner sends them himself
        if (locked && people && !hold) return new Request(action == null ? text : text + " (" + name + ")", null, at, false);
        BubbleNow.Row row = new BubbleNow.Row("task".equals(to.get("kind")), id, name, "", 0, false, 0, false, false, people, false,
                BubbleNow.reference(to), to.get("taskCreatedAt") instanceof Number ? ((Number) to.get("taskCreatedAt")).longValue() : 0);
        // Outbox sends nothing to a chat without its reference: it waits for the owner, and a locked phone must not say "Sent."
        return new Request(text, row, at, hold || (locked && row.chatRef == null && !row.needsRoom()));
    }

    private void send(Request request) {
        holds = request.hold;
        phase = locked ? Phase.SAYING : Phase.OVER; // unlocked the panel shows what becomes of it, as after a tap on Send
        phone.send(request);
        if (!locked) phone.over(null);
    }

    private boolean holds; // the request that was just given away waits for the owner

    /** Only the PC can confirm a send. Saving the words on the locked phone is not a receipt. */
    enum Delivery { DRAFT, HELD, QUEUED, UPDATE, SENT }

    void sent(Delivery result) {
        if (phase != Phase.SAYING || ends) return;
        String answer = waiting();
        if (!holds) {
            if (result == Delivery.SENT) answer = line("Sent.", "Gesendet.");
            if (result == Delivery.UPDATE) answer = line("It will send when you update Autark on your computer.", "Es geht raus, sobald du Autark auf deinem PC aktualisierst.");
            if (result == Delivery.QUEUED) answer = line("Saved in the bubble.", "In der Blase gespeichert.");
        }
        finish(answer, result == Delivery.DRAFT ? "" : null);
    }

    private String waiting() { return keep ? line("Kept. It waits in the bubble.", "Notiert. Es wartet in der Blase.") : line("Not sent. It waits in the bubble.", "Nicht gesendet. Es wartet in der Blase."); }

    private void ask(Map<?, ?> read, long now) {
        if (string(read.get("text")) != null) about = (String) read.get("text");
        // the names come with the PC's answer; only an unlocked phone says them
        List<String> names = new ArrayList<>(), ids = new ArrayList<>(), refs = new ArrayList<>();
        if (read.get("among") instanceof List) for (Object one : (List<?>) read.get("among")) {
            Map<?, ?> choice = one instanceof Map ? (Map<?, ?>) one : Collections.emptyMap();
            String id = string(choice.get("conversationId")), called = string(choice.get("name")), ref = BubbleNow.reference(choice);
            // Never drop a slot or rely on a number alone: the PC must check the same choices on the next turn.
            if (id == null || called == null || (ref == null && id.matches("[0-9]+\\.[0-9]+\\.[0-9]+"))) {
                leave(line("I cannot check which chat that is.", "Ich kann den Chat nicht prüfen."));
                return;
            }
            refs.add(ref == null ? "" : ref);
            ids.add(id);
            names.add(called);
        }
        boolean join = "join".equals(read.get("action")), tell = "tell".equals(read.get("action"));
        action = join ? "join" : tell ? "tell" : "call";
        among = ids;
        this.names = names;
        chatRefs = Collections.frequency(refs, "") == refs.size() ? Collections.emptyList() : refs;
        if (++asks > ASKS) { miss(); return; }
        phase = Phase.SAYING;
        String or = german ? " oder " : " or ";
        String nobody = names.size() == 1 ? line("I am not sure who. Say the full name.", "Ich bin nicht sicher, wer. Sag den ganzen Namen.")
                : line("There is more than one. Say the full name.", "Davon gibt es mehrere. Sag den ganzen Namen.");
        if (names.isEmpty()) say(join ? line("Which meeting?", "Welches Meeting?") : tell ? line("Tell whom?", "Wem soll ich es sagen?") : line("Call whom?", "Wen soll ich anrufen?"), null);
        else if (locked) say(nobody, null);
        else if (names.size() == 1) say(yes(names.get(0), join, tell), nobody);
        else say(String.join(", ", names.subList(0, names.size() - 1)) + or + names.get(names.size() - 1) + "?", nobody);
    }

    /** One name it is not sure of. It says what a "yes" does: "Do you mean Thomas?" to words that were a message rang him. */
    private String yes(String name, boolean join, boolean tell) {
        return join ? line("Shall I join " + name + "?", "Soll ich in " + name + " gehen?") : tell ? line("Shall I tell " + name + "?", "Soll ich es " + name + " sagen?") : line("Shall I call " + name + "?", "Soll ich " + name + " anrufen?");
    }
    /** `unnamed`: the same without a name, for a phone that locks meanwhile (lock); null: there is none in it. */
    private void say(String line, String unnamed) {
        this.unnamed = unnamed;
        phone.say(line);
    }

    /** Nothing it could understand. Once it says so and listens on; quiet after that ends the turn without a second line. A take that
     *  nobody may have meant (keeps) gets no second chance: it would be the room's. */
    private void miss() {
        if (!talked && (missed || action == null)) { finish(null, about.isEmpty() || !keeps() ? null : about); return; }
        if (missed || !phone.keeps()) { leave(sorry()); return; }
        missed = true;
        talked = nothing = false;
        after = action == null ? sorry() : null;
        phase = Phase.SAYING;
        say(sorry(), null);
    }

    /** The line was said. What the microphone heard of the phone's own voice meanwhile is not the person. */
    void spoken(long now) { spoken(now, true); }

    /** `aloud`: said; else it was only shown (WakeLine). */
    void spoken(long now, boolean aloud) {
        if (phase != Phase.SAYING) return;
        chance = aloud ? STOP_MS : STOP_SHOWN_MS;
        since = looked = now;
        went = 0;
        stale = looks;
        cuts.clear(); // a question back out of cut-off words was read again after 1.2 s of quiet, as a missing answer
        if (ends) { close(); return; }
        phase = called ? Phase.STOPPABLE : Phase.LISTENING;
    }

    /** The microphone or the phone went, or the person touched something: over at once, nothing more is started. */
    void stop() {
        if (phase == Phase.OVER) return;
        kept = null;
        close();
    }

    /** Over without a deed: what a question back was about, or a stop left over, is not lost: it waits in the bubble's line. */
    private void leave(String line) {
        boolean waits = !about.isEmpty() && keeps();
        finish(waits ? line + " " + line("Your words wait in the bubble.", "Deine Worte warten in der Blase.") : line, waits ? about : null);
    }

    private void finish(String line, String words) {
        looking = false; // an answer that comes later changes nothing
        kept = words;
        if (line == null) { close(); return; }
        ends = true;
        phase = Phase.SAYING;
        say(line, null);
    }

    private void close() {
        phase = Phase.OVER;
        phone.over(keeps() ? kept : null);
    }

    private String sorry() { return line("I did not understand that.", "Das habe ich nicht verstanden."); }

    private String line(String english, String german) { return this.german ? german : english; }

    /** Only an absent reference permits a legacy call. A supplied non-string must fail route validation too. */
    private static String chatRef(Map<?, ?> read) {
        if (!read.containsKey("chatRef")) return null;
        Object ref = read.get("chatRef");
        return ref instanceof String ? (String) ref : "";
    }

    private static String string(Object value) { return value instanceof String && !((String) value).isEmpty() ? (String) value : null; }
}
