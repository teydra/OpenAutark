// Owns: host checks of BubbleTarget (task_244tjyzf, Mika's S9 check 1.12.2026: the bubble named no recipient, opening a chat
// on the phone did not make it the target, and the PC moved the shared ui.lastConversationId unseen) – a chat opened in
// the app becomes the phone's target per company, the PC's last chat only seeds it while the phone has none, a draft keeps
// its recipient, a send goes only to the pinned chat (never another, never a gone one), the chooser's rows and their names
// (S9, 10.12.2026: they listed chat ids; a chat goes by the PC's displayTitle, and the line by Call says whom it rings) – and the
// wiring read from the sources (the page tells the activity every address, the activity stores the chat, the bubble pins
// the head's chat at Send, at the hold and at the call, and asks ui.state only for the seed). Never: a device test.
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public final class BubbleTargetTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static Map<String, Object> map(Object... pairs) {
        Map<String, Object> out = new LinkedHashMap<>();
        for (int i = 0; i + 1 < pairs.length; i += 2) out.put((String) pairs[i], pairs[i + 1]);
        return out;
    }

    private static Map<String, Object> chat(String id, String title, Object lastMessageAt, boolean agent) {
        List<Object> members = new ArrayList<>();
        members.add(map("kind", "human", "memberId", "human")); // the caller, as the PC shows every phone's own person
        if (agent) members.add(map("kind", "agent", "memberId", "ag_" + id, "role", "lead"));
        return map("id", id, "title", title, "members", members, "lastMessageAt", lastMessageAt);
    }

    private static String source(String path) throws java.io.IOException {
        return new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(System.getProperty("autark.android"), path)), java.nio.charset.StandardCharsets.UTF_8).replace("\r\n", "\n");
    }

    /** The body of the method whose declaration starts with `head` (up to the next blank line at its indentation). */
    private static String method(String text, String head) {
        int at = text.indexOf(head);
        check(at >= 0, "method present: " + head);
        int end = text.indexOf("\n    }\n", at);
        return text.substring(at, end < 0 ? text.length() : end);
    }

    public static void main(String[] args) throws Exception {
        // 1 · opening a chat on the phone makes it the target
        check("ch_b".equals(BubbleTarget.openedChat("http://127.0.0.1:47900/#/chat/ch_b")), "the page's chat address names the chat");
        check("ch_b".equals(BubbleTarget.openedChat("http://127.0.0.1:47900/index.html#/chat/ch_b?call=1")), "a call's query does not hide the chat");
        check(BubbleTarget.openedChat("http://127.0.0.1:47900/#/chats") == null, "the chat list is no chat");
        check(BubbleTarget.openedChat("http://127.0.0.1:47900/#/tasks/task_1") == null, "Tasks is no chat");
        check(BubbleTarget.openedChat("http://127.0.0.1:47900/#/chat/task_1") == null, "a task's own thread opens the task, not a chat to write into");
        check(BubbleTarget.openedChat("http://127.0.0.1:47900/#/chat/ch_a%27;alert(1)") == null, "an odd address names nothing");
        check(BubbleTarget.openedChat(null) == null && BubbleTarget.openedChat("http://127.0.0.1:47900/") == null, "no hash, no chat");
        check("ch_b".equals(BubbleTarget.head(null, true, "ch_b", "ch_a")), "the chat opened on the phone, not the PC's last chat");
        check("ch_b".equals(BubbleTarget.head("ch_a", true, "ch_b", null)), "with nothing in the draft the head follows a chat opened later");

        // 2 · what the PC does moves nothing on the phone
        check("ch_b".equals(BubbleTarget.head("ch_b", true, "ch_b", "ch_pc")), "the PC's newer last chat does not move the phone's target");
        check(!BubbleTarget.needsSeed("ch_b"), "while the phone has a target, ui.state is not even asked");
        check(BubbleTarget.needsSeed(null) && BubbleTarget.needsSeed(""), "only a phone without a target takes the PC's last chat as a seed");
        check("ch_pc".equals(BubbleTarget.head(null, true, null, "ch_pc")), "the seed shows in the head before anything goes there");
        check(BubbleTarget.head(null, true, null, null) == null, "nothing known: no recipient (the head asks to choose)");
        check(!BubbleTarget.idKey("dev_a").equals(BubbleTarget.idKey("dev_b")) && BubbleTarget.idKey(null) == null && BubbleTarget.idKey("") == null, "one target per paired company");
        check(BubbleTarget.isTargetKey(BubbleTarget.idKey("dev_a")) && BubbleTarget.isTargetKey(BubbleTarget.nameKey("dev_a")) && !BubbleTarget.isTargetKey("lock_screen") && !BubbleTarget.isTargetKey(null), "the recipient keys are told from the rest");
        // N5 · a Forget drops the forgotten company's recipient and no other company's
        List<String> prefs = Arrays.asList(BubbleTarget.idKey("dev_a"), BubbleTarget.nameKey("dev_a"), BubbleTarget.idKey("dev_b"), BubbleTarget.nameKey("dev_b"), "lock_screen");
        check(BubbleTarget.forgetKeys(prefs, "dev_a", Arrays.asList("dev_b")).equals(Arrays.asList(BubbleTarget.idKey("dev_a"), BubbleTarget.nameKey("dev_a"))), "Forget of company A drops A's target and title only");
        check(BubbleTarget.forgetKeys(prefs, "dev_b", new ArrayList<String>()).equals(Arrays.asList(BubbleTarget.idKey("dev_b"), BubbleTarget.nameKey("dev_b"))), "and B's only when B is forgotten");
        check(BubbleTarget.forgetKeys(prefs, "dev_a", Arrays.asList("dev_a", "dev_b")).isEmpty(), "a device id another paired company has keeps its keys");
        check(BubbleTarget.forgetKeys(prefs, null, null).isEmpty() && BubbleTarget.forgetKeys(prefs, "", null).isEmpty() && BubbleTarget.forgetKeys(null, "dev_a", null).isEmpty(), "no device id or no prefs: nothing is dropped");
        check(BubbleTarget.forgetKeys(prefs, "dev", null).isEmpty(), "a device id that only starts like another's drops nothing of it");

        // 3 · a send goes to the chat the head showed, and nowhere else
        check(Arrays.equals(new String[] { "ch_a", "ag_ch_a" }, BubbleTarget.sendTo("ch_a", chat("ch_a", "Anton", 5, true))), "the pinned chat with its agent");
        check(BubbleTarget.sendTo("ch_a", chat("ch_b", "Felix", 9, true)) == null, "an answer for another chat sends nothing");
        Map<String, Object> archived = chat("ch_a", "Anton", 5, true);
        archived.put("archivedAt", 7);
        check(BubbleTarget.sendTo("ch_a", archived) == null, "a deleted (archived) chat sends nothing – no fallback");
        check(BubbleTarget.sendTo("ch_a", chat("ch_a", "Anton", 5, false)) == null, "a chat without an agent sends nothing");
        check(BubbleTarget.sendTo(null, chat("ch_a", "Anton", 5, true)) == null, "no pinned chat: nothing goes out");
        check(BubbleTarget.sendTo("ch_a", null) == null, "no answer from the PC: nothing goes out");

        // 4 · a draft keeps its recipient
        check("ch_a".equals(BubbleTarget.head("ch_a", false, "ch_b", "ch_pc")), "words, shots or files keep the chat they were shown with");
        check("ch_b".equals(BubbleTarget.head(null, false, "ch_b", null)), "a draft without a shown recipient takes the phone's target");

        // the head's words
        check("To: Anton".equals(BubbleTarget.label("ch_a", " Anton ")) && "To: Anton".equals(BubbleTarget.label("ch_a", "Anton")), "the head names the chat");
        check("To: …".equals(BubbleTarget.label("ch_a", null)), "a title still loading shows as …");
        check("To: choose a chat".equals(BubbleTarget.label(null, null)), "no recipient: the head asks for one");
        check(BubbleTarget.says("ch_a", "Anton").endsWith("tap to change"), "a screen reader hears that a tap changes it");
        check("Anton".equals(BubbleTarget.name(chat("ch_a", "Anton", 1, true))) && BubbleTarget.name(map("title", " ")) == null && BubbleTarget.name(null) == null, "an older PC's summary goes by its title");

        // the chooser
        List<Object> list = new ArrayList<>();
        list.add(chat("ch_old", "Alt", 1, true));
        list.add(chat("ch_new", "Neu", 9, true));
        list.add(chat("ch_none", "Ohne Agent", 10, false));
        list.add(chat("task_x", "Thread", 11, true));
        list.add(archived);
        list.add(chat("ch_mid", "", 5, true));
        list.add("noise");
        List<String[]> rows = BubbleTarget.pickable(list);
        check(rows.size() == 3, "only chats with somebody in them, not archived, no task thread: " + rows.size());
        check("ch_new".equals(rows.get(0)[0]) && "ch_mid".equals(rows.get(1)[0]) && "ch_old".equals(rows.get(2)[0]), "newest first");
        check(!"ch_mid".equals(rows.get(1)[1]) && rows.get(1)[1] == null, "a chat without a title is never named by its id");
        check(BubbleTarget.pickable(null).isEmpty(), "nothing from no answer");
        // Stanislaus, 20.12.2026: "welche Agenten gibt es, welche Chaträume" – every one of them, people's and meeting rooms too
        for (int i = 0; i < 40; i++) list.add(chat("ch_more" + i, "More " + i, 0, true));
        check(BubbleTarget.pickable(list).size() == 43, "none is cut off");
        Map<String, Object> room = chat("ch_room", "Daily", 20, false), people = chat("ch_people", "Anna", 19, false), own = chat("ch_own", "Notes", 18, false), system = chat("ch_sys", "System", 21, true);
        room.put("settings", map("room", true));
        people.put("members", Arrays.asList(map("kind", "human", "memberId", "human"), map("kind", "human", "memberId", "per_anna")));
        system.put("settings", map("system", true));
        List<String[]> joined = BubbleTarget.pickable(Arrays.asList(own, people, system, room));
        check(joined.size() == 2 && "ch_room".equals(joined.get(0)[0]) && "ch_people".equals(joined.get(1)[0]), "a meeting room and a chat with a person, not one's own notes or Autark's own");
        // asked with includeHidden, or the PC leaves the rooms out (isHidden); what else that brings stays out here
        Map<String, Object> team = chat("ch_team", "Agents among themselves", 30, true), hidden = chat("ch_hidden", "Hidden", 31, true), left = chat("ch_left", "Left", 32, true);
        team.put("members", Arrays.asList(map("kind", "agent", "memberId", "ag_1", "role", "lead"), map("kind", "agent", "memberId", "ag_2")));
        hidden.put("settings", map("hiddenFromList", true));
        left.put("members", Arrays.asList(map("kind", "human", "memberId", "human", "leftAt", 5), map("kind", "agent", "memberId", "ag_1", "role", "lead")));
        room.put("members", new ArrayList<>());
        List<String[]> asked = BubbleTarget.pickable(Arrays.asList(team, hidden, left, archived, room, people));
        check(asked.size() == 2 && "ch_room".equals(asked.get(0)[0]) && "ch_people".equals(asked.get(1)[0]), "a room without anybody, but no chat the agents have among themselves");
        check(BubbleTarget.callable("ch_room", room) && !BubbleTarget.callable("ch_other", room) && !BubbleTarget.callable("ch_a", archived) && !BubbleTarget.callable("ch_a", null), "a call goes to that chat while it is there");
        people.put("members", Arrays.asList(map("kind", "human", "memberId", "human"), map("kind", "human", "memberId", "per_anna", "leftAt", 5)));
        check(!BubbleTarget.callable("ch_people", people), "nobody there any more");

        // the name a chat goes by is the PC's (displayTitle), so it is the app's own
        Map<String, Object> shown = chat("ch_d", "", 1, true);
        shown.put("displayTitle", "Lukas");
        check("Lukas".equals(BubbleTarget.name(shown)), "an untitled 1:1 goes by what the PC calls it");
        shown.put("title", "Pricing");
        shown.put("displayTitle", "Lukas · Pricing");
        check("Lukas · Pricing".equals(BubbleTarget.name(shown)), "the PC's name before the stored title");
        check("Lukas · Pricing".equals(BubbleTarget.pickable(Arrays.asList(shown)).get(0)[1]), "the chooser's rows go by it too");

        // whom Call rings
        check("Call Lukas".equals(BubbleTarget.calls("ch_a", false, "Lukas")), "the line by Call names whom it rings");
        check("Call".equals(BubbleTarget.calls("ch_a", false, null)), "no id while the name is on its way");
        check("Choose chat for call".equals(BubbleTarget.calls(null, false, null)) && "Choose chat for call".equals(BubbleTarget.calls("ch_a", true, "Lukas")), "no chat or a gone one: choose");

        // the line under the call button: only ever "Call <name>"
        check("Call Lukas".equals(BubbleTarget.callLine("ch_a", false, "Lukas")), "the line names whom Call rings");
        check(BubbleTarget.callLine("ch_a", false, null) == null && BubbleTarget.callLine("ch_a", false, "  ") == null, "no name known (offline): no line, never a bare Call");
        check(BubbleTarget.callLine(null, false, "Lukas") == null && BubbleTarget.callLine("ch_a", true, "Lukas") == null, "no chat or a gone one: no line");

        // wiring
        String nav = source("app/src/main/java/com/teydralab/autark/android/PhoneNavigation.java");
        check(nav.contains("public void doUpdateVisitedHistory(WebView view, String url, boolean isReload)") && nav.contains("host.visited(url)"), "every page address (hash routes too) reaches the activity");
        String main = source("app/src/main/java/com/teydralab/autark/android/MainActivity.java");
        String visited = method(main, "@Override public void visited(String url)");
        check(visited.contains("BubbleTarget.openedChat(url)") && visited.contains("BubbleTarget.idKey(paired.deviceId)") && visited.contains("putString(key, chat)"), "the activity stores a chat opened here as this company's target");
        String kept = method(main, "private static boolean forgetKept(");
        check(kept.contains("ForgetTargets.dropNow(new ForgetTargets.Bubble()") && kept.contains("bubble.getAll().keySet()") && kept.contains("}, journal, rows, company)") && !kept.contains("isTargetKey"), "a Forget drops the forgotten company's recipient only, never every target key (N5)");
        String button = source("app/src/main/java/com/teydralab/autark/android/phoneuse/TodoButton.java");
        // A phone.log entry (Outbox kind "log", e.g. call.failed) is no task: no "Task added" toast, never back in the panel.
        check(!button.contains("\"callFailure\".equals(round."), "the outbox round no longer looks for a kind no entry has");
        check(button.contains("if (!\"task\".equals(round.sent.get(i).kind)) { taken.add(null); continue; }")
                && button.contains("if (!\"task\".equals(round.sent.get(i).kind)) continue;")
                && button.contains("if (!\"line\".equals(round.refused.get(i).kind)) continue;")
                && source("app/src/main/java/com/teydralab/autark/android/phoneuse/Outbox.java").contains("if (entry.written()) {\n                    Entry held = rejected(entry, refused.getMessage());"), "only task entries get the task's toast, only what the person wrote stays for him when refused");
        String target = method(button, "private String[] chatTarget(UseLink link, String to)");
        check(!target.contains("ui.state") && !target.contains("lastChatId") && target.contains("answer(link, \"chats.get\", Json.map(\"id\", to))"), "a call asks the PC about the pinned chat only, never for its last chat");
        check(!button.contains("chatTarget(link)") && !button.contains("chatTarget(link, headId)"), "no call reads the target late");
        String submit = method(button, "    private void submit(boolean omitPage, SpokenTurn.Request said) {");
        check(!submit.contains("headId") && !submit.contains("headProblem()"), "the last chat does not affect a task send");
        check(method(button, "private void renderHead()").contains("openRow == null ? BubbleChat.destination() : BubbleChat.destination(BubbleNow.name(openRow))"), "the visible send target is Tasks, or the row that is open");
        check(!method(button, "private boolean holdStart()").contains("BubbleChat.destination()"), "the hold shows no destination toast – the red ring says it listens (20.12.2026)");
        String call = method(button, "private void call()");
        check(call.contains("PhoneRoutes.call(headId)") && call.contains("startCall(link, headId, headTitle, route,") && method(button, "private void startCall(").contains("MainActivity.callBehind(route)") && method(button, "private void callInApp()").contains("putExtra(PhoneRoutes.EXTRA, callRoute)"), "the call opens the page call in the head's chat, behind the panel or in the app");
        check(!button.contains("BubbleCall"), "the bubble has no call of its own");
        String render = method(button, "private void renderHead()");
        check(render.contains("renderCallIcon();") && method(button, "private void renderCallIcon()").contains("callIcon.setContentDescription(on ? \"End call\" : BubbleTarget.calls(headId, headGone, guarded() ? null : headTitle))") && !render.contains("callLine"), "the call button says whom it rings to TalkBack, and on the lock screen only that it calls; no line under it (20.12.2026)");
        check(!method(button, "private void loadPick()").contains("agents.get") && !button.contains("showNames"), "the chooser asks the PC once, the names come with the list");
        check(method(button, "private void callWhenChat(UseLink link)").contains("BubbleTarget.name(summary)"), "the first-tap call names its chat the same way");
        String head = method(button, "private void refreshHead()");
        check(head.contains("BubbleTarget.needsSeed(phone)") && head.contains("seed ? BubbleChat.lastChatId(link.request(\"ui.state\""), "ui.state is asked only for the seed");
        check(head.contains("phoneTarget(device) == null) place.edit().putString(idKey, chat)"), "the seed is kept on the phone, so the PC's later chats never move it");
        check(button.contains("if (next == Look.PANEL) refreshHead();"), "every way into the panel shows the recipient");
        check(button.contains("key.startsWith(\"target.\")) main.post(this::refreshHead)"), "a chat opened in the app updates the head at once");

        // Auto call (CEO 15.12.2026, chat #83): the words already spoken pick whom Call rings (the PC's calls.auto) and go there.
        check("call_auto.dev1".equals(BubbleTarget.autoKey("dev1")) && BubbleTarget.autoKey("") == null, "Auto is kept per paired company");
        check(BubbleTarget.forgetKeys(java.util.List.of("target.dev1", "call_auto.dev1", "call_auto.dev2"), "dev1", null).equals(java.util.List.of("target.dev1", "call_auto.dev1")), "a Forget drops that company's Auto choice only");
        check(BubbleTarget.asksAuto(true, " Call Paula ") && !BubbleTarget.asksAuto(true, "  ") && !BubbleTarget.asksAuto(true, null) && !BubbleTarget.asksAuto(false, "Call Paula"), "only Auto with words asks the PC whom");
        BubbleTarget.AutoPick picked = BubbleTarget.autoPick(Map.of("conversationId", "c1", "name", " Programmers ", "why", "x"));
        check(picked != null && "c1".equals(picked.id) && "Programmers".equals(picked.name) && "#/chat/c1?call=1".equals(picked.route), "the PC's pick is taken with its name");
        check(BubbleTarget.autoPick(null) == null && BubbleTarget.autoPick(Map.of("conversationId", "c1")).name == null, "only an explicit no-pick allows the draft to use the head");
        BubbleTarget.AutoPick bound = BubbleTarget.autoPick(Map.of("conversationId", "1.1.3", "chatRef", "ref:old"));
        check("#/chat/1.1.3?spoken=ref:old".equals(bound.route), "the opening carries the selected identity even for a room");
        check(BubbleTarget.autoPick(Map.of("conversationId", "1.1.3")).route == null, "a number without a reference never rings");
        check(BubbleTarget.autoPick(Map.of("name", "x")).route == null, "a broken reply is not a no-pick");
        for (Object bad : new Object[] { "", 9, "a&call=1" }) {
            check(BubbleTarget.autoPick(Map.of("conversationId", "c1", "chatRef", bad)).route == null, "a malformed proof never falls back to the unbound chat");
        }
        check("Call: say whom, or Paula".equals(BubbleTarget.callLine(true, "c1", false, "Paula")) && "Call: say whom".equals(BubbleTarget.callLine(true, null, false, null)) && "Call Paula".equals(BubbleTarget.callLine(false, "c1", false, "Paula")), "the line says Auto");
        String auto = method(button, "private void callAuto(UseLink link, String words)");
        check(call.contains("BubbleTarget.asksAuto(autoOn(link.deviceId()), currentText())") && call.indexOf("asksAuto") < call.indexOf("seekFirst"), "Call in Auto with words asks first");
        check(auto.contains("link.request(\"calls.auto\", Json.map(\"words\", words)") && auto.contains("autoOnce = true;") && auto.contains("call();") && auto.contains("callPicked(link, chat);") && auto.contains("BubbleTarget.REFUSED") && auto.contains("link != UseLink.linked()"), "a pick is not a retry by number; a changed company and a failed lookup do not call the head");
        String dial = method(button, "private void callPicked(");
        check(dial.contains("askThenCall(") && dial.contains("withMic(") && dial.contains("callPicked(link, chat)") && dial.contains("link != UseLink.linked()")
                && dial.contains("startCall(link, chat.id, chat.name, chat.route,") && !dial.contains("headId") && !dial.contains("call();"), "unlock and permission retry the same route on the original link");
        check(method(button, "private void renderPick(List<String[]> rows, String problem)").contains("BubbleTarget.AUTO_ROW, this::chooseAuto"), "the chooser offers Auto");
        String chose = method(button, "private void choose(String id, String title)");
        check(chose.contains("putBoolean(BubbleTarget.autoKey(device), now && autoOn(device))"), "a chosen chat turns Auto off – unless it was tapped while Call listened (a one-off)");
        check(chose.contains("if (now) { leaveCallTake(); autoOnce = true; call(); }"), "a chat tapped while Call listens is called at once");

        // Call listens first (Stanislaus, 20.12.2026): a tap on Call with nothing written takes the words that say whom.
        check(BubbleTarget.listensFirst(true, null, false) && BubbleTarget.listensFirst(true, "  ", false), "Auto with an empty draft listens");
        check(!BubbleTarget.listensFirst(false, "", false) && !BubbleTarget.listensFirst(true, "Paula", false) && !BubbleTarget.listensFirst(true, "", true), "no Auto, words written or the mic busy: no listening");
        check(!BubbleTarget.callHeard(1_000, 0, 0, 1_000 + BubbleTarget.CALL_SILENT_MS - 1) && BubbleTarget.callHeard(1_000, 0, 0, 1_000 + BubbleTarget.CALL_SILENT_MS), "nothing said: it gives up after the silent time");
        check(!BubbleTarget.callHeard(1_000, 0, 2_000, 2_000 + BubbleTarget.CALL_QUIET_MS - 1) && BubbleTarget.callHeard(1_000, 0, 2_000, 2_000 + BubbleTarget.CALL_QUIET_MS), "a short quiet after the words ends the take");
        check(BubbleTarget.callHeard(1_000, 0, 1_000 + BubbleTarget.CALL_LONGEST_MS, 1_000 + BubbleTarget.CALL_LONGEST_MS), "a long talk ends at the longest time");
        // The proof of 22.12.2026 scrolled the chats for a room further down, and after 6 silent seconds the head's chat rang.
        check(!BubbleTarget.callHeard(1_000, 2_000, 0, 1_000 + 10 * BubbleTarget.CALL_SILENT_MS), "whoever scrolls the chats is not called away by silence");
        check(BubbleTarget.callHeard(1_000, 2_000, 5_000, 5_000 + BubbleTarget.CALL_QUIET_MS), "words said while scrolling still say whom");
        check(!BubbleTarget.callLeft(0, 0, 900_000) && !BubbleTarget.callLeft(2_000, 5_000, 900_000) && !BubbleTarget.callLeft(2_000, 0, 2_000 + BubbleTarget.CALL_CHOOSING_MS - 1)
                && BubbleTarget.callLeft(2_000, 0, 2_000 + BubbleTarget.CALL_CHOOSING_MS), "chats looked through and left alone: it ends, without a call");
        check(button.contains("callTouched = SystemClock.elapsedRealtime(); // whoever scrolls here picks by hand") && call.contains("{ callTouched = 0; finishDictation(); return; }"), "a touch in the chooser counts; a second tap on Call means it");
        check(call.contains("if (callTake != null && callTake == dictation) { callTouched = 0; finishDictation(); return; }") && call.indexOf("listensFirst") < call.indexOf("asksAuto"), "a second tap ends the words; listening comes before the Auto ask");
        String listen = method(button, "private void listenForCall(UseLink link)");
        check(listen.contains("startDictation(link, null, null, null);") && listen.contains("callTake = dictation;") && listen.contains("callCompact(true);") && listen.contains("togglePick();"), "it listens with the chooser open and the panel small");
        String compact = method(button, "private void callCompact(boolean on)");
        check(compact.contains("words.setMaxLines(on ? 1 : 4)") && compact.contains("on && currentText().trim().isEmpty() ? View.GONE : View.VISIBLE"), "one line with words, none without");
        check(button.contains("BubbleTarget.callHeard(callSince, callTouched, take.spokeAt(), now)"), "quiet after the words ends the take on its own");
        String heard = method(button, "private void dictated(Dictation take, String text, String problem)");
        check(heard.contains("if (take == callTake) {") && heard.contains("autoOnce = callWords.isEmpty() && touched == 0;"), "the heard words go to Auto; none: the head's chat – unless someone looks through the chats");
        check(method(button, "private void collapse()").contains("leaveCallTake();") && method(button, "private void dropDictation()").contains("endCallTake();"), "closing the panel ends the listening");
        check(!auto.contains("Finding whom") && !method(button, "private void callWhenChat(UseLink link)").contains("Finding the chat"), "no line while the PC picks");

        // The use bubble's line (owner 08.12.2026, exact holder 10.12.2026): with an agent on the phone, Send goes to the exact run
        // the bubble showed (its job), as one phoneUse.line – never a task, never a chat line, no dependency on the step's `chat`.
        String link = source("app/src/main/java/com/teydralab/autark/android/phoneuse/UseLink.java");
        check(!link.contains("Json.str(request, \"chat\")"), "the step's chat id is not used: the holder is the run");
        String bubble = source("app/src/main/java/com/teydralab/autark/android/phoneuse/UseBubble.java");
        check(method(bubble, "private void send()").contains("person.wrote(to, words)") && method(bubble, "private void startTyping()").contains("to = holder;"), "Send goes to the holder the field was opened for");
        check(method(bubble, "private void startTyping()").contains("holder == null") && !method(bubble, "private void startTyping()").contains("chat"), "a field is offered only for a holder with a job");
        check(method(bubble, "void stepFrom(String agent, UseState.Run run, boolean sameJob)").contains("holder = run != null && run.job != null ? run : null;"), "the bubble keeps the step's exact holder");
        check(method(bubble, "public void attach(BubbleTyping window)").contains("editor.setHint(BubbleChat.destination(toName))"), "the empty field names the agent");
        String line = method(button, "    void line(UseState.Run holder, String words, Runnable taken, Runnable lost)");
        check(line.contains("outbox.putLine(company, holder.job, reply,") && !line.contains("outbox.put(") && !line.contains("tasks.addLine") && !line.contains("messages.send"), "the line is a phoneUse.line for the run, never a task or a message");
        check(method(button, "private Outbox.Wire wire(UseLink link)").contains("Outbox.forGood(method, refused.code)"), "not_found is final for phoneUse.line only, decided by the method");
        String service = source("app/src/main/java/com/teydralab/autark/android/phoneuse/UseService.java");
        String wrote = method(service, "private void personWrote(UseState.Run holder, String words)");
        check(wrote.contains("button.line(holder, words, taken, lost);") && wrote.contains("open.accept(null)") && !wrote.contains("accept(words") && !wrote.contains("SayChoices"),
                "once the PC has the typed line it ends a waiting question, which gets none of the words");
        check(wrote.contains("state.ownsBubble(holder)") && wrote.contains("lost.run(); return;") && wrote.indexOf("state.ownsBubble(holder)") < wrote.indexOf("button.line("),
                "a holder that no longer has the bubble sends nothing: the words go back into the field");
        check(wrote.contains("holder.equals(openRun)") && wrote.contains("state.wrote(holder)") && !wrote.contains("state.wrote()"),
                "only the holder's own open question ends; else exactly that holder is told");
        check(method(service, "private Step beginAsk(UseState.Run step, String line, List<String> buttons)").contains("askRun = step;"), "the open question remembers its run");
        check(method(service, "Step beginStep(Object owner, String op, Map<String, Object> args, String job, String by) throws UseError {").contains("bubble.stepFrom(by, step, sameJob)"), "the bubble gets the exact run the step was admitted with");
        check(method(service, "private Step beginAsk(UseState.Run step, String line, List<String> buttons)").contains("SayChoices.reply(label)"), "and the question's reply says so");

        // Stanislaus, 22.12.2026: words said to Call that fit nobody ask back – the head's chat would be the wrong person
        BubbleTarget.AutoPick thomas = BubbleTarget.autoPick(Map.of("conversationId", "ch_t", "name", "Thomas"));
        check(BubbleTarget.asksBack(true, null) && !BubbleTarget.asksBack(true, thomas), "said and nobody found: asked back; found: called");
        check(!BubbleTarget.asksBack(false, null), "a written draft without a pick calls the head's chat, as before");
        check(BubbleTarget.whom(" call Tomas ").equals("“call Tomas” – whom do you mean?") && BubbleTarget.whom(null).equals("Whom do you mean?"), "the question shows what was understood");
        check(BubbleTarget.whom("x".repeat(200)).length() < 90, "and stays one line");
        check(BubbleTarget.callSays(DotCall.Dot.NONE, "Thomas") == null, "no call, no line");
        check(BubbleTarget.callSays(DotCall.Dot.CONNECTING, "Thomas").equals("Calling Thomas…") && BubbleTarget.callSays(DotCall.Dot.CONNECTING, null).equals("Calling…"), "whom it calls");
        check(BubbleTarget.callSays(DotCall.Dot.LIVE, "Thomas").equals("In a call with Thomas") && BubbleTarget.callSays(DotCall.Dot.LIVE, " ").equals("In a call"), "whom the call is with");
        System.out.println("BubbleTargetTest: " + assertions + " assertions passed");
    }
}
