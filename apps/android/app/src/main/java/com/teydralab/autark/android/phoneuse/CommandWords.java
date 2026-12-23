// Owns: the words that sound like an order in what a small model on the phone hears during a take ("call Thomas", "ruf bitte Anna an",
// "add this to the task"), in many languages: one row a language and a kind. A hit is only a hint that a look at the words so far is
// worth it now; whether it was an order, and which, the PC's model decides (calls.said). So a row may be generous, but not with words
// that ordinary talk is full of (the German "halt", "si chiama": is called).
// Matched as it sounds rather than as it is spelt: without accents and doubled letters, whole words unless a row says otherwise, so
// "call" is not in "recall".
// Never: Android, a network, a decision, or keeping what was said.
//
// A new language or word is a line in ROWS. A phrase is words with a space between them, and
//   ,       parts the phrases of a row
//   word*   the word with any end ("zadzwo*": zadzwoń, zadzwonić, zadzwonisz)
//   a … b   both, with up to GAP words between them ("ruf … an")
//   -word   not when this word stands right before ("-s -m appel*": not in "il s'appelle"); several may stand there
// Scripts that part no words (Chinese, Japanese, Thai) are looked for anywhere in the line.
package com.teydralab.autark.android.phoneuse;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.EnumMap;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

final class CommandWords {
    enum Kind { CALL, SEND, TASK, NOTE, REMIND, MEETING, STOP, DONE }

    /** So many words may stand in a phrase's gap: "ruf doch bitte mal schnell die Anna an". */
    static final int GAP = 6;

    /** Language, kind, phrases. The language of the phone and those beside it are looked for, and English always: its words stand in
     *  every language's talk about work. */
    private static final String[][] ROWS = {
        { "en", "CALL", "call, phone him, phone her, phone them, dial, ring him, ring her, ring them, video call" },
        { "en", "SEND", "send, text him, text her, text them, write to, write him, write her, message him, message her, forward it, forward this, reply to" },
        { "en", "TASK", "task, tasks, todo, to do list, add … to the list, add … to my list" },
        { "en", "NOTE", "note, notes, write this down, write that down, write it down" },
        { "en", "REMIND", "remind, reminder, wake me, set an alarm, set a timer" },
        { "en", "MEETING", "join, meeting, start a call, start the call" },
        { "en", "STOP", "stop, cancel, never mind, nevermind, forget it, hang up, be quiet" },
        { "en", "DONE", "that s it, that s all, that is all, that is it, i m done, i am done, go ahead" },

        { "de", "CALL", "ruf … an, ruf bitte, ruf mal, ruf doch, rufe … an, rufst … an, rufen … an, anrufen, anruf, anzurufen, telefonier*, klingel … durch, kling … durch, wähl* … nummer" },
        { "de", "SEND", "schick*, send, sende, senden, sendest, schreib* … an, schreib* ihm, schreib* ihr, schreib* ihnen, schreib* dem, schreib* der, leite … weiter, leit … weiter, weiterleiten, antwort* ihm, antwort* ihr, antwort* dem, antwort* der" },
        { "de", "TASK", "aufgabe, aufgaben, todo, to do, füg* … hinzu, hinzufügen, setz* … auf die liste, auf die liste" },
        { "de", "NOTE", "notiz, notizen, notier*, schreib* … auf, aufschreiben, merk dir, halt … fest, halte … fest" },
        { "de", "REMIND", "erinner mich, erinnere mich, erinnerst … mich, mich … erinnern, erinnerung, weck mich, stell* … wecker, stell* … timer" },
        { "de", "MEETING", "meeting, tritt … bei, beitreten, besprechung, konferenz" },
        { "de", "STOP", "stop, hör auf, hör … auf, aufhören, abbrechen, brich … ab, vergiss es, vergiss das, leg … auf, auflegen, sei still" },
        { "de", "DONE", "das war s, das wär s, das war alles, das ist alles, mehr nicht, mach das, mach das so, leg los" },

        { "fr", "CALL", "-s -m -t appel*, téléphone*, passe … coup de fil, compose … numéro" },
        { "fr", "SEND", "envoi*, envoy*, écris à, écris lui, écris leur, écrire à, transfère*, transférer, réponds à, réponds lui" },
        { "fr", "TASK", "tâche*, ajout* … à la liste, ajout* … liste" },
        { "fr", "NOTE", "note, notes, noter, écris ça, écris cela, retiens" },
        { "fr", "REMIND", "rappelle moi, rappelle nous, me rappeler, rappel, réveille moi, minuteur" },
        { "fr", "MEETING", "réunion, réunions, rejoins, rejoindre, conférence" },
        { "fr", "STOP", "arrête, arrêtes, arrêter, arrêtez, stop, annule, annuler, oublie ça, laisse tomber, raccroche, tais toi" },
        { "fr", "DONE", "c est tout, ce sera tout, voilà c est tout, j ai fini, vas y" },

        { "es", "CALL", "-se -me -te llama, llamar, llámale, llámalo, llámala, llamada, telefonea, marca … número" },
        { "es", "SEND", "enví*, envi*, manda, mandar, mándale, mándalo, mándaselo, mande, escribe a, escríbele, reenvía*, responde a, respóndele" },
        { "es", "TASK", "tarea, tareas, añad* … lista, agrega* … lista, pendientes" },
        { "es", "NOTE", "toma nota, tomar nota, nota, notas, anota*, apunta*" },
        { "es", "REMIND", "recuérda*, recordarme, recordatorio, despiértame, temporizador, alarma" },
        { "es", "MEETING", "reunión, reuniones, únete, unirme, unirse, conferencia" },
        { "es", "STOP", "para ya, para eso, para esto, detente, detén*, stop, cancela*, olvídalo, cuelga, cállate" },
        { "es", "DONE", "eso es todo, eso sería todo, nada más, ya está, he terminado, adelante" },

        { "it", "CALL", "-si -mi -ti chiama, chiamare, chiamalo, chiamala, chiamami, chiamata, telefona*, componi … numero" },
        { "it", "SEND", "manda, mandare, mandagli, mandale, mandalo, mandala, mandaglielo, invia, inviare, inviagli, inviale, invialo, scrivi a, scrivi al, scrivi alla, scrivigli, scrivile, inoltra*, rispondi a, rispondi al, rispondigli" },
        { "it", "TASK", "compito, compiti, attività, aggiung* … lista" },
        { "it", "NOTE", "prendi nota, prendere nota, nota, note, annota*, appunt*, segna*" },
        { "it", "REMIND", "ricorda*, promemoria, svegliami, timer, sveglia" },
        { "it", "MEETING", "riunione, riunioni, unisciti, partecipa*, conferenza" },
        { "it", "STOP", "ferma, fermati, fermo, smettila, basta così, stop, annulla*, lascia perdere, lascia stare, riaggancia, riattacca, zitto" },
        { "it", "DONE", "è tutto, questo è tutto, nient altro, ho finito, vai pure, procedi" },

        { "pt", "CALL", "liga para, ligue para, liga pro, liga pra, liga ao, liga à, ligar para, ligar pro, ligar pra, ligar ao, -se chama, telefona*, ligação, chamada, disca*" },
        { "pt", "SEND", "envi*, manda, mandar, mande, escreve para, escreva para, encaminh*, responde a, responda a" },
        { "pt", "TASK", "tarefa, tarefas, adicion* … lista, acrescent* … lista" },
        { "pt", "NOTE", "nota, notas, anota*, anote*, toma nota, escreve isso, escreva isso" },
        { "pt", "REMIND", "lembra me, lembre me, me lembra, me lembre, lembrar me, me lembrar, lembrete, acorda me, me acorda, alarme" },
        { "pt", "MEETING", "reunião, reuniões, participar, participa, conferência" },
        { "pt", "STOP", "pare, para com isso, para já, parar, stop, cancela*, cancele, esquece, esqueça, desliga*, deixa pra lá" },
        { "pt", "DONE", "é tudo, é isso, só isso, mais nada, terminei, pode ir" },

        { "nl", "CALL", "bel, bellen, belt, opbellen, telefoneer*, videobel*" },
        { "nl", "SEND", "stuur*, sturen, verstuur*, versturen, zend*, schrijf aan, schrijf naar, app hem, app haar, doorsturen, antwoord hem, antwoord haar" },
        { "nl", "TASK", "taak, taken, voeg … toe, toevoegen, op de lijst" },
        { "nl", "NOTE", "notitie, notities, noteer*, noteren, schrijf … op, opschrijven" },
        { "nl", "REMIND", "herinner*, maak me wakker, wekker, timer" },
        { "nl", "MEETING", "vergadering, meeting, neem deel, deelnemen, bijeenkomst" },
        { "nl", "STOP", "stop, stoppen, hou op, houd op, ophouden, annuleer*, annuleren, laat maar, vergeet het, hang op, ophangen, wees stil" },
        { "nl", "DONE", "dat was het, dat is alles, dat was alles, meer niet, ga je gang" },

        { "pl", "CALL", "zadzwo*, dzwoń, dzwonić, połącz*, wybierz numer, telefonuj*" },
        { "pl", "SEND", "wyślij*, wyśle*, wysłać, prześlij*, przesłać, napisz do, napisz mu, napisz jej, odpisz*, odpowiedz mu, odpowiedz jej" },
        { "pl", "TASK", "zadanie, zadania, zadań, zadaniu, dodaj … listy, do listy" },
        { "pl", "NOTE", "zapisz*, zapisać, zanotuj*, zanotować, notatk*" },
        { "pl", "REMIND", "przypomnij*, przypomnieć, przypomnienie, obudź mnie, budzik, minutnik" },
        { "pl", "MEETING", "spotkani*, dołącz*, zebrani*, konferencj*" },
        { "pl", "STOP", "stop, przestań*, zatrzymaj*, anuluj*, nieważne, zapomnij o tym, rozłącz*, cicho" },
        { "pl", "DONE", "to wszystko, to tyle, nic więcej, skończyłem, skończyłam" },

        { "tr", "CALL", "-bu ara, arar mısın, ararmısın, arayabilir misin, arayın, arasana, aramak istiyorum, telefon et*, telefon aç*" },
        { "tr", "SEND", "gönder*, yolla*, ilet, mesaj at*, mesaj yaz*, cevap yaz*, yanıtla*" },
        { "tr", "TASK", "görev*, listeye ekle*, yapılacak*" },
        { "tr", "NOTE", "not al*, not et*, notlar*, not yaz*, bunu yaz, şunu yaz" },
        { "tr", "REMIND", "hatırlat*, uyandır*, alarm*, zamanlayıcı*" },
        { "tr", "MEETING", "toplantı*, katıl, katılmak, görüşmeye katıl*, konferans*" },
        { "tr", "STOP", "dur, dur artık, durdur*, stop, iptal*, vazgeç*, boş ver*, unut gitsin, kapat telefonu, telefonu kapat*, sus" },
        { "tr", "DONE", "bu kadar, hepsi bu, başka bir şey yok, tamamdır" },

        { "ru", "CALL", "позвон*, набери*, набрать, звони, вызови, созвон*" },
        { "ru", "SEND", "отправ*, пошли, послать, перешли, переслать, напиши ему, напиши ей, напиши им, ответь ему, ответь ей" },
        { "ru", "TASK", "задач*, задани*, добавь … список, в список" },
        { "ru", "NOTE", "запиши*, записать, заметк*, отметь*" },
        { "ru", "REMIND", "напомни*, напомина*, разбуди*, будильник*, таймер*" },
        { "ru", "MEETING", "встреч*, подключи*, присоедини*, совещани*, конференци*" },
        { "ru", "STOP", "стоп, остановись, останови*, хватит, прекрати*, отмени*, отмена, забудь, не надо, положи трубку, замолчи" },
        { "ru", "DONE", "это всё, вот и всё, больше ничего, я закончил, я закончила, давай" },

        { "uk", "CALL", "подзвон*, зателефону*, телефонуй*, набери*" },
        { "uk", "SEND", "надішли*, надіслати, відправ*, пошли, перешли, напиши йому, напиши їй" },
        { "uk", "TASK", "завдан*, задач*, до списку" },
        { "uk", "NOTE", "запиши*, записати, нотатк*, занотуй*" },
        { "uk", "REMIND", "нагада*, розбуди*, будильник*, таймер*" },
        { "uk", "MEETING", "зустріч*, приєдна*, нарад*, конференці*" },
        { "uk", "STOP", "стоп, зупини*, досить, припини*, скасуй*, забудь, не треба, поклади слухавку" },
        { "uk", "DONE", "це все, оце й усе, більше нічого" },

        { "cs", "CALL", "zavolej*, zavolat, volej, vytoč*, zatelefonuj*" },
        { "cs", "SEND", "pošli*, poslat, odešli*, odeslat, napiš mu, napiš jí, přepošli*, odpověz mu, odpověz jí" },
        { "cs", "TASK", "úkol*, přidej … seznam*, na seznam" },
        { "cs", "NOTE", "zapiš*, zapsat, poznám*, poznamenej*" },
        { "cs", "REMIND", "připome*, upozorni*, vzbuď*, budík*, časovač*" },
        { "cs", "MEETING", "schůz*, připoj*, porad*, konferenc*" },
        { "cs", "STOP", "stop, přestaň*, zastav*, zruš*, nech toho, zapomeň na to, zavěs, ticho" },
        { "cs", "DONE", "to je vše, to je všechno, nic víc, hotovo" },

        { "ro", "CALL", "sună*, apelează*, telefonează*, -se cheamă, dă … telefon" },
        { "ro", "SEND", "trimite*, trimiți, expediază*, scrie i, scrie lui, răspunde i, redirecționează*" },
        { "ro", "TASK", "sarcin*, adaugă … listă, la listă" },
        { "ro", "NOTE", "notează*, notiț*, notă, scrie asta" },
        { "ro", "REMIND", "amintește*, reaminte*, trezește mă, alarmă, cronometru" },
        { "ro", "MEETING", "întâlnire*, ședinț*, alătură te, conferinț*" },
        { "ro", "STOP", "stop, oprește*, încetează, anulează*, las o baltă, uită de asta, închide telefonul" },
        { "ro", "DONE", "asta e tot, atât, nimic altceva, am terminat" },

        { "sv", "CALL", "ring, ringa, ringer du, telefonera*, videosamtal" },
        { "sv", "SEND", "skicka*, sänd, sända, skriv till, vidarebefordra*, svara honom, svara henne" },
        { "sv", "TASK", "uppgift*, lägg till, lägga till, på listan" },
        { "sv", "NOTE", "anteckna*, anteckning*, notera*, skriv upp, skriv ner" },
        { "sv", "REMIND", "påminn*, väck mig, timer, alarm" },
        { "sv", "MEETING", "möte, mötet, möten, anslut*, gå med i, konferens*" },
        { "sv", "STOP", "stopp, stop, stoppa*, sluta, avbryt*, glöm det, lägg på, strunta i det, tyst" },
        { "sv", "DONE", "det var allt, det är allt, inget mer, jag är klar" },

        { "da", "CALL", "ring, ringe, ringer du, telefoner*, videoopkald" },
        { "da", "SEND", "send, sende, sender du, skriv til, videresend*, svar ham, svar hende" },
        { "da", "TASK", "opgave*, tilføj*, på listen" },
        { "da", "NOTE", "notér, noter*, notat*, skriv … ned" },
        { "da", "REMIND", "mind mig, minde mig, påmindelse*, væk mig, timer, alarm" },
        { "da", "MEETING", "møde, mødet, møder, deltag*, konference*" },
        { "da", "STOP", "stop, stoppe, hold op, afbryd*, annuller*, glem det, læg på, ti stille" },
        { "da", "DONE", "det var det, det var alt, det er alt, ikke mere" },

        { "hi", "CALL", "कॉल, फ़ोन, फोन" },
        { "hi", "SEND", "भेज*" },
        { "hi", "TASK", "टास्क, कार्य, सूची में" },
        { "hi", "NOTE", "नोट, नोट्स, लिख लो, लिख लीजिए" },
        { "hi", "REMIND", "याद दिला*, रिमाइंडर, अलार्म, टाइमर" },
        { "hi", "MEETING", "मीटिंग, बैठक, जॉइन, ज्वाइन" },
        { "hi", "STOP", "रुको, रुक जाओ, रुकिए, बंद करो, स्टॉप, रद्द, रहने दो" },
        { "hi", "DONE", "बस इतना ही, बस हो गया" },

        { "ar", "CALL", "اتصل*, إتصل*, كلم, هاتف" },
        { "ar", "SEND", "أرسل*, ارسل*, ابعث*, اكتب إلى, اكتب ل*" },
        { "ar", "TASK", "مهمة, المهمة, المهام, مهام, للقائمة, إلى القائمة" },
        { "ar", "NOTE", "ملاحظة, الملاحظات, سجل, دون, اكتب هذا" },
        { "ar", "REMIND", "ذكرني*, تذكير, أيقظني, منبه, مؤقت" },
        { "ar", "MEETING", "الاجتماع, اجتماع, انضم*, للاجتماع, المؤتمر" },
        { "ar", "STOP", "توقف, قف, كفى, ألغ*, الغ*, انس الأمر, أغلق الخط" },
        { "ar", "DONE", "هذا كل شيء, هذا كل شي, انتهيت" },

        { "zh", "CALL", "打电话, 打個電話, 打電話, 打给, 打給, 呼叫, 拨打, 撥打" },
        { "zh", "SEND", "发给, 發給, 发送, 發送, 发消息, 發訊息, 发信息, 寄给, 寄給, 转发, 轉發, 回复他, 回复她" },
        { "zh", "TASK", "任务, 任務, 待办, 待辦, 加到清单, 加到清單" },
        { "zh", "NOTE", "记下来, 記下來, 记一下, 記一下, 笔记, 筆記, 备忘" },
        { "zh", "REMIND", "提醒我, 叫醒我, 闹钟, 鬧鐘, 定时器, 計時器" },
        { "zh", "MEETING", "会议, 會議, 开会, 開會" },
        { "zh", "STOP", "停下, 停止, 停一下, 别说了, 別說了, 取消, 算了, 挂断, 掛斷" },
        { "zh", "DONE", "就这样, 就這樣, 就这些, 就這些, 说完了, 說完了" },

        { "ja", "CALL", "電話して, 電話をかけ, 電話かけ, に電話, 呼び出して" },
        { "ja", "SEND", "送って, 送信, 送付, メッセージを, 転送, 返信" },
        { "ja", "TASK", "タスク, リストに追加, やること" },
        { "ja", "NOTE", "メモ, 書いておいて, 書き留め, 記録して" },
        { "ja", "REMIND", "リマインド, リマインダー, 思い出させ, 起こして, アラーム, タイマー" },
        { "ja", "MEETING", "会議, ミーティング, 参加して" },
        { "ja", "STOP", "止めて, とめて, やめて, ストップ, 中止, キャンセル, 切って" },
        { "ja", "DONE", "以上です, これで全部, それだけです, 終わりです" },

        { "ko", "CALL", "전화해*, 전화 해*, 전화 걸어*, 전화 좀, 통화" },
        { "ko", "SEND", "보내*, 전송*, 문자해*, 메시지를, 전달해*, 답장*" },
        { "ko", "TASK", "작업*, 할 일*, 할일*, 태스크*, 목록에" },
        { "ko", "NOTE", "메모*, 적어*, 기록해*" },
        { "ko", "REMIND", "알려줘, 상기시켜*, 리마인드*, 깨워*, 알람*, 타이머*" },
        { "ko", "MEETING", "회의*, 미팅*, 참가해*, 참여해*" },
        { "ko", "STOP", "멈춰*, 그만*, 중지*, 취소*, 스톱, 끊어*, 됐어" },
        { "ko", "DONE", "이게 다야, 그게 다야, 이상이야, 끝이야" },
    };

    /** One thing that was heard: which kind of order, and up to which word of the line (counted from one; 0 where a script parts none). */
    static final class Hit {
        final Kind kind;
        final int end;
        Hit(Kind kind, int end) { this.kind = kind; this.end = end; }
        @Override public String toString() { return kind + "@" + end; }
    }

    /** One word of a phrase: how it sounds, whether any end may follow, whether words may stand before it. */
    private static final class Part {
        final String sound;
        final boolean open, gap;
        Part(String sound, boolean open, boolean gap) { this.sound = sound; this.open = open; this.gap = gap; }
        boolean is(String word) { return open ? word.startsWith(sound) : word.equals(sound); }
    }

    private static final class Phrase {
        final Kind kind;
        final Set<String> notAfter;
        final String anywhere;
        final Part[] parts;
        Phrase(Kind kind, Set<String> notAfter, String anywhere, Part[] parts) { this.kind = kind; this.notAfter = notAfter; this.anywhere = anywhere; this.parts = parts; }
    }

    private final List<Phrase> phrases = new ArrayList<>();

    /** The words of these languages (tags or bare: "de-AT", "de") and of English. A language nobody wrote down adds nothing. */
    CommandWords(Collection<String> languages) {
        Set<String> wanted = new LinkedHashSet<>();
        for (String tag : languages) wanted.add(language(tag));
        wanted.add("en");
        for (String[] row : ROWS) if (wanted.contains(row[0])) {
            for (String phrase : row[2].split(",")) phrases.add(phrase(Kind.valueOf(row[1]), phrase.trim()));
        }
    }

    /** Every language there are words for. */
    static Set<String> languages() {
        Set<String> all = new LinkedHashSet<>();
        for (String[] row : ROWS) all.add(row[0]);
        return all;
    }

    /** The table as it stands, for its test. */
    static String[][] rows() { return ROWS; }

    /** The words of these languages as they are written, for a recognizer that takes a list of words to listen for. */
    static List<String> toListenFor(Collection<String> languages) {
        Set<String> wanted = new LinkedHashSet<>(), all = new LinkedHashSet<>();
        for (String tag : languages) wanted.add(language(tag));
        for (String[] row : ROWS) if (wanted.contains(row[0])) {
            for (String phrase : row[2].split(",")) if (!phrase.contains("*") && !phrase.contains("…") && !phrase.contains("-")) all.add(phrase.trim());
        }
        return new ArrayList<>(all);
    }

    private static String language(String tag) {
        String bare = tag == null ? "" : tag.trim().replace('_', '-').toLowerCase(Locale.ROOT);
        int end = bare.indexOf('-');
        return end < 0 ? bare : bare.substring(0, end);
    }

    private static Phrase phrase(Kind kind, String written) {
        Set<String> notAfter = new LinkedHashSet<>();
        List<Part> parts = new ArrayList<>();
        boolean gap = false;
        for (String word : written.split(" ")) {
            if (word.equals("…")) { gap = true; continue; }
            if (word.startsWith("-")) { notAfter.add(sound(word.substring(1))); continue; }
            boolean open = word.endsWith("*");
            parts.add(new Part(sound(open ? word.substring(0, word.length() - 1) : word), open, gap));
            gap = false;
        }
        String anywhere = joined(written) ? sound(written) : null;
        return new Phrase(kind, notAfter, anywhere, parts.toArray(new Part[0]));
    }

    /** What was heard in this line, in its order; a kind is there once for each word its phrases begin at ("ruf bitte Anna an" is one call). */
    List<Hit> in(String line) {
        List<String> words = words(line);
        String whole = joined(line) ? String.join("", words) : null;
        Map<Kind, Map<Integer, Integer>> ends = new EnumMap<>(Kind.class); // by where they begin; the shortest phrase counts
        for (Phrase phrase : phrases) {
            Map<Integer, Integer> at = ends.computeIfAbsent(phrase.kind, (kind) -> new HashMap<>());
            if (phrase.anywhere != null) {
                for (int i = whole == null ? -1 : whole.indexOf(phrase.anywhere); i >= 0; i = whole.indexOf(phrase.anywhere, i + 1)) at.put(-1 - i, -1 - i);
                continue;
            }
            for (int i = 0; i < words.size(); i++) {
                if (i > 0 && phrase.notAfter.contains(words.get(i - 1))) continue;
                int end = end(phrase.parts, words, i);
                if (end > 0) at.merge(i, end, Math::min);
            }
        }
        List<Hit> hits = new ArrayList<>();
        for (Map.Entry<Kind, Map<Integer, Integer>> one : ends.entrySet()) for (int end : new LinkedHashSet<>(one.getValue().values())) hits.add(new Hit(one.getKey(), Math.max(0, end)));
        Collections.sort(hits, (a, b) -> Integer.compare(a.end, b.end));
        return hits;
    }

    /** Where the phrase that begins at this word ends (the count of words up to there); 0 when it does not stand here. */
    private static int end(Part[] parts, List<String> words, int from) {
        int at = from;
        for (Part part : parts) {
            int last = part.gap ? Math.min(words.size() - 1, at + GAP) : at;
            while (at <= last && at < words.size() && !part.is(words.get(at))) at++;
            if (at > last || at >= words.size()) return 0;
            at++;
        }
        return at;
    }

    /** The words of a line as they sound. */
    static List<String> words(String line) {
        List<String> words = new ArrayList<>();
        for (String word : line.split("[^\\p{L}\\p{M}\\p{N}]+")) {
            String sound = sound(word);
            if (!sound.isEmpty()) words.add(sound);
        }
        return words;
    }

    /** A word as it sounds: small letters, no accents (Latin, Greek, Cyrillic and Arabic; elsewhere a mark is a sound of its own),
     *  no doubled letters, and the few letters that are written two ways for one sound. */
    static String sound(String word) {
        String bare = Normalizer.normalize(word.replace('İ', 'i').replace('I', 'i').toLowerCase(Locale.ROOT), Normalizer.Form.NFD).replaceAll("[\\u0300-\\u036f\\u064b-\\u0652]", "");
        bare = Normalizer.normalize(bare, Normalizer.Form.NFC).replace("ß", "s").replace('ı', 'i').replace('ł', 'l').replace('ø', 'o').replace("æ", "ae")
                .replace('ё', 'е').replace('أ', 'ا').replace('إ', 'ا').replace('آ', 'ا').replace("ph", "f").replace("ck", "k");
        StringBuilder sound = new StringBuilder(bare.length());
        for (int i = 0; i < bare.length(); i++) {
            char letter = bare.charAt(i);
            if (sound.length() == 0 || letter != sound.charAt(sound.length() - 1) || Character.isDigit(letter) || joined(letter)) sound.append(letter);
        }
        return sound.toString();
    }

    private static boolean joined(String text) { return text.codePoints().anyMatch(CommandWords::joined); }

    /** A letter of a script that writes its words without a space between them. */
    private static boolean joined(int letter) {
        Character.UnicodeScript script = Character.UnicodeScript.of(letter);
        return script == Character.UnicodeScript.HAN || script == Character.UnicodeScript.HIRAGANA || script == Character.UnicodeScript.KATAKANA || script == Character.UnicodeScript.THAI;
    }
}
