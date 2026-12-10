// Owns: host checks of BubbleTarget (task_244tjyzf, Mika's S9 check 1.12.2026: the bubble named no recipient, opening a chat
// on the phone did not make it the target, and the PC moved the shared ui.lastConversationId unseen) – a chat opened in
// the app becomes the phone's target per company, the PC's last chat only seeds it while the phone has none, a draft keeps
// its recipient, a send goes only to the pinned chat (never another, never a gone one), the chooser's rows and their names
// (S9, 10.12.2026: they listed chat ids; a 1:1 goes by its agent's name as in the app, and the line by Call says whom it rings) – and the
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
        check("An: Anton".equals(BubbleTarget.label("ch_a", " Anton ", true)) && "To: Anton".equals(BubbleTarget.label("ch_a", "Anton", false)), "the head names the chat");
        check("An: …".equals(BubbleTarget.label("ch_a", null, true)), "a title still loading shows as …");
        check("An: Chat wählen".equals(BubbleTarget.label(null, null, true)) && "To: choose a chat".equals(BubbleTarget.label(null, null, false)), "no recipient: the head asks for one");
        check(BubbleTarget.says("ch_a", "Anton", true).endsWith("tippen zum Wechseln"), "a screen reader hears that a tap changes it");
        check("Anton".equals(BubbleTarget.title(chat("ch_a", "Anton", 1, true))) && BubbleTarget.title(map("title", " ")) == null && BubbleTarget.title(null) == null, "a summary's title");

        // the chooser
        List<Object> list = new ArrayList<>();
        list.add(chat("ch_old", "Alt", 1, true));
        list.add(chat("ch_new", "Neu", 9, true));
        list.add(chat("ch_none", "Ohne Agent", 10, false));
        list.add(chat("task_x", "Thread", 11, true));
        list.add(archived);
        list.add(chat("ch_mid", "", 5, true));
        list.add("noise");
        List<String[]> rows = BubbleTarget.pickable(list, 8);
        check(rows.size() == 3, "only chats with an agent, not archived, no task thread: " + rows.size());
        check("ch_new".equals(rows.get(0)[0]) && "ch_mid".equals(rows.get(1)[0]) && "ch_old".equals(rows.get(2)[0]), "newest first");
        check(!"ch_mid".equals(rows.get(1)[1]) && rows.get(1)[1] == null, "a chat without a title is never named by its id");
        check(BubbleTarget.pickable(list, 2).size() == 2 && BubbleTarget.pickable(null, 8).isEmpty(), "at most max rows; nothing from no answer");

        // the name a chat goes by, as the app's chat list has it
        Map<String, Object> direct = chat("ch_d", "", 1, true);
        direct.put("settings", map("direct", Boolean.TRUE));
        String[] row = BubbleTarget.row(direct);
        check("ag_ch_d".equals(row[2]) && BubbleTarget.name(row, null) == null && "Lukas".equals(BubbleTarget.name(row, "Lukas")), "a 1:1 goes by its agent's name, by nothing until that is known");
        direct.put("title", "Old words");
        check("Lukas".equals(BubbleTarget.name(BubbleTarget.row(direct), "Lukas")), "the default 1:1 is named by its agent only");
        row = BubbleTarget.row(chat("ch_t", "Pricing", 1, true));
        check("Lukas · Pricing".equals(BubbleTarget.name(row, "Lukas")) && "Pricing".equals(BubbleTarget.name(row, null)), "a 1:1 with a topic: agent · topic");
        check("Lukas".equals(BubbleTarget.name(BubbleTarget.row(chat("ch_o", "Lukas", 1, true)), "Lukas")), "a title that only says the agent's name is not said twice");
        Map<String, Object> room = chat("ch_r", "Marketing", 1, true);
        @SuppressWarnings("unchecked") List<Object> roomMembers = (List<Object>) room.get("members");
        roomMembers.add(map("kind", "agent", "memberId", "ag_2"));
        check(BubbleTarget.row(room)[2] == null && "Marketing".equals(BubbleTarget.name(BubbleTarget.row(room), null)), "a room goes by its title");
        roomMembers.set(2, map("kind", "agent", "memberId", "ag_2", "leftAt", 3));
        check("ag_ch_r".equals(BubbleTarget.row(room)[2]), "a member who left does not make a 1:1 a room");
        check(BubbleTarget.row(null) == null && BubbleTarget.row(map("title", "x")) == null, "no id, no row");

        // whom Call rings
        check("Call Lukas".equals(BubbleTarget.calls("ch_a", false, "Lukas")), "the line by Call names whom it rings");
        check("Call".equals(BubbleTarget.calls("ch_a", false, null)), "no id while the name is on its way");
        check("Choose chat for call".equals(BubbleTarget.calls(null, false, null)) && "Choose chat for call".equals(BubbleTarget.calls("ch_a", true, "Lukas")), "no chat or a gone one: choose");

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
                && button.contains("if (!\"task\".equals(round.refused.get(i).kind)) continue;"), "only task entries get a toast or come back as refused");
        String target = method(button, "private String[] chatTarget(UseLink link, String to)");
        check(!target.contains("ui.state") && !target.contains("lastChatId") && target.contains("BubbleTarget.sendTo(to, answer(link, \"chats.get\", Json.map(\"id\", to)))"), "a call asks the PC about the pinned chat only, never for its last chat");
        check(!button.contains("chatTarget(link)") && !button.contains("chatTarget(link, headId)"), "no call reads the target late");
        String submit = method(button, "    private void submit() {");
        check(!submit.contains("headId") && !submit.contains("headProblem()"), "the last chat does not affect a task send");
        check(button.contains("headLabel.setText(BubbleChat.destination(german))"), "the visible send target is Tasks");
        check(method(button, "private boolean holdStart()").contains("Toast.makeText(service, BubbleChat.destination(german)"), "the hold shows the task destination while pressed");
        String call = method(button, "private void call()");
        check(call.contains("PhoneRoutes.call(headId)") && call.contains("putExtra(PhoneRoutes.EXTRA, route)"), "the call opens the page call in the head's chat");
        check(!button.contains("BubbleCall"), "the bubble has no call of its own");
        String render = method(button, "private void renderHead()");
        check(render.contains("BubbleTarget.calls(headId, headGone, headTitle)") && render.contains("callIcon.setContentDescription(calls)") && render.contains("callLine.setText(calls)"), "the call button and the line under it say whom it rings");
        check(method(button, "private void showNames(").contains("agentName(link, chat[2])"), "the chooser asks the 1:1s' names");
        check(method(button, "private String chatName(").contains("agentName(link, row[2])"), "the head's call chat goes by its agent's name");
        String head = method(button, "private void refreshHead()");
        check(head.contains("BubbleTarget.needsSeed(phone)") && head.contains("seed ? BubbleChat.lastChatId(link.request(\"ui.state\""), "ui.state is asked only for the seed");
        check(head.contains("phoneTarget(device) == null) place.edit().putString(idKey, chat)"), "the seed is kept on the phone, so the PC's later chats never move it");
        check(button.contains("if (next == Look.PANEL) refreshHead();"), "every way into the panel shows the recipient");
        check(button.contains("key.startsWith(\"target.\")) main.post(this::refreshHead)"), "a chat opened in the app updates the head at once");

        // The use bubble's line (owner 08.12.2026): with an agent on the phone, Send posts into the 1:1 the step named – never a task.
        String link = source("app/src/main/java/com/teydralab/autark/android/phoneuse/UseLink.java");
        check(link.contains("Json.str(request, \"chat\")"), "with an agent on the phone, the bubble's line goes into the 1:1 the step frame names");
        String bubble = source("app/src/main/java/com/teydralab/autark/android/phoneuse/UseBubble.java");
        check(method(bubble, "private void send()").contains("person.wrote(to, words)") && method(bubble, "private void startTyping()").contains("to = chat;"), "Send goes to the holder the field was opened for");
        check(method(bubble, "private void field(TextView words)").contains("BubbleChat.destination(german, toName)"), "the empty field names the agent");
        String line = method(button, "    void line(String chat, String words, Runnable taken, Runnable lost)");
        check(line.contains("outbox.putLine(company, chat,") && !line.contains("outbox.put(") && !line.contains("tasks.addLine"), "the line is a message, never a task");
        String service = source("app/src/main/java/com/teydralab/autark/android/phoneuse/UseService.java");
        String wrote = method(service, "private void personWrote(String chat, String words)");
        check(wrote.contains("button.line(chat, words, () -> {") && wrote.contains("open.accept(null)") && !wrote.contains("accept(words") && !wrote.contains("SayChoices"),
                "once Autark has the typed line it ends a waiting question, which gets none of the words");
        check(method(service, "private Step beginAsk(UseState.Run step, String line, List<String> buttons)").contains("SayChoices.reply(label)"), "and the question's reply says so");

        System.out.println("BubbleTargetTest: " + assertions + " assertions passed");
    }
}
