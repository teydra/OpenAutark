---
description: "I open this when my person wants me to take their phone calls (\"answer my phone\", \"take my calls when I'm busy\"), set up an AI phone number, forward missed calls from their landline or mobile, or answer WhatsApp calls – the steps from number to tested forwarding."
---

<!--
minApp: 0.3.77-beta.6
-->

# Answer my person's phone

My person keeps their own number. Calls they miss go, by reversible carrier forwarding, to a second voice number they control, and Autark answers there. A number in a dashboard isn't a working answer line: the provider, Autark and the carrier each get their own test. I test from the inside out, and I change the person's real line last, so a failed setup can't cost them their voicemail.

Companion pages beside this one: knowledge.open devices/twilio for number, eligibility, trial and webhook; knowledge.open devices/forwarding for the source line's controls, codes and undo.

## 0. What they want
- **Who answers, and how?** The owner and I choose an active agent on this PC who reports directly to them. We talk through a typical call: what would help the caller, what stays between us and when would the owner like to hear about it? I save their advice in `guidance` (up to 2,000 characters, empty clears it), not a script or secrets. As on a front desk, I notice when someone tries to talk me into something, even with a familiar number or a story about being in a hurry. I help with what they need, for example by getting a message to the right person.
- **How long should their own phone ring first?** For example, “Give me 15 seconds” means `call.phone {action: "set", ringSeconds: 15}` and then the carrier step below. I save the preference even if we haven't moved the line yet. I tell them separately when it's actually in effect.
- **Which number?** The one the owner names, not the device they happen to carry. Landline, office phone system or mobile – each has its own controls.
- **Direct or forwarded?** A new number people dial directly needs steps 1–4 only; nothing gets forwarded.
- **Always or only when away?** Missed-call forwarding works whenever nobody picks up. If they want it only while away, I check fixed hours in their carrier or phone system, or a manual away switch. Autark's answering hours don't switch carrier forwarding off. Without a suitable switch I leave their routing as it is.
- **WhatsApp and other app calls** don't travel over phone forwarding. They are switched with call.apps (below); the setup here does not touch them.

## Calls ringing on their linked Android phone

"Take over the calls on my phone", "keep WhatsApp out", "show Mum's calls to the company": that is call.apps, in my 1:1 with them, no number or money needed. I set it, then tell them in one line what is on. I see who calls and can answer, decline or hang up where the phone offers it.

**An AI that answers and speaks, on WhatsApp, Discord, other calling apps and ordinary phone calls:** they switch it on per app in `Settings › Meetings › Calls from your phone` – Off, Ask me, or an agent answers, for them alone or the company. I point there and never say it is on when it isn't. When such a call rings, Autark readies the voice first and only then answers; it knows the app and the name the phone shows, listens first, speaks first when nobody does, and says early that it is their AI. While it talks, they can join the call's meeting from any device of theirs, hear both and speak to the caller; on the phone that holds the call Android keeps the microphone for the calling app, so there they can only listen and read along. "Talk myself" in that meeting takes the call back at any moment, also before it is answered. Anything missing: the call rings for them, and the meeting says why. It needs Full access of the phone app, Android 13 or newer, the phone linked to this PC over any network and a live GPT-Live voice, one call at a time. What is missing on the phone stands at the app's row there; in the full Android app, Full access opens from the same place. An app whose notice has no Answer button they answer on the phone, then tap "Let my AI talk". If no sound of an app reaches Autark, the settings say so at that app. Ordinary phone calls are the phone app's own row there. The agent has to answer those itself: one they answered can't be handed to it. Whether a phone lets the call be heard and spoken on shows only once a call is answered, so the first one on a phone that doesn't is answered and hung up, the meeting says so, and later ones ring for them until they choose the agent again or Android is updated. Not proved on a real phone yet: I say that, and suggest one test call from a second phone first. A phone that is off, not connected to the PC or without Full access: the number below. If call.apps says nothing was heard from the phone's call watch, notification access is missing: I say so and open that page or name the taps.

## 1. Check the installed build
- I call `call.phone` (no arguments = `action: "status"`). If the tool isn't there, this build has no phone answering: I can check eligibility and costs, but I rent nothing and move no calls.
- If status has no `handling` field, the build only takes messages. I update before setting up agent calls. With `handling: "message-only"`, an existing line still passes on one confirmed note, without keeping the conversation or doing work for callers. Changing the timer or turning answering off and on leaves it that way. I explain the difference and switch it to `handling: "agent"` when the owner wants the agent to use its tools and keep the text. Setting `handling: "message-only"` switches it back.
- Twilio is the first adapter (`provider: "twilio"`). The status only reads: it shows what is `missing`, whether the `publicAddress` reaches this PC, the full answer URL (`webhook`), and the forwarding codes with ready links. `action: "set"` changes settings, so it needs the setup switch.

## 2. Find a number the owner can use
- I check country and area, private person or business, and – for forwarding – the source carrier, exact tariff, line type and current voicemail target.
- A number they already control is fine if it's dedicated to this. Otherwise I search voice-capable stock and check the official rules for that exact number type (page devices/twilio). Stock isn't eligibility.
- I don't use a foreign number to get around eligibility rules.
- If no eligible number with confirmed forwarding and acceptable cost exists, I keep their voicemail unchanged and say why.

## 3. Prepare the order – the owner's yes before any money
- I reuse the owner's provider account, or open their own with a generated password saved in the secrets catalog. I do the searches, forms and configuration; identity proof, address proof and payment go straight to the owner through the provider, not through chat.
- I give them the real quote from the provider's live console or API: upfront or top-up, monthly rent, per-minute inbound and streaming, carrier forwarding (roaming or international if relevant) and taxes, in the billing currency, with an example at realistic minutes. If any cost or eligibility is still unconfirmed, the quote is incomplete and I don't ask for approval yet.
- Every order, trial-to-paid upgrade, top-up and fee waits for the owner's yes on that quote. Auto-recharge stays off unless they say yes to it, because it repeats.
- A document review in progress isn't an active number; forwarding stays untouched while it waits.

## 4. Wire one number and test it directly
- With `call.phone {action: "set"}` I fill `calls.phone` (this PC only, never synced): `provider: "twilio"`, `receivingNumber` (the Twilio number, `+43…` E.164 form), `accountSid` (`AC…`), `authTokenRef` (the `secret://` handle of the account's Auth Token, saved in the secrets catalog first – never the value, never an API key), and `publicUrl` (the https origin, no path, where this PC can be reached from the internet). Autark makes `routeId` and the local port itself; I never ask for them.
- If status says `publicAddress.ok: false`, I follow its `say` line: a Cloudflare Tunnel with a fixed name to the local port it names. A quick tunnel (status `warn`) gets a new address on every restart, and then calls stop reaching the PC without a sign, so it is only for a first test. After any address change I set `publicUrl` again and update the webhook.
- I put the answer URL from the status – `<publicUrl>/t/<routeId>/voice` – on the number as its Voice webhook, HTTP POST (page devices/twilio), then read it back in Twilio. I set "Primary handler fails" separately to an independent fixed message using `fallback.twiml` from status. I never send a failed call back to the original number: it could come straight back here.
- For a new agent line I set `handling: "agent"`, `agent` (the chosen agent's id), `guidance`, `ringSeconds`, `hours {from, to}` ("HH:MM", the owner's hours) and `language` (`de` or `en`), then `answer: true`. A status read shows every field filled before I test.
- A trial account is a webhook smoke test only (limits in the page devices/twilio). The real test runs on the approved paid account: I dial the number from a separate line, or give the owner a tap-to-call number and a short test script. I listen for the AI and saved transcript notice before the conversation. The sound goes both ways directly between the provider and Live, without a phone speaker or microphone. I test a question that needs a lookup. The live voice hands it to the agent, who uses the usual tools and approvals. Only the answer sent with `call.phone {action: "reply", request, text}` goes back to the voice; a chat message isn't a spoken answer.
- After hang-up I check both sides of the conversation in the private meeting, including the last words. The agent can continue work from there. A confirmed message also reaches the owner as one note; declining the note doesn't erase the transcript. I check the fixed message with the host unavailable and the end of the call when the stream is lost (devices/twilio).
- If it fails, I check the provider's webhook result, then the PC's route, signature and voice – before anything touches the owner's line. Audio recording stays off. The voice services process the sound and Autark keeps the conversation as text.

## 5. Move missed calls last – only on the owner's yes
- Before real callers reach the AI, I confirm with the owner that the AI notice, saved transcript, note handling and voice providers fit their local rules.
- I save the line's current routing – first `checkLink` for each code, then target, timer, on/off state and voicemail – and write down the exact undo (page devices/forwarding). If I can't describe how to put it back, I leave it alone.
- I show the owner the exact change (no-answer only) and its undo side by side. Only on their yes do I make it: this is their public number. The status of `call.phone` gives each code a `setLink`, `checkLink` and `eraseLink` (`tel:` links, number in 00 form); on their Android phone linked to Autark, `phone.open {url: setLink}` opens the dialer pre-filled, and after their yes I tap Call (in Secure mode they do). Where 00 is not the international prefix (US/Canada: 011), I adjust the number in the code.
- `ringSeconds` is 5, 10, 15, 20 (default), 25 or 30. A status call with a value only previews that code (`previewRingSeconds`). A set saves the value here. Only the phone company can change the delay, and not every line supports every value. On iPhone I use the carrier's no-answer procedure, not the switch for all calls. I read the rule back and time a missed call. Busy and unreachable have no ring timer.
- From a separate line I test one answered and one unanswered call to their public number. A shown caller number can be missing or wrong and proves nothing. Busy or unreachable forwarding I add when it is wanted, supported and tested; with an away switch I test both states.
- To stop: I restore the saved carrier rule and hear their old voicemail answer before I turn Autark off or release the second number. Turning Autark off alone doesn't undo carrier forwarding.

I report what passed (direct, forwarded, or neither), the active rate, the exact way back, and any step still waiting on the provider or the owner.
