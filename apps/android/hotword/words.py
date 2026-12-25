"""Owns: what the made-up voices say to train the detector: the words, what may follow them, look-alikes and near misses.
Never: a sentence of the final test (those stand in the measuring script), so that the net is not tested on what it learned.
"""

DE = dict(
    whole="Hey Autark",
    hey=["hˈeɪ", "hˈɛɪ", "hˈaɪ", "hˈeː", "heɪ", "hɛɪ", "ˈeɪ", "hˈɛ"],
    name=["ˈaʊtaɾk", "ˈaʊtaːk", "aʊtˈaɾk", "aʊtˈaːɾk", "aʊtˈaːk", "aʊtˈɑːɾk", "ˈoːtaɾk", "oːtˈaːk", "ɔtˈaːk", "ˈɔtaɾk", "oːtˈaɾk", "ˈaʊtaːɾk", "aʊtˈak"],
    then=["was steht heute an?", "schreib Mama, dass ich später komme.", "wie wird das Wetter morgen?", "mach bitte das Licht aus.",
          "ich brauche eine Liste für den Einkauf.", "kannst du mir kurz helfen?", "erinnere mich um acht an den Termin.", "such die Rechnung von gestern.",
          "öffne die Mails.", "ruf Peter an.", "neue Aufgabe.", "wo bist du?", "bitte antworte ihm, dass es passt.", "stopp.", "hörst du mich?", "guten Morgen.",
          "zeig mir den Kalender.", "und dann fahren wir los.", "ich hab da eine Frage.", "alles klar?", "geht das auch schneller?"],
    other=["Hey Arthur, komm mal her.", "Hey Alter, was geht?", "Hey Autor, schreib weiter.", "Hey Auto.", "Hey Mark!", "Hey, auch dabei?", "Hey Anton.",
           "Das Haus ist völlig autark.", "Wir leben autark auf dem Land.", "eine autarke Versorgung", "Die Autarkie der Insel", "Autark ist eine App.",
           "Hey Siri, stell den Wecker.", "Hey Google, spiel Musik.", "Alexa, wie spät ist es?", "Hey du, hast du kurz Zeit?", "Hey, hallo!", "Hey Leute, los geht's.",
           "heute Abend", "Heute dann auch im Park.", "Er hat auch Talk gehört.", "Hi Outlook.", "bei Aldi im Park", "Hey, der Quark ist alt.", "ein Infarkt", "Hey Attacke!",
           "der Markt am Montag", "Frei ab Dezember.", "Bleib stark!", "Hey, bleib stark.", "Autobahn", "Hey, au, das tat weh.", "Heiratsantrag", "im Automaten", "Hey Tag.",
           "Drei Autos parken dort.", "Wir haben heute viel zu tun.", "Ich komme später nach Hause.", "Das Wetter wird morgen besser.", "Kannst du mir das Salz geben?",
           "Hey, hau ab!", "Heute Nacht.", "Hey, auf Takt!", "im Stadtpark", "bei Auto und Park", "Hey Audi.", "Hey Alltag.", "am Automarkt", "Hey, Augen auf.", "Hey, out of Africa.",
           "Hey Cortana.", "Okay Google.", "Hey Jarvis.", "Hey, aua!", "Bei Autos parkt man rückwärts.", "zwei Tage Urlaub", "Hey, das war stark.", "Er sei auch dort.",
           "Hey Oma.", "Hey Otto, warte.", "Hey, aufpassen!", "drei Aufträge", "Dabei tat er es auch.", "Ei, auch das.", "Mai, August", "Hey Taxi!"])
EN = dict(
    whole="Hey Autark",
    hey=["hˈeɪ", "heɪ", "hˈeɪ", "ˈeɪ", "hˈaɪ", "hˈeː", "hˈɛ"],
    name=["ˈɔːɾɑːɹk", "ˈɔːtɑːɹk", "ˈaʊtɑːɹk", "aʊtˈɑːɹk", "ɔːtˈɑːɹk", "oʊtˈɑːɹk", "ˈoʊtɑːɹk", "ˈaʊtɑːk", "ɔːtˈɑːk", "ˈɑːtɑːɹk", "ˈɔːtæk"],
    then=["what is next?", "write to mum that I will be late.", "how is the weather tomorrow?", "turn off the light please.", "I need a shopping list.",
          "can you help me?", "remind me at eight.", "find the invoice from yesterday.", "open my mail.", "call Peter.", "new task.", "where are you?", "stop.",
          "can you hear me?", "good morning.", "show me the calendar.", "and then we drove off.", "I have a question.", "all right?", "can that go faster?"],
    other=["Hey Arthur, come here.", "Hey, out there!", "Hey Utah.", "Hey Mark!", "Hey, auto mode.", "Hey Otto.", "Hey Oscar.", "an autarkic state", "Autarky is rare.",
           "Hey Siri, set an alarm.", "Hey Google, play music.", "Alexa, what time is it?", "Hey you, got a minute?", "Hey, hello!", "Hey guys, let's go.", "Hey, what talk?",
           "They taught art.", "Hey, talk to me.", "a day at the park", "They ought to ask.", "Hey doctor.", "Hey, the dark side.", "the outer arc", "Hey, our talk went well.",
           "an automatic car", "Say it out loud.", "Hey Olaf.", "It is dark outside.", "He got a tart.", "We have a lot to do today.", "I will be home later.", "Can you pass me the salt?",
           "Hey, attack!", "They ought to talk.", "Hey, I'll talk later.", "a guitar", "Hey guitar man.", "They are talking.", "Say oh, dark night.", "Hey, how dark is it?", "Hey Cortana.",
           "Okay Google.", "Hey Jarvis.", "a day out", "Stay out of the park.", "Hey, stop!", "Hey, order the cake.", "Hey daughter.", "the water tank", "Hey, no talk.", "play a track",
           "Hey, all talk.", "May, August", "the author", "Hey, orchard.", "eight o'clock", "Hey, a taxi!", "way off target"])

# A word real people have recorded by the thousand (Google Speech Commands, CC BY 4.0). The same recipe learns it from made-up
# voices alone, and those people show how much is lost on the way from made-up voices to real ones.
MARVIN = dict(
    whole="Marvin", least=.25,
    hey=[""],
    name=["mˈɑːɹvɪn", "mˈɑːvɪn", "mˈɑːɹvən", "mˈaːɹvɪn"],
    then=EN["then"],
    other=["Martin", "Mervyn", "Marvel", "Marlin", "Margin", "Carving", "Starving", "Harvest", "Marble", "Morning", "Moving", "Melvin", "Kevin", "Mar", "Vin", "Calvin", "Arvid", "Arvin",
           "backward", "bed", "bird", "cat", "dog", "down", "eight", "five", "follow", "forward", "four", "go", "happy", "house", "learn", "left", "nine", "no", "off", "on", "one", "right",
           "seven", "sheila", "six", "stop", "three", "tree", "two", "up", "visual", "wow", "yes", "zero"] + EN["other"][20:])

# For an engine that reads letters: the call as Germans might say it, and calls with a wrong part
WRITTEN = ["Hey Autark!", "Hey Autark.", "Hey Autark!", "Hey, Autark!", "Hey, Autark.", "Hey Autark?", "Hei Autark!", "Hey Autaak!", "Hey Autarrk!", "Hey Au-Tark!", "He Autark!"]


def near_written(rng):
    while True:
        a, b, c = pick(rng, ["Au", "Au", "Au", "I", "E", "Ei", "U", "O"]), pick(rng, ["t", "t", "t", "p", "k", "s", "m", "ß", "l", "fst"]), pick(rng, ["ark", "ark", "irk", "ork", "urk", "arn", "ast", "al", "am", "iker", "o", "en", "arsch", "and"])
        if not (a in ("Au", "O") and b == "t" and c == "ark"):
            return pick(rng, ["Hey ", "Hey ", "Hey, ", "Der ", "Bei ", "Mein "]) + a + b + c + pick(rng, [".", "!", "?"])

# How people of other languages say the call: written in their own spelling, so that a voice of that language says it with its own
# sounds. The second list is words like it, for the languages near_written() cannot be read in. Keys: espeak's names.
FOREIGN = {
    "ar": (["هاي أوتارك!", "هَيْ أَوْتَارْكْ!", "هي، أوتارك.", "هاي أوطارك!"], ["هاي أرثر!", "هي، أنتم!", "السلام عليكم.", "هاي أوتار!", "شكرا جزيلا.", "أين السوق؟"]),
    "bg": (["Хей Аутарк!", "Ей, Аутарк!", "Хей Отарк.", "Хей, Аутарк!"], ["Хей Артур!", "Автобус.", "Хей, актьор!", "Ей, атака!", "Къде е паркът?", "Хей Аутпост."]),
    "cmn": (["嘿，奥塔克！", "嗨，奥塔克！", "嘿，奥塔尔克！", "嘿，欧塔克！", "嘿奥塔克。"], ["嘿，奥特曼！", "嘿，奥迪！", "你好，欧阳！", "嘿，塔克！", "今天天气很好。", "嘿，大家好！"]),
    "cs": (["Hej Autark!", "Hej, Autark!", "Hej Autárk!", "Hej Autark."], None),
    "cy": (["Hei Awtarc!", "Hei, Awtarc!", "Hei Awtarc."], None),
    "el": (["Χέι Αουτάρκ!", "Έι, Αουτάρκ!", "Χέι Οτάρκ!", "Χέι Άουταρκ."], ["Χέι Αρθούρε!", "Έι, αυτός!", "Αυτοκίνητο.", "Χέι, άντε!", "Πού είναι το πάρκο;", "Αυτάρκεια."]),
    "es": (["Jei Autark!", "Ei, Autárk!", "Jey Autárc!", "Jei Autar!", "Ei Autarc."], None),
    "et": (["Hei Autark!", "Hei, Autark!", "Hei Autaark!"], None),
    "eu": (["Hei Autark!", "Ei, Autark!", "Ei Autarc!"], None),
    "fa": (["هی اوتارک!", "هی، اوتارک.", "هِی اُتارک!", "های آوتارک!"], ["هی آرتور!", "سلام، خوبی؟", "اتوبوس.", "هی، آقا!", "پارک کجاست؟", "هی، آتش!"]),
    "fi": (["Hei Autark!", "Hei, Autark!", "Hei Autaark!", "Hei Autark."], None),
    "fr": (["Hé Aoutark !", "Eï Aoutarque !", "Hé, Otarque !", "Hey Autark !", "Eille Aoutarc."], None),
    "hu": (["Hé Autark!", "Héj Autárk!", "Hej, Autark!", "Héj, Áutark."], None),
    "is": (["Hei Átark!", "Hei, Átark!", "Hey Átarrk."], None),
    "it": (["Ei Autark!", "Hei Autarc!", "Ei, Autàrk!", "Hey Autark."], None),
    "ja": (["ヘイ、アウターク！", "ヘイ、アウタルク！", "ヘイ、オータク！", "ヘイ、オターク。"], ["ヘイ、アーサー！", "ヘイ、タクシー！", "こんにちは。", "オートバイ。", "公園はどこですか。", "ヘイ、オットー！"]),
    "nb": (["Hei Autark!", "Hei, Autark!", "Hei Autarrk."], None),
    "ne": (["हे अउटार्क!", "हेइ आउटार्क!", "हे, ओटार्क।"], ["हे आर्थर!", "हे दाइ!", "अटो रिक्सा।", "पार्क कहाँ छ?", "नमस्ते।", "हे, आउनुस्!"]),
    "nl": (["Hee Autark!", "Hé, Outark!", "Hey Autark!", "Hee Outark."], None),
    "pl": (["Hej Autark!", "Hej, Autark!", "Hej Ałtark!", "Hej Autark."], None),
    "pt": (["Rei Autárqui!", "Ei, Autark!", "Hei Autárc!", "Ei Autárqui."], None),
    "ro": (["Hei Autarc!", "Hei, Autark!", "Hei Autárc."], None),
    "ru": (["Хей Аутарк!", "Эй, Аутарк!", "Хэй Аутарк!", "Хей Отарк!", "Эй Аутарк."], ["Хей Артур!", "Автобус.", "Эй, актёр!", "Эй, атака!", "Где здесь парк?", "Хей Аутпост."]),
    "sk": (["Hej Autark!", "Hej, Autark!", "Hej Autárk."], None),
    "sq": (["Hej Autark!", "Ej, Autark!", "Hej Autark."], None),
    "sv": (["Hej Autark!", "Hej, Autark!", "Hej Autarrk."], None),
    "uk": (["Хей Аутарк!", "Гей, Аутарк!", "Ей Аутарк!", "Хей, Отарк."], ["Хей Артуре!", "Автобус.", "Гей, актор!", "Ей, атака!", "Де тут парк?", "Хей Аутпост."]),
    "vi": (["Hây Au Tác!", "Hê, Ao Tác!", "Hây, Au Tắc!", "Hê Au Tạc."], ["Hây, ở đâu?", "Xin chào.", "Ô tô.", "Hê, áo tắm!", "Công viên ở đâu?", "Hây, anh Tân!"]),
}

# "hey", the first vowel, the consonant, the second vowel, the end: what each may be, and what it may not. One wrong part makes
# another word.
RIGHT = (None, ["aʊ", "ɔː", "oː", "ɑː", "a"], ["t"], ["aː", "ɑː", "a"], ["k", "ɾk", "ɹk"])
WRONG = (["jˈaː", "ˈʊnt", "dˈeːɾ", "mˈaɪn", "ʃˈoːn", "nˈɔx", "dˈuː", "zˈoː"], ["iː", "uː", "ɪ", "eː", "yː"],
         ["p", "b", "k", "ɡ", "s", "ʃ", "m", "n", "l", "f", "st", "ks"], ["iː", "uː", "oː", "ɪ", "ʊ", "ɛ", "eː"],
         ["n", "s", "l", "m", "f", "ʃ", "nt", "st", "tɪst", "tɪk", "nə", "mə"])
WRONG_EN = (["mˈaɪ", "ðə", "sˈoʊ", "ænd", "nˈaʊ", "jʊɹ", "wˈʌn"], ["iː", "uː", "ɪ", "iː", "ɛ"],
            ["p", "b", "k", "ɡ", "s", "ʃ", "m", "n", "l", "f", "st", "ks"], ["iː", "uː", "oʊ", "ɪ", "ʊ", "ɛ", "eɪ"],
            ["n", "s", "l", "m", "f", "ʃ", "nt", "st", "tɪst", "tɪk", "nɚ", "mə"])
RIGHT_MARVIN = (["m"], ["ˈɑːɹ", "ˈɑː"], ["v"], ["ɪ", "ə"], ["n"])
WRONG_MARVIN = (["b", "d", "s", "k", "h", "l", "st"], ["ˈiː", "ˈuː", "ˈoʊ", "ˈɪ", "ˈɛ", "ˈeɪ"], ["k", "t", "b", "s", "ʃ", "l", "dʒ"], ["oʊ", "eɪ", "uː", "aɪ"], ["l", "t", "s", "k", "ks", "z"])


# "Hey 'tark" in one breath: the "Au" short and without stress, or gone. A voice of the choice says one call in eight so, and the
# first nets missed nearly all of those and hardly any other. Half of the forms keep a rest of the vowel. The look-alikes are what
# such a call may be taken for: without the "Au" it is close to "Hey Mark". "Hey Tag" and "Hey, tock" are left out, because they sound
# the same as the call and would teach the net the opposite.
SHORT = dict(whole="", gap=["", "", " "], pace=(.6, 1.05), least=.28)
DE_SHORT = dict(DE, **SHORT) | dict(
    name=["aʊtˈaɾk", "aʊtˈaːk", "ʊtˈaɾk", "ʊtˈaːk", "ətˈaɾk", "ətˈaːk", "ɔtˈaɾk", "ɔtˈaːk", "tˈaɾk", "tˈaɾk", "tˈaɾk", "tˈaɾk", "tˈaːk", "tˈaːk", "tˈaːɾk", "tˈɑːɾk"],
    other=DE["other"] + ["Hey Mark, warte.", "Hey, Park!", "Hey Talk.", "Hey Tante!", "Hey Tanja.", "Hey, tanken wir?", "Hey Takt.", "Hey, Quark!", "Hey, hart!", "Hey, da!",
                         "Hey, danke.", "Hey, arg!", "Hey Tarzan.", "Hey, dahinten!", "Hey Dackel.", "Hey, Karte!", "Hey, der Tag war lang.", "Heidi, Tag!", "bei Tag", "Er hat Takt.",
                         "Haydar, komm.", "Hey, tagsüber.", "Hey, ein Tag.", "Hey, was sagt er?", "Heikle Tat.", "Hey, Tat!", "Hey Target."])
EN_SHORT = dict(EN, **SHORT) | dict(
    name=["aʊtˈɑːɹk", "oʊtˈɑːɹk", "ətˈɑːɹk", "ətˈɑːk", "ʊtˈɑːɹk", "ɔtˈɑːɹk", "ɔtˈɑːk", "ɐtˈɑːɹk", "tˈɑːɹk", "tˈɑːɹk", "tˈɑːɹk", "tˈɑːɹk", "tˈɑːɹk", "tˈaːɹk", "tˈɑːk", "tˈɑːk"],
    other=EN["other"] + ["Hey Mark, wait.", "Hey, park here.", "Hey Clark!", "Hey, talk!", "Hey, dark!", "Hey, start!", "Hey target.", "Hey, tart!", "Hey, shark!", "Hey, bark!", "Hey, tuck it in.",
                         "Hey Tucker.", "Hey, talking again?", "He talks a lot.", "They talk.", "a day talk", "Hey, top!", "Hey, task done.", "Hey, tar!", "Hey, chart!", "Hey, art!", "Hey Tarzan.",
                         "Hey Todd.", "Hey, hard luck.", "Hey, what a mark.", "Hey Tyke.", "Hey, take it.", "Hey, tack!"])
RIGHT_SHORT = (None, ["", "", "ə", "ʊ"], *RIGHT[2:])

# Calls as people say them in a hurry: "hey" without its glide, the middle of the name weak or its last sound gone, while the start
# stays clear. A recognizer writes them as "Hey Ota" or "Hey alta". Two in three keep the K: without it a call is close to "Hey Auto",
# so none ends in "o" or in the "er" of "Alter", and those words are among the look-alikes.
HURRIED = dict(whole="", gap=["", " ", " "], pace=(.6, 1.), least=.26)
DE_HURRIED = dict(DE, **HURRIED) | dict(
    hey=["hˈeː", "hˈe", "hˈɛ", "hɛ", "he", "hə", "ˈe", "hˈɛɪ"],
    name=["ˈaʊtak", "ˈaʊtak", "ˈaʊtək", "ˈaʊdak", "ˈaʊɾak", "ˈaʊak", "ˈaʊtk", "aʊtˈak", "ˈoːtak", "ˈoːtək", "ˈɔtak", "ˈɔʏtak", "ˈaʊtaː", "ˈaʊtaːɾ", "aʊtˈaː", "aʊtˈaɾ", "ˈoːtaː", "oːtˈaː"],
    other=DE["other"] + ["Hey Alter!", "Hey Auto, fahr los.", "Hey Otto!", "Hey Opa!", "Hey Oma!", "He, aua!", "He, auch das noch.", "Hey, au ja!", "He, hau ab!", "He du!", "Hey, aber ja.",
                         "Hey Otter!", "Hey, unter uns.", "He, außer dir.", "Hey Eugen!", "Hey, heute auch.", "He, da!", "Hey, alles gut.", "He, oder?", "Hey Eule!", "He, aufhören!"])
EN_HURRIED = dict(EN, **HURRIED) | dict(
    hey=["hˈeː", "hˈe", "hˈɛ", "hɛ", "heɪ", "hə", "ˈeɪ"],
    name=["ˈɔːɾɑːk", "ˈɔːɾɑːk", "ˈɔːɾək", "ˈɔːtək", "ˈɔːdɑːk", "ˈɑːɾɑːk", "ˈaʊɾɑːk", "ˈaʊtək", "ˈoʊɾɑːk", "ɔːtˈɑːk", "oʊtˈɑːk", "ˈɔːɑːk", "ˈɔːtɑː", "ˈɔːɾɑːɹ", "ˈaʊtɑː", "ɔːtˈɑː", "oʊtˈɑː", "aʊtˈɑːɹ"],
    other=EN["other"] + ["Hey Otter!", "Hey auto, stop.", "Hey, order!", "Hey, out!", "Hey, ought we?", "Hey, a doctor.", "Hey, all of you.", "Hey, are you OK?", "Hey Otto!", "Hey, I ought to.",
                         "Hey Audrey.", "Hey, oh dear.", "Hey, our car.", "Hey, water!", "Hey, a dark car.", "Hey, over there.", "Hey, awful.", "Hey, how are you?"])

# Calls dragged out, "Heeey ... Autaaark", with a small gap: about a second in all
SLOW = dict(whole="", gap=[", ", ", ", " "], pace=(1.25, 1.9), least=.85, most=1.5)
DE_SLOW = dict(DE, **SLOW) | dict(hey=["hˈeɪ", "hˈeːɪ", "hˈɛːɪ", "hˈeː", "hˈaɪ"], name=["ˈaʊtaːk", "ˈaʊtaːɾk", "ˈaʊtaːɾk", "aʊtˈaːɾk", "aʊtˈaːk", "ˈaʊtaɾk", "ˈoːtaːk", "oːtˈaːk"])
EN_SLOW = dict(EN, **SLOW) | dict(hey=["hˈeɪ", "hˈeːɪ", "hˈeɪ", "hˈeː"], name=["ˈɔːtɑːɹk", "ˈaʊtɑːɹk", "aʊtˈɑːɹk", "ɔːtˈɑːɹk", "oʊtˈɑːɹk", "ˈoʊtɑːɹk", "ˈɔːtɑːk", "ˈɑːtɑːɹk"])

# "Hey Alter" is what German friends call each other all day, and a net takes many of them for its name. The calls beside them are
# the usual ones. "Hey Alta" is left out: a swallowed call sounds the same.
DE_ALTER = dict(DE, other=["Hey Alter!", "Hey Alter!", "Hey Alter.", "Ey Alter!", "Hey, Alter!", "Hey Alter, was geht?", "Ey Alter, hör auf.", "Hey Alter, komm mal her.",
                           "Alter!", "Alter, was ist das denn?", "He Alter!", "Hey Alter, hast du das gesehen?", "Was geht, Alter?", "Hey Alte!", "Hey Walter!", "Hey Eltern!",
                           "Hey Falter.", "Hey, älter!", "Hey Alter, echt jetzt?", "Hey Halter."])


def lists(which, german):
    """(words, right parts, wrong parts) of a word set: "autark", "short", "hurried", "slow", "alter" (German only) or "marvin"."""
    if which == "marvin":
        return MARVIN, RIGHT_MARVIN, WRONG_MARVIN
    if which == "short":
        return (DE_SHORT, RIGHT_SHORT, WRONG) if german else (EN_SHORT, RIGHT_SHORT, WRONG_EN)
    de, en = dict(autark=(DE, EN), hurried=(DE_HURRIED, EN_HURRIED), slow=(DE_SLOW, EN_SLOW), alter=(DE_ALTER, None))[which]
    return (de, RIGHT, WRONG) if german else (en, RIGHT, WRONG_EN)


def pick(rng, items):
    return items[rng.integers(len(items))]


def miss(rng, words, right, wrong):
    """The words with one part of five, sometimes two, changed."""
    parts = [pick(rng, r or words["hey"]) for r in right]
    for k in rng.choice(5, 1 if rng.random() < .75 else 2, replace=False):
        parts[k] = pick(rng, wrong[k])
    if right[0]:
        return list("".join(parts))
    at = 1 if rng.integers(2) and parts[1] else 3
    parts[at] = "ˈ" + parts[at]
    return list(parts[0] + " " + "".join(parts[1:]))
