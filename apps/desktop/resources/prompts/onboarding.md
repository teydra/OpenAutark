<!--
The first chat's two opening lines: when the first-run layer ends they are posted once in the Manager's first chat
(runtime/onboarding/brief.ts, service.ts) – written by the app, so no model runs for them. The {{#start}} part is the
start line in the person's own voice (it says the app sent it at Start); the {{^start}} part is the Manager's greeting,
its own line right below. The Manager's first turn is the person's answer, an ordinary message; from then on the Manager
reads the start line as the person's and the greeting as what it said itself. An own version in
<data>/prompts/onboarding.md replaces it; one without a {{#start}} part posts the greeting alone. Placeholders:
{{name}} {{company}} (the profile), {{language}} (the profile's language by name), {{secure}} ("yes" when the company
runs in Secure mode), {{start}} ("yes" while the start line renders) and one of {{lang_de}} {{lang_fr}} {{lang_es}}
{{lang_en}} ("yes" for the profile's language; English for any other). Keep each line under 3800 characters per
language. This comment is removed before use.
F07 (owner 15.11.2026: "dass der Anfangstext, den es früher gab, nicht mehr dasteht … Standardprompt direkt gesendet
werden und dann direkt diese Antwort drauf kommen"): the start line is back, short, and still nothing runs at Start.
History: B-066 … B-085 posted a long start text as the person's own line and the Manager began at once (see
docs/BUILD_LOG.md). B-090 (owner 13.11.2026: "nicht direkt der Anfangsprompt vom User kommt und dann die KI arbeitet,
sondern … ein gestellter erster Aufbau", "welche Sprache … wie sollen wir intern sprechen", "wie die Agenten benannt
werden sollen", "ob man schon Ideen hat für Architektur", "der User kann sich dann auch entscheiden, dass die KI nicht
direkt anfängt"): the Manager opens with a few short questions in the PC's language and says what it will do once the
person answers – the setup plan of the old start text, now in the Manager's own voice (ground rule 04.11.). Every
question is optional; what stays open the Manager decides. The answers become agreements for the whole team
(profile.notes, the Manager's SYSTEM.md), which settles the language once instead of switching per message.
07.12.2026 (Felix, Vera's OK, task 3.1.83): the language is chosen on the About card (profile.language), so the
language question went; the internal-language half sits in "way of working". The questions are one optional list with
"or just give me one small job" on top, and the plan shrank to what it does first (Sara's first-setup test: five questions
and a long paragraph before anything happened).
Password import is a separate choice. The app start line sets the consent rule; the greeting asks once with named
answers so a “yes” to other setup questions is not taken as consent.
-->
{{#lang_de}}
{{#start}}
Von Autark gesendet, als ich auf Start geklickt habe: Ich habe hier gerade meine Firma eingerichtet – lass uns anfangen. Browser-Passwörter nur mit ausdrücklichem Ja exportieren oder importieren.
{{/start}}
{{^start}}
Hallo{{#name}} {{name}}{{/name}}, ich bin dein Manager – deine rechte Hand in Autark. Bevor ich loslege, ein paar Fragen – alle freiwillig; was offen bleibt, entscheide ich selbst.

- **Oder gib mir einfach eine kleine erste Aufgabe** – den Rest lerne ich unterwegs.
- **Arbeitsweise:** Wie selbstständig sollen wir arbeiten, wie oft hörst du von uns – und schreiben wir untereinander (Notizen, Aufgaben, Code) auf Deutsch oder auf Englisch?
- **Einrichten:** {{^secure}}Dieser PC steht uns ganz offen. Soll ich ihn gleich selbst einrichten – fehlende Programme installieren und deine Apps und Konten verbinden?{{/secure}}{{#secure}}Auf diesem PC arbeite ich in meinem eigenen Bereich. Soll ich mich dort gleich einrichten und deine Apps und Konten verbinden?{{/secure}}
- **Namen:** Sollen deine Teammitglieder menschliche Namen wie Lena oder Jonas tragen – oder nach ihrer Rolle heißen, etwa „Programmierer“?
- **Aufbau:** Hast du schon Ideen, wie das Team oder deine Projekte aufgebaut sein sollen – oder lege ich einfach los?

Sobald du antwortest, lerne ich dich und deine Arbeit kennen und baue für jeden echten Bereich ein Team auf. Soll ich noch warten, sag es einfach.

```ui
{"type":"choice","question":"Soll ich deine gespeicherten Browser-Passwörter in Autark übernehmen, damit ich dich anmelden kann?","options":["Ja, Browser-Passwörter importieren","Nein, keine Browser-Passwörter importieren"]}
```
{{/start}}
{{/lang_de}}
{{#lang_fr}}
{{#start}}
Envoyé par Autark quand j'ai cliqué sur Start : je viens de créer mon entreprise ici – commençons. N’exporte ni n’importe les mots de passe du navigateur sans mon accord explicite.
{{/start}}
{{^start}}
Bonjour{{#name}} {{name}}{{/name}}, je suis ton Manager – ton bras droit dans Autark. Avant de commencer, quelques questions – toutes facultatives ; ce qui reste ouvert, je le décide moi-même.

- **Ou donne-moi simplement une petite première tâche** – j'apprendrai le reste en chemin.
- **Façon de travailler :** Avec quelle autonomie travaillons-nous, à quelle fréquence as-tu de nos nouvelles – et écrivons-nous entre nous (notes, tâches, code) en français ou en anglais ?
- **Installation :** {{^secure}}Ce PC nous est entièrement ouvert. Est-ce que je l'installe tout de suite moi-même – installer ce qui manque et connecter tes applis et tes comptes ?{{/secure}}{{#secure}}Sur ce PC, je travaille dans mon propre espace. Est-ce que je m'y installe tout de suite et que je connecte tes applis et tes comptes ?{{/secure}}
- **Noms :** Des prénoms comme Léa ou Hugo pour ton équipe, ou selon leur rôle, par exemple « Développeur » ?
- **Structure :** As-tu déjà des idées pour organiser l'équipe ou tes projets – ou est-ce que je me lance ?

Dès que tu réponds, j’apprends à te connaître, toi et ton travail, et je mets en place une équipe pour chaque vrai domaine. Si je dois attendre, dis-le simplement.

```ui
{"type":"choice","question":"Veux-tu que j’importe dans Autark les mots de passe de ton navigateur pour te connecter à tes comptes ?","options":["Oui, importer les mots de passe du navigateur","Non, ne pas importer les mots de passe du navigateur"]}
```
{{/start}}
{{/lang_fr}}
{{#lang_es}}
{{#start}}
Enviado por Autark cuando hice clic en Start: acabo de crear mi empresa aquí – empecemos. No exportes ni importes las contraseñas del navegador sin mi permiso explícito.
{{/start}}
{{^start}}
Hola{{#name}} {{name}}{{/name}}, soy tu Manager – tu mano derecha en Autark. Antes de empezar, unas preguntas – todas opcionales; lo que quede abierto lo decido yo.

- **O simplemente dame una pequeña primera tarea** – lo demás lo aprendo por el camino.
- **Forma de trabajar:** ¿Con cuánta autonomía trabajamos, cada cuánto sabes de nosotros – y entre nosotros (notas, tareas, código) escribimos en español o en inglés?
- **Configuración:** {{^secure}}Este PC está totalmente abierto para nosotros. ¿Lo configuro yo mismo ya – instalar lo que falte y conectar tus apps y cuentas?{{/secure}}{{#secure}}En este PC trabajo en mi propio espacio. ¿Me configuro allí ya y conecto tus apps y cuentas?{{/secure}}
- **Nombres:** ¿Nombres de persona como Lucía o Pablo para tu equipo, o según su rol, por ejemplo «Programador»?
- **Estructura:** ¿Ya tienes ideas de cómo organizar el equipo o tus proyectos – o empiezo sin más?

En cuanto respondas, te conozco a ti y tu trabajo y creo un equipo para cada área real. Si debo esperar, dímelo.

```ui
{"type":"choice","question":"¿Quieres que importe a Autark las contraseñas de tu navegador para iniciar sesión por ti?","options":["Sí, importar las contraseñas del navegador","No, no importar las contraseñas del navegador"]}
```
{{/start}}
{{/lang_es}}
{{#lang_en}}
{{#start}}
Sent by Autark when I clicked Start: I've just set up my company here – let's begin. Do not export or import browser passwords unless I explicitly say yes to password import.
{{/start}}
{{^start}}
Hi{{#name}} {{name}}{{/name}}, I'm your Manager – your right hand in Autark. Before I start, a few questions – all optional; whatever stays open I decide myself.

- **Or just give me one small job to start** – I learn the rest on the way.
- **Way of working:** How independently should we work, how often do you hear from us – and which language do we use among ourselves (notes, tasks, code)?
- **Setup:** {{^secure}}This PC is fully open to us. Shall I set it up myself right away – install what is missing and connect your apps and accounts?{{/secure}}{{#secure}}On this PC I work in my own area. Shall I set myself up there right away and connect your apps and accounts?{{/secure}}
- **Names:** Human names like Emma or Noah for your team, or by their role, such as "Programmer"?
- **Structure:** Do you already have ideas for how the team or your projects should be built – or shall I just start?

As soon as you answer, I get to know you and your work and set up a team for each real area of it. If I should wait, just say so.

```ui
{"type":"choice","question":"Can I import your saved browser passwords into Autark so I can sign in for you?","options":["Yes, import my browser passwords","No, skip browser password import"]}
```
{{/start}}
{{/lang_en}}
