// Owns: host checks of the bubble's "what is up now" (C25, 19.12.2026): the PC's tasks.now as rows, the words of each, an opened
// row's newest lines, where a line written there goes – and, read from the sources, what TodoButton does with them: words and opened
// rows only while unlocked, Send's destination fixed at the tap, no picture by itself where another person reads, the AI's order only
// over a list nobody touched. Never: a device test.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;

import java.time.Instant;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;

public final class BubbleNowTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static void equal(Object expected, Object actual, String what) { check(expected.equals(actual), what + ": " + actual); }

    private static String source(String path) throws java.io.IOException {
        return new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(System.getProperty("autark.android"), path)), java.nio.charset.StandardCharsets.UTF_8).replace("\r\n", "\n");
    }

    /** The body of the method whose declaration starts with `head` (up to the next closing brace at its indentation). */
    private static String method(String text, String head) {
        int at = text.indexOf(head);
        check(at >= 0, "method present: " + head);
        int end = text.indexOf("\n    }\n", at);
        return text.substring(at, end < 0 ? text.length() : end);
    }

    public static void main(String[] args) throws Exception {
        rows();
        matters();
        words();
        lines();
        plain();
        goesTo();
        cameBack(source("app/src/main/java/com/teydralab/autark/android/phoneuse/TodoButton.java"));
        wiring(source("app/src/main/java/com/teydralab/autark/android/phoneuse/TodoButton.java"));
        System.out.println("BubbleNowTest: " + assertions + " checks passed.");
    }

    private static BubbleNow.Row todo(String title, String words, long at, boolean late, int unread, boolean important) {
        return new BubbleNow.Row(true, "ta_1", title, words, at, late, unread, important, true, false, false);
    }

    /** Stanislaus, 20.12.2026: the first look shows only what matters; every to-do and every chat, read ones too, is one tap further. */
    private static void matters() {
        List<BubbleNow.Row> rows = BubbleNow.rows(Json.object("{\"rows\":["
                + "{\"kind\":\"task\",\"id\":\"ta_1\",\"title\":\"Pay\"},{\"kind\":\"chat\",\"id\":\"ch_1\",\"title\":\"Mia\",\"unread\":1},"
                + "{\"kind\":\"chat\",\"id\":\"ch_2\",\"title\":\"News\",\"unread\":4,\"later\":true},{\"kind\":\"task\",\"id\":\"ta_2\",\"title\":\"Idea\",\"unread\":2,\"later\":true}]}"));
        List<BubbleNow.Row> up = BubbleNow.up(rows), todos = BubbleNow.todos(rows);
        check(up.size() == 2 && "ta_1".equals(up.get(0).id) && "ch_1".equals(up.get(1).id), "what can wait is not in the first look");
        check(todos.size() == 2 && "ta_2".equals(todos.get(1).id), "its to-dos are all there");
        equal("Chats · 4 new", BubbleNow.chatsWord(rows), "what was left out in the chats");
        equal("Chats", BubbleNow.chatsWord(up), "nothing left out");
        Object list = Json.map("list", Json.object("{\"list\":["
                + "{\"id\":\"ch_old\",\"displayTitle\":\"Bruno\",\"lastMessageAt\":5,\"unread\":0,\"members\":[{\"kind\":\"agent\",\"memberId\":\"ag_1\"}],\"last\":{\"id\":\"m1\",\"body\":\"**Done** with it\",\"authorId\":\"ag_1\"}},"
                + "{\"id\":\"ch_team\",\"title\":\"Team\",\"lastMessageAt\":9,\"unread\":3,\"importantUnread\":true,\"members\":[{\"kind\":\"person\",\"memberId\":\"per_a\"}]},"
                + "{\"id\":\"ch_gone\",\"title\":\"Gone\",\"archivedAt\":4},{\"id\":\"ta_3\",\"title\":\"Room\",\"task\":true},{\"id\":\"ch_sys\",\"title\":\"S\",\"settings\":{\"system\":true}},\"x\"]}")).get("list");
        List<BubbleNow.Row> chats = BubbleNow.chats(((java.util.Map<?, ?>) list).get("list"));
        check(chats.size() == 2 && "ch_team".equals(chats.get(0).id) && "ch_old".equals(chats.get(1).id), "every chat, the newest first, also read ones");
        check(chats.get(0).people && chats.get(0).important && chats.get(0).unread == 3 && !chats.get(1).people && !chats.get(1).important, "who reads there and what is new");
        equal("Bruno|Done with it", chats.get(1).title + "|" + BubbleNow.body(chats.get(1)), "its name and its newest words");
        BubbleNow.Row bound = BubbleNow.chats(List.of(Json.map("id", "1.2.3", "chatRef", "chat-a", "title", "A"))).get(0);
        equal("chat-a", BubbleNow.to(bound).get("chatRef"), "chats.list supplies the target");
        check(!BubbleNow.to(bound).containsKey("roomPublished"), "no new field on ordinary chats");
        Map<String, Object> summary = Json.map("id", "1.2.3", "chatRef", "chat-a", "title", "A", "importantUnread", 1,
                "settings", Json.map("roomPublished", "shared"));
        BubbleNow.Row shared = BubbleNow.chats(List.of(summary)).get(0);
        check(shared.people && "Company · A".equals(BubbleNow.name(shared)), "show the wider audience; suppress automatic screenshots and speech audio");
        equal("shared", BubbleNow.to(shared).get("roomPublished"), "from the selected summary");
        equal("shared", BubbleQuick.chats(List.of(summary)).get(0).roomPublished, "important chat fallback");
        BubbleNow.Row task = BubbleNow.rows(Json.map("rows", List.of(Json.map("kind", "task", "id", "part", "taskCreatedAt", 123)))).get(0);
        check(task.needsRoom() && task.room(Json.map("id", "room")) == null, "wait for a room identity");
        BubbleNow.Row room = task.room(Json.map("id", "room", "chatRef", "chat-b"));
        equal("room", BubbleNow.to(room).get("chat"), "a part uses its room address");
        equal("chat-b", BubbleNow.to(room).get("chatRef"), "and its room identity");
        check(BubbleNow.chats(null).isEmpty(), "no answer, no chats");
        ZoneId zone = ZoneId.of("Europe/Vienna");
        equal("", BubbleNow.topInList(todo("Idea", "", 0, false, 0, false), 0, zone), "among to-dos \"To-do\" says nothing");
        equal("2 new", BubbleNow.topInList(todo("Idea", "", 0, false, 2, false), 0, zone), "what is new stays");
        equal("Overdue", BubbleNow.topInList(todo("Idea", "", 5, true, 0, false), 9, zone), "and when it was due");
    }

    private static void rows() {
        Object answer = Json.object("{\"ranked\":true,\"rows\":["
                + "{\"kind\":\"task\",\"id\":\"ta_1\",\"title\":\"Call Anna\",\"words\":\"about the offer\",\"at\":1766138400000,\"late\":true,\"unread\":2,\"tick\":true},"
                + "{\"kind\":\"chat\",\"id\":\"ch_1\",\"title\":\"Mia\",\"words\":\"Is Friday fine?\",\"unread\":1,\"important\":true,\"people\":true},"
                + "{\"kind\":\"chat\",\"title\":\"no id\",\"words\":\"x\"},\"nonsense\"]}");
        List<BubbleNow.Row> rows = BubbleNow.rows(answer);
        check(rows.size() == 2 && BubbleNow.ranked(answer), "the PC's rows in its order, none without an id");
        BubbleNow.Row first = rows.get(0), second = rows.get(1);
        check(first.task && first.tick && first.late && !first.people && first.unread == 2 && first.at == 1766138400000L && "Call Anna".equals(first.title), "a to-do");
        check(!second.task && !second.tick && second.people && second.important && second.at == 0 && "Is Friday fine?".equals(second.words), "a chat another person reads");
        check(BubbleNow.rows(null).isEmpty() && BubbleNow.rows(Json.map("rows", "x")).isEmpty() && !BubbleNow.ranked(null) && !BubbleNow.ranked(Json.map("rows", List.of())), "no answer, no rows");
        List<Object> many = new ArrayList<>();
        for (int i = 0; i < BubbleNow.MAX + 5; i++) many.add(Json.map("kind", "chat", "id", "ch_" + i));
        check(BubbleNow.rows(Json.map("rows", many)).size() == BubbleNow.MAX, "not more than the area draws");
        check(BubbleNow.older("not_found") && BubbleNow.older("forbidden") && !BubbleNow.older("rate_limited") && !BubbleNow.older(null), "which refusals mean: ask the way from before");
        BubbleNow.Row known = BubbleNow.Row.chat("ch_2", "Team", "hi", 3);
        check(known.people && known.important && !known.task && !known.tick && known.unread == 3, "a chat from chats.list: somebody may read there");
    }

    private static void words() {
        ZoneId zone = ZoneId.of("Europe/Vienna");
        long now = Instant.parse("2026-12-19T10:00:00Z").toEpochMilli();
        long today = Instant.parse("2026-12-19T14:30:00Z").toEpochMilli(), tomorrow = Instant.parse("2026-12-19T23:30:00Z").toEpochMilli();
        equal("Overdue · 2 new", BubbleNow.top(todo("a", "", now - 1, true, 2, false), now, zone), "overdue");
        equal("Today 15:30", BubbleNow.top(todo("a", "", today, false, 0, false), now, zone), "today, in the phone's time");
        equal("20 Dec 00:30", BubbleNow.top(todo("a", "", tomorrow, false, 0, false), now, zone), "another day");
        equal("To-do · important", BubbleNow.top(todo("a", "", 0, false, 0, true), now, zone), "without a time");
        equal("Mia · important · 1 new", BubbleNow.top(BubbleNow.Row.chat("ch_1", "Mia", "x", 1), now, zone), "a chat by its name");
        equal("Chat · important", BubbleNow.top(BubbleNow.Row.chat("ch_1", "", "x", 0), now, zone), "a chat without one");
        equal("Call Anna\nabout the offer", BubbleNow.body(todo("Call Anna", "about the offer", 0, false, 0, false)), "a to-do says what is to be done");
        equal("Call Anna", BubbleNow.body(todo("Call Anna", "", 0, false, 0, false)), "and nothing more when nothing is said");
        equal("x", BubbleNow.body(BubbleNow.Row.chat("ch_1", "Mia", "x", 1)), "a chat its newest line");
        equal("Nothing is up right now.", BubbleNow.NOTHING, "nothing");

        check("Mia".equals(BubbleNow.name(BubbleNow.Row.chat("ch_1", "Mia", "", 0))) && "Chat".equals(BubbleNow.name(BubbleNow.Row.chat("ch_1", "", "", 0)))
                && "To-do".equals(BubbleNow.name(todo("", "", 0, false, 0, false))), "a row always has a name");
    }

    private static Map<String, Object> message(String id, String author, String body, Object... more) {
        Map<String, Object> message = Json.map("id", id, "authorId", author, "body", body);
        for (int i = 0; i < more.length; i += 2) message.put((String) more[i], more[i + 1]);
        return message;
    }

    private static void lines() {
        List<BubbleNow.Line> lines = BubbleNow.lines(Arrays.asList(
                message("m1", "ag_mia", "Is **Friday** fine?"),
                message("m2", "human", "Yes", "attachments", List.of(Json.map("id", "fi_1"), Json.map("id", "fi_2"))),
                message("m3", "ag_mia", "thinking", "state", "streaming"),
                message("m4", "ag_mia", "changed the title", "kind", "status"),
                message("m5", "ag_mia", "for the record", "silent", true),
                message("m6", "human", "", "attachments", List.of(Json.map("id", "fi_3"))),
                message("m7", "ag_mia", "```ui\n{}\n```"), "nonsense"));
        check(lines.size() == 3, "only what people and agents said: " + lines.size());
        check("ag_mia".equals(lines.get(0).author) && "Is Friday fine?".equals(lines.get(0).text), "an agent's line without marks");
        check(lines.get(1).author == null && "Yes\n2 files".equals(lines.get(1).text) && "1 file".equals(lines.get(2).text), "the owner's, with how many files");
        check(BubbleNow.lines(null).isEmpty(), "no answer, no lines");
        List<Object> many = new ArrayList<>();
        for (int i = 0; i < BubbleNow.LINES + 4; i++) many.add(message("m" + i, "ag_mia", "line " + i));
        List<BubbleNow.Line> newest = BubbleNow.lines(many);
        check(newest.size() == BubbleNow.LINES && "m4".equals(newest.get(0).id) && BubbleNow.PAGE > BubbleNow.LINES, "the newest ones");
        check(BubbleNow.same(newest, BubbleNow.lines(many)) && !BubbleNow.same(newest, null) && BubbleNow.same(null, null) && !BubbleNow.same(lines, newest), "the same read twice");
        many.set(many.size() - 1, message("m" + (many.size() - 1), "ag_mia", "said differently"));
        check(!BubbleNow.same(newest, BubbleNow.lines(many)), "an edited line is news");
        many.set(many.size() - 1, message("m" + (many.size() - 1), "human", "line " + (many.size() - 1)));
        check(!BubbleNow.same(newest, BubbleNow.lines(many)), "and who said it");
        many.set(many.size() - 1, message("other", "ag_mia", "line " + (many.size() - 1)));
        check(!BubbleNow.same(newest, BubbleNow.lines(many)), "and another message with the same words");
    }

    private static void plain() {
        equal("Title\n• one\n• two\nsee page", BubbleNow.plain("## Title\n- one\n* two\nsee [page](https://x.y)"), "no Markdown marks, its own lines");
        equal("before after", BubbleNow.plain("before ```js\nx\n``` after"), "no blocks");
        check(BubbleNow.plain("word ".repeat(400)).length() <= BubbleNow.TEXT_MAX && BubbleNow.plain("word ".repeat(400)).endsWith("…"), "a long one is cut");
        equal("5 * 3 = 15", BubbleNow.plain("5 * 3 = 15"), "a star that marks nothing stays");
    }

    private static void goesTo() {
        equal(Json.map("chat", "ta_1", "name", "Call Anna", "task", true), BubbleNow.to(todo("Call Anna", "", 0, false, 0, false)), "a to-do's room");
        equal(Json.map("chat", "ch_1", "name", "Chat"), BubbleNow.to(BubbleNow.Row.chat("ch_1", "", "", 0)), "a chat");
    }

    /** The PC can be reached again: the open list that said it could not is read once more, and no other. */
    private static void cameBack(String button) {
        check(BubbleNow.again("Autark is not reachable right now.", true, true, false), "a problem stands and the PC is back: the list loads");
        check(!BubbleNow.again(null, true, true, false), "no problem stands: nothing is read again");
        check(!BubbleNow.again("Autark is not reachable right now.", false, true, false), "the way ended: nothing to read from");
        check(!BubbleNow.again("Autark is not reachable right now.", true, false, false), "a closed or locked area reads nothing");
        check(!BubbleNow.again("Autark is not reachable right now.", true, true, true), "an open row stays as it is");
        String back = method(button, "private void cameBack()");
        check(back.contains("BubbleNow.again(quickProblem, link != null && link.reachable(), open, openRow != null)) reload();") && back.contains("BubbleLock.readable(locked())"), "it reads the list that stands open");
        check(!back.contains("field") && !back.contains("closeRow") && !back.contains("post"), "and touches neither the text field nor a row");
        check(button.split("cameBack", -1).length == 4
                && button.contains("UseLink.onReach(() -> { voiceChanged(); main.post(this::waitsChanged); main.post(this::cameBack); });")
                && button.contains("private final Runnable onLink = () -> { main.post(this::sync); main.post(this::cameBack);")
                && button.contains("UseLink.onLinked(onLink);"),
                "only the way to the PC calls it, on the main thread: a failed look never does, so nothing goes round");
    }

    private static void wiring(String button) {
        // words, an opened row and Done only on an unlocked phone; the lock, another company and the folding panel close the row
        String load = method(button, "private void loadQuick()");
        check(load.indexOf("if (readable && openRow != null) { loadLines(); return; }") < load.indexOf("closeRow();") && load.contains("boolean readable = BubbleLock.readable(locked());"), "a locked phone closes the row");
        check(method(button, "private void loadRows()").contains("readable ? rows : new ArrayList<>()"), "a locked phone keeps no words of the rows");
        check(load.contains("listing = NOW;") && load.contains("allRows = null;") && method(button, "private void showAll(int which)").contains("!BubbleLock.readable(locked())) return;")
                && method(button, "private void renderNow()").contains("if (!quickReadable) return;"), "nor the way to all of them");
        check(method(button, "private void loadAll()").contains("if (round != quickRound || closed) return;") && method(button, "private static List<BubbleNow.Row> allTodos(").contains("if (refused.late) throw refused;"), "a late list changes nothing; an older PC gives the to-dos that are up");
        check(method(button, "private void enter(").contains("!BubbleLock.readable(locked())) return;") && method(button, "private void finish(").contains("!BubbleLock.readable(locked())) return;")
                && method(button, "private void markSeen(").contains("!BubbleLock.readable(locked())) return;"), "opened, done and read only unlocked");
        String sync = method(button, "private void sync()");
        String direct = method(button, "private void enter(BubbleNow.Row row, String origin)");
        check(direct.contains("quickReadable = true;") && direct.contains("quickPlace = origin;")
                && direct.indexOf("quickPlace = origin;") < direct.indexOf("renderQuick();"), "returning directly to a parked draft owns the row even with details closed");
        String clear = sync.substring(sync.indexOf("if (locked || moved) {"), sync.indexOf("if (strip != null) renderStrip();"));
        check(sync.contains("!quickPlace.equals(company())") && clear.contains("closeRow();") && clear.contains("quickRound++;")
                && clear.contains("quick.removeAllViews();") && !clear.contains("getVisibility()"),
                "lock and company change remove even a visible restored chat and invalidate late lists");
        check(sync.indexOf("sendOutbox();") >= 0 && sync.indexOf("sendOutbox();") < sync.indexOf("place.getBoolean(HIDDEN"),
                "offline sends resume on restart and reconnect even with the bubble hidden");
        check(method(button, "private void show(Look next)").contains("if (next != Look.PANEL) { dropRow();") && method(button, "private void remove()").contains("dropRow();"), "a folded panel has no open row");
        check(method(button, "private void toggleQuick(boolean settings)").contains("if (!on || settings) closeRow();") && method(button, "private void togglePick()").contains("if (on) { closeRow();"), "nor has a closed area");
        check(method(button, "private void finish(").contains("aiTap()"), "Done stays the person's");
        check(method(button, "private void open()").contains("place.getBoolean(QUICK_OPEN, true)"), "it stands open until the person closes it");
        // the destination: what the head says at the tap, also when the words are still being heard; nothing else decides it
        String tap = method(button, "    private void submit(boolean omitPage, SpokenTurn.Request said) {");
        check(tap.contains("BubbleNow.Row to = placed ? said.to : openRow;") && tap.contains("String toPlace = placed ? pc.origin() : openPlace;") && tap.contains("sendLink = pc;") && tap.contains("sendRow = to;") && tap.contains("sendPlace = toPlace;")
                && tap.contains("submit(pc, text, picture, to, toPlace, placed ? said.at : 0);"), "Send takes the open row along, and what was said goes where that says");
        String heard = method(button, "private void dictated(");
        check(heard.contains("UseLink pc = sendLink;") && heard.contains("BubbleNow.Row to = sendRow;") && heard.contains("String toPlace = sendPlace;")
                && heard.contains("sendLink = null;") && heard.contains("sendRow = null;") && heard.contains("sendPlace = null;")
                && heard.contains("submit(pc, words, picture, to, toPlace, 0);") && !heard.contains("openRow"), "dictated words go where the tap said");
        String dropped = method(button, "private void dropSend()");
        check(method(button, "private void dropDictation()").contains("dropSend();") && dropped.contains("sendLink = null;") && dropped.contains("sendRow = null;") && dropped.contains("sendPlace = null;"), "a dropped take leaves no destination behind");
        String handed = method(button, "private void submit(UseLink pc, String text, TodoPost.Page picture, BubbleNow.Row to, String toPlace, long at) {");
        int guard = handed.indexOf("if (pc == null || pc != UseLink.linked() || to != null && !pc.origin().equals(toPlace) || !home.maySubmit(pc.origin()))");
        check(guard >= 0 && handed.indexOf("return;", guard) > guard
                && handed.indexOf("submit(pc, text, picture, to, at, ") > handed.indexOf("return;", guard)
                && !handed.contains("openRow"), "reject a switched link or a foreign row or draft before forwarding the tap");
        String submit = method(button, "private void submit(UseLink pc, String text, TodoPost.Page picture, BubbleNow.Row to, long at, Map<String, Object> state, boolean same) {");
        check(submit.contains("String company = pc.origin();") && submit.contains("entry = put(company, text, post, page, ")
                && !submit.contains("openRow"), "a line goes to the company the row is from");
        String put = method(button, "private Outbox.Entry put(");
        check(put.contains("SDK_INT < 30 && (to == null || !to.people)) body"), "nobody else reads about a missing picture");
        String head = method(button, "private void renderHead()");
        check(head.contains("openRow == null ? \"Write a task\" : \"Write a message\"") && head.contains("openRow == null ? \"Send task\" : \"Send message\""), "the field and Send say what they do");
        check(method(button, "private void enter(BubbleNow.Row row, String origin)").contains("renderHead();") && method(button, "private void closeRow()").contains("renderHead();"), "at once");
        // the AI's order: only over a list that stands untouched at its top, and no tap right after it moved
        String rank = method(button, "private void rankRows(");
        check(rank.contains("Json.map(\"rank\", true)") && rank.contains("round != quickRound || !quickReadable || showingSettings || openRow != null || !BubbleNow.ranked(answer)) return;")
                && rank.contains("if (listScroll != null && (listScroll.touched || listScroll.place() != 0)) return;") && rank.contains("movedAt = SystemClock.elapsedRealtime();"), "the order never changes under a finger");
        check(method(button, "private void enter(").contains("!settled()") && method(button, "private void finish(").contains("!settled()"), "a list that just moved takes no tap");
        check(method(button, "private void loadRows()").contains("if (refused.late || !BubbleNow.older(refused.code)) throw refused;"), "only an older PC or a colleague's phone gets the way from before");
        // the open row: its lines again and again while it is open, only its own, and what the PC did not answer leaves them standing
        String lines = method(button, "private void loadLines()");
        check(lines.contains("if (link == null || !link.origin().equals(openPlace)) {") && lines.split("main.postDelayed\\(linesAgain, LINES_MS\\);", -1).length == 3, "only its own company's, and on again once the link stands");
        check(lines.split("if \\(!BubbleLock.readable\\(locked\\(\\)\\)\\) \\{ loadQuick\\(\\); return; }", -1).length == 3, "locked before it asks or before the answer is there: it closes");
        check(lines.contains("round != openRound || openRow == null) return;") && lines.contains("main.postDelayed(linesAgain, LINES_MS);")
                && lines.contains("if (found != null) openLines = found;") && lines.contains("if (!same) renderQuick();"), "the open row stays current");
        check(button.contains("row.task || (openLines != null && !lines && !BubbleNow.body(row).isEmpty())"),
                "an empty chat does not show its name again as if it were a line");
        check(method(button, "private void dropRow()").contains("main.removeCallbacks(linesAgain);") && method(button, "private void dropRow()").contains("openRound++;"), "a closed one asks nothing more");
        check(lines.contains("if (row.task && \"not_found\".equals(refused.code)) lines = new ArrayList<>();"), "a to-do without a room yet is no error");
        check(method(button, "private void markSeen(").contains("\"chats.markRead\""), "read here is read everywhere");
        // sent: the panel stays for the next line; refused: the words come back and say where they were going
        String ended = method(button, "private void roundEnded(");
        check(ended.contains("if (\"chat\".equals(round.sent.get(i).kind)) { lineSent(round.sent.get(i)); continue; }") && method(button, "private void giveBack(").contains("\"Not sent\" + (name == null ? \". \" : \" to “\""), "a line's end");
        String sent = method(button, "private void lineSent(");
        check(sent.contains("loadLines();") && !sent.contains("fold()") && sent.contains("if (!here || look != Look.PANEL || openRow == null) {"), "it stands in the row at once, the panel stays");
        // the list: its own scroll box of limited height that keeps its place
        check(button.contains("before == null ? 0 : before.place()") && button.contains("nowRow(up.get(i), now), listScroll)") && button.contains("Math.min(dp(240), screen()[1] * 3 / 10)") && button.contains("MeasureSpec.makeMeasureSpec(max, View.MeasureSpec.AT_MOST)"), "further ones by scrolling");
    }
}
